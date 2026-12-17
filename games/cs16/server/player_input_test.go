package cs16

import (
	"encoding/json"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/cs16/engine"
)

func TestPlayerInputActiveControlsAndAim(t *testing.T) {
	m := Module()
	ctx, match := cursorFixture(t)
	if m.IsPlayerInput == nil {
		t.Fatal("view heartbeats would keep the room alive")
	}
	state, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	p := state.World.Players[ctx.Actor]
	input := inputAction{Type: "input", Epoch: state.Epoch, Input: engine.Input{Life: p.Life, Yaw: p.Input.Yaw, Pitch: p.Input.Pitch}}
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
	input.Yaw = (input.Yaw + 21) % 65536
	step(true)
	step(false)
	input.Pitch++
	step(true)
	input.MoveX = 1000
	step(true)
	step(true)
	input.MoveX, input.Fire = 0, true
	step(true)
	input.Fire, input.Cancel = false, true
	step(false)
	buy, _ := json.Marshal(buyAction{Type: "buy", Epoch: state.Epoch, Life: p.Life, Round: state.World.Round, Item: "vest"})
	if !m.IsPlayerInput(ctx, match, buy) {
		t.Fatal("manual purchase did not count")
	}
}
