package dota

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type frameSample struct {
	Frame     int
	ProposeUs int64
	ApplyUs   int64
	TimerUs   int64
	ReadersUs int64
	ElapsedUs int64
	Ops       int
	Payload   int
	Checksum  string
}

func platformFrameRoom(t *testing.T, automated bool) (gameapi.Module, gameapi.Context, gameapi.Match) {
	t.Helper()
	module := Module()
	ctx := gameapi.Context{Players: 10, Now: time.UnixMilli(1800000000000), Actor: -1, Automated: make([]bool, 10)}
	for actor := range ctx.Players {
		ctx.Automated[actor] = automated && actor != 0 && actor != 5
	}
	current, err := module.Start(ctx, json.RawMessage(`{"selection":"ap"}`))
	if err != nil {
		t.Fatal(err)
	}
	current = advanceOpening(t, module, &ctx, current, 1196)
	for actor := range ctx.Players {
		current = openingAction(t, module, ctx, current, actor, input{Command: "pick", Arg: actor}, true)
	}
	current = advanceOpening(t, module, &ctx, current, 1200)
	snapshot := deadlineRead(t, module, current)
	counts := map[string]int{}
	for _, unit := range snapshot.State.Units {
		counts[unit.Key]++
	}
	if counts["esen"]+counts["edry"]+counts["ugho"]+counts["unec"] != 24 || snapshot.Frame != 1200 {
		t.Fatal("first wave", counts)
	}
	return module, ctx, current
}

func platformFrameReport(t *testing.T, name string, report map[string]any) {
	t.Helper()
	path := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-perf", "frames")
	if err := os.MkdirAll(path, 0755); err != nil {
		t.Fatal(err)
	}
	report["passed"] = !t.Failed()
	report["identity"] = rulesIdentity
	deadlineWrite(t, path, name+".json", report)
}

func TestPlatformFrameCost(t *testing.T) {
	for _, automated := range []bool{false, true} {
		name := "manual"
		if automated {
			name = "mixed"
		}
		t.Run(name, func(t *testing.T) {
			module, ctx, current := platformFrameRoom(t, automated)
			state, err := decode(current)
			if err != nil {
				t.Fatal(err)
			}
			initial := bytes.Clone(current.Data)
			first, err := module.StreamView(current, 0, "")
			if err != nil {
				t.Fatal(err)
			}
			cursor := first.Cursor
			samples := []frameSample{}
			times := []int64{}
			var elapsed int64
			largest, over, commands := 0, 0, 0
			report := map[string]any{"automated": ctx.Automated, "initialBytes": len(initial)}
			defer platformFrameReport(t, name, report)
			for frame := 1201; frame <= 1220; frame++ {
				old := sha256.Sum256(current.Data)
				original := current
				row := frameSample{Frame: frame}
				start := time.Now()
				for actor, computer := range ctx.Automated {
					ctx.Actor = actor
					var command json.RawMessage
					if computer {
						began := time.Now()
						command, err = module.BotAction(ctx, current)
						row.ProposeUs += time.Since(began).Microseconds()
						if err != nil {
							t.Fatal(err)
						}
					} else if (actor == 0 || actor == 5) && (frame == 1201 || frame == 1206 || frame == 1211 || frame == 1216) {
						command, err = json.Marshal(input{Type: "operation", Command: "move", Epoch: state.Epoch, Sequence: state.Data.Sequences[actor] + 1, X: -700 + actor*240, Y: frame - 1200})
						if err != nil {
							t.Fatal(err)
						}
					}
					if command == nil {
						continue
					}
					began := time.Now()
					current, err = module.Apply(ctx, current, command)
					row.ApplyUs += time.Since(began).Microseconds()
					if err != nil {
						t.Fatal(err)
					}
					row.Ops++
				}
				ctx.Now = ctx.Now.Add(50 * time.Millisecond)
				ctx.Actor = -1
				began := time.Now()
				current, err = module.OnTimer(ctx, current)
				row.TimerUs = time.Since(began).Microseconds()
				if err != nil {
					t.Fatal(err)
				}
				began = time.Now()
				views := make([]gameapi.StreamViewResult, ctx.Players)
				for seat := range ctx.Players {
					views[seat], err = module.StreamView(current, seat, cursor)
					if err != nil {
						t.Fatal(err)
					}
				}
				row.ReadersUs = time.Since(began).Microseconds()
				row.ElapsedUs = time.Since(start).Microseconds()
				if old != sha256.Sum256(original.Data) {
					t.Fatal("mutation", frame)
				}
				previous := state.Revision
				state, err = decode(current)
				if err != nil || state.Data.Frame != frame || state.Revision != previous+row.Ops {
					t.Fatal("clock or input skipped", frame, err)
				}
				row.Checksum = state.Data.Checksum
				if row.Checksum == "" {
					t.Fatal("missing checksum")
				}
				batch := state.Operations[len(state.Operations)-row.Ops:]
				expected, err := packOperations(batch)
				if err != nil {
					t.Fatal(err)
				}
				for _, op := range batch {
					n := payloadFor(op.Type).length
					if n != 12 && n != 16 && n != 20 {
						t.Fatal("unexpected operation length", n)
					}
					largest = max(largest, n)
					row.Payload += n
				}
				if base64.StdEncoding.DecodedLen(len(expected)) < row.Payload {
					t.Fatal("truncated operations")
				}
				for _, v := range views {
					if !reflect.DeepEqual(v, views[0]) {
						t.Fatal("readers disagree")
					}
					if v.Unchanged {
						if row.Ops != 0 || frame%20 == 0 {
							t.Fatal("lost stream update")
						}
						continue
					}
					body := v.Data.(map[string]any)
					ops, _ := body["operations"].(string)
					if body["state"] != nil || body["recover"] != nil || body["checksum"] != row.Checksum || ops != expected || !reflect.DeepEqual(body["sequences"], state.Data.Sequences) {
						t.Fatal("wrong frame projection", frame)
					}
				}
				cursor = views[0].Cursor
				samples = append(samples, row)
				times = append(times, row.ElapsedUs)
				elapsed += row.ElapsedUs
				commands += row.Ops
				if row.ElapsedUs > 50000 {
					over++
				}
			}
			slices.Sort(times)
			if commands < 8 || automated && commands == 8 {
				t.Fatal("missing moves or bot commands")
			}
			report["ops"], report["maximumOperationBytes"], report["frames"] = commands, largest, samples
			report["p50Us"], report["p95Us"], report["maxUs"], report["totalUs"], report["over50Ms"] = times[9], times[18], times[19], elapsed, over
			report["withinOneSecond"] = elapsed <= 1000000
			var before, after runtime.MemStats
			runtime.ReadMemStats(&before)
			for actor := range ctx.Players {
				v, err := module.StreamView(current, actor, cursor)
				if err != nil || !v.Unchanged || v.Data != nil {
					t.Fatal("unchanged projection", err)
				}
			}
			runtime.ReadMemStats(&after)
			allocated := after.TotalAlloc - before.TotalAlloc
			report["repeatedProjectionBytes"], report["finalBytes"] = allocated, len(current.Data)
			t.Log(name, elapsed, times, over, commands, allocated, len(current.Data))
			if allocated >= uint64(len(current.Data)) {
				t.Error("unchanged readers rebuilt a full state", allocated, len(current.Data))
			}
		})
	}
}

func TestPlatformFirstProjection(t *testing.T) {
	module, ctx, current := platformFrameRoom(t, false)
	initial := bytes.Clone(current.Data)
	ctx.Now = ctx.Now.Add(50 * time.Millisecond)
	next, err := module.OnTimer(ctx, current)
	if err != nil || !bytes.Equal(initial, current.Data) {
		t.Fatal("timer changed previous state", err)
	}
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for seat := range ctx.Players {
		view, err := module.StreamView(next, seat, "")
		if err != nil || view.Unchanged || view.Data.(map[string]any)["frame"] != 1201 {
			t.Fatal("first read", seat, err)
		}
		view.Data.(map[string]any)["sequences"].([]int)[0] = 999
	}
	runtime.ReadMemStats(&after)
	allocated := after.TotalAlloc - before.TotalAlloc
	full, err := decode(next)
	if err != nil {
		t.Fatal(err)
	}
	compare := func() {
		t.Helper()
		view, err := module.SyncSnapshot(next, 0)
		if err != nil || !bytes.Equal(view.(map[string]any)["state"].(json.RawMessage), full.Data.State) {
			t.Fatal("reader changed snapshot", err)
		}
		view.(map[string]any)["state"].(json.RawMessage)[0] = '!'
		meta, err := module.View(next, 0)
		if err != nil || !slices.Equal(meta.(map[string]any)["sequences"].([]int), full.Data.Sequences) {
			t.Fatal("reader changed sequences", err)
		}
	}
	compare()
	readCell(next.Data).Store(nil)
	compare()
	escaped := full
	escaped.Data.State = json.RawMessage(`{"text":"<A&B>"}`)
	marker, err := envelope(escaped, false)
	if err != nil {
		t.Fatal(err)
	}
	rememberState(marker, escaped)
	canonical, err := decode(marker)
	if err != nil || bytes.Equal(canonical.Data.State, escaped.Data.State) {
		t.Fatal("missing escaped fixture", err)
	}
	recovered, err := readState(marker)
	if err != nil || !bytes.Equal(recovered.Data.State, canonical.Data.State) {
		t.Fatal("escaped state differs", err)
	}
	large := marker
	large.Data = append(bytes.Clone(marker.Data), bytes.Repeat([]byte(" "), readLimit)...)
	cell := readCell(large.Data)
	previous := cell.Load()
	rememberState(large, canonical)
	if cell.Load() != previous {
		t.Fatal("oversized projection cached")
	}
	damaged := next
	damaged.Data = bytes.Clone(next.Data)
	damaged.Data[0] = '!'
	if _, err := module.View(damaged, 0); err == nil {
		t.Fatal("reused invalid snapshot")
	}
	report := map[string]any{"bytes": len(next.Data), "firstReadBytes": allocated, "seats": ctx.Players, "frame": full.Data.Frame}
	defer platformFrameReport(t, "first", report)
	if allocated >= uint64(len(next.Data)) {
		t.Errorf("initial readers rebuilt full state %d >= %d", allocated, len(next.Data))
	}
}

func TestPlatformFrameIsolation(t *testing.T) {
	module, ctx, current := platformFrameRoom(t, true)
	report := map[string]any{}
	defer platformFrameReport(t, "isolation", report)
	snapshot := func(m gameapi.Match) json.RawMessage {
		v, err := module.SyncSnapshot(m, 0)
		if err != nil {
			t.Fatal(err)
		}
		return v.(map[string]any)["state"].(json.RawMessage)
	}
	saved := bytes.Clone(current.Data)
	original := snapshot(current)
	copyState := bytes.Clone(original)
	original[0] = '!'
	view, err := module.View(current, 0)
	if err != nil {
		t.Fatal(err)
	}
	view.(map[string]any)["sequences"].([]int)[0] = 999
	if !bytes.Equal(copyState, snapshot(current)) || !bytes.Equal(saved, current.Data) {
		t.Fatal("mutable snapshot")
	}
	projection, err := module.StreamView(current, 0, "")
	if err != nil || projection.Data.(map[string]any)["sequences"].([]int)[0] != 1 {
		t.Fatal("aliased sequences", err)
	}
	a := openingAction(t, module, ctx, current, 0, input{Command: "move", X: 1200, Y: 900}, true)
	b := openingAction(t, module, ctx, current, 0, input{Command: "move", X: -2000, Y: -750}, true)
	if bytes.Equal(a.Data, b.Data) || deadlineChecksum(t, module, a) != deadlineChecksum(t, module, b) {
		t.Fatal("expected different queues at equivalent frame")
	}
	expected := make([]gameapi.Match, 2)
	for i, m := range []gameapi.Match{a, b} {
		fork := ctx
		expected[i] = advanceOpening(t, module, &fork, deadlineJSON(t, m), 1204)
	}
	if bytes.Equal(snapshot(expected[0]), snapshot(expected[1])) {
		t.Fatal("fork merged pending inputs")
	}
	damaged := deadlineJSON(t, a)
	if _, err := module.StreamView(damaged, 0, ""); err != nil {
		t.Fatal(err)
	}
	damaged.Data[0] = '!'
	if _, err := module.StreamView(damaged, 0, ""); err == nil {
		t.Fatal("same address, invalid bytes were reused")
	}
	if _, err := module.BotAction(ctx, damaged); err == nil {
		t.Fatal("invalid state proposed an input")
	}
	var group sync.WaitGroup
	for i, m := range []gameapi.Match{a, b} {
		group.Go(func() {
			frame := ctx
			frame.Now = ctx.Now.Add(200 * time.Millisecond)
			for step := range 4 {
				other := deadlineJSON(t, m)
				previous := bytes.Clone(other.Data)
				frame.Actor = 2 + i
				if _, err := module.BotAction(frame, other); err != nil {
					t.Error(err)
					return
				}
				frame.Actor = -1
				next, err := module.OnTimer(frame, other)
				if err != nil || !bytes.Equal(other.Data, previous) || !bytes.Equal(next.Data, expected[i].Data) {
					t.Error("inconsistent replay", step, i, err)
					return
				}
				for actor := range frame.Players {
					v, err := module.StreamView(next, actor, projection.Cursor)
					if err != nil || v.Unchanged || v.Data == nil {
						t.Error("projection", err)
						return
					}
					v.Data.(map[string]any)["sequences"].([]int)[0] = 991
				}
			}
		})
	}
	group.Wait()
	report["parallelReplays"] = 8
	report["bytes"] = len(saved)
	report["checksums"] = []string{deadlineChecksum(t, module, expected[0]), deadlineChecksum(t, module, expected[1])}
	report["cursor"] = projection.Cursor != ""
}
