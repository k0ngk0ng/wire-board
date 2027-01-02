package studio

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func buildAdversarialStreamGuest(t *testing.T, legacy bool) []byte {
	t.Helper()
	guestSource := `package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

var leakedSecret string
var leakedMap = map[string]int{"seed": 1}
var retainedGrowth []byte

func Module() gameapi.Module {
	noop := func(_ gameapi.Context, m gameapi.Match) (gameapi.Match, error) { return m, nil }
	return gameapi.Module{
		ID: "realtime", Name: "隔离测试", MinPlayers: 2, MaxPlayers: 2, Realtime: true,
		Configure: func(_ int, o json.RawMessage) (json.RawMessage, error) { return o, nil },
		Start: func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
			return gameapi.Match{Data: o, Actors: []int{0, 1}, SystemDeadline: c.Now.UnixMilli() + 50}, nil
		},
		Apply: func(_ gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
			var cmd struct {
				Mode   string ` + "`json:\"mode\"`" + `
				Secret string ` + "`json:\"secret\"`" + `
				Bytes  int    ` + "`json:\"bytes\"`" + `
			}
			if json.Unmarshal(a, &cmd) != nil {
				return m, errors.New("bad")
			}
			switch cmd.Mode {
			case "leak":
				prev := leakedSecret
				prevCount := len(leakedMap)
				leakedSecret = cmd.Secret
				leakedMap[cmd.Secret] = prevCount + 1
				raw, _ := json.Marshal(map[string]any{"prev": prev, "mapLen": prevCount, "written": cmd.Secret})
				m.Data = raw
				return m, nil
			case "stdin":
				extra, err := io.ReadAll(os.Stdin)
				raw, _ := json.Marshal(map[string]any{"extraLen": len(extra), "eof": err == nil})
				m.Data = raw
				return m, nil
			case "stdout":
				fmt.Print("corrupted-stdout")
				return m, nil
			case "loop":
				for {
				}
			case "panic":
				panic("controlled-guest-panic")
			case "grow":
				size := cmd.Bytes
				if size <= 0 {
					size = 16 << 20
				}
				retainedGrowth = make([]byte, size)
				retainedGrowth[0] = 0x42
				retainedGrowth[size-1] = 0x99
				raw, _ := json.Marshal(map[string]any{"grew": size, "tail": int(retainedGrowth[size-1])})
				m.Data = raw
				return m, nil
			}
			return m, errors.New("unknown")
		},
		View: func(m gameapi.Match, _ int) (any, error) {
			return map[string]any{"data": m.Data, "leaked": leakedSecret, "mapLen": len(leakedMap)}, nil
		},
		OnTimer: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			m.SystemDeadline = c.Now.UnixMilli() + 50
			return m, nil
		},
		BotAction: func(gameapi.Context, gameapi.Match) (json.RawMessage, error) {
			return json.RawMessage(` + "`{\"mode\":\"leak\",\"secret\":\"bot\"}`" + `), nil
		},
		Reclaim: noop,
	}
}
`
	guestPath := filepath.Join(t.TempDir(), "module.go")
	if err := os.WriteFile(guestPath, []byte(guestSource), 0600); err != nil {
		t.Fatal(err)
	}
	var transform func([]byte) []byte
	if legacy {
		transform = func(bridge []byte) []byte {
			return bytes.ReplaceAll(bridge, []byte(`"streamBridge": true,`), []byte(``))
		}
	}
	return compileRealtimeGuest(t, guestPath, transform)
}

func loadAdversarialRuntime(t *testing.T, legacy bool) *Runtime {
	t.Helper()
	code := buildAdversarialStreamGuest(t, legacy)
	spec := Spec{ID: "streamtest", Source: "realtime", Title: "流式隔离", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "隔离", Guide: "测试", Players: []int{2}, Options: json.RawMessage("{}")}
	rt, err := Load(t.Context(), spec, Output{Program: code, Digest: Digest(code)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rt.Close)
	return rt
}

func TestSnapshotMemoryResetAndClose(t *testing.T) {
	const limit = 40 << 20
	const active = 36 << 20
	mem := newSnapshotMemory(limit)
	defer mem.close()
	lin := mem.Allocate(active, limit)
	buf := lin.Reallocate(active)
	if len(buf) != active {
		t.Fatalf("unexpected initial size %d", len(buf))
	}
	buf[0] = 0x11
	buf[4096] = 0x22
	buf[1<<20] = 0x33
	buf[active-4096] = 0x44
	buf[active-1] = 0x55
	if err := mem.captureSnapshot(); err != nil {
		t.Fatal(err)
	}
	if mem.snapSize() != active || mem.grew() {
		t.Fatalf("unexpected snapshot state size=%d grew=%v", mem.snapSize(), mem.grew())
	}
	for range 3 {
		buf[0] = 0xaa
		buf[4096] = 0xbb
		buf[1<<20] = 0xcc
		buf[16<<20] = 0xdd
		buf[(16<<20)+4095] = 0xde
		buf[active-4096] = 0xee
		buf[active-1] = 0xff
		if err := mem.reset(); err != nil {
			t.Fatal(err)
		}
		if buf[0] != 0x11 || buf[4096] != 0x22 || buf[1<<20] != 0x33 || buf[16<<20] != 0 || buf[(16<<20)+4095] != 0 || buf[active-4096] != 0x44 || buf[active-1] != 0x55 {
			t.Fatalf("snapshot reset failed: %x %x %x %x %x %x %x", buf[0], buf[4096], buf[1<<20], buf[16<<20], buf[(16<<20)+4095], buf[active-4096], buf[active-1])
		}
	}
	grown := lin.Reallocate(active + 65536)
	if len(grown) != active+65536 || !mem.grew() {
		t.Fatalf("growth not tracked: len=%d grew=%v", len(grown), mem.grew())
	}
	if lin.Reallocate(limit+1) != nil {
		t.Fatal("reallocate exceeded limit")
	}
	mem.close()
	mem.close()
}

func TestSnapshotMemoryEdgeLayouts(t *testing.T) {
	t.Run("all-zero", func(t *testing.T) {
		const size = 2 << 20
		mem := newSnapshotMemory(4 << 20)
		defer mem.close()
		buf := mem.Allocate(size, 4<<20).Reallocate(size)
		if err := mem.captureSnapshot(); err != nil {
			t.Fatal(err)
		}
		buf[0] = 0x77
		buf[1<<20] = 0x88
		buf[size-1] = 0x99
		if err := mem.reset(); err != nil {
			t.Fatal(err)
		}
		if buf[0] != 0 || buf[1<<20] != 0 || buf[size-1] != 0 {
			t.Fatal("all-zero layout retained dirty bytes")
		}
	})
	t.Run("all-nonzero", func(t *testing.T) {
		const size = 256 << 10
		mem := newSnapshotMemory(1 << 20)
		defer mem.close()
		buf := mem.Allocate(size, 1<<20).Reallocate(size)
		for offset := 0; offset < size; offset += 4096 {
			buf[offset] = byte(offset/4096 + 1)
		}
		if err := mem.captureSnapshot(); err != nil {
			t.Fatal(err)
		}
		for offset := 0; offset < size; offset += 4096 {
			buf[offset] = 0xee
		}
		if err := mem.reset(); err != nil {
			t.Fatal(err)
		}
		for offset := 0; offset < size; offset += 4096 {
			if buf[offset] != byte(offset/4096+1) {
				t.Fatalf("all-nonzero restore mismatch at %d", offset)
			}
		}
	})
}

func TestSnapshotMemoryCompactCushionAndMixedZeroSpans(t *testing.T) {
	const limit = 42 << 20
	const total = 38 << 20
	mem := newSnapshotMemory(limit)
	defer mem.close()
	buf := mem.Allocate(total, limit).Reallocate(total)
	if len(buf) != total {
		t.Fatalf("unexpected allocation size %d", len(buf))
	}
	buf[0] = 0x11
	buf[1<<20] = 0x22
	buf[34<<20] = 0x33
	buf[(34<<20)+(256<<10)] = 0x44
	active, zeros := partitionSnapshotSpans(buf)
	var activeBytes uint64
	for _, span := range active {
		activeBytes += span.end - span.start
	}
	if activeBytes >= 2<<20 {
		t.Fatalf("active snapshot spans too wide: %d bytes", activeBytes)
	}
	var largeZeros, smallZeros int
	for _, span := range zeros {
		if span.end-span.start >= madviseZeroMinBytes {
			largeZeros++
		} else {
			smallZeros++
		}
	}
	if largeZeros != 1 || smallZeros < 1 {
		t.Fatalf("expected 1 large and >=1 small zero span, got large=%d small=%d zeros=%+v", largeZeros, smallZeros, zeros)
	}
	if err := mem.captureSnapshot(); err != nil {
		t.Fatal(err)
	}
	for range 4 {
		buf[0] = 0xaa
		buf[1<<20] = 0xbb
		buf[16<<20] = 0xcc
		buf[34<<20] = 0xdd
		buf[(34<<20)+(256<<10)] = 0xee
		buf[36<<20] = 0x77
		buf[total-4096] = 0x88
		buf[total-1] = 0x99
		if err := mem.reset(); err != nil {
			t.Fatal(err)
		}
		if buf[0] != 0x11 || buf[1<<20] != 0x22 || buf[16<<20] != 0 || buf[34<<20] != 0x33 || buf[(34<<20)+(256<<10)] != 0x44 || buf[36<<20] != 0 || buf[total-4096] != 0 || buf[total-1] != 0 {
			t.Fatalf("mixed zero span reset failed: %x %x %x %x %x %x %x %x", buf[0], buf[1<<20], buf[16<<20], buf[34<<20], buf[(34<<20)+(256<<10)], buf[36<<20], buf[total-4096], buf[total-1])
		}
	}
}

func TestStreamWorkerIsolationAndRecovery(t *testing.T) {
	rt := loadAdversarialRuntime(t, false)
	if !rt.streamBridge {
		t.Fatal("expected streaming bridge to be enabled")
	}
	rt.callTimeout = 250 * time.Millisecond
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: []bool{false, false}, Version: 1, Now: time.UnixMilli(1800000000000)}
	match, err := rt.Module.Start(ctx, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	for round := range 6 {
		action := json.RawMessage(fmt.Sprintf(`{"mode":"leak","secret":"room-%d"}`, round))
		next, err := rt.Module.Apply(ctx, match, action)
		if err != nil {
			t.Fatal(err)
		}
		var out struct {
			Prev    string `json:"prev"`
			MapLen  int    `json:"mapLen"`
			Written string `json:"written"`
		}
		if err := json.Unmarshal(next.Data, &out); err != nil {
			t.Fatal(err)
		}
		if out.Prev != "" || out.MapLen != 1 || out.Written != fmt.Sprintf("room-%d", round) {
			t.Fatalf("global or heap state leaked at round %d: %+v", round, out)
		}
		viewRaw, err := rt.Module.View(next, 0)
		if err != nil {
			t.Fatal(err)
		}
		var view struct {
			Leaked string `json:"leaked"`
			MapLen int    `json:"mapLen"`
		}
		if err := json.Unmarshal(viewRaw.(json.RawMessage), &view); err != nil || view.Leaked != "" || view.MapLen != 1 {
			t.Fatalf("view saw leaked state: %+v %v", view, err)
		}
	}
	stdinRes, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"stdin"}`))
	if err != nil {
		t.Fatal(err)
	}
	var stdinOut struct {
		ExtraLen int  `json:"extraLen"`
		EOF      bool `json:"eof"`
	}
	if err := json.Unmarshal(stdinRes.Data, &stdinOut); err != nil || stdinOut.ExtraLen != 0 || !stdinOut.EOF {
		t.Fatalf("stdin read leaked next frame: %+v %v", stdinOut, err)
	}
	if _, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"stdout"}`)); err == nil {
		t.Fatal("stray stdout output was accepted")
	}
	if _, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"panic"}`)); err == nil {
		t.Fatal("guest panic succeeded")
	}
	started := time.Now()
	if _, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"loop"}`)); err == nil {
		t.Fatal("infinite loop succeeded")
	}
	if elapsed := time.Since(started); elapsed > 1200*time.Millisecond {
		t.Fatalf("infinite loop took too long to terminate: %v", elapsed)
	}
	grown, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"grow","bytes":20971520}`))
	if err != nil {
		t.Fatalf("memory growth call failed: %v", err)
	}
	var growOut struct {
		Grew int `json:"grew"`
		Tail int `json:"tail"`
	}
	if err := json.Unmarshal(grown.Data, &growOut); err != nil || growOut.Grew != 20971520 || growOut.Tail != 0x99 {
		t.Fatalf("unexpected growth output: %+v %v", growOut, err)
	}
	after, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"leak","secret":"post-recovery"}`))
	if err != nil {
		t.Fatalf("runtime failed to recover after errors and growth: %v", err)
	}
	var post struct {
		Prev    string `json:"prev"`
		MapLen  int    `json:"mapLen"`
		Written string `json:"written"`
	}
	if err := json.Unmarshal(after.Data, &post); err != nil || post.Prev != "" || post.MapLen != 1 || post.Written != "post-recovery" {
		t.Fatalf("unexpected post-recovery state: %+v %v", post, err)
	}
}

func TestStreamWorkerConcurrencyAndClose(t *testing.T) {
	rt := loadAdversarialRuntime(t, false)
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: []bool{false, false}, Version: 1, Now: time.UnixMilli(1800000000000)}
	match, err := rt.Module.Start(ctx, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for worker := range 8 {
		wg.Go(func() {
			for step := range 20 {
				secret := fmt.Sprintf("w%d-s%d", worker, step)
				action := json.RawMessage(fmt.Sprintf(`{"mode":"leak","secret":%q}`, secret))
				if step == 10 && worker == 0 {
					_, _ = rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"panic"}`))
					continue
				}
				next, err := rt.Module.Apply(ctx, match, action)
				if err != nil {
					t.Errorf("concurrent apply failed: %v", err)
					return
				}
				var out struct {
					Prev    string `json:"prev"`
					MapLen  int    `json:"mapLen"`
					Written string `json:"written"`
				}
				if err := json.Unmarshal(next.Data, &out); err != nil || out.Prev != "" || out.MapLen != 1 || out.Written != secret {
					t.Errorf("concurrent isolation mismatch: %+v want %s", out, secret)
					return
				}
			}
		})
	}
	wg.Wait()
	rt.Close()
	if _, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"leak","secret":"after-close"}`)); err == nil {
		t.Fatal("call succeeded after runtime close")
	}
	if rt.workerCount() != 0 {
		t.Fatalf("workers remained live after close: %d", rt.workerCount())
	}
}

func TestLegacyBridgeWithoutStreamSupportFallsBackCleanly(t *testing.T) {
	rt := loadAdversarialRuntime(t, true)
	if rt.streamBridge {
		t.Fatal("legacy guest should not enable streaming bridge")
	}
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: []bool{false, false}, Version: 1, Now: time.UnixMilli(1800000000000)}
	match, err := rt.Module.Start(ctx, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	next, err := rt.Module.Apply(ctx, match, json.RawMessage(`{"mode":"leak","secret":"legacy-ok"}`))
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Prev    string `json:"prev"`
		Written string `json:"written"`
	}
	if err := json.Unmarshal(next.Data, &out); err != nil || out.Prev != "" || out.Written != "legacy-ok" {
		t.Fatalf("legacy fallback mismatch: %+v %v", out, err)
	}
}

func TestStreamWorkerReusesWarmedWorkerForRealtimeStarter(t *testing.T) {
	starterModule, err := os.ReadFile("../../sdk/studio/starters/realtime/server/module.go.in")
	if err != nil {
		t.Fatal(err)
	}
	starterClient, err := os.ReadFile("../../sdk/studio/starters/realtime/server/client.go.in")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	modulePath := filepath.Join(dir, "module.go")
	clientPath := filepath.Join(dir, "client.go")
	if err := os.WriteFile(modulePath, starterModule, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(clientPath, starterClient, 0600); err != nil {
		t.Fatal(err)
	}
	code := compileRealtimeGuestFiles(t, map[string]string{
		"games/realtime/server/module.go": modulePath,
		"games/realtime/server/client.go": clientPath,
	}, func(bridge []byte) []byte {
		return bytes.ReplaceAll(bridge, []byte("PREDICTION_ENABLED"), []byte("true"))
	})
	spec := Spec{ID: "starterreuse", Source: "realtime", Title: "复用验收", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "复用", Guide: "测试", Players: []int{2}, Options: json.RawMessage("{}"), Prediction: true}
	rt, err := Load(t.Context(), spec, Output{Program: code, Browser: []byte{0, 97, 115, 109, 1, 0, 0, 0}, Digest: Digest(code)})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	if !rt.streamBridge {
		t.Fatal("realtime starter should enable streaming bridge")
	}
	now := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: []bool{false, true}, Version: 1, Now: now}
	match, err := rt.Module.Start(ctx, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if rt.workerCount() != 1 {
		t.Fatalf("expected warmed worker reuse after Start, got live workers=%d", rt.workerCount())
	}
	if _, err := rt.Module.SyncSnapshot(match, 0); err != nil {
		t.Fatal(err)
	}
	if rt.workerCount() != 1 {
		t.Fatalf("expected warmed worker reuse after SyncSnapshot, got live workers=%d", rt.workerCount())
	}
	cursor := ""
	for step := range 10 {
		if _, err := rt.Module.View(match, 0); err != nil {
			t.Fatal(err)
		}
		if rt.workerCount() != 1 {
			t.Fatalf("worker discarded after View step %d: live=%d", step, rt.workerCount())
		}
		streamed, err := rt.Module.StreamView(match, 0, cursor)
		if err != nil {
			t.Fatal(err)
		}
		cursor = streamed.Cursor
		if rt.workerCount() != 1 {
			t.Fatalf("worker discarded after StreamView step %d: live=%d", step, rt.workerCount())
		}
		ctx.Actor = -1
		ctx.Now = time.UnixMilli(match.SystemDeadline)
		match, err = rt.Module.OnTimer(ctx, match)
		if err != nil {
			t.Fatal(err)
		}
		if rt.workerCount() != 1 {
			t.Fatalf("worker discarded after OnTimer step %d: live=%d", step, rt.workerCount())
		}
	}
	ctx.Actor = 1
	if _, err := rt.Module.BotAction(ctx, match); err != nil {
		t.Fatal(err)
	}
	if rt.workerCount() != 1 {
		t.Fatalf("worker discarded after BotAction: live=%d", rt.workerCount())
	}
	rt.Close()
	if rt.workerCount() != 0 {
		t.Fatalf("workers remained after Close: %d", rt.workerCount())
	}
}

func TestResidentZeroRunsAndStdlibSyscallContract(t *testing.T) {
	const page = uint64(4096)
	const start = uint64(64 << 10)
	const end = start + 10*page
	if runs := residentZeroRuns(make([]byte, 10), start, end, page); len(runs) != 0 {
		t.Fatalf("expected zero runs for non-resident vector, got %+v", runs)
	}
	highBitsOnly := []byte{0xfe, 0x02, 0x80, 0x00, 0xfc, 0x04, 0x08, 0x10, 0x20, 0x40}
	if runs := residentZeroRuns(highBitsOnly, start, end, page); len(runs) != 0 {
		t.Fatalf("expected zero runs when residency bit 0 is unset, got %+v", runs)
	}
	mixed := []byte{0x01, 0x00, 0x03, 0x01, 0xff, 0x00, 0x00, 0x01, 0xfe, 0x05}
	got := residentZeroRuns(mixed, start, end, page)
	want := []zeroSpan{
		{start: start, end: start + page},
		{start: start + 2*page, end: start + 5*page},
		{start: start + 7*page, end: start + 8*page},
		{start: start + 9*page, end: end},
	}
	if len(got) != len(want) {
		t.Fatalf("unexpected resident run count: got %+v want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("run %d mismatch: got %+v want %+v", i, got[i], want[i])
		}
	}
	clamped := residentZeroRuns([]byte{0x01, 0x01}, start, start+page+512, page)
	if len(clamped) != 1 || clamped[0].start != start || clamped[0].end != start+page+512 {
		t.Fatalf("clamped run mismatch: %+v", clamped)
	}
	linuxSrc, err := os.ReadFile("realtime_snapshot_linux.go")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(linuxSrc, []byte("golang.org/x/sys/unix")) {
		t.Fatal("realtime_snapshot_linux.go must use stdlib syscall instead of golang.org/x/sys/unix")
	}
	if !bytes.Contains(linuxSrc, []byte("mincoreZeroMinBytes")) {
		t.Fatal("realtime_snapshot_linux.go must guard sub-8MiB zero spans with mincoreZeroMinBytes")
	}
	goMod, err := os.ReadFile("../../go.mod")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(goMod, []byte("\tgolang.org/x/sys v0.41.0\n")) {
		t.Fatal("go.mod must not promote golang.org/x/sys to a direct dependency")
	}
}

func TestStreamBridgePregrownStackAndFastOpsReuseSingleWorker(t *testing.T) {
	bridgeSrc, err := os.ReadFile("../../sdk/studio/build/bridge.go.in")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(bridgeSrc, []byte("go func(raw []byte)")) {
		t.Fatal("bridge.go.in should not spawn a goroutine per streaming request")
	}
	starterModule, err := os.ReadFile("../../sdk/studio/starters/realtime/server/module.go.in")
	if err != nil {
		t.Fatal(err)
	}
	starterClient, err := os.ReadFile("../../sdk/studio/starters/realtime/server/client.go.in")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	modulePath := filepath.Join(dir, "module.go")
	clientPath := filepath.Join(dir, "client.go")
	if err := os.WriteFile(modulePath, starterModule, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(clientPath, starterClient, 0600); err != nil {
		t.Fatal(err)
	}
	code := compileRealtimeGuestFiles(t, map[string]string{
		"games/realtime/server/module.go": modulePath,
		"games/realtime/server/client.go": clientPath,
	}, func(bridge []byte) []byte {
		return bytes.ReplaceAll(bridge, []byte("PREDICTION_ENABLED"), []byte("true"))
	})
	spec := Spec{ID: "fastbridge", Source: "realtime", Title: "高速桥接", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "高速", Guide: "测试", Players: []int{2}, Options: json.RawMessage("{}"), Prediction: true}
	rt, err := Load(t.Context(), spec, Output{Program: code, Browser: []byte{0, 97, 115, 109, 1, 0, 0, 0}, Digest: Digest(code)})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close()
	slot := &Slot{}
	slot.Activate(rt)
	now := time.UnixMilli(1800000000000)
	ctx := gameapi.Context{Actor: 0, Players: 2, Automated: []bool{false, true}, Version: 1, RequestedVersion: 1, Now: now}
	match, err := slot.Module().Start(ctx, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	snap, err := slot.Module().SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	snapRaw, _ := json.Marshal(snap)
	var snapBody struct {
		View struct {
			View struct {
				Epoch string `json:"epoch"`
			} `json:"view"`
		} `json:"view"`
	}
	if err := json.Unmarshal(snapRaw, &snapBody); err != nil || snapBody.View.View.Epoch == "" {
		t.Fatalf("invalid snapshot: %s %v", snapRaw, err)
	}
	cursor := ""
	for step := range 30 {
		if step%6 == 0 {
			seq := step/6 + 1
			act := json.RawMessage(fmt.Sprintf(`{"type":"input","epoch":%q,"sequence":%d,"buttons":%d,"frame":%d}`, snapBody.View.View.Epoch, seq, seq%2+1, step*3+1))
			ctx.Actor = 0
			ctx.Version = step + 2
			ctx.RequestedVersion = ctx.Version
			ctx.InputReceivedAt = ctx.Now
			next, isInput, err := slot.ApplyInputAtomic(ctx, match, act)
			if err != nil || !isInput {
				t.Fatalf("atomic input failed at step %d: isInput=%v err=%v", step, isInput, err)
			}
			match = next
		}
		ctx.Actor = 1
		botAct, err := slot.Module().BotAction(ctx, match)
		if err != nil || botAct != nil {
			t.Fatalf("automated bot returned unexpected action at step %d: %s %v", step, botAct, err)
		}
		ctx.Actor = -1
		ctx.Now = time.UnixMilli(match.SystemDeadline)
		match, err = slot.Module().OnTimer(ctx, match)
		if err != nil {
			t.Fatalf("OnTimer failed at step %d: %v", step, err)
		}
		s1, err := slot.Module().StreamView(match, 0, cursor)
		if err != nil || s1.Unchanged || s1.Cursor == "" {
			t.Fatalf("StreamView changed failed at step %d: %+v %v", step, s1, err)
		}
		cursor = s1.Cursor
		s2, err := slot.Module().StreamView(match, 0, cursor)
		if err != nil || !s2.Unchanged {
			t.Fatalf("StreamView unchanged failed at step %d: %+v %v", step, s2, err)
		}
		if rt.workerCount() != 1 {
			t.Fatalf("worker was evicted at step %d: live=%d", step, rt.workerCount())
		}
	}
}
