package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalCompositeCommandOwnershipE2E(t *testing.T) {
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
	own, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	other, err := world.ControlView(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	first, second := own.Objects[0], other.Objects[0]
	bad := engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{first.Type, first.ID}, {second.Type, second.ID}}, X: first.CenterX, Y: first.CenterY}
	if err := world.Action(ctx, 0, bad); err == nil {
		t.Fatal("foreign unit accepted in a composite command")
	}
	after, err := world.ControlView(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, object := range after.Objects {
		if object.Selected {
			t.Fatal("rejected composite command changed selection")
		}
	}
	good := engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{first.Type, first.ID}}, X: first.CenterX, Y: first.CenterY}
	if err := world.Action(ctx, 0, good); err != nil {
		t.Fatal(err)
	}
	after, err = world.ControlView(ctx, 0)
	if err != nil || !after.Objects[0].Selected {
		t.Fatal("composite command did not select its authenticated unit", err)
	}
	for _, kind := range []string{"forceAttack", "forceMove"} {
		if err := world.Action(ctx, 0, engine.WorldAction{Kind: kind, Units: []engine.UnitRef{{first.Type, first.ID}}, X: first.CenterX + 24, Y: first.CenterY}); err != nil {
			t.Fatal(kind, err)
		}
		if err := world.Action(ctx, 0, engine.WorldAction{Kind: kind, Units: []engine.UnitRef{{second.Type, second.ID}}, X: first.CenterX, Y: first.CenterY}); err == nil {
			t.Fatal("foreign unit accepted by modified command", kind)
		}
	}

}

func TestUnitReferenceRejectsMalformedShapes(t *testing.T) {
	for _, raw := range []string{`{"kind":"command","units":[[2,1,99]]}`, `{"kind":"command","units":[[2]]}`, `{"kind":"command","units":[null]}`, `{"kind":"command","units":[[-1,2]]}`, `{"kind":"command","units":[[2,65536]]}`} {
		var action engine.WorldAction
		if err := json.Unmarshal([]byte(raw), &action); err == nil {
			t.Fatal("malformed unit reference accepted", raw)
		}
	}
	var action engine.WorldAction
	if err := json.Unmarshal([]byte(`{"kind":"command","units":[[2,1]]}`), &action); err != nil {
		t.Fatal(err)
	}
}
