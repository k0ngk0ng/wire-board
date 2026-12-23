package starcraft_test

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	starcraft "github.com/k0ngk0ng/wire-board/games/starcraft/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func multiplayerOptions(count int, teams []int) json.RawMessage {
	races := make([]string, count)
	for actor := range races {
		races[actor] = []string{"terran", "protoss", "zerg"}[actor%3]
	}
	selected := "hunters"
	if count <= 2 {
		selected = "heartbreak-ridge"
	} else if count <= 4 {
		selected = "python"
	}
	value := map[string]any{"map": selected, "races": races}
	if teams != nil {
		value["teams"] = teams
	}
	raw, _ := json.Marshal(value)
	return raw
}

func multiplayerReport(t *testing.T, name string, fields map[string]any) {
	t.Helper()
	directory := filepath.Join("..", "..", "..", ".local", "starcraft", "validation", "multiplayer")
	if err := os.MkdirAll(directory, 0755); err != nil {
		t.Fatal(err)
	}
	fields["passed"] = !t.Failed()
	metadata, err := os.ReadFile(filepath.Join("..", "shared", "host-data.json"))
	var identity map[string]any
	if err != nil || json.Unmarshal(metadata, &identity) != nil {
		t.Fatal("host metadata", err)
	}
	fields["identity"], fields["ruleVersion"] = identity["identity"], identity["ruleVersion"]
	raw, _ := json.MarshalIndent(fields, "", "  ")
	if err := os.WriteFile(filepath.Join(directory, name+".json"), append(raw, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}

func multiplayerStart(t *testing.T, count int, teams []int, automated []bool) (gameapi.Module, gameapi.Context, gameapi.Match, relayView) {
	t.Helper()
	module := starcraft.Module()
	ctx := gameapi.Context{Actor: 0, Players: count, Automated: automated, Now: time.UnixMilli(1800000000000)}
	match, err := module.Start(ctx, multiplayerOptions(count, teams))
	if err != nil || module.ValidateMatch(match, count) != nil {
		t.Fatal("multiplayer start", err)
	}
	return module, ctx, match, readView(t, module, match, 0)
}

func multiplayerApply(t *testing.T, module gameapi.Module, ctx gameapi.Context, match gameapi.Match, view relayView, actor int, fields map[string]any, accepted bool) gameapi.Match {
	t.Helper()
	input := map[string]any{"epoch": view.Epoch, "identity": view.Identity, "term": view.Term, "control": view.Control}
	for key, value := range fields {
		input[key] = value
	}
	raw, _ := json.Marshal(input)
	ctx.Actor = actor
	ctx.Now = ctx.Now.Add(3 * time.Second)
	before := bytes.Clone(match.Data)
	next, err := module.Apply(ctx, match, raw)
	if (err == nil) != accepted || !bytes.Equal(before, match.Data) {
		t.Fatalf("actor=%d expected=%v error=%v input=%s", actor, accepted, err, raw)
	}
	if !accepted {
		return match
	}
	if err = module.ValidateMatch(next, ctx.Players); err != nil {
		t.Fatal(err)
	}
	return next
}

func TestMultiplayerConfigurationAndPreparation(t *testing.T) {
	defer multiplayerReport(t, "server-configuration", map[string]any{"checks": []string{"capacity-2-through-8", "native-map-capacity", "eighth-seat-permissions", "team-choice", "host-map-choice"}})
	module := starcraft.Module()
	if module.MinPlayers != 2 || module.MaxPlayers != 8 {
		t.Fatal("module capacity", module.MinPlayers, module.MaxPlayers)
	}
	for count := 2; count <= 8; count++ {
		if _, err := module.Configure(count, multiplayerOptions(count, nil)); err != nil {
			t.Fatal(count, err)
		}
	}
	for count, raw := range map[int]json.RawMessage{1: multiplayerOptions(1, nil), 9: multiplayerOptions(9, nil), 8: json.RawMessage(`{"map":"python","races":["terran","terran","terran","terran","terran","terran","terran","terran"]}`)} {
		if _, err := module.Configure(count, raw); err == nil {
			t.Fatal("invalid capacity accepted", count)
		}
	}
	raw, _ := module.Configure(8, multiplayerOptions(8, nil))
	ctx := gameapi.PreparationContext{Actor: 7, Capacity: 8, Bots: make([]bool, 8)}
	changed, err := module.Prepare(ctx, raw, json.RawMessage(`{"type":"race","seat":7,"race":"zerg"}`))
	if err != nil {
		t.Fatal(err)
	}
	changed, err = module.Prepare(ctx, changed, json.RawMessage(`{"type":"team","seat":7,"team":2}`))
	if err != nil {
		t.Fatal(err)
	}
	var value struct {
		Races []string `json:"races"`
		Teams []int    `json:"teams"`
	}
	if json.Unmarshal(changed, &value) != nil || value.Races[7] != "zerg" || value.Teams[7] != 2 || value.Races[0] != "terran" {
		t.Fatal(string(changed))
	}
	for _, action := range []string{`{"type":"race","seat":0,"race":"zerg"}`, `{"type":"team","seat":0,"team":2}`, `{"type":"map","map":"python"}`} {
		if _, err = module.Prepare(ctx, raw, json.RawMessage(action)); err == nil {
			t.Fatal("another human or host configuration was changed", action)
		}
	}
	ctx.Actor, ctx.Host, ctx.Capacity, ctx.Bots = 0, true, 4, make([]bool, 3)
	partial, _ := module.Configure(4, multiplayerOptions(4, nil))
	if _, err = module.Prepare(ctx, partial, json.RawMessage(`{"type":"map","map":"hunters"}`)); err != nil {
		t.Fatal("host map selection", err)
	}
}

func TestMultiplayerOccupiedSeatsAndReconciliation(t *testing.T) {
	defer multiplayerReport(t, "server-seats", map[string]any{"checks": []string{"8-capacity-3-occupied", "packed-seat-race-and-team", "no-opponent-start-rejected"}})
	module := starcraft.Module()
	raw, err := module.Configure(8, multiplayerOptions(8, []int{0, 1, 2, 3, 4, 5, 6, 7}))
	if err != nil {
		t.Fatal(err)
	}
	packed, err := module.ReconcileSeats(gameapi.SeatChange{Capacity: 8, Previous: []int{0, 7, -1}}, raw, raw)
	if err != nil {
		t.Fatal(err)
	}
	ctx := gameapi.Context{Actor: 0, Players: 3, Automated: []bool{false, false, true}, Now: time.UnixMilli(1800000000000)}
	match, err := module.Start(ctx, packed)
	if err != nil || module.ValidateMatch(match, 3) != nil {
		t.Fatal("occupied seats were confused with capacity", err)
	}
	snapshot, _ := module.SyncSnapshot(match, 1)
	body, _ := json.Marshal(snapshot)
	var view struct {
		Options struct {
			Map   string   `json:"map"`
			Races []string `json:"races"`
			Teams []int    `json:"teams"`
		} `json:"options"`
	}
	json.Unmarshal(body, &view)
	if view.Options.Map != "hunters" || !reflect.DeepEqual(view.Options.Races, []string{"terran", "protoss", "zerg"}) || !reflect.DeepEqual(view.Options.Teams, []int{0, 7, 2}) {
		t.Fatal(string(body))
	}
	if _, err = module.Start(ctx, multiplayerOptions(3, []int{1, 1, 1})); err == nil {
		t.Fatal("allied seats started without an opponent")
	}
}

func TestMultiplayerRelayActorSevenAndMapBounds(t *testing.T) {
	defer multiplayerReport(t, "server-relay", map[string]any{"checks": []string{"actor-7", "map-height-128", "64-queue", "per-seat-8", "host-handoff-7", "old-host-rejected"}})
	module, ctx, initial, first := multiplayerStart(t, 8, nil, make([]bool, 8))
	command := map[string]any{"type": "move", "units": []int{200}, "x": 1048575, "y": 1048575}
	fields := map[string]any{"type": "order", "sequence": 1, "command": command}
	queued := multiplayerApply(t, module, ctx, initial, first, 7, fields, true)
	multiplayerApply(t, module, ctx, initial, first, 8, fields, false)
	multiplayerApply(t, module, ctx, queued, first, 7, fields, false)
	bad := map[string]any{"type": "move", "units": []int{200}, "x": 1048575, "y": 1048576}
	multiplayerApply(t, module, ctx, initial, first, 7, map[string]any{"type": "order", "sequence": 1, "command": bad}, false)
	for actor := 0; actor < 8; actor++ {
		for sequence := 1; sequence <= 8; sequence++ {
			if actor == 7 && sequence == 1 {
				continue
			}
			queued = multiplayerApply(t, module, ctx, queued, first, actor, map[string]any{"type": "order", "sequence": sequence, "command": command}, true)
		}
	}
	if len(readView(t, module, queued, 0).Queue) != 64 || len(readView(t, module, queued, 7).Queue) != 8 || len(readView(t, module, queued, -1).Queue) != 0 {
		t.Fatal("queue bounds or visibility")
	}
	multiplayerApply(t, module, ctx, queued, first, 7, map[string]any{"type": "order", "sequence": 9, "command": command}, false)
	changed := multiplayerApply(t, module, ctx, initial, first, 7, map[string]any{"type": "hostClaim", "frame": 0, "checksum": "12345678"}, true)
	second := readView(t, module, changed, 7)
	if second.Host != 7 || second.Term != 2 {
		t.Fatal(second)
	}
	multiplayerApply(t, module, ctx, changed, first, 0, map[string]any{"type": "hostFrame", "base": 0, "frame": 1, "checksum": "12345678"}, false)
}

func TestMultiplayerAlliedResultsRequireIndependentVotes(t *testing.T) {
	defer multiplayerReport(t, "server-results", map[string]any{"checks": []string{"allied-winners", "all-human-votes", "cross-team-forgery-rejected", "eight-ranks", "draw"}})
	teams := []int{0, 1, 0, 1, 0, 1, 0, 1}
	module, ctx, initial, first := multiplayerStart(t, 8, teams, make([]bool, 8))
	fields := map[string]any{"type": "hostFrame", "base": 0, "frame": 1, "checksum": "12345678", "winner": 2, "winners": []int{2, 4, 6}}
	for _, winners := range [][]int{{2, 3}, {2, 2}, {6, 2}, {2, 8}} {
		bad := map[string]any{"type": "hostFrame", "base": 0, "frame": 1, "checksum": "12345678", "winner": 2, "winners": winners}
		multiplayerApply(t, module, ctx, initial, first, 0, bad, false)
	}
	current := multiplayerApply(t, module, ctx, initial, first, 0, fields, true)
	for actor := 1; actor < 8; actor++ {
		if current.Result != nil {
			t.Fatal("result skipped an independent human")
		}
		current = multiplayerApply(t, module, ctx, current, first, actor, map[string]any{"type": "hostResult", "frame": 1, "checksum": "12345678", "winner": 2, "winners": []int{2, 4, 6}}, true)
	}
	if current.Result == nil || !current.Result.Team || !reflect.DeepEqual(current.Result.Winners, []int{2, 4, 6}) || !reflect.DeepEqual(current.Result.Ranks, []int{2, 2, 1, 2, 1, 2, 1, 2}) {
		t.Fatal(current.Result)
	}
}
