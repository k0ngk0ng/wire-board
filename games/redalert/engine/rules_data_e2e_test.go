package engine_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalMetadataResourceParityE2E(t *testing.T) {
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	worlds := []*engine.World{}
	for _, resources := range []string{os.Getenv("REDALERT_WORLD_ASSETS"), os.Getenv("REDALERT_RULES_ASSETS")} {
		world, err := engine.NewWorld(ctx, program, os.DirFS(resources))
		if err != nil {
			t.Fatal(err)
		}
		defer world.Close(ctx)
		if err := world.Start(ctx, 8, 95); err != nil {
			t.Fatal(err)
		}
		worlds = append(worlds, world)
	}
	layout, err := worlds[0].MapLayout(ctx)
	if err != nil {
		t.Fatal(err)
	}
	other, err := worlds[1].MapLayout(ctx)
	if err != nil || !reflect.DeepEqual(layout, other) {
		t.Fatal("metadata map differs from original", err)
	}
	for _, name := range []string{"MCV.SHP", "FACT.SHP", "POWR.SHP", "CLEAR1.TEM"} {
		asset, err := worlds[1].Asset(ctx, name, 0)
		if err != nil || !bytes.Equal(asset.Pixels, make([]byte, len(asset.Pixels))) {
			t.Fatalf("server resource retains pixels: %s: %v", name, err)
		}
	}
	states := make([]engine.BotState, 8)
	for frame := 0; frame < 1800; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < 8; seat++ {
				view, err := worlds[0].ControlView(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				if action, ok := engine.BotDecision(view, seat, &states[seat]); ok {
					for _, world := range worlds {
						if err := world.Action(ctx, seat, action); err != nil {
							t.Fatal(err)
						}
					}
				}
			}
		}
		for _, world := range worlds {
			if err := world.Advance(ctx); err != nil {
				t.Fatal(err)
			}
		}
		if frame%150 == 0 {
			for seat := 0; seat < 8; seat++ {
				a, err := worlds[0].View(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				b, err := worlds[1].View(ctx, seat)
				if err != nil || !reflect.DeepEqual(a, b) {
					left, _ := json.Marshal(a)
					right, _ := json.Marshal(b)
					t.Fatalf("metadata projection differs at frame %d seat %d: %v\n%s\n%s", frame, seat, err, left, right)
				}
			}
		}
	}
	checkpoint, err := worlds[1].Checkpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.MarshalIndent(map[string]any{"passed": true, "frames": 1800, "seats": 8, "checkpointBytes": len(checkpoint), "pixelBytes": 0}, "", "  ")
	if err := os.WriteFile(os.Getenv("REDALERT_WORLD_REPORT"), append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
