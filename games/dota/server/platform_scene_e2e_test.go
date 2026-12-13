package dota

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type sceneTick struct {
	Frame    int
	Orders   []Operation
	Checksum string
	Phase    string
	Wave     int
	Units    int
	Winner   int
}

type frameScene struct {
	Identity    string
	Start       int
	Initial     json.RawMessage
	InitialHash string
	Ticks       []sceneTick
}

func TestPlatformScenes(t *testing.T) {
	if os.Getenv("DOTA_PLATFORM_SCENES") != "1" {
		t.Skip("requires platform_scene_e2e.mjs input tape")
	}
	folder := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-perf", "scenes")
	if err := os.MkdirAll(folder, 0755); err != nil {
		t.Fatal(err)
	}
	read := func(name string, target any) {
		t.Helper()
		value, err := os.ReadFile(filepath.Join(folder, name+".json"))
		if err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal(value, target); err != nil {
			t.Fatal(err)
		}
	}
	var record struct {
		Passed     bool
		Identity   string
		TapeSha256 string
		Restart    bool
		MaxBytes   int
	}
	read("result", &record)
	tape, err := os.ReadFile(filepath.Join(folder, "commands.bin"))
	hash := sha256.Sum256(tape)
	if err != nil || !record.Passed || !record.Restart || record.Identity != rulesIdentity || hex.EncodeToString(hash[:]) != record.TapeSha256 || record.MaxBytes > 20 {
		t.Fatal("stale or incomplete input tape", err)
	}
	for _, key := range []string{"opening", "middle", "dense", "ending"} {
		t.Run(key, func(t *testing.T) {
			var scene frameScene
			read(key, &scene)
			if scene.Identity != rulesIdentity || len(scene.Ticks) != 20 {
				t.Fatal("unexpected sample", key)
			}
			module := Module()
			data, err := executeRules("restore", scene.Initial, struct{}{})
			if err != nil || data.Checksum != scene.InitialHash || data.Frame != scene.Start {
				t.Fatal("checkpoint mismatch", key, data.Checksum, scene.InitialHash, err)
			}
			ctx := gameapi.Context{Players: 10, Now: time.UnixMilli(1800000000000), Actor: -1, Automated: make([]bool, 10)}
			const epoch = "platform-scene"
			current, err := envelope(state{Data: data, Epoch: epoch, Started: ctx.Now.UnixMilli() - int64(scene.Start)*50}, true)
			if err != nil {
				t.Fatal(err)
			}
			initial, err := module.StreamView(current, 0, "")
			if err != nil {
				t.Fatal(err)
			}
			cursor := initial.Cursor
			var elapsed int64
			var times []int64
			over := 0
			samples := []frameSample{}
			for _, tick := range scene.Ticks {
				before := current
				old := sha256.Sum256(current.Data)
				sample := frameSample{Frame: tick.Frame, Ops: len(tick.Orders), Checksum: tick.Checksum}
				began := time.Now()
				for _, op := range tick.Orders {
					if op.Frame != tick.Frame+1 {
						t.Fatal("input delay", op, tick.Frame)
					}
					body, err := json.Marshal(input{Type: "operation", Epoch: epoch, Sequence: op.Sequence, Command: op.Type, Arg: op.Arg, Unit: op.Unit, X: op.X, Y: op.Y, Target: op.Target, Queue: op.Queue})
					if err != nil {
						t.Fatal(err)
					}
					ctx.Actor = op.Actor
					current, err = module.Apply(ctx, current, body)
					if err != nil {
						t.Fatal(op, err)
					}
					sample.Payload += payloadFor(op.Type).length
				}
				sample.ApplyUs = time.Since(began).Microseconds()
				ctx.Now = ctx.Now.Add(50 * time.Millisecond)
				ctx.Actor = -1
				started := time.Now()
				current, err = module.OnTimer(ctx, current)
				sample.TimerUs = time.Since(started).Microseconds()
				if err != nil {
					t.Fatal(err)
				}
				started = time.Now()
				var view gameapi.StreamViewResult
				for actor := range ctx.Players {
					view, err = module.StreamView(current, actor, cursor)
					if err != nil {
						t.Fatal(err)
					}
					if len(tick.Orders) > 0 {
						expected, err := packOperations(tick.Orders)
						if err != nil || view.Unchanged || view.Data.(map[string]any)["operations"] != expected {
							t.Fatal("wire", tick.Frame, actor, err)
						}
					}
				}
				cursor = view.Cursor
				sample.ReadersUs = time.Since(started).Microseconds()
				sample.ElapsedUs = time.Since(began).Microseconds()
				if sample.ElapsedUs > 50000 {
					over++
				}
				times = append(times, sample.ElapsedUs)
				samples = append(samples, sample)
				elapsed += sample.ElapsedUs
				actual, err := decode(current)
				if err != nil || actual.Data.Frame != tick.Frame || actual.Data.Checksum != tick.Checksum || actual.Data.Phase != tick.Phase || actual.Data.Winner != tick.Winner || sha256.Sum256(before.Data) != old {
					t.Fatal("replay", tick.Frame, actual.Data.Checksum, tick.Checksum, err)
				}
				var details struct {
					Wave  int
					Units []json.RawMessage
				}
				if err = json.Unmarshal(actual.Data.State, &details); err != nil || details.Wave != tick.Wave || len(details.Units) != tick.Units {
					t.Fatal("unit count", tick.Frame, err)
				}
			}
			if (key == "ending") != (current.SystemDeadline == 0 && current.Result != nil) {
				t.Fatal("wrong settlement", key)
			}
			slices.Sort(times)
			platformFrameReport(t, key, map[string]any{"start": scene.Start, "units": scene.Ticks[0].Units, "tape": record.TapeSha256, "frames": samples, "totalUs": elapsed, "p50Us": times[9], "p95Us": times[18], "maxUs": times[19], "over50Ms": over, "withinOneSecond": elapsed <= 1000000})
			t.Log(key, scene.Start, scene.Ticks[0].Units, elapsed, times[18], times[19], over)
		})
	}
}
