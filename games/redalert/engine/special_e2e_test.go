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

func TestOriginalNuclearProductionAndLaunchE2E(t *testing.T) {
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
	initial, err := world.BrowserCheckpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	nativeFrame := 0
	type operation struct {
		Frame  int                `json:"frame"`
		Actor  int                `json:"actor"`
		Action engine.WorldAction `json:"action"`
	}
	operations := []operation{}
	act := func(seat int, action engine.WorldAction) error {
		if err := world.Action(ctx, seat, action); err != nil {
			return err
		}
		operations = append(operations, operation{nativeFrame + 1, seat, action})
		return nil
	}
	advance := func() error {
		if err := world.Advance(ctx); err != nil {
			return err
		}
		nativeFrame++
		return nil
	}

	view, err := world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range view.Objects {
		if object.Name == "MCV" && object.Owner == 13 {
			if err := act(1, engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{object.Type, object.ID}}, X: object.CenterX, Y: object.CenterY}); err != nil {
				t.Fatal(err)
			}
		}
	}
	for frame := 0; frame < 60; frame++ {
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	sequence := []string{"POWR", "PROC", "BARR", "WEAP", "APWR", "DOME", "STEK", "APWR", "MSLO"}
	for _, name := range sequence {
		started, placed := false, false
		for frame := 0; frame < 6000; frame++ {
			view, err = world.ControlView(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			var product *engine.WorldBuildable
			for index := range view.Buildables {
				if view.Buildables[index].Name == name {
					product = &view.Buildables[index]
					break
				}
			}
			if product != nil {
				if !started && product.Cost <= view.Credits {
					if err := act(1, engine.WorldAction{Kind: "build", ObjectType: product.BuildableType, ID: product.ID}); err != nil {
						t.Fatal(name, err)
					}
					started = true
				}
				if started && product.Completed {
					if len(view.Placement) == 0 {
						if err := act(1, engine.WorldAction{Kind: "placement", ObjectType: product.BuildableType, ID: product.ID}); err != nil {
							t.Fatal(name, err)
						}
					} else if x, y, ok := engine.FindPlacement(view, *product); ok {
						if err := act(1, engine.WorldAction{Kind: "place", ObjectType: product.BuildableType, ID: product.ID, X: x, Y: y}); err != nil {
							t.Fatal(name, err)
						}
						placed = true
					}
				}
			}
			if err := advance(); err != nil {
				t.Fatal(err)
			}
			if placed {
				break
			}
		}
		if !placed {
			t.Fatalf("original technology chain stalled at %s credits=%d buildables=%+v", name, view.Credits, view.Buildables)
		}
	}
	var tank engine.WorldObject
	startedTank := false
	for frame := 0; frame < 3000; frame++ {
		view, err = world.ControlView(ctx, 1)
		if err != nil {
			t.Fatal(err)
		}
		for _, object := range view.Objects {
			if object.Owner == 13 && object.Name == "3TNK" {
				tank = object
			}
		}
		if tank.Name != "" {
			break
		}
		if !startedTank {
			for _, item := range view.Buildables {
				if item.Name == "3TNK" && item.Cost <= view.Credits {
					if err := act(1, engine.WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
						t.Fatal(err)
					}
					startedTank = true
					break
				}
			}
		}
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	if tank.Name == "" {
		t.Fatal("original tank production failed")
	}
	var friendly, untouched engine.WorldObject
	view, err = world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range view.Objects {
		if object.Owner == 13 && object.Name == "POWR" {
			friendly = object
		}
		if object.Owner == 13 && object.Name == "APWR" {
			untouched = object
		}
	}
	if friendly.Name == "" || untouched.Name == "" {
		t.Fatal("no owned force-attack target")
	}
	if err := act(1, engine.WorldAction{Kind: "forceAttack", Units: []engine.UnitRef{{tank.Type, tank.ID}}, X: friendly.CenterX, Y: friendly.CenterY}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 1200; frame++ {
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	friendlyHealth := 0
	for _, object := range view.Objects {
		if object.Owner == 13 && object.Name == "POWR" && object.ID == friendly.ID {
			friendlyHealth = object.Strength
		}
		if object.Owner == 13 && object.Name == "APWR" && object.ID == untouched.ID {
			untouched = object
		}
	}
	if friendlyHealth >= friendly.Strength {
		t.Fatal("forced attack did not damage owned structure")
	}
	if err := act(1, engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{tank.Type, tank.ID}}, X: untouched.CenterX, Y: untouched.CenterY}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 240; frame++ {
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range view.Objects {
		if object.Owner == 13 && object.Name == "APWR" && object.ID == untouched.ID && object.Strength != untouched.Strength {
			t.Fatal("force-attack modifier leaked into normal command")
		}
	}
	target, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	var enemy engine.WorldObject
	for _, object := range target.Objects {
		if object.Owner == 12 && object.Name == "MCV" {
			enemy = object
		}
	}
	if enemy.Name == "" {
		t.Fatal("no legitimate enemy target")
	}
	launched := false
	var weapon engine.WorldBuildable
	for frame := 0; frame < 18000; frame++ {
		view, err = world.ControlView(ctx, 1)
		if err != nil {
			t.Fatal(err)
		}
		for _, item := range view.Buildables {
			if item.Type == 11 && item.ID == 1 {
				weapon = item
				if item.Completed {
					if err := act(1, engine.WorldAction{Kind: "special", ObjectType: item.BuildableType, ID: item.ID, X: enemy.CenterX, Y: enemy.CenterY}); err != nil {
						t.Fatal(err)
					}
					launched = true
					break
				}
			}
		}
		if launched {
			break
		}
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	if !launched {
		t.Fatalf("original nuclear charge never completed: %+v power=%d demand=%d", weapon, view.Power, view.Demand)
	}
	for frame := 0; frame < 1200; frame++ {
		if err := advance(); err != nil {
			t.Fatal(err)
		}
	}
	overview, err := world.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	damaged, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	remaining := 0
	for _, object := range damaged.Objects {
		if object.Owner == 12 && object.Type == enemy.Type && object.ID == enemy.ID {
			remaining = object.Strength
		}
	}
	if remaining >= enemy.Strength {
		t.Fatal("original nuclear blast did not damage the target", enemy.Strength, remaining, overview)
	}
	if act(1, engine.WorldAction{Kind: "special", ObjectType: weapon.BuildableType, ID: weapon.ID, X: enemy.CenterX, Y: enemy.CenterY}) == nil {
		t.Fatal("uncharged repeated launch accepted")
	}
	root := filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT"))
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "technology": sequence, "weapon": weapon.Name, "frame": overview.Frame, "targetDefeated": overview.Players[0].Defeated, "targetDamage": enemy.Strength - remaining, "actualOriginalBlast": true, "forceAttackDamage": friendly.Strength - friendlyHealth, "modifierReset": true}, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "nuclear-launch.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "nuclear-initial.bin"), initial, 0644); err != nil {
		t.Fatal(err)
	}
	crc, err := world.CRC(ctx)
	if err != nil {
		t.Fatal(err)
	}
	final, err := world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	replay, _ := json.Marshal(map[string]any{"frames": nativeFrame, "operations": operations, "crc": crc, "final": final})
	if err := os.WriteFile(filepath.Join(root, "nuclear-replay.json"), append(replay, '\n'), 0644); err != nil {
		t.Fatal(err)
	}

}
