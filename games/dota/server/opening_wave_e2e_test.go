package dota

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestOpeningWavePlatform(t *testing.T) {
	module := Module()
	out := filepath.Join("..", "..", "..", ".local", "dota", "validation", "preparation-go")
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	ctx := gameapi.Context{Players: 10, Now: time.UnixMilli(1800000000000), Actor: -1, Automated: make([]bool, 10)}
	for i := 2; i < len(ctx.Automated); i++ {
		ctx.Automated[i] = true
	}
	current, err := module.Start(ctx, json.RawMessage(`{"selection":"ap"}`))
	if err != nil {
		t.Fatal(err)
	}
	const waveAt = 1200
	openingState(t, module, current, waveAt)
	current = advanceOpening(t, module, &ctx, current, waveAt-4)
	for actor := range ctx.Players {
		current = openingAction(t, module, ctx, current, actor, input{Command: "pick", Arg: actor}, true)
	}
	current = advanceOpening(t, module, &ctx, current, waveAt-1)
	prior, heroes := openingState(t, module, current, waveAt)
	if len(heroes) != 10 || prior.Phase != "playing" {
		t.Fatal("incomplete draft", prior.Phase, len(heroes))
	}
	type unit struct {
		ID   int    `json:"id"`
		Kind string `json:"kind"`
		Lane string `json:"lane"`
		Team int    `json:"team"`
		Role string `json:"role"`
		X    int    `json:"x"`
		Y    int    `json:"y"`
	}
	type waveState struct {
		Frame int    `json:"frame"`
		Wave  int    `json:"wave"`
		Units []unit `json:"units"`
	}
	read := func(m gameapi.Match) waveState {
		t.Helper()
		snapshot, err := module.SyncSnapshot(m, 0)
		if err != nil {
			t.Fatal(err)
		}
		var state waveState
		if err = json.Unmarshal(snapshot.(map[string]any)["state"].(json.RawMessage), &state); err != nil {
			t.Fatal(err)
		}
		return state
	}
	before := bytes.Clone(current.Data)
	began := time.Now()
	start := advanceOpening(t, module, &ctx, current, waveAt)
	spawnUs := time.Since(began).Microseconds()
	if !bytes.Equal(current.Data, before) {
		t.Fatal("timer rewrote original room")
	}
	frame := read(start)
	if frame.Wave != 1 || frame.Frame != waveAt {
		t.Fatal("incorrect launch time", frame.Wave, frame.Frame)
	}
	born := map[int]unit{}
	groups := map[string][2]int{}
	for _, u := range frame.Units {
		if u.Kind != "creep" {
			continue
		}
		born[u.ID] = u
		key := []string{"sentinel", "scourge"}[u.Team] + ":" + u.Lane
		pair := groups[key]
		switch u.Role {
		case "melee":
			pair[0]++
		case "ranged":
			pair[1]++
		default:
			t.Fatal("invalid first unit", u)
		}
		groups[key] = pair
	}
	if len(groups) != 6 || len(born) != 24 {
		t.Fatal("incorrect group count", len(born), groups)
	}
	for _, count := range groups {
		if count != [2]int{3, 1} {
			t.Fatal("incorrect composition", groups)
		}
	}
	current = start
	var botUs, timerUs int64
	var ticks []int64
	inputs := 0
	for i := 0; i < 20; i++ {
		began = time.Now()
		for actor, active := range ctx.Automated {
			if !active {
				continue
			}
			ctx.Actor = actor
			action, err := module.BotAction(ctx, current)
			if err != nil {
				t.Fatal(err)
			}
			if action != nil {
				current, err = module.Apply(ctx, current, action)
				if err != nil {
					t.Fatal(err)
				}
				inputs++
			}
		}
		botUs += time.Since(began).Microseconds()
		timer := time.Now()
		ctx.Actor = -1
		ctx.Now = ctx.Now.Add(50 * time.Millisecond)
		current, err = module.OnTimer(ctx, current)
		if err != nil {
			t.Fatal(err)
		}
		timerUs += time.Since(timer).Microseconds()
		ticks = append(ticks, time.Since(began).Microseconds())
	}
	final := read(current)
	if final.Frame != waveAt+20 || final.Wave != 1 {
		t.Fatal("lost a time step")
	}
	moved := 0
	for _, u := range final.Units {
		if row, ok := born[u.ID]; ok && (row.X != u.X || row.Y != u.Y) {
			moved++
		}
	}
	if moved != 24 {
		t.Fatal("first wave did not leave all six gates", moved)
	}
	report := map[string]any{"passed": true, "identity": rulesIdentity, "openingFrame": frame.Frame, "beforeWave": prior.Wave, "afterWave": final.Wave, "groups": groups, "moved": moved, "spawnUs": spawnUs, "botUs": botUs, "timerUs": timerUs, "operationCount": inputs, "tickUs": ticks, "frames": len(ticks), "withinOneSecond": botUs+timerUs <= 1000000}
	deadlineWrite(t, out, "wave.json", report)
	t.Log(report)
}

func TestOpeningQueueEquivalence(t *testing.T) {
	m := Module()
	ctx := gameapi.Context{Players: 2, Now: time.UnixMilli(1800000000000), Automated: []bool{false, false}}
	match, err := m.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	match = advanceOpening(t, m, &ctx, match, 300)
	for actor := 0; actor < 2; actor++ {
		match = openingAction(t, m, ctx, match, actor, input{Command: "pick", Arg: actor}, true)
	}
	match = advanceOpening(t, m, &ctx, match, 303)
	for _, order := range []input{
		{Command: "move", X: -8193}, {Command: "attackMove", Y: 8192}, {Command: "patrol", X: 8192},
		{Command: "learn", Arg: 5}, {Command: "buy", Arg: 99999}, {Command: "sell", Arg: 6},
		{Command: "attack", Target: -1}, {Command: "buyback", Arg: 1}, {Command: "fortify", Arg: 1},
		{Command: "buy", Queue: true},
	} {
		prior, err := decode(match)
		if err != nil {
			t.Fatal(err)
		}
		saved := bytes.Clone(match.Data)
		args := map[string]any{"actor": 0, "sequence": prior.Data.Sequences[0] + 1, "command": order.Command, "x": order.X, "y": order.Y, "arg": order.Arg, "target": order.Target}
		if order.Queue {
			args["queue"] = true
		}
		_, fullErr := executeRules("input", prior.Data.State, args)
		_, compactErr := acceptInput(prior.Data, args)
		if fullErr == nil || compactErr == nil || compactErr.Error() != fullErr.Error() || !bytes.Equal(saved, match.Data) {
			t.Fatal("unexpected admission", order, fullErr, compactErr)
		}
	}
	for index, order := range []input{{Command: "learn"}, {Command: "learn", Arg: 1}, {Command: "move", X: 650, Y: 1600}, {Command: "attackMove", X: 625, Y: 1100}, {Command: "hold"}, {Command: "stop"}, {Command: "attack", Target: 1}, {Command: "patrol", Queue: true, X: -2112, Y: 721}, {Command: "buy", Arg: 1, Target: 20000}, {Command: "sell"}, {Command: "buyback"}, {Command: "fortify"}} {
		ctx.Actor = index % 2
		saved := bytes.Clone(match.Data)
		before, err := decode(match)
		if err != nil {
			t.Fatal(err)
		}
		order.Epoch = before.Epoch
		order.Type = "operation"
		order.Sequence = before.Data.Sequences[ctx.Actor] + 1
		raw, err := json.Marshal(order)
		if err != nil {
			t.Fatal(err)
		}
		args := map[string]any{"command": order.Command, "actor": ctx.Actor, "sequence": order.Sequence, "arg": order.Arg, "x": order.X, "y": order.Y, "target": order.Target}
		if order.Queue {
			args["queue"] = true
		}
		ref, err := executeRules("input", before.Data.State, args)
		if err != nil {
			t.Fatal(err)
		}
		next, err := m.Apply(ctx, match, raw)
		if err != nil {
			t.Fatal(err)
		}
		after, err := decode(next)
		if err != nil {
			t.Fatal(err)
		}
		var actual, expected any
		if json.Unmarshal(after.Data.State, &actual) != nil || json.Unmarshal(ref.State, &expected) != nil || !reflect.DeepEqual(actual, expected) || after.Data.Checksum != ref.Checksum || !reflect.DeepEqual(after.Data.Sequences, ref.Sequences) || !bytes.Equal(saved, match.Data) {
			t.Fatal("input differed", index, order.Command)
		}
		if _, err = m.Apply(ctx, next, raw); err == nil {
			t.Fatal("duplicate queued input", index)
		}
		match = next
	}
	advanced := advanceOpening(t, m, &ctx, match, 305)
	state, err := decode(advanced)
	if err != nil || state.Data.Frame != 305 || state.Data.Checksum == "" {
		t.Fatal("cannot advance compact inputs", err)
	}
}
