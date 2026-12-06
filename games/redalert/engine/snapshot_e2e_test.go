package engine_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalWorldRestoreAllocationE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	files, err := os.ReadDir(os.Getenv("REDALERT_WORLD_ASSETS"))
	if err != nil {
		t.Fatal(err)
	}
	resources := fstest.MapFS{}
	for _, file := range files {
		if !file.IsDir() {
			body, err := os.ReadFile(filepath.Join(os.Getenv("REDALERT_WORLD_ASSETS"), file.Name()))
			if err != nil {
				t.Fatal(err)
			}
			resources[file.Name()] = &fstest.MapFile{Data: body}
		}
	}
	factory, err := engine.NewWorldFactory(ctx, program, resources)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	original, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := original.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	checkpoint, err := original.Checkpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	expected, err := original.CRC(ctx)
	if err != nil {
		t.Fatal(err)
	}
	original.Close(ctx)
	warm, err := factory.Restore(ctx, checkpoint)
	if err != nil {
		t.Fatal(err)
	}
	warm.Close(ctx)
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	for index := 0; index < 30; index++ {
		world, err := factory.Restore(ctx, checkpoint)
		if err != nil {
			t.Fatal(err)
		}
		crc, err := world.CRC(ctx)
		if err != nil || crc != expected {
			t.Fatal("reused instance inherited prior candidate", index, crc, expected, err)
		}
		if err := world.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		world.Close(ctx)
		world.Close(ctx)
		if err := world.Advance(ctx); err == nil {
			t.Fatal("closed lease still advances a native world")
		}
		if _, err := world.Checkpoint(ctx); err == nil {
			t.Fatal("closed lease still exposes a native checkpoint")
		}
		if _, err := world.BrowserCheckpoint(ctx); err == nil {
			t.Fatal("closed lease still exposes browser memory")
		}
	}
	runtime.ReadMemStats(&after)
	allocated := after.TotalAlloc - before.TotalAlloc
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "restore-allocation.json")
	if err := os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": allocated/30 <= 8388608, "iterations": 30, "allocatedBytes": allocated, "bytesPerRestore": allocated / 30, "budgetBytesPerRestore": 8388608, "crcVerified": true, "closedLeaseRejected": true}, "", "  ")
	if err := os.WriteFile(output, append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	if allocated/30 > 8388608 {
		t.Fatal("native restore repeatedly allocates full rule memories", allocated/30)
	}
}

func TestOriginalWorldCheckpointIsolationE2E(t *testing.T) {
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
	factory, err := engine.NewWorldFactory(ctx, program, files)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(context.Background())
	world, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err = world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	for seat := 0; seat < 8; seat++ {
		view, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		for _, object := range view.Objects {
			if object.Name == "MCV" && object.Owner == seat+12 {
				if err = world.Action(ctx, seat, engine.WorldAction{Kind: "select", ObjectType: object.Type, ID: object.ID}); err != nil {
					t.Fatal(err)
				}
				if err = world.Action(ctx, seat, engine.WorldAction{Kind: "command", X: object.CenterX, Y: object.CenterY}); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	for step := 0; step < 10; step++ {
		if err = world.Advance(ctx); err != nil {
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
	other, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close(ctx)
	if err = other.Start(ctx, 8, 1996); err != nil {
		t.Fatal(err)
	}
	for step := 0; step < 150; step++ {
		for _, instance := range []*engine.World{world, restored, other} {
			if err = instance.Advance(ctx); err != nil {
				t.Fatal(err)
			}
		}
	}
	for seat := 0; seat < 8; seat++ {
		first, err := world.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		second, err := restored.View(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		left, _ := json.Marshal(first)
		right, _ := json.Marshal(second)
		if !bytes.Equal(left, right) {
			t.Fatalf("restored seat %d diverged from original", seat)
		}
	}
	before, err := other.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if before.Players[0].Buildings != 0 || before.Players[0].Units != 1 {
		t.Fatal("another world inherited deployment")
	}
	broken := append([]byte(nil), checkpoint...)
	broken[len(broken)/2] ^= 1
	if instance, err := factory.Restore(ctx, broken); err == nil {
		instance.Close(ctx)
		t.Fatal("corrupt original checkpoint accepted")
	}
	modified := fstest.MapFS{}
	for name, item := range files {
		modified[name] = item
	}
	modified["EIGHT.MPR"] = &fstest.MapFile{Data: []byte("different map")}
	foreign, err := engine.NewWorldFactory(ctx, program, modified)
	if err != nil {
		t.Fatal(err)
	}
	defer foreign.Close(ctx)
	if instance, err := foreign.Restore(ctx, checkpoint); err == nil {
		instance.Close(ctx)
		t.Fatal("different resources accepted original checkpoint")
	}
	data, _ := json.MarshalIndent(map[string]any{"passed": true, "checkpointBytes": len(checkpoint), "restoredSeats": 8, "comparedFrames": 150, "otherWorld": before}, "", "  ")
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "checkpoint.json")
	if err = os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
