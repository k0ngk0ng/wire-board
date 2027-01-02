package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func buildRealtimeGuest(t *testing.T) []byte {
	t.Helper()
	return buildRealtimeGuestSource(t, "")
}
func buildRealtimeGuestSource(t *testing.T, controls string) []byte {
	t.Helper()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	guest := filepath.Join(root, "internal/studio/testdata/realtime.go")
	if controls != "" {
		source, err := os.ReadFile(guest)
		if err != nil {
			t.Fatal(err)
		}
		guest = filepath.Join(t.TempDir(), "controller.go")
		source = bytes.Replace(source, []byte("Realtime: true,"), []byte("Realtime: true, Controls: "+controls+","), 1)
		if err = os.WriteFile(guest, source, 0600); err != nil {
			t.Fatal(err)
		}
	}
	return compileRealtimeGuest(t, guest, nil)
}

func compileRealtimeGuest(t *testing.T, guest string, transformBridge func([]byte) []byte) []byte {
	t.Helper()
	return compileRealtimeGuestFiles(t, map[string]string{"games/realtime/server/module.go": guest}, transformBridge)
}

func compileRealtimeGuestFiles(t *testing.T, files map[string]string, transformBridge func([]byte) []byte) []byte {
	t.Helper()
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	bridge, err := os.ReadFile("../../sdk/studio/build/bridge.go.in")
	if err != nil {
		t.Fatal(err)
	}
	bridge = bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte("realtime"))
	if transformBridge != nil {
		bridge = transformBridge(bridge)
	}
	main := filepath.Join(dir, "main.go")
	if err = os.WriteFile(main, bridge, 0600); err != nil {
		t.Fatal(err)
	}
	replace := map[string]string{
		filepath.Join(root, "sdk/studio/starters/realtime/main.go"): main,
	}
	for rel, src := range files {
		replace[filepath.Join(root, rel)] = src
	}
	overlay, err := json.Marshal(map[string]any{"Replace": replace})
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "overlay.json")
	if err = os.WriteFile(file, overlay, 0600); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "program.wasm")
	cmd := exec.Command("go", "build", "-overlay", file, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/realtime")
	cmd.Dir = root
	cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build isolated realtime guest: %v %s", err, out)
	}
	program, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return program
}

func TestRealtimeStudioWASI(t *testing.T) {
	ctx := context.Background()
	program := buildRealtimeGuest(t)
	spec := Spec{ID: "four", Source: "realtime", Title: "四人测试", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "测试", Guide: "走到终点", Players: []int{4}, Options: json.RawMessage("{}")}
	rt, err := Load(ctx, spec, Output{Program: program, Digest: Digest(program)})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	if !rt.Module.Realtime || rt.Module.OnTimer == nil || rt.Module.OnAutomationChange == nil || rt.Module.Prepare == nil || rt.Module.ReconcileSeats == nil || rt.Module.IsPlayerInput == nil || rt.Module.AcceptStale == nil {
		t.Fatal("incomplete callbacks")
	}
	slot := &Slot{}
	slot.Activate(rt)
	m := slot.Module()
	cfg := gameapi.PreparationContext{Capacity: 4, Actor: 0, Host: true, Bots: []bool{false, false, false, true}}
	options := json.RawMessage(`{"arena":8}`)
	if _, err = m.Prepare(gameapi.PreparationContext{Capacity: 4, Actor: 1, Bots: cfg.Bots}, spec.Options, options); err == nil {
		t.Fatal("unauthorized preparation")
	}
	if data, e := m.Prepare(cfg, spec.Options, options); e != nil || !bytes.Equal(data, options) {
		t.Fatal(string(data), e)
	}
	change := gameapi.SeatChange{Capacity: 4, Previous: []int{0, 2, 1, -1}, Bots: cfg.Bots}
	if data, e := m.ReconcileSeats(change, options, spec.Options); e != nil || !bytes.Equal(data, options) {
		t.Fatal("seat reconciliation", string(data), e)
	}
	c := gameapi.Context{Actor: -1, Players: 4, Now: time.UnixMilli(1900000000000), Automated: cfg.Bots}
	state, err := m.Start(c, options)
	if err != nil || MatchDigest(state) != rt.Code || !state.Unrated {
		t.Fatal(state, err)
	}
	for _, fn := range []func(*gameapi.Module){
		func(q *gameapi.Module) { q.Realtime = false },
		func(q *gameapi.Module) { q.OnAutomationChange = nil },
		func(q *gameapi.Module) { q.Prepare = nil },
		func(q *gameapi.Module) { q.IsPlayerInput = nil },
		func(q *gameapi.Module) { q.ReconcileSeats = nil },
	} {
		next := &Runtime{Module: rt.Module, Meta: rt.Meta}
		fn(&next.Module)
		if slot.Accepts(next) {
			t.Fatal("incompatible upgrade")
		}
	}
	second := &Runtime{Module: rt.Module, Meta: rt.Meta, Code: Digest([]byte("next"))}
	second.Module.Prepare = func(gameapi.PreparationContext, json.RawMessage, json.RawMessage) (json.RawMessage, error) {
		return json.RawMessage(`{"new":true}`), nil
	}
	second.Module.IsPlayerInput = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return false }
	second.Module.OnAutomationChange = func(gameapi.Context, gameapi.Match) (gameapi.Match, error) {
		t.Fatal("unpinned automation")
		return gameapi.Match{}, nil
	}
	if !slot.Accepts(second) {
		t.Fatal("compatible upgrade")
	}
	slot.Activate(second)
	stream := slot.Module()
	if stream.StreamView == nil || stream.SyncSnapshot == nil {
		t.Fatal("realtime delivery requires detached projections and recovery")
	}
	first, err := stream.StreamView(state, 0, "")
	if err != nil || first.Cursor == "" || first.Unchanged || first.Data.(map[string]any)["digest"] != rt.Code {
		t.Fatal(first, err)
	}
	if duplicate, e := stream.StreamView(state, 0, first.Cursor); e != nil || !duplicate.Unchanged || duplicate.Data != nil {
		t.Fatal("unchanged view", duplicate, e)
	}
	if spectator, e := stream.StreamView(state, -1, first.Cursor); e != nil || spectator.Unchanged || spectator.Cursor == first.Cursor {
		t.Fatal("seat-specific cursor", spectator, e)
	}
	recovered, err := stream.SyncSnapshot(state, 0)
	if err != nil || recovered.(map[string]any)["digest"] != rt.Code {
		t.Fatal("recovery must use pinned audience view", recovered, err)
	}
	if got, e := m.Prepare(cfg, spec.Options, options); e != nil || string(got) != `{"new":true}` {
		t.Fatal("preparation not updated")
	}
	c.Actor = 0
	act := json.RawMessage(`{"type":"step"}`)
	if !m.IsPlayerInput(c, state, act) || m.IsPlayerInput(c, state, json.RawMessage("{}")) || !m.AcceptStale(c, state, act) {
		t.Fatal("classification lost old match")
	}
	if _, err = m.Apply(c, state, json.RawMessage("{}")); err == nil {
		t.Fatal("unknown action accepted")
	}
	before := time.Now()
	state, err = m.Apply(c, state, act)
	if err != nil || MatchDigest(state) != rt.Code {
		t.Fatal("apply", err)
	}
	if after, e := stream.StreamView(state, 0, first.Cursor); e != nil || after.Unchanged || after.Cursor == first.Cursor {
		t.Fatal("control changed", after, e)
	}
	c.Automated[0] = true
	state, err = m.OnAutomationChange(c, state)
	if err != nil || MatchDigest(state) != rt.Code {
		t.Fatal("automation", err)
	}
	state, err = m.Reclaim(c, state)
	if err != nil || MatchDigest(state) != rt.Code {
		t.Fatal("reclaim", err)
	}
	c.Actor = -1
	c.Now = time.UnixMilli(state.SystemDeadline)
	state, err = m.OnTimer(c, state)
	if err != nil || MatchDigest(state) != rt.Code {
		t.Fatal("timer", err)
	}
	if _, err = m.View(state, -1); err != nil {
		t.Fatal(err)
	}
	t.Logf("six isolated guest calls %v", time.Since(before))
	saved, err := m.Restore(c, state)
	if err != nil || !bytes.Equal(state.Data, saved.Data) {
		t.Fatal("restore", err)
	}
	bad := state
	bad.Data = json.RawMessage(`{"digest":"missing","state":{}}`)
	if m.IsPlayerInput(c, bad, act) {
		t.Fatal("accepted unknown version")
	}
	if _, err = m.OnAutomationChange(c, bad); err == nil {
		t.Fatal("unknown version")
	}
	timed, stop := context.WithTimeout(ctx, 20*time.Second)
	defer stop()
	proof, err := Probe(timed, rt)
	if err != nil || proof.Moves < 2 || proof.Players != 4 || !bytes.Equal(proof.FirstAction, act) {
		t.Fatal("probe", proof, err)
	}
	encoded, _ := json.Marshal(proof)
	if !bytes.Contains(encoded, []byte(`"realtime":true`)) || !bytes.Contains(encoded, []byte(`"preparation":true`)) {
		t.Fatal(string(encoded))
	}
	if !slices.Equal(proof.Room["game"].(map[string]any)["actors"].([]int), []int{0, 1, 2, 3}) {
		t.Fatal(proof)
	}
	t.Run("long-match", func(t *testing.T) {
		rt.Meta.Options = json.RawMessage(`{"long":true}`)
		timed, cancel := context.WithTimeout(t.Context(), 100*time.Second)
		defer cancel()
		started := time.Now()
		turns := 0
		proof, err := ProbeProgress(timed, rt, func(n, turn int) {
			turns++
			if n != 4 || turn != turns {
				t.Fatalf("unexpected progress %d players at %d, want %d", n, turn, turns)
			}
		})
		t.Logf("WASI players=%d moves=%d progress=%d simulatedMS=%d elapsed=%s", proof.Players, proof.Moves, turns, proof.Moves*200, time.Since(started))
		if err != nil || proof.Moves != 1500 || turns != 1500 || proof.Players != 4 || !proof.Realtime || !proof.Preparation || !bytes.Equal(proof.FirstAction, act) {
			t.Fatal("long realtime probe", proof, err)
		}
	})
}

func TestStudioClassifiedInput(t *testing.T) {
	code := buildRealtimeGuest(t)
	spec := Spec{ID: "isolation", Source: "realtime", Title: "输入验证", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "四人计时", Guide: "按键前进", Players: []int{4}, Options: json.RawMessage("{}")}
	rt, e := Load(t.Context(), spec, Output{Digest: Digest(code), Program: code})
	if e != nil {
		t.Fatal(e)
	}
	defer rt.Close()
	if !rt.applyInput {
		t.Fatal("new bridge did not enable paired input")
	}
	s := &Slot{}
	s.Activate(rt)
	m := s.Module()
	c := gameapi.Context{Actor: 1, Players: 4, Automated: []bool{false, false, false, true}, Version: 1, Now: time.UnixMilli(1800000000000)}
	last, e := m.Start(c, json.RawMessage(`{"before":true}`))
	if e != nil {
		t.Fatal(e)
	}
	legacy := &Runtime{Module: rt.Module, Meta: spec, Code: Digest([]byte("previous-bridge"))}
	s.Activate(legacy)
	fallback, e := m.Start(c, json.RawMessage(`{"before":true}`))
	if e != nil {
		t.Fatal(e)
	}
	if _, active, e := s.ApplyInput(c, last, json.RawMessage("{}")); e == nil || e.Error() != "input" || active {
		t.Fatal("rejected input", active, e)
	}
	bad := c
	bad.Actor = 9
	if _, active, e := s.ApplyInput(bad, last, json.RawMessage(`{"type":"step"}`)); e == nil || active {
		t.Fatal("unseated actor")
	}
	var wg sync.WaitGroup
	for i := range 6 {
		wg.Go(func() {
			for turn := range 3 {
				state := last
				if turn == 0 {
					state = fallback
				}
				want := (i+turn)%2 == 0
				raw := json.RawMessage(`{"type":"step"}`)
				if !want {
					raw = json.RawMessage(`{"type":"idle"}`)
				}
				next, active, e := s.ApplyInput(c, state, raw)
				if e != nil || active != want || MatchDigest(next) != MatchDigest(state) || next.Actors[0] != 0 || !bytes.Contains(next.Data, []byte(`"state":{"done":true}`)) || !bytes.Contains(state.Data, []byte(`"state":{"before":true}`)) || c.Automated[1] || raw[0] != '{' {
					t.Errorf("expected %v got %v %s %v", want, active, next.Data, e)
					return
				}
			}
		})
	}
	wg.Wait()
}

func TestStudioRejectsInvalidRealtimeClocks(t *testing.T) {
	for _, mode := range []string{"stalled", "different", "timeout"} {
		t.Run(mode, func(t *testing.T) {
			calls := 0
			m := gameapi.Module{Realtime: true, MinPlayers: 2, MaxPlayers: 2}
			m.Configure = func(int, json.RawMessage) (json.RawMessage, error) { return json.RawMessage("{}"), nil }
			m.Start = func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
				return gameapi.Match{Data: json.RawMessage("1"), Actors: []int{0, 1}, SystemDeadline: c.Now.UnixMilli() + 50}, nil
			}
			m.View = func(gameapi.Match, int) (any, error) { return 1, nil }
			m.Apply = func(_ gameapi.Context, last gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
				if string(a) != "1" {
					return last, os.ErrInvalid
				}
				last.Data = json.RawMessage("2")
				return last, nil
			}
			m.BotAction = func(c gameapi.Context, _ gameapi.Match) (json.RawMessage, error) {
				if c.Automated[c.Actor] {
					return nil, nil
				}
				return json.RawMessage("1"), nil
			}
			m.Reclaim = func(_ gameapi.Context, last gameapi.Match) (gameapi.Match, error) { return last, nil }
			m.OnTimer = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
				calls++
				last.SystemDeadline = c.Now.UnixMilli() + 50
				if mode == "stalled" {
					last.SystemDeadline = c.Now.UnixMilli()
				}
				if mode == "different" {
					last.Data, _ = json.Marshal(calls)
				}
				if calls > 3 && mode != "timeout" {
					last.SystemDeadline = 0
					last.Actors = nil
					last.Result = &gameapi.Result{Ranks: []int{1, 2}, Winners: []int{0}}
				}
				return last, nil
			}
			_, e := Probe(context.Background(), &Runtime{Module: m, Meta: Spec{Source: "realtime", Players: []int{2}}})
			if e == nil || calls == 0 {
				t.Fatal("invalid timer not checked", calls, e)
			}
		})
	}
}
