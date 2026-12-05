package engine_test

import (
	"archive/zip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
)

func TestOriginalCommandReplayWithDifferentRenderSchedulesE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer bundle.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &bundle.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	authority, err := factory.New(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close(ctx)
	if err := authority.Start(ctx, 8, 95); err != nil {
		t.Fatal(err)
	}
	initial, err := authority.BrowserCheckpoint(ctx)
	if err != nil {
		t.Fatal(err)
	}
	local, err := factory.RestoreBrowser(ctx, initial)
	if err != nil {
		t.Fatal(err)
	}
	defer local.Close(ctx)
	corrupt := append([]byte(nil), initial...)
	corrupt[len(corrupt)-1] ^= 1
	if _, err := factory.RestoreBrowser(ctx, corrupt); err == nil {
		t.Fatal("corrupt browser checkpoint accepted")
	}
	type operation struct {
		Frame  int                `json:"frame"`
		Actor  int                `json:"actor"`
		Action engine.WorldAction `json:"action"`
	}
	type sample struct {
		Frame int              `json:"frame"`
		CRC   uint32           `json:"crc"`
		View  engine.WorldView `json:"view"`
	}
	operations := []operation{}
	samples := []sample{}
	bots := make([]engine.BotState, 8)
	for frame := 0; frame < 3000; frame++ {
		if frame%4 == 0 {
			for seat := 0; seat < 8; seat++ {
				view, err := authority.ControlView(ctx, seat)
				if err != nil {
					t.Fatal(err)
				}
				if action, ok := engine.BotDecision(view, seat, &bots[seat]); ok {
					if err := authority.Action(ctx, seat, action); err != nil {
						continue
					}
					if action.Kind == "select" || action.Kind == "selectAdd" || action.Kind == "area" {
						continue
					}
					if action.Kind == "command" || action.Kind == "stop" || action.Kind == "guard" || action.Kind == "scatter" {
						selected, err := authority.ControlView(ctx, seat)
						if err != nil {
							t.Fatal(err)
						}
						for _, object := range selected.Objects {
							if object.Selected && object.Owner == seat+12 && object.Sub == 0 {
								action.Units = append(action.Units, [2]int{object.Type, object.ID})
							}
						}
					}
					if err := local.Action(ctx, seat, action); err != nil {
						t.Fatal(err)
					}
					operations = append(operations, operation{frame + 1, seat, action})
				}
			}
		}
		if err := authority.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if err := local.Advance(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := local.View(ctx, 0); err != nil {
			t.Fatal(err)
		}
		if frame%15 == 0 {
			left, err := authority.CRC(ctx)
			if err != nil {
				t.Fatal(err)
			}
			right, err := local.CRC(ctx)
			if err != nil || left != right {
				t.Fatalf("frame %d different render schedules changed native CRC: %x %x %v", frame, left, right, err)
			}
			if frame%150 == 0 {
				a, err := authority.View(ctx, 0)
				if err != nil {
					t.Fatal(err)
				}
				b, err := local.View(ctx, 0)
				for index := range a.Objects {
					a.Objects[index].Selected = false
				}
				for index := range b.Objects {
					b.Objects[index].Selected = false
				}
				if err != nil || !reflect.DeepEqual(a, b) {
					t.Fatalf("frame %d local operation replay differs from authority: %v", frame, err)
				}
				samples = append(samples, sample{frame + 1, left, a})
			}
		}
	}
	root := filepath.Join("..", "..", "..", ".local", "redalert", "verification", "lockstep")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "initial-browser.bin"), initial, 0644); err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(map[string]any{"passed": true, "frames": 3000, "seats": 8, "operations": operations, "samples": samples, "checkpointBytes": len(initial)})
	if err := os.WriteFile(filepath.Join(root, "go-replay.json"), append(data, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
