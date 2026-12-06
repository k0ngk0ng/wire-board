package engine_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestPlacementBitmaskBoundaries(t *testing.T) {
	refinery := engine.WorldBuildable{Name: "PROC", Cells: []int{1, 128, 129, 130, 256, 384, 385, 386}}
	grid := make([]byte, 36)
	for index := range grid {
		grid[index] = '1'
	}
	grid[1*6+1] = '3'
	view := engine.WorldView{Map: engine.WorldMap{X: 10, Y: 20, Width: 6, Height: 6}, Placement: string(grid)}
	if !engine.CanPlace(view, refinery, 11, 21) {
		t.Fatal("non-zero anchor blocked cell rejected a legal refinery footprint")
	}
	x, y, ok := engine.FindPlacement(view, refinery)
	if !ok || x != 11 || y != 21 {
		t.Fatalf("FindPlacement missed non-zero anchor placement: ok=%v x=%d y=%d", ok, x, y)
	}
	grid[1*6+2] = '3'
	view.Placement = string(grid)
	if engine.CanPlace(view, refinery, 11, 21) {
		t.Fatal("blocked occupied cell accepted")
	}
	grid[1*6+2] = '1'
	grid[1*6+1] = '1'
	view.Placement = string(grid)
	if engine.CanPlace(view, refinery, 11, 21) {
		t.Fatal("out-of-proximity anchor accepted")
	}
	grid[1*6+1] = '0'
	view.Placement = string(grid)
	if engine.CanPlace(view, refinery, 11, 21) {
		t.Fatal("blocked out-of-proximity anchor accepted")
	}
}

func TestOriginalShroudAndNonZeroAnchorPlacementE2E(t *testing.T) {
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
	var factory engine.WorldObject
	for _, object := range view.Objects {
		if object.Owner == 12 && object.Name == "FACT" {
			factory = object
		}
	}
	if factory.Name == "" {
		t.Fatal("MCV did not deploy into FACT")
	}
	buildAndWait := func(name string) (engine.WorldView, engine.WorldBuildable) {
		current, err := world.View(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		var item engine.WorldBuildable
		for _, candidate := range current.Buildables {
			if candidate.Name == name {
				item = candidate
			}
		}
		if item.Name == "" {
			t.Fatalf("missing buildable %s", name)
		}
		if err := world.Action(ctx, 0, engine.WorldAction{Kind: "build", ObjectType: item.BuildableType, ID: item.ID}); err != nil {
			t.Fatal(err)
		}
		for frame := 0; frame < 2400; frame++ {
			if err := world.Advance(ctx); err != nil {
				t.Fatal(err)
			}
			if frame%15 != 14 {
				continue
			}
			current, err = world.View(ctx, 0)
			if err != nil {
				t.Fatal(err)
			}
			for _, candidate := range current.Buildables {
				if candidate.Name == name && candidate.Completed {
					if err := world.Action(ctx, 0, engine.WorldAction{Kind: "placement", ObjectType: candidate.BuildableType, ID: candidate.ID}); err != nil {
						t.Fatal(err)
					}
					ready, err := world.View(ctx, 0)
					if err != nil {
						t.Fatal(err)
					}
					return ready, candidate
				}
			}
		}
		t.Fatalf("%s did not complete production", name)
		return engine.WorldView{}, engine.WorldBuildable{}
	}
	powerView, power := buildAndWait("POWR")
	farX, farY, farDistance := 0, 0, -1
	for index := 0; index < len(powerView.Placement); index++ {
		if powerView.Placement[index] != '2' && powerView.Placement[index] != '3' {
			continue
		}
		x := powerView.Map.X + index%powerView.Map.Width
		y := powerView.Map.Y + index/powerView.Map.Width
		if !engine.CanPlace(powerView, power, x, y) {
			continue
		}
		dx := x - factory.CellX
		dy := y - factory.CellY
		distance := dx*dx + dy*dy
		if distance > farDistance {
			farX, farY, farDistance = x, y, distance
		}
	}
	if farDistance < 0 {
		t.Fatal("no legal power plant placement found")
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: power.BuildableType, ID: power.ID, X: farX, Y: farY}); err != nil {
		t.Fatal(err)
	}
	for frame := 0; frame < 90; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	procView, proc := buildAndWait("PROC")
	shroudX, shroudY, shroudCells := -1, -1, 0
	nonZeroAnchorCount := 0
	outOfProximityX, outOfProximityY := -1, -1
	blockedCellX, blockedCellY := -1, -1
	for index := 0; index < len(procView.Placement); index++ {
		cell := procView.Placement[index]
		x := procView.Map.X + index%procView.Map.Width
		y := procView.Map.Y + index/procView.Map.Width
		if outOfProximityX < 0 && cell == '1' && index < len(procView.Fog) && procView.Fog[index] == '0' {
			outOfProximityX, outOfProximityY = x, y
		}
		if cell != '2' && cell != '3' {
			continue
		}
		if engine.CanPlace(procView, proc, x, y) {
			if cell == '3' {
				nonZeroAnchorCount++
			}
			hidden := 0
			for _, offset := range proc.Cells {
				tx := x - procView.Map.X + offset%128
				ty := y - procView.Map.Y + offset/128
				fogIndex := ty*procView.Map.Width + tx
				if fogIndex >= 0 && fogIndex < len(procView.Fog) && procView.Fog[fogIndex] == '0' {
					hidden++
				}
			}
			if hidden > shroudCells {
				shroudX, shroudY, shroudCells = x, y, hidden
			}
		} else if blockedCellX < 0 {
			blockedCellX, blockedCellY = x, y
		}
	}
	if shroudCells == 0 {
		t.Fatal("expected legal PROC placement extending into unmapped shroud")
	}
	if nonZeroAnchorCount == 0 {
		t.Fatal("expected legal PROC placement with blocked unoccupied (0,0) anchor")
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: proc.BuildableType, ID: proc.ID, X: 0, Y: 0}); err == nil {
		t.Fatal("out-of-bounds (0,0) placement accepted")
	}
	if outOfProximityX >= 0 {
		if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: proc.BuildableType, ID: proc.ID, X: outOfProximityX, Y: outOfProximityY}); err == nil {
			t.Fatal("out-of-proximity shroud placement accepted")
		}
	}
	if blockedCellX >= 0 {
		if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: proc.BuildableType, ID: proc.ID, X: blockedCellX, Y: blockedCellY}); err == nil {
			t.Fatal("blocked occupied cell placement accepted")
		}
	}
	if err := world.Action(ctx, 0, engine.WorldAction{Kind: "place", ObjectType: proc.BuildableType, ID: proc.ID, X: shroudX, Y: shroudY}); err != nil {
		t.Fatalf("legal shroud PROC placement rejected at (%d,%d): %v", shroudX, shroudY, err)
	}
	for frame := 0; frame < 150; frame++ {
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
	}
	after, err := world.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	hasProc := false
	hasHarv := false
	for _, object := range after.Objects {
		if object.Owner == 12 && object.Name == "PROC" {
			hasProc = true
		}
		if object.Owner == 12 && object.Name == "HARV" {
			hasHarv = true
		}
	}
	if !hasProc || !hasHarv {
		t.Fatalf("shroud refinery did not activate and spawn harvester: proc=%v harv=%v", hasProc, hasHarv)
	}
	revealed := 0
	for _, offset := range proc.Cells {
		tx := shroudX - after.Map.X + offset%128
		ty := shroudY - after.Map.Y + offset/128
		fogIndex := ty*after.Map.Width + tx
		if fogIndex >= 0 && fogIndex < len(after.Fog) && after.Fog[fogIndex] == '2' {
			revealed++
		}
	}
	if revealed != len(proc.Cells) {
		t.Fatalf("shroud under placed refinery was not revealed: %d/%d", revealed, len(proc.Cells))
	}
	reportPath := os.Getenv("REDALERT_WORLD_REPORT")
	if reportPath != "" {
		dir := filepath.Dir(reportPath)
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		body, _ := json.MarshalIndent(struct {
			Passed             bool `json:"passed"`
			ShroudX            int  `json:"shroudX"`
			ShroudY            int  `json:"shroudY"`
			ShroudCells        int  `json:"shroudCells"`
			NonZeroAnchorCount int  `json:"nonZeroAnchorCount"`
			Revealed           int  `json:"revealed"`
		}{true, shroudX, shroudY, shroudCells, nonZeroAnchorCount, revealed}, "", "  ")
		if err := os.WriteFile(filepath.Join(dir, "shroud-placement.json"), append(body, '\n'), 0644); err != nil {
			t.Fatal(err)
		}
	}
}
