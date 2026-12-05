package engine_test

import (
	"archive/zip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func completeTestBuilding(t *testing.T, ctx context.Context, world *engine.World, seat int, name string) {
	t.Helper()
	started := false
	for frame := 0; frame < 6000; frame++ {
		view, err := world.ControlView(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range view.Buildables {
			if item.Name != name {
				continue
			}
			if !started && item.Cost <= view.Credits {
				if err := world.Action(ctx, seat, engine.WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
					t.Fatal(name, err)
				}
				started = true
			}
			if started && item.Completed {
				if len(view.Placement) == 0 {
					if err := world.Action(ctx, seat, engine.WorldAction{Kind: "placement", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
						t.Fatal(name, err)
					}
				} else if x, y, ok := engine.FindPlacement(view, item); ok {
					if err := world.Action(ctx, seat, engine.WorldAction{Kind: "place", ObjectType: item.BuildableType, ID: item.ID, X: x, Y: y}); err != nil {
						t.Fatal(name, err)
					}
					if err := world.Advance(ctx); err != nil {
						t.Fatal(err)
					}
					return
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err := world.ControlView(ctx, seat)
	t.Fatal("technology chain stalled", name, err, view)
}

func TestOriginalChronosphereTwoStageE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	resources, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_WORLD_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer resources.Close()
	world, err := engine.NewWorld(ctx, program, &resources.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 2, 95); err != nil {
		t.Fatal(err)
	}
	view, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range view.Objects {
		if object.Owner == 12 && object.Name == "MCV" {
			if err := world.Action(ctx, 0, engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{object.Type, object.ID}}, X: object.CenterX, Y: object.CenterY}); err != nil {
				t.Fatal(err)
			}
		}
	}
	for frame := 0; frame < 60; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	sequence := []string{"POWR", "PROC", "TENT", "WEAP", "APWR", "DOME", "ATEK", "APWR", "APWR", "PDOX"}
	for _, name := range sequence {
		completeTestBuilding(t, ctx, world, 0, name)
	}
	var tank engine.WorldObject
	tankStarted := false
	var weapon engine.WorldBuildable
	for frame := 0; frame < 18000; frame++ {
		view, err = world.ControlView(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, object := range view.Objects {
			if object.Owner == 12 && object.Name == "2TNK" {
				tank = object
			}
		}
		for _, item := range view.Buildables {
			if item.Name == "2TNK" && !tankStarted && item.Cost <= view.Credits {
				if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
					t.Fatal(err)
				}
				tankStarted = true
			}
			if item.Type == 11 && item.ID == 2 && item.Completed {
				weapon = item
			}
		}
		if tank.Name != "" && weapon.Completed {
			break
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if tank.Name == "" || !weapon.Completed {
		t.Fatal("chronosphere did not charge through original production", tank.Name, weapon, view.Credits, view.Power, view.Demand, view.Buildables)
	}
	source := engine.WorldAction{Kind: "special", ObjectType: weapon.BuildableType, ID: 2, X: tank.CenterX, Y: tank.CenterY}
	if err := world.Action(ctx, 0, source); err != nil {
		t.Fatal(err)
	}
	if err := world.Advance(ctx); err != nil {
		t.Fatal(err)
	}
	view, err = world.ControlView(ctx, 0)
	if err != nil || !view.ChronoTarget {
		t.Fatal("chronosphere source did not open destination stage", err)
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "dismiss"}); err != nil {
		t.Fatal(err)
	}
	view, err = world.ControlView(ctx, 0)
	if err != nil || view.ChronoTarget {
		t.Fatal("cancel left a stale chronosphere destination", err)
	}
	if err := world.Action(ctx, 0, source); err != nil {
		t.Fatal(err)
	}
	if err := world.Advance(ctx); err != nil {
		t.Fatal(err)
	}
	destinationX := max((view.Map.X+3)*24, tank.CenterX-240)
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "special", ObjectType: weapon.BuildableType, ID: 8, X: destinationX, Y: tank.CenterY}); err != nil {
		t.Fatal(err)
	}
	if err := world.Advance(ctx); err != nil {
		t.Fatal(err)
	}
	final, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	moved := false
	for _, object := range final.Objects {
		if object.Owner == 12 && object.Type == tank.Type && object.ID == tank.ID {
			dx, dy := object.CenterX-tank.CenterX, object.CenterY-tank.CenterY
			moved = dx*dx+dy*dy >= 14400
		}
	}
	if !moved || final.ChronoTarget {
		t.Fatal("original two-stage teleport did not complete", tank, final.Objects)
	}
	root := filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT"))
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "technology": sequence, "frame": final.Frame, "sourceSelection": true, "cancelRearmed": true, "originalTeleport": true}, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "chronosphere.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
