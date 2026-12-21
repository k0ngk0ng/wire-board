package racing_test

import (
	"bytes"
	"encoding/json"
	"testing"
	"time"

	game "github.com/k0ngk0ng/wire-board/games/racing/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRacePaintSelectionAndRestore(t *testing.T) {
	mod := game.Module()
	options, err := mod.Configure(4, raw(map[string]any{"vehicles": []string{"p911", "model3", "model3", "tesla"}}))
	if err != nil {
		t.Fatal(err)
	}
	ctx := gameapi.PreparationContext{Capacity: 4, Host: true, Actor: 0, Bots: []bool{false, false, true, false}}
	pick := func(actor int, action map[string]any, allowed bool) {
		t.Helper()
		c := ctx
		c.Actor = actor
		c.Host = actor == 0
		next, e := mod.Prepare(c, options, raw(action))
		if (e == nil) != allowed {
			t.Fatalf("actor %d action %v error %v", actor, action, e)
		}
		if allowed {
			options = next
		}
	}
	for _, p := range []string{"white", "black", "silver", "red", "blue", "yellow", "orange", "green", "purple", "seat", "white"} {
		pick(1, map[string]any{"type": "paint", "paint": p}, true)
	}
	pick(0, map[string]any{"type": "paint", "paint": "black", "botSeat": 2}, true)
	pick(3, map[string]any{"type": "paint", "paint": "white"}, true)
	pick(3, map[string]any{"type": "vehicle", "vehicle": "ae86"}, true)
	for _, target := range []int{-1, 0, 1, 3, 4} {
		pick(0, map[string]any{"type": "paint", "paint": "red", "botSeat": target}, false)
	}
	pick(1, map[string]any{"type": "paint", "paint": "red", "botSeat": 2}, false)
	pick(-1, map[string]any{"type": "paint", "paint": "blue"}, false)
	for _, action := range []map[string]any{
		{"type": "paint", "paint": "#ff00aa"}, {"type": "paint", "paint": ""}, {"type": "paint", "paint": "red", "seat": 1},
		{"type": "paint", "paint": "green", "vehicle": "fm50"}, {"type": "vehicle", "vehicle": "p911", "paint": "white"},
	} {
		pick(0, action, false)
	}
	for _, paints := range [][]string{{"bogus"}, make([]string, 9)} {
		if _, e := mod.Configure(4, raw(map[string]any{"paints": paints})); e == nil {
			t.Fatal("invalid colors accepted")
		}
	}
	if mod.ReconcileSeats == nil {
		t.Fatal("missing paint remap")
	}
	reconciled, err := mod.ReconcileSeats(gameapi.SeatChange{Capacity: 4, Previous: []int{0, 2, 3, -1}, Bots: []bool{false, true, false, false}}, options, raw(map[string]any{"track": "coastal", "paints": []string{"red", "red", "red", "red"}}))
	if err != nil {
		t.Fatal(err)
	}
	var changed game.Options
	if err = json.Unmarshal(reconciled, &changed); err != nil || changed.Track != "coastal" || changed.Vehicles[2] != "ae86" || changed.Paints[1] != "black" || changed.Paints[2] != "white" || changed.Paints[3] != "seat" {
		t.Fatal("seat change", err, changed)
	}
	state := gameapi.Context{Players: 4, Now: time.Unix(100000, 0)}
	match, err := mod.Start(state, options)
	if err != nil {
		t.Fatal(err)
	}
	initial := bytes.Clone(match.Data)
	match, err = mod.Restore(state, match)
	if err != nil || !bytes.Equal(match.Data, initial) {
		t.Fatal("unstable paint restore", err)
	}
	v := view(t, mod, match, -1)
	if !bytes.Equal(raw(v.Options.Paints), raw([]string{"seat", "white", "black", "white"})) || v.Cars[3].Vehicle != "ae86" {
		t.Fatal("grid paint", v.Options)
	}
	classicTrace(t, map[string]any{"passed": true, "prepared": v.Options, "moved": changed})
}
