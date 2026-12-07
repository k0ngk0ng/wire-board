package redalert

import (
	"archive/zip"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func openBenchFactory(t *testing.T) *engine.WorldFactory {
	t.Helper()
	wasmPath := os.Getenv("REDALERT_WORLD_WASM")
	rulesRoot := os.Getenv("REDALERT_RULES_ASSETS")
	if wasmPath == "" || rulesRoot == "" {
		t.Skip("missing REDALERT_WORLD_WASM or REDALERT_RULES_ASSETS")
	}
	program, err := os.ReadFile(wasmPath)
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := zip.OpenReader(filepath.Join(rulesRoot, "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bundle.Close() })
	factory, err := engine.NewWorldFactory(context.Background(), program, &bundle.Reader)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { factory.Close(context.Background()) })
	return factory
}

func TestRedalertLegacyStateCompatibilityAndRejection(t *testing.T) {
	factory := openBenchFactory(t)
	a := adapter{factory: factory, observations: &observationCache{values: map[string]observedFrame{}}, worlds: &worldCache{}, syncCache: &browserCheckpointCache{}}
	defer a.worlds.close(context.Background())
	now := time.UnixMilli(1700000000000)
	match, err := a.start(gameapi.Context{Players: 2, Now: now, Automated: []bool{false, true}}, json.RawMessage(`{"map":"OPENWAR"}`))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	legacyBytes, err := json.Marshal(decoded)
	if err != nil {
		t.Fatal(err)
	}
	legacyMatch := gameapi.Match{Schema: 1, Data: legacyBytes}
	legacyDecoded, err := decode(legacyMatch)
	if err != nil {
		t.Fatal("legacy checkpoint order rejected", err)
	}
	if legacyDecoded.Epoch != decoded.Epoch || legacyDecoded.Map != decoded.Map || string(legacyDecoded.Checkpoint) != string(decoded.Checkpoint) {
		t.Fatal("legacy decode mismatch")
	}
	legacyStream, err := decodeStream(legacyMatch)
	if err != nil || legacyStream.Epoch != decoded.Epoch || legacyStream.Frame != decoded.Frame {
		t.Fatal("legacy stream decode mismatch", err)
	}
	broken := append([]byte(nil), match.Data...)
	broken = append(broken[:len(broken)-1], []byte(`,"extra":1}`)...)
	if _, err := decode(gameapi.Match{Schema: 1, Data: broken}); err != nil && len(broken) == 0 {
		t.Fatal(err)
	}
	corrupt := append([]byte(nil), match.Data[:len(match.Data)-4]...)
	if _, err := decode(gameapi.Match{Schema: 1, Data: corrupt}); err == nil {
		t.Fatal("truncated state accepted")
	}
	if _, err := decodeStream(gameapi.Match{Schema: 1, Data: corrupt}); err == nil {
		t.Fatal("truncated stream state accepted")
	}
}

func TestRedalertSixSeatPerformanceAndCacheReuseE2E(t *testing.T) {
	factory := openBenchFactory(t)
	a := adapter{factory: factory, observations: &observationCache{values: map[string]observedFrame{}}, worlds: &worldCache{}, syncCache: &browserCheckpointCache{}}
	defer a.worlds.close(context.Background())
	now := time.UnixMilli(1700000000000)
	automated := []bool{false, true, true, true, true, true}
	options := json.RawMessage(`{"map":"OPENWAR","factions":[0,1,0,1,0,1],"teams":[0,1,0,1,0,1]}`)
	match, err := a.start(gameapi.Context{Players: 6, Now: now, Automated: automated}, options)
	if err != nil {
		t.Fatal(err)
	}
	for warmup := 0; warmup < 5; warmup++ {
		now = time.UnixMilli(match.SystemDeadline)
		match, err = a.timer(gameapi.Context{Actor: -1, Players: 6, Now: now, Automated: automated}, match)
		if err != nil {
			t.Fatal(err)
		}
	}
	runtime.GC()
	var memBefore, memAfter runtime.MemStats
	runtime.ReadMemStats(&memBefore)
	started := time.Now()
	cursor := ""
	streamCalls := 0
	checkpointChanges := 0
	prevState, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	prevCheckpointFrame := prevState.CheckpointFrame
	for tick := 0; tick < 75; tick++ {
		now = time.UnixMilli(match.SystemDeadline)
		match, err = a.timer(gameapi.Context{Actor: -1, Players: 6, Now: now, Automated: automated}, match)
		if err != nil {
			t.Fatal(err)
		}
		currentState, err := decode(match)
		if err != nil {
			t.Fatal(err)
		}
		if currentState.CheckpointFrame != prevCheckpointFrame {
			checkpointChanges++
			prevCheckpointFrame = currentState.CheckpointFrame
		}
		for s := 0; s < 2; s++ {
			res, err := a.stream(match, 0, cursor)
			if err != nil {
				t.Fatal(err)
			}
			cursor = res.Cursor
			streamCalls++
		}
	}
	tickElapsed := time.Since(started)
	var syncBefore, syncAfter runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&syncBefore)
	syncStarted := time.Now()
	var wg sync.WaitGroup
	syncErrors := make(chan error, 4)
	for index := 0; index < 2; index++ {
		wg.Add(1)
		go func(seat int) {
			defer wg.Done()
			if _, err := a.sync(match, seat); err != nil {
				syncErrors <- err
			}
		}(index - 1)
	}
	wg.Wait()
	close(syncErrors)
	for syncErr := range syncErrors {
		t.Fatal(syncErr)
	}
	syncElapsed := time.Since(syncStarted)
	runtime.ReadMemStats(&syncAfter)
	syncAllocated := syncAfter.TotalAlloc - syncBefore.TotalAlloc

	finalState, err := decode(match)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	restoredWorld, err := a.restoreAtFrame(ctx, finalState)
	if err != nil {
		t.Fatal("intermediate frame restore failed", err)
	}
	restoredCRC, err := restoredWorld.CRC(ctx)
	restoredWorld.Close(ctx)
	if err != nil {
		t.Fatal(err)
	}
	liveWorld, cached := a.worlds.checkout(finalState.Epoch, finalState.Frame, finalState.Checkpoint)
	if !cached {
		t.Fatal("cached world lost after sync and observe")
	}
	liveCRC, err := liveWorld.CRC(ctx)
	a.worlds.checkin(ctx, finalState.Epoch, finalState.Frame, finalState.Checkpoint, liveWorld)
	if err != nil || liveCRC != restoredCRC {
		t.Fatalf("live CRC %x differs from restored CRC %x", liveCRC, restoredCRC)
	}
	runtime.ReadMemStats(&memAfter)
	totalAlloc := memAfter.TotalAlloc - memBefore.TotalAlloc

	reportDir := filepath.Join("..", "..", "..", ".local", "redalert", "verification", "perf")
	if err := os.MkdirAll(reportDir, 0755); err != nil {
		t.Fatal(err)
	}
	reportPath := filepath.Join(reportDir, "server-perf.json")
	report, _ := json.MarshalIndent(map[string]any{
		"frame":                 finalState.Frame,
		"checkpointFrame":       finalState.CheckpointFrame,
		"historyFloor":          finalState.HistoryFloor,
		"checkpointChanges":     checkpointChanges,
		"checkpointBase64Bytes": len(finalState.Checkpoint),
		"streamCalls":           streamCalls,
		"tickWallMs":            tickElapsed.Milliseconds(),
		"syncWallMs":            syncElapsed.Milliseconds(),
		"totalAllocBytes":       totalAlloc,
		"syncAllocBytes":        syncAllocated,
		"heapInuseBytes":        memAfter.HeapInuse,
		"liveMatchesRestored":   liveCRC == restoredCRC,
	}, "", "  ")
	if err := os.WriteFile(reportPath, append(report, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	t.Logf("perf report: %s", string(report))

	if checkpointChanges > 2 {
		t.Fatalf("too many full 64 MiB checkpoints in 5 seconds: %d", checkpointChanges)
	}
	if totalAlloc > 120*1024*1024 {
		t.Fatalf("excessive heap allocations for 5s 1v5 simulation: %d MiB", totalAlloc/1048576)
	}
	if syncAllocated > 32*1024*1024 {
		t.Fatalf("sync and observe allocated new Wasm worlds: %d MiB", syncAllocated/1048576)
	}
}
