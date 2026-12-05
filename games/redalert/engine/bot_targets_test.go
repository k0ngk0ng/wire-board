package engine_test

import (
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestBotScoutingUsesVisibleAlliedBases(t *testing.T) {
	for _, test := range []struct {
		name   string
		allies uint32
		index  int
		known  []engine.WorldObject
		want   int
	}{
		{name: "free for all", allies: 1 << 12, index: 0, want: 200},
		{name: "unknown ally has no assigned candidate", allies: 1<<12 | 1<<13, index: 0, want: 200},
		{name: "visible ally before enemy", allies: 1<<12 | 1<<13, index: 0, known: []engine.WorldObject{{ID: 2, Type: 4, Owner: 13, Name: "FACT", CenterX: 200, CenterY: 200, Strength: 1000}}, want: 300},
		{name: "known allied bases after wrap", allies: 1<<12 | 1<<13 | 1<<14, index: 4, known: []engine.WorldObject{{ID: 2, Type: 4, Owner: 13, Name: "FACT", CenterX: 200, CenterY: 200, Strength: 1000}, {ID: 3, Type: 4, Owner: 14, Name: "FACT", CenterX: 300, CenterY: 300, Strength: 1000}}, want: 400},
	} {
		t.Run(test.name, func(t *testing.T) {
			objects := []engine.WorldObject{{ID: 1, Type: 2, Owner: 12, Name: "2TNK", CenterX: 80, CenterY: 80, Strength: 400, MaxStrength: 400, Selectable: true}, {ID: 1, Type: 4, Owner: 12, Name: "FACT", CenterX: 100, CenterY: 100, Strength: 1000}}
			objects = append(objects, test.known...)
			view := engine.WorldView{Frame: 15016, Allies: test.allies, Map: engine.WorldMap{Width: 20, Height: 20}, Fog: strings.Repeat("2", 400), Starts: [][2]int{{100, 100}, {200, 200}, {300, 300}, {400, 400}}, Objects: objects}
			state := engine.BotState{Raiding: true, LastGroup: view.Frame, TargetIndex: test.index}
			action, ok := engine.BotDecision(view, 0, &state)
			if !ok || action.Kind != "select" || state.TargetX != test.want || state.TargetY != test.want {
				t.Fatalf("scouting ignored visible information: action=%+v state=%+v", action, state)
			}
		})
	}
}

func TestBotOrdersAllowOriginalWeaponCycle(t *testing.T) {
	view := engine.WorldView{Frame: 15016, Allies: 1 << 12, Map: engine.WorldMap{Width: 20, Height: 20}, Fog: strings.Repeat("2", 400), Starts: [][2]int{{100, 100}, {400, 400}}, Objects: []engine.WorldObject{{ID: 1, Type: 2, Owner: 12, Name: "1TNK", CenterX: 200, CenterY: 200, Strength: 300}, {ID: 2, Type: 1, Owner: 13, Name: "E1", CenterX: 250, CenterY: 250, Strength: 50}}}
	state := engine.BotState{Raiding: true, LastGroup: view.Frame}
	first, ok := engine.BotDecision(view, 0, &state)
	if !ok || first.Kind != "select" {
		t.Fatal("initial attack selection missing", first)
	}
	view.Frame += 4
	view.Objects[0].Selected = true
	attack, ok := engine.BotDecision(view, 0, &state)
	if !ok || attack.Kind != "command" {
		t.Fatal("original attack command missing", attack)
	}
	view.Frame += 4
	if repeated, ok := engine.BotDecision(view, 0, &state); ok {
		t.Fatal("bot interrupts original weapon cycle", repeated)
	}
	view.Frame += 60
	if renewed, ok := engine.BotDecision(view, 0, &state); !ok || renewed.Kind != "select" {
		t.Fatal("bot cannot renew expired order", renewed)
	}
}
