package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalEightHouseWorldE2E(t *testing.T) {
	root := os.Getenv("REDALERT_WORLD_ASSETS")
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		data, err := os.ReadFile(filepath.Join(root, entry.Name()))
		if err != nil {
			t.Fatal(err)
		}
		files[entry.Name()] = &fstest.MapFile{Data: data}
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	world, err := engine.NewWorld(ctx, program, files)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(context.Background())
	if err = world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	initial, err := world.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(initial.Players) != 8 || initial.Entities < 8 || initial.Frame != 0 {
		t.Fatalf("original world was not initialized: %+v", initial)
	}
	for seat, player := range initial.Players {
		if player.House != seat+12 || player.Credits != 10000 || player.Defeated {
			t.Fatalf("seat %d initialization: %+v", seat, player)
		}
	}
	for step := 0; step < 150; step++ {
		if err = world.Advance(ctx); err != nil {
			t.Fatalf("original frame %d: %v", step, err)
		}
	}
	final, err := world.Overview(ctx)
	if err != nil || final.Frame != 150 || len(final.Players) != 8 {
		t.Fatalf("original world did not advance: %+v: %v", final, err)
	}
	output := os.Getenv("REDALERT_WORLD_REPORT")
	data, _ := json.MarshalIndent(struct {
		Passed  bool                 `json:"passed"`
		Initial engine.WorldOverview `json:"initial"`
		Final   engine.WorldOverview `json:"final"`
	}{true, initial, final}, "", "  ")
	if err = os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestOriginalEightHouseConstructionE2E(t *testing.T) {
	root := os.Getenv("REDALERT_WORLD_ASSETS")
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{}
	for _, entry := range entries {
		if !entry.IsDir() {
			data, err := os.ReadFile(filepath.Join(root, entry.Name()))
			if err != nil {
				t.Fatal(err)
			}
			files[entry.Name()] = &fstest.MapFile{Data: data}
		}
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	world, err := engine.NewWorld(ctx, program, files)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(context.Background())
	if err = world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	initial := make([]engine.WorldView, 8)
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		initial[seat] = view
		var mcv *engine.WorldObject
		for _, object := range view.Objects {
			if object.Owner != seat+12 && object.Owner >= 12 {
				t.Fatalf("unscouted enemy leaked to seat %d: %+v", seat, object)
			}
			if object.Name == "MCV" && object.Owner == seat+12 {
				copy := object
				mcv = &copy
			}
		}
		if mcv == nil {
			t.Fatalf("seat %d has no visible MCV: %+v", seat, view)
		}
		if err = world.Action(ctx, (seat+1)%8, engine.WorldAction{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}); err == nil {
			t.Fatal("another seat selected this player's MCV")
		}
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}); err != nil {
			t.Fatal(err)
		}
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "command", X: mcv.CenterX, Y: mcv.CenterY}); err != nil {
			t.Fatal(err)
		}
	}
	for frame := 0; frame < 90; frame++ {
		if err = world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, object := range view.Objects {
			if object.Name == "FACT" && object.Owner == seat+12 {
				found = true
			}
		}
		if !found {
			overview, _ := world.Overview(ctx)
			details, _ := json.Marshal(overview)
			t.Fatalf("seat %d did not deploy its original MCV: %+v; %s; %s", seat, view, world.Diagnostics(), details)
		}
		power := -1
		for index, item := range view.Buildables {
			if item.Name == "POWR" {
				power = index
			}
		}
		if power < 0 {
			t.Fatalf("seat %d has no legal power plant", seat)
		}
		item := view.Buildables[power]
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
			t.Fatal(err)
		}
	}
	for frame := 0; frame < 1800; frame++ {
		if err = world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	final := make([]engine.WorldView, 8)
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		completed := false
		for _, item := range view.Buildables {
			if item.Name == "POWR" && item.Completed {
				completed = true
			}
		}
		if !completed || view.Credits >= 10000 {
			t.Fatalf("seat %d production did not consume original credits and complete: %+v", seat, view)
		}
		var power engine.WorldBuildable
		for _, item := range view.Buildables {
			if item.Name == "POWR" {
				power = item
			}
		}
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "placement", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
			t.Fatal(err)
		}
		view, err = world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		if seat == 0 {
			credits := view.Credits
			if err = world.Action(ctx, seat, engine.WorldAction{Kind: "dismiss"}); err != nil {
				t.Fatal(err)
			}
			dismissed, err := world.View(ctx, seat)
			if err != nil || dismissed.Placement != "" || dismissed.Credits != credits {
				t.Fatal("placement cancellation changes production or funds", err)
			}
			if err = world.Action(ctx, seat, engine.WorldAction{Kind: "placement", ObjectType: power.BuildableType, ID: power.ID}); err != nil {
				t.Fatal(err)
			}
			view, err = world.View(ctx, seat)
			if err != nil {
				t.Fatal(err)
			}
		}
		x, y, valid := engine.FindPlacement(view, power)
		if !valid {
			t.Fatalf("seat %d has no legal original placement", seat)
		}
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "place", ObjectType: power.BuildableType, ID: power.ID, X: 0, Y: 0}); err == nil {
			t.Fatal("unrevealed illegal placement accepted")
		}
		if err = world.Action(ctx, seat, engine.WorldAction{Kind: "place", ObjectType: power.BuildableType, ID: power.ID, X: x, Y: y}); err != nil {
			t.Fatal(err)
		}
		final[seat] = view
	}
	for frame := 0; frame < 90; frame++ {
		if err = world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil || view.Power < 100 {
			t.Fatalf("seat %d power plant did not become active: power=%d: %v", seat, view.Power, err)
		}
		final[seat] = view
	}
	data, _ := json.MarshalIndent(struct {
		Passed bool               `json:"passed"`
		Before []engine.WorldView `json:"before"`
		After  []engine.WorldView `json:"after"`
	}{true, initial, final}, "", "  ")
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "construction.json")
	if err = os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
