package engine_test

import (
	"context"
	"os"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestWorldCallRejectsCanceledContextWithoutPoolLeak(t *testing.T) {
	wasmPath := os.Getenv("REDALERT_WORLD_WASM")
	assetsDir := os.Getenv("REDALERT_WORLD_ASSETS")
	if wasmPath == "" || assetsDir == "" {
		t.Skip("missing REDALERT_WORLD_WASM or REDALERT_WORLD_ASSETS")
	}
	program, err := os.ReadFile(wasmPath)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	factory, err := engine.NewWorldFactory(ctx, program, os.DirFS(assetsDir))
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	world, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := world.Start(ctx, 2, 95); err != nil {
		world.Close(ctx)
		t.Fatal(err)
	}
	checkpoint, err := world.Checkpoint(ctx)
	if err != nil {
		world.Close(ctx)
		t.Fatal(err)
	}
	world.Close(ctx)

	restored, err := factory.Restore(ctx, checkpoint)
	if err != nil {
		t.Fatal(err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err := restored.Advance(canceled); err == nil {
		restored.Close(ctx)
		t.Fatal("expected canceled context to fail Advance")
	}
	restored.Close(ctx)

	fresh, err := factory.Restore(ctx, checkpoint)
	if err != nil {
		t.Fatal("failed to restore fresh world after canceled instance:", err)
	}
	defer fresh.Close(ctx)
	if err := fresh.Advance(ctx); err != nil {
		t.Fatal("fresh world after canceled instance failed:", err)
	}
}
