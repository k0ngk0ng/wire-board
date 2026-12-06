package engine_test

import (
	"archive/zip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func deployFirstMCV(t *testing.T, ctx context.Context, world *engine.World) {
	t.Helper()
	view, err := world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	var mcv engine.WorldObject
	for _, object := range view.Objects {
		if object.Owner == 12 && object.Name == "MCV" {
			mcv = object
		}
	}
	if mcv.Name == "" {
		t.Fatal("missing initial MCV")
	}
	for _, action := range []engine.WorldAction{{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}, {Kind: "command", X: mcv.CenterX, Y: mcv.CenterY}} {
		if err := world.Action(ctx, 0, action); err != nil {
			t.Fatal(err)
		}
	}
	for frame := 0; frame < 180; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range view.Objects {
		if object.Owner == 12 && object.Name == "FACT" {
			return
		}
	}
	t.Fatal("MCV did not deploy into FACT")
}

func findBuildable(t *testing.T, view engine.WorldView, name string) engine.WorldBuildable {
	t.Helper()
	for _, item := range view.Buildables {
		if item.Name == name {
			return item
		}
	}
	t.Fatalf("missing buildable %s", name)
	return engine.WorldBuildable{}
}

func TestOriginalProductionHoldResumeAndCancelE2E(t *testing.T) {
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
	if err := world.Start(ctx, 2, 95); err != nil {
		t.Fatal(err)
	}
	deployFirstMCV(t, ctx, world)

	view, err := world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	power := findBuildable(t, view, "POWR")
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 20; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "hold", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 10; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	heldPower := findBuildable(t, view, "POWR")
	if !heldPower.Hold || heldPower.Constructing || !heldPower.Busy {
		t.Fatalf("building did not enter hold state: %+v", heldPower)
	}
	heldProgress := heldPower.Progress
	for frame := 0; frame < 30; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	stillHeld := findBuildable(t, view, "POWR")
	if !stillHeld.Hold || stillHeld.Progress != heldProgress {
		t.Fatalf("held building progressed while paused: before=%d after=%+v", heldProgress, stillHeld)
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
		t.Fatal(err)
	}
	completed := false
	for frame := 0; frame < 2000; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%15 != 14 {
			continue
		}
		view, err = world.View(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		current := findBuildable(t, view, "POWR")
		if current.Completed {
			completed = true
			break
		}
	}
	if !completed {
		t.Fatal("resumed building did not complete")
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "placement", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
		t.Fatal(err)
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	px, py, ok := engine.FindPlacement(view, findBuildable(t, view, "POWR"))
	if !ok {
		t.Fatal("no legal placement for POWR")
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: power.BuildableType, ID: power.ID, X: px, Y: py}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 90; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}

	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	barracks := findBuildable(t, view, "TENT")
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: barracks.BuildableType, ID: barracks.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 2000; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%15 == 14 {
			view, err = world.View(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			if findBuildable(t, view, "TENT").Completed {
				break
			}
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "placement", ObjectType: barracks.BuildableType, ID: barracks.ID}); err != nil {
		t.Fatal(err)
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	bx, by, ok := engine.FindPlacement(view, findBuildable(t, view, "TENT"))
	if !ok {
		t.Fatal("no legal placement for TENT")
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: barracks.BuildableType, ID: barracks.ID, X: bx, Y: by}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 120; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}

	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	creditsBefore := view.Credits
	rifle := findBuildable(t, view, "E1")
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 15; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "hold", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 10; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	heldUnit := findBuildable(t, view, "E1")
	if !heldUnit.Hold || heldUnit.Constructing || !heldUnit.Busy {
		t.Fatalf("infantry did not enter hold state: %+v", heldUnit)
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "cancel", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 30; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	view, err = world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	canceled := findBuildable(t, view, "E1")
	if canceled.Hold || canceled.Constructing || canceled.Busy {
		t.Fatalf("held infantry did not cancel cleanly: %+v", canceled)
	}
	if view.Credits != creditsBefore {
		t.Fatalf("canceled held infantry did not refund credits: before=%d after=%d", creditsBefore, view.Credits)
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 15; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "hold", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 10; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: rifle.BuildableType, ID: rifle.ID}); err != nil {
		t.Fatal(err)
	}
	trained := false
	for frame := 0; frame < 1000; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%15 == 14 {
			view, err = world.View(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, object := range view.Objects {
				if object.Owner == 12 && object.Name == "E1" {
					trained = true
				}
			}
			if trained {
				break
			}
		}
	}
	if !trained {
		t.Fatal("resumed held infantry never spawned")
	}
}

func TestOriginalCombatFramesWithinClassicBoundsE2E(t *testing.T) {
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	manifestRaw, err := os.ReadFile(filepath.Join("..", "build", "runtime-manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Files map[string]struct {
			File string `json:"file"`
		} `json:"files"`
	}
	if err := json.Unmarshal(manifestRaw, &manifest); err != nil {
		t.Fatal(err)
	}
	artReader, err := zip.OpenReader(filepath.Join("..", "assets", "public", manifest.Files["art"].File))
	if err != nil {
		t.Fatal(err)
	}
	defer artReader.Close()
	meta := map[string]struct {
		Frames int `json:"frames"`
	}{}
	for _, entry := range artReader.File {
		if entry.Name != "metadata.json" {
			continue
		}
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		if err := json.NewDecoder(reader).Decode(&meta); err != nil {
			reader.Close()
			t.Fatal(err)
		}
		reader.Close()
	}
	ctx := context.Background()
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_WORLD_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 4, 95); err != nil {
		t.Fatal(err)
	}
	states := make([]engine.BotState, 4)
	violations := map[string]int{}
	for frame := 0; frame < 6000; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < 4; seat++ {
				control, err := world.ControlView(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				if action, ok := engine.BotDecision(control, seat, &states[seat]); ok {
					_ = world.Action(ctx, seat, action)
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%6 != 0 {
			continue
		}
		for seat := 0; seat < 4; seat++ {
			view, err := world.View(ctx, seat)
			if err != nil {
				t.Fatal(err)
			}
			for _, object := range view.Objects {
				if object.Asset == "" || object.Width == 0 || object.Height == 0 {
					continue
				}
				theater := object.Type == 5 || object.Type == 8 || object.Type == 9
				base := strings.ToUpper(object.Asset)
				for _, suffix := range []string{".SHP", ".TEM", ".SNO", ".TGA"} {
					base = strings.TrimSuffix(base, suffix)
				}
				if base == "OREMINE" {
					base = "MINE"
				}
				preferred := base + ".SHP"
				alternate := base + ".TEM"
				if theater {
					preferred, alternate = alternate, preferred
				}
				chosen := preferred
				if _, ok := meta[chosen]; !ok {
					chosen = alternate
				}
				info, ok := meta[chosen]
				if !ok || object.Frame < 0 || object.Frame >= info.Frames {
					violations[chosen] = object.Frame
				}
			}
		}
	}
	if len(violations) > 0 {
		t.Fatalf("emitted out-of-bounds classic frames during real combat: %v", violations)
	}
}

func TestOriginalMultiMapConfiguredStartE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	resources, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer resources.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &resources.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	maps := engine.Maps()
	if len(maps) < 6 {
		t.Fatalf("expected at least 6 selectable maps, got %d", len(maps))
	}
	if _, err := engine.NormalizeWorldOptions(2, engine.WorldOptions{Map: "NO_SUCH_MAP"}); err == nil {
		t.Fatal("unknown map accepted")
	}
	theaters := map[int]int{}
	for _, spec := range maps {
		world, err := factory.New(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if err := world.StartConfigured(ctx, 4, 95, engine.WorldOptions{Map: spec.ID}); err != nil {
			world.Close(ctx)
			t.Fatalf("failed to start map %s: %v", spec.ID, err)
		}
		layout, err := world.MapLayout(ctx)
		if err != nil {
			world.Close(ctx)
			t.Fatalf("map layout failed for %s: %v", spec.ID, err)
		}
		if layout.Width != spec.Width || layout.Height != spec.Height || layout.Theater != spec.Theater {
			world.Close(ctx)
			t.Fatalf("map %s metadata mismatch: got %dx%d theater=%d want %dx%d theater=%d", spec.ID, layout.Width, layout.Height, layout.Theater, spec.Width, spec.Height, spec.Theater)
		}
		theaters[layout.Theater]++
		view, err := world.View(ctx, 0)
		if err != nil || len(view.Starts) != 8 {
			world.Close(ctx)
			t.Fatalf("map %s missing 8 starts: %d %v", spec.ID, len(view.Starts), err)
		}
		world.Close(ctx)
	}
	if theaters[0] == 0 || theaters[1] == 0 {
		t.Fatalf("expected both temperate and snow maps, got %v", theaters)
	}
}
