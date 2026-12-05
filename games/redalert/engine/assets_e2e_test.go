package engine_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalAssetFramesE2E(t *testing.T) {
	root := os.Getenv("REDALERT_WORLD_ASSETS")
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	files := fstest.MapFS{}
	for _, entry := range entries {
		if !entry.IsDir() {
			name := entry.Name()
			if os.Getenv("REDALERT_WORLD_HIRES") == "1" && name == "LORES.MIX" {
				name = "HIRES.MIX"
			}
			data, err := os.ReadFile(filepath.Join(root, name))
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
	ctx := context.Background()
	world, err := engine.NewWorld(ctx, program, files)
	if err != nil {
		t.Fatal(err)
	}
	defer world.Close(ctx)
	if err = world.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	palette, remaps, err := world.Palette(ctx)
	if err != nil || len(palette) != 768 || len(remaps) != 2048 {
		t.Fatalf("original palette: %d/%d: %v", len(palette), len(remaps), err)
	}
	seen := map[string]bool{}
	for color := 0; color < 8; color++ {
		sum := sha256.Sum256(remaps[color*256 : (color+1)*256])
		seen[hex.EncodeToString(sum[:])] = true
	}
	if len(seen) != 8 {
		t.Fatal("original eight player remaps are not distinct")
	}
	records := []map[string]any{}
	for _, name := range []string{"MCV.SHP", "FACT.SHP", "FACTMAKE.SHP", "E1.SHP", "1TNK.SHP", "3TNK.SHP", "POWR.SHP", "POWRMAKE.SHP", "CLEAR1.TEM", "T01.TEM"} {
		for _, frame := range []int{0, 1} {
			image, err := world.Asset(ctx, name, frame)
			if err != nil || image.Width < 1 || image.Height < 1 || len(image.Pixels) != image.Width*image.Height || image.Frames < 1 {
				t.Fatalf("original %s frame %d: %+v: %v", name, frame, image, err)
			}
			sum := sha256.Sum256(image.Pixels)
			records = append(records, map[string]any{"name": name, "frame": frame, "width": image.Width, "height": image.Height, "frames": image.Frames, "sha256": hex.EncodeToString(sum[:])})
		}
	}
	if _, err = world.Asset(ctx, "../MCV.SHP", 0); err == nil {
		t.Fatal("asset traversal accepted")
	}
	if _, err = world.Asset(ctx, "MCV.SHP", 65535); err == nil {
		t.Fatal("out of range original frame accepted")
	}
	data, _ := json.MarshalIndent(records, "", "  ")
	output := filepath.Join(filepath.Dir(os.Getenv("REDALERT_WORLD_REPORT")), "asset-frames.json")
	if err = os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
