package redalert

import (
	"context"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestProductionBundleIdentityAndLifecycleE2E(t *testing.T) {
	ctx := context.Background()
	files := fstest.MapFS{}
	directory := os.Getenv("REDALERT_PRODUCTION_DIR")
	for _, name := range []string{"identity.json", "core.wasm", "rules.zip"} {
		data, err := os.ReadFile(filepath.Join(directory, name))
		if err != nil {
			t.Fatal(err)
		}
		files[name] = &fstest.MapFile{Data: data}
	}
	for _, name := range []string{"identity.json", "core.wasm", "rules.zip"} {
		for _, mode := range []string{"missing", "corrupt", "symlink"} {
			t.Run(name+"/"+mode, func(t *testing.T) {
				broken := fstest.MapFS{}
				for key, file := range files {
					broken[key] = &fstest.MapFile{Data: append([]byte(nil), file.Data...)}
				}
				switch mode {
				case "missing":
					delete(broken, name)
				case "corrupt":
					broken[name].Data[0] ^= 1
				case "symlink":
					broken[name].Mode = fs.ModeSymlink
				}
				bundle, err := OpenProductionBundle(ctx, broken)
				if err == nil || bundle != nil {
					t.Fatal("invalid original production bundle accepted", mode, err)
				}
			})
		}
	}
	manifest, err := os.ReadFile("../build/runtime-manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	var browser struct {
		ResourceID string `json:"resourceID"`
		Files      map[string]struct {
			SHA256 string `json:"sha256"`
		} `json:"files"`
	}
	if err := json.Unmarshal(manifest, &browser); err != nil || browser.Files["core"].SHA256 != productionCoreSHA256 || browser.Files["rules"].SHA256 != productionRulesSHA256 || browser.ResourceID != productionResourceID {
		t.Fatal("production/browser rules identity differs", err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if bundle, err := OpenProductionBundle(canceled, files); err == nil || bundle != nil {
		t.Fatal("canceled startup accepted")
	}
	bundle, err := OpenProductionBundle(ctx, files)
	if err != nil {
		t.Fatal(err)
	}
	defer bundle.Close(ctx)
	if bundle.Module.ID != "redalert" || bundle.Module.MaxPlayers != 8 || bundle.Module.MinPlayers != 2 || !bundle.Module.Realtime {
		t.Fatal("original production module metadata differs")
	}
	match, err := bundle.Module.Start(gameapi.Context{Players: 8, Now: time.Now(), Actor: 0, Version: 1}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := bundle.Module.View(match, 0); err != nil {
		t.Fatal("production original eight-seat projection", err)
	}
	if err := bundle.Close(ctx); err != nil {
		t.Fatal(err)
	}
	if err := bundle.Close(ctx); err != nil {
		t.Fatal("repeat close", err)
	}
	if _, err := bundle.Module.Start(gameapi.Context{Players: 8, Now: time.Now()}, nil); err == nil {
		t.Fatal("closed original production runtime still starts")
	}
	output := filepath.Join("..", "..", "..", ".local", "redalert", "verification", "production")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	report, _ := json.MarshalIndent(map[string]any{"passed": true, "coreSHA256": productionCoreSHA256, "resourceID": productionResourceID, "players": 8, "invalidBundlesRejected": 9, "closeIdempotent": true}, "", "  ")
	if err := os.WriteFile(filepath.Join(output, "bundle.json"), append(report, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
