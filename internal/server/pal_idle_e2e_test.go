package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	pal "github.com/k0ngk0ng/wire-board/games/pal/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func palIdleModule(t *testing.T) gameapi.Module {
	t.Helper()
	directory := os.Getenv("PAL_OFFLINE_BUNDLE")
	if directory == "" {
		return palBoardModule(t)
	}
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := pal.OpenProductionBundle(t.Context(), os.DirFS(filepath.Join(root, directory)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { bundle.Close(context.Background()) })
	t.Logf("PAL offline runtime %s", bundle.Identity.BuildID)
	return bundle.Module
}

func TestPALIdleDialogueInputExpiryAndAutoplayE2E(t *testing.T) {
	module := palIdleModule(t)
	capability := reflect.ValueOf(module).FieldByName("PauseWhenOffline")
	if !capability.IsValid() || !capability.Bool() {
		t.Fatal("actual PAL module has not opted into offline suspension")
	}
	var timers atomic.Int64
	baseTimer := module.OnTimer
	module.OnTimer = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { timers.Add(1); return baseTimer(c, m) }
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("original PAL idle E2E")}})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(func() { ts.Close(); s.Close() })
	a := newClient(t, ts.URL)
	a.register("原版仙剑静止输入")
	conn := offlineSocket(t, a)
	defer conn.CloseNow()
	r := a.post("/api/rooms", map[string]any{"kind": "pal", "capacity": 1}, 201)
	id := r["id"].(string)
	a.command(current(a), "start", nil, 200)
	view := func() map[string]any { return current(a)["game"].(map[string]any)["data"].(map[string]any) }
	waitDialogue := func() map[string]any {
		t.Helper()
		deadline := time.Now().Add(20 * time.Second)
		for time.Now().Before(deadline) {
			v := view()
			if v["phase"] == "dialogue" {
				return v
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal("original opening did not reach a dialogue")
		return nil
	}
	v := waitDialogue()
	time.Sleep(120 * time.Millisecond)
	before := timers.Load()
	time.Sleep(160 * time.Millisecond)
	if timers.Load() != before {
		t.Fatal("manual dialogue still wakes a periodic timer")
	}
	s.mu.Lock()
	initial := cloneModuleMatch(*s.rooms[id].Module)
	s.mu.Unlock()
	if initial.SystemDeadline != 0 || !initial.PrivateSystemDeadline {
		t.Fatal("idle PAL deadline is still scheduled or publicly exposed")
	}
	snapshot, err := module.SyncSnapshot(initial, 0)
	if err != nil {
		t.Fatal(err)
	}
	fixture, err := json.Marshal(map[string]any{"snapshot": snapshot})
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join("..", "..", ".local", "pal", "offline-lifecycle")
	if err = os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "dialogue-fixture.json"), fixture, 0600); err != nil {
		t.Fatal(err)
	}
	local := v["local"].(map[string]any)
	seq := int64(local["seq"].(float64)) + 1
	s.mu.Lock()
	controlAt := s.rooms[id].gameNow(time.Now()).UnixMilli()
	s.mu.Unlock()
	a.command(current(a), "action", map[string]any{"type": "local_input", "epoch": local["generation"], "seq": seq, "direction": 4, "keys": 1, "boundary": "future-dialogue-boundary", "controlAt": controlAt}, 200)
	s.mu.Lock()
	pending := cloneModuleMatch(*s.rooms[id].Module)
	s.mu.Unlock()
	var payload struct {
		Local struct{ Queue []struct{ At int64 } }
	}
	if err = json.Unmarshal(pending.Data, &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Local.Queue) != 1 || pending.SystemDeadline != payload.Local.Queue[0].At+1001 {
		t.Fatal("future input lacks its exact 1000ms expiry boundary")
	}
	time.Sleep(450 * time.Millisecond)
	if timers.Load() != before {
		t.Fatal("future input resumed a periodic polling loop")
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		v = view()
		if int64(v["local"].(map[string]any)["discardedSeq"].(float64)) == seq {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if int64(v["local"].(map[string]any)["discardedSeq"].(float64)) != seq {
		t.Fatal("future input did not expire")
	}
	if timers.Load()-before != 1 {
		t.Fatal("input expiry was not a single wakeup", timers.Load()-before)
	}
	local = v["local"].(map[string]any)
	oldPrompt := v["dialogue"].(map[string]any)["id"]
	s.mu.Lock()
	controlAt = s.rooms[id].gameNow(time.Now()).UnixMilli()
	s.mu.Unlock()
	a.command(current(a), "action", map[string]any{"type": "local_input", "epoch": local["generation"], "seq": seq + 1, "direction": 4, "keys": 1, "boundary": local["boundary"], "controlAt": controlAt}, 200)
	v = waitDialogue()
	if v["dialogue"].(map[string]any)["id"] == oldPrompt {
		t.Fatal("idle dialogue could not be awakened by actual local input")
	}
	oldPrompt = v["dialogue"].(map[string]any)["id"]
	setAutoPlay(a, current(a), true, 200)
	deadline = time.Now().Add(3 * time.Second)
	advanced := false
	for time.Now().Before(deadline) {
		v = view()
		if v["phase"] != "dialogue" || v["dialogue"].(map[string]any)["id"] != oldPrompt {
			advanced = true
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !advanced {
		t.Fatal("enabling autoplay did not wake the idle dialogue")
	}
	setAutoPlay(a, current(a), false, 200)
	waitDialogue()
	time.Sleep(120 * time.Millisecond)
	count := timers.Load()
	time.Sleep(160 * time.Millisecond)
	if timers.Load() != count {
		t.Fatal("cancelled autoplay left a manual-dialogue polling loop")
	}
	a.command(current(a), "save", nil, 200)
	count = timers.Load()
	time.Sleep(160 * time.Millisecond)
	if timers.Load() != count || a.state()["room"] != nil {
		t.Fatal("saved original PAL still runs")
	}
	offlineEvidence(t, map[string]any{"passed": true, "originalDialogueIdle": true, "futureInputExpiryCalls": 1, "localInputWakes": true, "autoplayWakes": true, "cancelAutoplayReturnsIdle": true, "savedZeroTicks": true})
}

func TestPALOfflineFieldFreezesNativeStateAndRecoversE2E(t *testing.T) {
	module := palFieldCheckpointModule(palIdleModule(t))
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("original PAL offline field")}})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(func() { ts.Close(); s.Close() })
	a := newClient(t, ts.URL)
	a.register("原版仙剑离线场景")
	conn := offlineSocket(t, a)
	r := a.post("/api/rooms", map[string]any{"kind": "pal", "capacity": 1}, 201)
	id := r["id"].(string)
	a.command(current(a), "start", nil, 200)
	a.command(current(a), "save", nil, 200)
	a.post("/api/saves/"+id+"/resume", map[string]any{}, 200)
	s.mu.Lock()
	checkpointBefore := bytes.Clone(s.rooms[id].Checkpoint.Match.Data)
	s.mu.Unlock()
	conn.CloseNow()
	offlineWait(t, func() bool { s.mu.Lock(); defer s.mu.Unlock(); return offlineAt(s.rooms[id]) > 0 })
	s.mu.Lock()
	frozen := cloneModuleMatch(*s.rooms[id].Module)
	clock := s.rooms[id].gameNow(time.Now()).UnixMilli()
	matchID := s.rooms[id].MatchID
	s.mu.Unlock()
	time.Sleep(220 * time.Millisecond)
	s.mu.Lock()
	same := bytes.Equal(frozen.Data, s.rooms[id].Module.Data) && s.rooms[id].gameNow(time.Now()).UnixMilli() == clock
	s.mu.Unlock()
	if !same {
		t.Fatal("offline original field state or logical clock advanced")
	}
	reconnected := offlineSocket(t, a)
	defer reconnected.CloseNow()
	s.mu.Lock()
	resumed := cloneModuleMatch(*s.rooms[id].Module)
	stillID := s.rooms[id].MatchID
	checkpointPreserved := bytes.Equal(checkpointBefore, s.rooms[id].Checkpoint.Match.Data)
	s.mu.Unlock()
	var oldBody, newBody struct {
		Native []byte
		Local  struct{ Generation uint64 }
	}
	if err = json.Unmarshal(frozen.Data, &oldBody); err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(resumed.Data, &newBody); err != nil {
		t.Fatal(err)
	}
	if stillID != matchID || !checkpointPreserved || newBody.Local.Generation <= oldBody.Local.Generation {
		t.Fatal("recovery reset the match or retained stale input generation")
	}
	offlineEvidence(t, map[string]any{"passed": true, "originalFieldNativeFrozen": true, "clockFrozen": true, "sameMatch": true, "manualCheckpointPreserved": true, "oldGeneration": oldBody.Local.Generation, "newGeneration": newBody.Local.Generation})
}
