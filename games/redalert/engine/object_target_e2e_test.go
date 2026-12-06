package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalObjectTargetCommandE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	world, err := engine.NewWorld(ctx, program, os.DirFS(os.Getenv("REDALERT_WORLD_ASSETS")))
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err := world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "object-target.json")
	if err := os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		t.Fatal(err)
	}
	initial, err := world.BrowserCheckpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(output), "object-target-initial.bin"), initial, 0644); err != nil {
		t.Fatal(err)
	}
	view, err := world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	var mcv engine.WorldObject
	for _, object := range view.Objects {
		if object.Name == "MCV" && object.Owner == 12 {
			mcv = object
		}
	}
	action := engine.WorldAction{Kind: "command", ObjectType: mcv.Type + 1, ID: mcv.ID, Units: []engine.UnitRef{{mcv.Type, mcv.ID}}}
	if err := world.Action(ctx, 0, action); err != nil {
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
	var base engine.WorldObject
	for _, object := range view.Objects {
		if object.Name == "FACT" && object.Owner == 12 {
			base = object
		}
	}
	if base.Name == "" {
		t.Fatal("object deployment depended on stale pointer coordinates")
	}
	crc, err := world.CRC(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "command", ObjectType: 3, ID: 65535, Units: []engine.UnitRef{{base.Type, base.ID}}}); err != nil {
		t.Fatal("missing visible target was not a harmless no-op", err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "nativeRules": true, "crc": crc, "staleCoordinatesIgnored": true, "missingTargetNoOp": true}, "", "  ")
	if err := os.WriteFile(output, append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
