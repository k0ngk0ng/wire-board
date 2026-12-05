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

func TestOriginalConfiguredEightSeatsE2E(t *testing.T) {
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
	options := engine.WorldOptions{Factions: []int{1, 0, 1, 0, 0, 1, 0, 1}, Teams: []int{0, 0, 1, 1, 2, 2, 3, 3}}
	world, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.StartConfigured(ctx, 8, 95, options); err != nil {
		t.Fatal(err)
	}
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		if view.Faction != options.Factions[seat] {
			t.Fatal("configured faction ignored", seat, view.Faction)
		}
		for other := 0; other < 8; other++ {
			allied := view.Allies&(uint32(1)<<uint(other+12)) != 0
			if allied != (options.Teams[seat] == options.Teams[other]) {
				t.Fatal("native alliance differs from room", seat, other, view.Allies)
			}
		}
	}
	for frame := 0; frame < 60; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	checkpoint, err := world.Checkpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := factory.Restore(ctx, checkpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close(ctx)
	for seat := 0; seat < 8; seat++ {
		view, err := restored.View(ctx, seat)
		if err != nil || view.Faction != options.Factions[seat] {
			t.Fatal("faction lost on recovery", seat, err)
		}
	}
	for _, invalid := range []engine.WorldOptions{{Factions: []int{0}, Teams: options.Teams}, {Factions: options.Factions, Teams: []int{0}}, {Factions: []int{2, 0, 0, 0, 0, 0, 0, 0}, Teams: options.Teams}, {Factions: options.Factions, Teams: []int{0, 0, 0, 0, 0, 0, 0, 0}}} {
		rejected, err := factory.New(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if rejected.StartConfigured(ctx, 8, 95, invalid) == nil {
			t.Fatal("invalid native room configuration accepted", invalid)
		}
		rejected.Close(ctx)
	}
	root := filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT"))
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "seats": 8, "factions": options.Factions, "teams": options.Teams, "restored": true}, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "configured-seats.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestOriginalPlayerCountStartCandidatesE2E(t *testing.T) {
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
	for players := 2; players <= 8; players++ {
		world, err := factory.New(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if err := world.Start(ctx, players, 95); err != nil {
			t.Fatal(players, err)
		}
		view, err := world.ControlView(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		if len(view.Starts) != 8 {
			t.Fatal("public map start candidates changed with room population", players, len(view.Starts))
		}
		for _, object := range view.Objects {
			if object.Owner == 12 && object.Name == "MCV" {
				cell := (object.CellY-view.Map.Y)*view.Map.Width + object.CellX - view.Map.X
				if cell < 0 || cell >= len(view.Fog) || view.Fog[cell] != '2' {
					t.Fatal("initial first-seat context returned another player's fog", players)
				}
			}
		}
		world.Close(ctx)
	}
}
