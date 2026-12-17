package hotlinemiami

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/hotlinemiami/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestPlayerInputActiveControlsAndAim(t *testing.T) {
	m := Module()
	ctx := gameapi.Context{Players: 2, Actor: 0, Now: time.Unix(100000, 0)}
	match, err := m.Start(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if m.IsPlayerInput == nil {
		t.Fatal("aim heartbeats would keep the room alive")
	}
	state, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	p := state.World.Players[ctx.Actor]
	input := inputAction{Type: "input", Epoch: state.Epoch, Input: engine.Input{Life: p.Life, Aim: p.Input.Aim}}
	step := func(want bool) {
		t.Helper()
		input.Seq++
		raw, _ := json.Marshal(input)
		next, err := m.Apply(ctx, match, raw)
		if err != nil {
			t.Fatal(err)
		}
		if m.IsPlayerInput(ctx, match, raw) != want {
			t.Fatal("wrong activity for accepted input", string(raw), want)
		}
		match = next
	}
	step(false)
	input.Aim = (input.Aim + 41) % 1024
	step(true)
	step(false)
	input.MoveY = 1000
	step(true)
	step(true)
	input.MoveY, input.Interact = 0, true
	step(true)
	input.Interact, input.Fire = false, true
	step(true)
}
