package dota

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestPlatformRuleLifecycle(t *testing.T) {
	module, err := NewModule()
	if err != nil {
		t.Fatal(err)
	}
	if err = module.Validate(); err != nil {
		t.Fatal(err)
	}
	now := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Players: 2, Actor: 0, Now: now, Version: 1, RequestedVersion: 1, Automated: []bool{false, true}}
	match, err := module.Start(ctx, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	relay := match
	if match.SystemDeadline != 0 || len(match.Data) > 2048 {
		t.Fatal("new room should start without a simulation clock", match.SystemDeadline, len(match.Data))
	}
	idle := ctx
	idle.Now = now.Add(20 * time.Second)
	idle.Actor = -1
	unchanged, err := module.OnTimer(idle, relay)
	if err != nil || string(unchanged.Data) != string(relay.Data) || unchanged.SystemDeadline != 0 {
		t.Fatal("idle relay advanced the match", err)
	}
	idle.Actor = 1
	if action, e := module.BotAction(idle, relay); e != nil || len(action) > 0 {
		t.Fatal("relay attempted to play a computer seat", e)
	}
	legacy, err := Module().Start(ctx, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	match, err = module.Restore(ctx, deadlineJSON(t, legacy))
	if err != nil || match.SystemDeadline != now.UnixMilli()+50 {
		t.Fatal("lost the persisted simulation clock", err)
	}
	view, err := module.SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	var start map[string]any
	if err = json.Unmarshal(raw, &start); err != nil {
		t.Fatal(err)
	}
	epoch := start["epoch"].(string)
	input := func(actor int, command string, seq int, arg int) {
		t.Helper()
		ctx.Actor = actor
		action, _ := json.Marshal(map[string]any{"type": "operation", "epoch": epoch, "sequence": seq, "command": command, "arg": arg})
		next, e := module.Apply(ctx, match, action)
		if e != nil {
			t.Fatal(e)
		}
		match = next
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	now = ctx.Now
	input(0, "pick", 1, 0)
	for i := 0; i < 100; i++ {
		ctx.Now = now.Add(time.Duration(i+1) * 50 * time.Millisecond)
		ctx.Actor = -1
		if action, e := module.BotAction(gameapi.Context{Actor: 1, Players: 2, Now: ctx.Now, Automated: ctx.Automated}, match); e != nil {
			t.Fatal(e)
		} else if len(action) > 0 {
			ctx.Actor = 1
			match, e = module.Apply(ctx, match, action)
			if e != nil {
				t.Fatal(e)
			}
		}
		ctx.Actor = -1
		match, err = module.OnTimer(ctx, match)
		if err != nil {
			t.Fatal(err)
		}
	}
	snapshot, err := module.SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	payload, _ := json.Marshal(snapshot)
	if len(payload) > 150000 {
		t.Fatal("oversized initialization")
	}
	final, err := decode(match)
	if err != nil || final.Data.Frame != tavernUnlockFrame+100 || len(final.Data.Players) != 2 || final.Data.Sequences[0] != 1 || final.Data.Sequences[1] == 0 {
		t.Fatal("restored rules lost hero selection or bot input", final.Data.Frame, final.Data.Sequences, err)
	}
	result := map[string]any{"passed": true, "initialRelayBytes": len(relay.Data), "checkpointBytes": len(payload), "snapshot": snapshot}
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform")
	if err = os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	b, _ := json.MarshalIndent(result, "", "  ")
	if err = os.WriteFile(filepath.Join(output, "rules.json"), b, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestBotActsBetweenClockMultiples(t *testing.T) {
	module := Module()
	now := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Players: 2, Actor: 0, Now: now, Automated: []bool{false, true}}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	initial, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	now = ctx.Now
	for actor := 0; actor < 2; actor++ {
		ctx.Actor = actor
		raw, _ := json.Marshal(input{Type: "operation", Epoch: initial.Epoch, Command: "pick", Sequence: 1, Arg: actor})
		match, err = module.Apply(ctx, match, raw)
		if err != nil {
			t.Fatal(err)
		}
	}
	ctx.Actor = -1
	ctx.Now = now.Add(150 * time.Millisecond)
	match, err = module.OnTimer(ctx, match)
	if err != nil {
		t.Fatal(err)
	}
	ctx.Actor = 1
	action, err := module.BotAction(ctx, match)
	if err != nil || len(action) == 0 {
		t.Fatal("bot depends on polling at an exact frame multiple", string(action), err)
	}
	var operation input
	if json.Unmarshal(action, &operation) != nil || operation.Command != "learn" {
		t.Fatal("expected legal skill learning", string(action))
	}
}

func TestBotKeepsHumanHeroChoiceOpen(t *testing.T) {
	module := Module()
	ctx := gameapi.Context{Players: 2, Actor: 1, Now: time.UnixMilli(1800000000000), Automated: []bool{false, true}}
	match, err := module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	action, err := module.BotAction(ctx, match)
	if err != nil || len(action) > 0 {
		t.Fatal("computer picked before the human chose", string(action), err)
	}
	ctx.Automated = []bool{true, true}
	ctx.Actor = 0
	match, err = module.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	match = advanceOpening(t, module, &ctx, match, tavernUnlockFrame)
	action, err = module.BotAction(ctx, match)
	if err != nil || len(action) == 0 {
		t.Fatal("all-computer selection deadlocked", string(action), err)
	}
}
