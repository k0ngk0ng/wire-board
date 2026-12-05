package engine_test

import (
	"context"
	"os"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalOwnedStructureSaleE2E(t *testing.T) {
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_WORLD_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	view, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	mcv := view.Objects[0]
	for _, action := range []engine.WorldAction{{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}, {Kind: "command", X: mcv.CenterX, Y: mcv.CenterY}} {
		if err := world.Action(ctx, 0, action); err != nil {
			t.Fatal(err)
		}
	}
	for frame := 0; frame < 300; frame++ {
		if frame%90 == 0 {
			current, err := world.ControlView(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, object := range current.Objects {
				if object.Name == "MCV" {
					if err := world.Action(ctx, 0, engine.WorldAction{Kind: "command", X: object.CenterX, Y: object.CenterY}); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	var factory engine.WorldObject
	for _, object := range view.Objects {
		if object.Name == "FACT" {
			factory = object
		}
	}
	if factory.Name == "" {
		t.Fatal("original MCV was not deployed")
	}
	for _, kind := range []string{"sell", "repair"} {
		if err := world.Action(ctx, 1, engine.WorldAction{Kind: kind, ObjectType: factory.Type, ID: factory.ID}); err == nil {
			t.Fatalf("foreign %s accepted", kind)
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "sell", ObjectType: factory.Type, ID: factory.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 150; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.ControlView(ctx, 0)
	if err != nil || view.Credits <= 10000 {
		t.Fatalf("original sale did not refund credits: %d %v", view.Credits, err)
	}
	for _, object := range view.Objects {
		if object.Name == "FACT" {
			t.Fatal("sold factory remains active")
		}
	}
}

func TestBotPrioritizesHarvestAndRecoversEconomy(t *testing.T) {
	view := engine.WorldView{Frame: 3000, Credits: 2000, Power: 300, Demand: 100, Objects: []engine.WorldObject{{Name: "FACT", Owner: 12}, {Name: "PROC", Owner: 12}, {Name: "WEAP", Owner: 12}}, Buildables: []engine.WorldBuildable{{Name: "HARV", Type: 13, BuildableType: 1, ID: 7, Cost: 1400}, {Name: "2TNK", Type: 13, BuildableType: 1, ID: 1, Cost: 800}}}
	state := engine.BotState{}
	action, ok := engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "build" || action.ID != 7 {
		t.Fatalf("bot did not replace its harvester before tanks: %+v", action)
	}
	view.Frame += 4
	view.Credits = 100
	view.Objects = append(view.Objects, engine.WorldObject{ID: 8, Type: 4, Name: "DOME", Owner: 12})
	action, ok = engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "sell" || action.ID != 8 {
		t.Fatalf("bot failed to recover mining funds with an owned optional building: %+v", action)
	}
}

func TestBotExploresUnmappedCellsAndUsesLegalLastStand(t *testing.T) {
	fog := []byte("1111111111111111111111112111111111111111111111111")
	fog[25] = '0'
	view := engine.WorldView{Frame: 6000, Map: engine.WorldMap{Width: 7, Height: 7}, Fog: string(fog), Objects: []engine.WorldObject{{ID: 9, Type: 1, Name: "E1", Owner: 12, CellX: 2, CellY: 2, CenterX: 60, CenterY: 60}, {Name: "HARV", Owner: 12}}}
	state := engine.BotState{}
	action, ok := engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "select" {
		t.Fatal("bot did not select scout", action)
	}
	view.Frame += 4
	view.Objects[0].Selected = true
	action, ok = engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "command" || action.X != 108 || action.Y != 84 {
		t.Fatal("bot revisits mapped fog instead of exploring unmapped terrain", action)
	}
	view = engine.WorldView{Frame: 18000, Credits: 275, Power: 200, Demand: 30, Objects: []engine.WorldObject{{ID: 1, Type: 4, Name: "FACT", Owner: 12}, {ID: 2, Type: 4, Name: "APWR", Owner: 12}, {ID: 3, Type: 4, Name: "PROC", Owner: 12}}}
	state = engine.BotState{}
	action, ok = engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "sell" || action.ID != 3 {
		t.Fatal("bot cannot use original sale when mining and vehicle production are lost", action)
	}
}

func TestBotBanksForTanksAndSelectsAnAssaultGroup(t *testing.T) {
	view := engine.WorldView{Frame: 7000, Credits: 700, Power: 100, Demand: 80, Map: engine.WorldMap{Width: 7, Height: 7}, Fog: "2222222222222222222222222222222222222222222222222", Objects: []engine.WorldObject{{Name: "FACT", Type: 4, Owner: 12}, {Name: "PROC", Type: 4, Owner: 12}, {Name: "WEAP", Type: 4, Owner: 12}, {Name: "TENT", Type: 4, Owner: 12}, {Name: "HARV", Type: 2, Owner: 12}, {Name: "HARV", Type: 2, Owner: 12}}, Buildables: []engine.WorldBuildable{{Name: "2TNK", Type: 13, ID: 1, BuildableType: 2, Cost: 800}, {Name: "E3", Type: 12, ID: 3, BuildableType: 1, Cost: 300}}}
	for index := 0; index < 6; index++ {
		view.Objects = append(view.Objects, engine.WorldObject{Name: "E3", ID: index, Type: 1, Owner: 12})
	}
	state := engine.BotState{}
	action, _ := engine.BotDecision(view, 0, &state)
	if action.Kind == "build" && action.ID == 3 {
		t.Fatal("infantry production consumes the tank reserve")
	}
	for index := 0; index < 4; index++ {
		view.Objects = append(view.Objects, engine.WorldObject{Name: "2TNK", ID: index + 10, Type: 2, Owner: 12})
	}
	state = engine.BotState{}
	action, ok := engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "select" {
		t.Fatal("assault group did not begin selection", action)
	}
	view.Frame += 4
	action, ok = engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "selectAdd" {
		t.Fatal("assault group did not retain its other units", action)
	}
}

func TestBotRaidTargetsVisibleHarvester(t *testing.T) {
	view := engine.WorldView{Frame: 18000, Map: engine.WorldMap{Width: 128, Height: 66}, Objects: []engine.WorldObject{{ID: 1, Type: 2, Name: "2TNK", Owner: 12, CenterX: 100, CenterY: 100}, {ID: 2, Type: 2, Name: "HARV", Owner: 13, Strength: 600, CenterX: 500, CenterY: 500}}}
	state := engine.BotState{Raiding: true, LastGroup: 17999}
	action, ok := engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "select" {
		t.Fatal("raid did not select a unit", action)
	}
	view.Frame += 4
	view.Objects[0].Selected = true
	action, ok = engine.BotDecision(view, 0, &state)
	if !ok || action.Kind != "command" || action.X != 500 || action.Y != 500 {
		t.Fatal("raid ignores a visible remaining enemy", action)
	}
}

func TestBotPatrolKeepsDistantSearchOrders(t *testing.T) {
	view := engine.WorldView{Frame: 50000, Map: engine.WorldMap{Y: 31, Width: 128, Height: 66}, Starts: make([][2]int, 8), Objects: []engine.WorldObject{{ID: 3, Type: 2, Name: "3TNK", Owner: 17, Strength: 400, CenterX: 1500, CenterY: 1400}}}
	state := engine.BotState{Raiding: true, TargetIndex: 16}
	action, ok := engine.BotDecision(view, 5, &state)
	if !ok || action.Kind != "select" {
		t.Fatal("search did not select a unit", action)
	}
	view.Frame += 4
	view.Objects[0].Selected = true
	action, ok = engine.BotDecision(view, 5, &state)
	if !ok || action.Kind != "command" || action.X != 60 || action.Y != 804 {
		t.Fatal("patrol does not cover map corners", action)
	}
	view.Frame += 4
	if action, ok := engine.BotDecision(view, 5, &state); ok {
		t.Fatal("distant patrol order was replaced before the unit could arrive", action)
	}
}
