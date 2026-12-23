package starcraft_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	starcraft "github.com/k0ngk0ng/wire-board/games/starcraft/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type relayView struct {
	Host, Term, Control, Frame, Revision int
	Epoch, Identity, Protocol, Checksum  string
	Sequences                            []int
	Automated                            []bool
	Queue                                []json.RawMessage
	Inputs                               []json.RawMessage
	Winner                               *int
}

func readView(t *testing.T, module gameapi.Module, match gameapi.Match, actor int) relayView {
	t.Helper()
	v, err := module.SyncSnapshot(match, actor)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(v)
	var result relayView
	if err != nil || json.Unmarshal(raw, &result) != nil || bytes.Contains(raw, []byte(`"objects"`)) || bytes.Contains(raw, []byte(`"state"`)) {
		t.Fatal("recovery must contain the canonical operation log", err)
	}
	return result
}

func relayStart(t *testing.T, automated []bool) (gameapi.Module, gameapi.Context, gameapi.Match, relayView) {
	t.Helper()
	module := starcraft.Module()
	if err := module.Validate(); err != nil {
		t.Fatal(err)
	}
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: automated, Now: time.UnixMilli(1800000000000)}
	match, err := module.Start(ctx, json.RawMessage(`{"map":"heartbreak-ridge","races":["terran","zerg"]}`))
	if err != nil || module.ValidateMatch(match, 2) != nil || match.SystemDeadline != 0 {
		t.Fatal("cold start or server simulation", err)
	}
	v := readView(t, module, match, 0)
	if v.Host != 0 || v.Term != 1 || v.Frame != 0 || len(v.Identity) != 64 || v.Protocol == "" || v.Winner != nil {
		t.Fatal(v)
	}
	return module, ctx, match, v
}

func relayApply(t *testing.T, module gameapi.Module, ctx gameapi.Context, match gameapi.Match, first relayView, actor int, millis int64, fields map[string]any, accepted bool) gameapi.Match {
	t.Helper()
	body := map[string]any{"epoch": first.Epoch, "identity": first.Identity, "term": first.Term, "control": first.Control}
	for key, value := range fields {
		body[key] = value
	}
	raw, _ := json.Marshal(body)
	ctx.Actor = actor
	ctx.Now = ctx.Now.Add(time.Duration(millis) * time.Millisecond)
	before := bytes.Clone(match.Data)
	next, err := module.Apply(ctx, match, raw)
	if (err == nil) != accepted || !bytes.Equal(before, match.Data) || module.AcceptStale(ctx, match, raw) != accepted {
		t.Fatalf("actor=%d input=%s expected=%v error=%v", actor, raw, accepted, err)
	}
	if !accepted {
		return match
	}
	if err = module.ValidateMatch(next, 2); err != nil || next.SystemDeadline != 0 {
		t.Fatal("invalid relay result", err)
	}
	return next
}

func receipt(actor, sequence, frame int, command map[string]any, accepted bool) map[string]any {
	return map[string]any{"actor": actor, "sequence": sequence, "frame": frame, "command": command, "accepted": accepted}
}

func relayReport(t *testing.T, name string, fields map[string]any) {
	t.Helper()
	root := filepath.Join("..", "..", "..", ".local", "starcraft", "validation", "hosting")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	fields["passed"] = !t.Failed()
	raw, _ := json.MarshalIndent(fields, "", "  ")
	if err := os.WriteFile(filepath.Join(root, name+".json"), append(raw, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestRelayAuthenticationAndBounds(t *testing.T) {
	module, ctx, initial, first := relayStart(t, []bool{false, false})
	defer relayReport(t, "relay-bounds", map[string]any{"identity": first.Identity, "checks": 24})
	command := map[string]any{"type": "move", "units": []int{130}, "x": 100000, "y": 100000}
	fields := map[string]any{"type": "order", "sequence": 1, "command": command}
	queued := relayApply(t, module, ctx, initial, first, 1, 1, fields, true)
	relayApply(t, module, ctx, queued, first, 1, 1, fields, false)
	relayApply(t, module, ctx, initial, first, -1, 1, fields, false)
	for name, change := range map[string]map[string]any{
		"negative": {"x": -1}, "edge": {"x": 1048576}, "fraction": {"x": 1.5}, "zero-id": {"units": []int{0}}, "duplicate-id": {"units": []int{130, 130}}, "too-many": {"units": make([]int, 13)}, "unknown": {"type": "restart"}, "forged-actor": {"actor": 0}, "automation": {"type": "automation", "enabled": true},
	} {
		t.Run(name, func(t *testing.T) {
			next := map[string]any{}
			for key, value := range command {
				next[key] = value
			}
			for key, value := range change {
				next[key] = value
			}
			relayApply(t, module, ctx, initial, first, 1, 1, map[string]any{"type": "order", "sequence": 1, "command": next}, false)
		})
	}
	for key, value := range map[string]any{"identity": "stale", "epoch": "wrong", "term": 2, "control": 1, "sequence": 2} {
		bad := map[string]any{"type": "order", "sequence": 1, "command": command, key: value}
		relayApply(t, module, ctx, initial, first, 1, 1, bad, false)
	}
	for sequence := 2; sequence <= 8; sequence++ {
		queued = relayApply(t, module, ctx, queued, first, 1, 2, map[string]any{"type": "order", "sequence": sequence, "command": command}, true)
	}
	relayApply(t, module, ctx, queued, first, 1, 2, map[string]any{"type": "order", "sequence": 9, "command": command}, false)
	if len(readView(t, module, queued, -1).Queue) != 0 || len(readView(t, module, queued, 0).Queue) != 8 {
		t.Fatal("pending input exposed to a spectator or missing from host")
	}
	if body, err := module.BotAction(ctx, initial); err != nil || body != nil {
		t.Fatal("server computed a bot turn")
	}
	if next, err := module.OnTimer(ctx, initial); err != nil || !bytes.Equal(next.Data, initial.Data) {
		t.Fatal("server advanced game time")
	}
	rejected, _ := json.Marshal(map[string]any{"type": "hostFrame", "epoch": first.Epoch, "identity": first.Identity, "term": 1, "control": 0, "base": 0, "frame": 1, "checksum": "12345678", "inputs": []any{receipt(0, 1, 0, command, false)}})
	if module.IsPlayerInput(ctx, initial, rejected) {
		t.Fatal("rejected host request extended the activity clock")
	}
}

func TestRelayHandoffAutomationAndResult(t *testing.T) {
	module, ctx, initial, first := relayStart(t, []bool{false, false})
	defer relayReport(t, "relay-lifecycle", map[string]any{"identity": first.Identity, "checks": []string{"queue-canonicalization", "lease-boundaries", "old-host-rejection", "control-barrier", "mutual-result", "player-input-clock"}})
	command := map[string]any{"type": "stop", "units": []int{133}}
	queued := relayApply(t, module, ctx, initial, first, 1, 1, map[string]any{"type": "order", "sequence": 1, "command": command}, true)
	packet := map[string]any{"type": "hostFrame", "base": 0, "frame": 5, "checksum": "12345678", "inputs": []any{receipt(1, 1, 0, command, false)}}
	changed := map[string]any{"type": "stop", "units": []int{134}}
	bad := map[string]any{"type": "hostFrame", "base": 0, "frame": 5, "checksum": "12345678", "inputs": []any{receipt(1, 1, 0, changed, false)}}
	relayApply(t, module, ctx, queued, first, 0, 210, bad, false)
	relayApply(t, module, ctx, queued, first, 1, 210, packet, false)
	active := relayApply(t, module, ctx, queued, first, 0, 210, packet, true)
	v := readView(t, module, active, 0)
	if v.Frame != 5 || v.Revision != 1 || !reflect.DeepEqual(v.Sequences, []int{0, 1}) || len(v.Queue) != 0 {
		t.Fatal(v)
	}
	claim := map[string]any{"type": "hostClaim", "frame": 5, "checksum": "12345678"}
	relayApply(t, module, ctx, active, first, 1, 2709, claim, false)
	moved := relayApply(t, module, ctx, active, first, 1, 2710, claim, true)
	second := readView(t, module, moved, 1)
	if second.Term != 2 || second.Host != 1 || len(second.Inputs) != 1 {
		t.Fatal(second)
	}
	relayApply(t, module, ctx, moved, first, 0, 2720, packet, false)
	control := ctx
	control.Automated = []bool{true, false}
	controlled, err := module.OnAutomationChange(control, moved)
	if err != nil {
		t.Fatal(err)
	}
	barrier := readView(t, module, controlled, 1)
	if barrier.Control != 1 || barrier.Frame != 5 || !controlled.HasComputerPlayers {
		t.Fatal("automation reset game or did not latch unrated")
	}
	next := map[string]any{"type": "hostFrame", "base": 5, "frame": 6, "checksum": "22345678"}
	relayApply(t, module, control, controlled, second, 1, 2750, next, false)
	confirmed := relayApply(t, module, control, controlled, barrier, 1, 2750, next, true)
	relayApply(t, module, control, confirmed, barrier, 0, 2760, map[string]any{"type": "order", "sequence": 1, "command": command}, false)
	ending := relayApply(t, module, control, confirmed, barrier, 1, 2800, map[string]any{"type": "hostFrame", "base": 6, "frame": 7, "checksum": "33445566", "winner": 1}, true)
	if ending.Result != nil {
		t.Fatal("unilateral result")
	}
	final := relayApply(t, module, control, ending, barrier, 0, 2810, map[string]any{"type": "hostResult", "frame": 7, "checksum": "33445566", "winner": 1}, true)
	if final.Result == nil || !final.Result.Unrated || !reflect.DeepEqual(final.Result.Winners, []int{1}) {
		t.Fatal(final.Result)
	}
	raw, _ := json.Marshal(map[string]any{"type": "hostFrame", "epoch": first.Epoch, "identity": first.Identity, "term": 1, "control": 0, "base": 0, "frame": 5, "checksum": "12345678"})
	if module.IsPlayerInput(ctx, initial, raw) {
		t.Fatal("host confirmations extended human activity")
	}
}

func TestRelayDrawDeltaRestoreAndIndependentRooms(t *testing.T) {
	module, ctx, initial, first := relayStart(t, []bool{false, false})
	defer relayReport(t, "relay-recovery", map[string]any{"identity": first.Identity, "checks": []string{"draw", "delta-only", "json-recovery", "room-isolation", "queue-expiry", "future-clock"}})
	_, _, other, second := relayStart(t, []bool{false, true})
	if first.Epoch == second.Epoch || !other.HasComputerPlayers {
		t.Fatal("independent rooms")
	}
	baseline, _ := module.StreamView(initial, 1, "")
	command := map[string]any{"type": "stop", "units": []int{130}}
	packet := map[string]any{"type": "hostFrame", "base": 0, "frame": 1, "checksum": "12345678", "inputs": []any{receipt(0, 1, 0, command, false)}, "winner": -1}
	ending := relayApply(t, module, ctx, initial, first, 0, 42, packet, true)
	delta, err := module.StreamView(ending, 1, baseline.Cursor)
	if err != nil || delta.Unchanged {
		t.Fatal(delta, err)
	}
	raw, _ := json.Marshal(delta.Data)
	if len(raw) > 2048 || bytes.Contains(raw, []byte(`"objects"`)) || bytes.Contains(raw, []byte(`"mapData"`)) {
		t.Fatal("unbounded delta", len(raw))
	}
	if same, _ := module.StreamView(ending, 1, delta.Cursor); !same.Unchanged {
		t.Fatal("idle duplicate")
	}
	body, _ := json.Marshal(ending)
	var copied gameapi.Match
	json.Unmarshal(body, &copied)
	restored, err := module.Restore(ctx, copied)
	if err != nil || !reflect.DeepEqual(readView(t, module, ending, 0).Inputs, readView(t, module, restored, 0).Inputs) {
		t.Fatal("recovery lost log", err)
	}
	final := relayApply(t, module, ctx, ending, first, 1, 60, map[string]any{"type": "hostResult", "frame": 1, "checksum": "12345678", "winner": -1}, true)
	if final.Result == nil || !final.Result.Draw || len(final.Result.Winners) != 0 || !reflect.DeepEqual(final.Result.Ranks, []int{1, 1}) {
		t.Fatal("draw became two winners")
	}
	relayApply(t, module, ctx, initial, first, 0, 1, map[string]any{"type": "hostFrame", "base": 0, "frame": 120, "checksum": "12345678"}, false)
	queued := relayApply(t, module, ctx, initial, first, 1, 1, map[string]any{"type": "order", "sequence": 1, "command": command}, true)
	relayApply(t, module, ctx, queued, first, 0, 2000, map[string]any{"type": "hostFrame", "base": 0, "frame": 25, "checksum": "12345678"}, false)
}

func TestRelayParallelRoomsAndZeroFrameResult(t *testing.T) {
	module, ctx, initial, first := relayStart(t, []bool{false, false})
	defer relayReport(t, "relay-parallel", map[string]any{"identity": first.Identity, "rooms": 8, "zeroFrameResult": true})
	command := map[string]any{"type": "surrender"}
	ending := relayApply(t, module, ctx, initial, first, 0, 1, map[string]any{"type": "hostFrame", "base": 0, "frame": 0, "checksum": "12345678", "inputs": []any{receipt(0, 1, 0, command, true)}, "winner": 1}, true)
	if readView(t, module, ending, 0).Frame != 0 || ending.Result != nil {
		t.Fatal("terminal input invented a rule frame")
	}
	var workers sync.WaitGroup
	for index := 0; index < 8; index++ {
		workers.Go(func() {
			local, err := module.Start(ctx, json.RawMessage(`{"map":"heartbreak-ridge","races":["terran","zerg"]}`))
			if err != nil {
				t.Error(err)
				return
			}
			metadata := readView(t, module, local, 0)
			for sequence := 1; sequence <= 8; sequence++ {
				local = relayApply(t, module, ctx, local, metadata, 1, 1, map[string]any{"type": "order", "sequence": sequence, "command": map[string]any{"type": "stop", "units": []int{130}}}, true)
			}
			if len(readView(t, module, local, 0).Queue) != 8 {
				t.Error("parallel queue contaminated")
			}
		})
	}
	workers.Wait()
	if len(readView(t, module, initial, 0).Queue) != 0 {
		t.Fatal("initial room mutated")
	}
}

func TestPreparationRacePermissionsAndSeatMapping(t *testing.T) {
	module := starcraft.Module()
	if module.Prepare == nil || module.ReconcileSeats == nil {
		t.Fatal("missing per-seat race preparation")
	}
	initial := json.RawMessage(`{"map":"heartbreak-ridge","races":["terran","protoss"]}`)
	ctx := gameapi.PreparationContext{Actor: 1, Capacity: 2, Bots: []bool{false, false}}
	next, err := module.Prepare(ctx, initial, json.RawMessage(`{"type":"race","seat":1,"race":"zerg"}`))
	if err != nil || !bytes.Contains(next, []byte(`"zerg"`)) || !bytes.Contains(next, []byte(`"terran"`)) {
		t.Fatal("own race", err)
	}
	if _, err = module.Prepare(ctx, initial, json.RawMessage(`{"type":"race","seat":0,"race":"zerg"}`)); err == nil {
		t.Fatal("guest changed another seat")
	}
	ctx.Actor, ctx.Host, ctx.Bots = 0, true, []bool{false, true}
	if _, err = module.Prepare(ctx, initial, json.RawMessage(`{"type":"race","seat":1,"race":"zerg"}`)); err != nil {
		t.Fatal("host could not configure bot", err)
	}
	mapped, err := module.ReconcileSeats(gameapi.SeatChange{Capacity: 2, Previous: []int{1, 0}, Bots: []bool{false, false}}, initial, initial)
	var mappedOptions struct {
		Map   string   `json:"map"`
		Races []string `json:"races"`
		Teams []int    `json:"teams"`
	}
	if err != nil || json.Unmarshal(mapped, &mappedOptions) != nil || mappedOptions.Map != "heartbreak-ridge" || !reflect.DeepEqual(mappedOptions.Races, []string{"protoss", "terran"}) || !reflect.DeepEqual(mappedOptions.Teams, []int{1, 0}) {
		t.Fatal("race did not follow original seat", string(mapped), err)
	}
	if _, err = module.Prepare(gameapi.PreparationContext{Actor: 0, Capacity: 2, Host: true, Bots: []bool{false}}, initial, json.RawMessage(`{"type":"race","seat":0,"race":"zerg"}`)); err != nil {
		t.Fatal("single occupied seat cannot prepare", err)
	}
	if _, err = module.ReconcileSeats(gameapi.SeatChange{Capacity: 2, Previous: []int{-1}, Bots: []bool{false}}, nil, initial); err != nil {
		t.Fatal("new room cannot establish initial seat", err)
	}
	relayReport(t, "preparation", map[string]any{"ownRace": true, "foreignRaceDenied": true, "botRace": true, "seatMapping": true})
}
