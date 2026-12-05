package engine_test

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalResourceTerrainRespectsSeatVisionE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_RULES_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	bots := make([]engine.BotState, 8)
	resources := 0
	for frame := 0; frame < 3000; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < 8; seat++ {
				view, err := world.ControlView(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				if action, ok := engine.BotDecision(view, seat, &bots[seat]); ok {
					if err := world.Action(ctx, seat, action); err != nil {
						t.Fatal(err)
					}
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if frame%150 == 0 {
			view, err := world.View(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, object := range view.Objects {
				if object.Type != 8 && object.Type != 9 {
					continue
				}
				cell := (object.CellY-view.Map.Y)*view.Map.Width + object.CellX - view.Map.X
				if cell < 0 || cell >= len(view.Fog) || view.Fog[cell] != '2' {
					t.Fatal("hidden resource terrain leaked", object)
				}
				if strings.HasPrefix(object.Name, "GOLD") || strings.HasPrefix(object.Name, "GEM") {
					resources++
				}
			}
		}
	}
	if resources == 0 {
		t.Fatal("native resource deposits are absent from the drawable projection")
	}
}
