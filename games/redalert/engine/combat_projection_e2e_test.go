package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalConstructionYardFirstHitE2E(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_WORLD_ASSETS")))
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
	var mcv engine.WorldObject
	for _, object := range view.Objects {
		if object.Owner == 12 && object.Name == "MCV" {
			mcv = object
		}
	}
	for _, action := range []engine.WorldAction{{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}, {Kind: "command", X: mcv.CenterX, Y: mcv.CenterY}} {
		if err := world.Action(ctx, 0, action); err != nil {
			t.Fatal(err)
		}
	}
	bot := engine.BotState{}
	seen, damaged := false, false
	previous := 0
	records := []map[string]any{}
	for frame := 0; frame < 30000; frame++ {
		if frame%4 == 0 {
			view, err := world.ControlView(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			if action, ok := engine.BotDecision(view, 1, &bot); ok {
				if err := world.Action(ctx, 1, action); err != nil {
					t.Fatal(err)
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		view, err := world.View(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		var base engine.WorldObject
		for _, object := range view.Objects {
			if object.Name == "FACT" && object.Owner == 12 {
				base = object
			}
		}
		if base.Name == "" {
			if seen {
				t.Fatal("construction yard disappeared before its first nonfatal hit", frame, previous)
			}
			continue
		}
		seen = true
		if previous > 0 && base.Strength < previous {
			if base.Strength < 1 || base.Strength >= base.MaxStrength || strings.Count(view.Fog, "0") < len(view.Fog)/2 {
				t.Fatal("first building hit changes survival or fog incorrectly", frame, base.Strength)
			}
			records = append(records, map[string]any{"frame": view.Frame, "before": previous, "after": base.Strength, "maximum": base.MaxStrength, "unexploredCells": strings.Count(view.Fog, "0")})
			damaged = true
			break
		}
		previous = base.Strength
	}
	if !damaged {
		t.Fatal("original opponent did not attack the construction yard")
	}
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "construction-yard-first-hit.json")
	if err := os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "nativeCombat": true, "observations": records}, "", "  ")
	if err := os.WriteFile(output, append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
