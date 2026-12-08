package server

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type offlinePosition struct {
	Room       int   `json:"room"`
	Frames     int   `json:"frames"`
	Held       int   `json:"held"`
	Generation int   `json:"generation"`
	Clock      int64 `json:"clock"`
}

type offlineFixture struct {
	s       *Server
	ts      *httptest.Server
	cfg     Config
	serial  atomic.Int32
	timers  atomic.Int64
	block   atomic.Bool
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func offlineCapability(t *testing.T, module *gameapi.Module, enabled bool) {
	t.Helper()
	field := reflect.ValueOf(module).Elem().FieldByName("PauseWhenOffline")
	if !field.IsValid() || field.Kind() != reflect.Bool {
		t.Fatal("offline pause capability is missing")
	}
	field.SetBool(enabled)
}

func offlineEvidence(t *testing.T, data any) {
	t.Helper()
	dir := filepath.Join("..", "..", ".local", "pal", "offline-lifecycle")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	raw, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, t.Name()+".json"), append(raw, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
}

func newOfflineFixture(t *testing.T, enabled bool) *offlineFixture {
	t.Helper()
	f := &offlineFixture{entered: make(chan struct{}, 1), release: make(chan struct{})}
	module := realtimeFixture(true, time.Hour, 0, "")
	module.ID, module.Name, module.MinPlayers, module.MaxPlayers = "offline-fixture", "离线冻结验收", 1, 1
	module.SupportsSave = true
	module.BotAction, module.Reclaim = nil, nil
	offlineCapability(t, &module, enabled)
	decode := func(m gameapi.Match) (offlinePosition, error) {
		var v offlinePosition
		err := json.Unmarshal(m.Data, &v)
		return v, err
	}
	encode := func(m gameapi.Match, v offlinePosition) (gameapi.Match, error) {
		raw, err := json.Marshal(v)
		m.Data = raw
		return m, err
	}
	module.Start = func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
		m := gameapi.Match{Schema: 1, Unrated: true, Actors: []int{0}, Attention: []int{}, SystemDeadline: c.Now.Add(20 * time.Millisecond).UnixMilli()}
		return encode(m, offlinePosition{Room: int(f.serial.Add(1)), Clock: c.Now.UnixMilli(), Generation: 1})
	}
	module.Apply = func(c gameapi.Context, m gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
		v, err := decode(m)
		if err != nil {
			return m, err
		}
		var input struct{ Drive int }
		if err = json.Unmarshal(raw, &input); err != nil {
			return m, err
		}
		v.Held = input.Drive
		return encode(m, v)
	}
	module.OnTimer = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
		v, err := decode(m)
		if err != nil {
			return m, err
		}
		f.timers.Add(1)
		v.Frames++
		v.Clock = c.Now.UnixMilli()
		m.SystemDeadline = c.Now.Add(20 * time.Millisecond).UnixMilli()
		return encode(m, v)
	}
	module.Restore = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
		v, err := decode(m)
		if err != nil {
			return m, err
		}
		if v.Room == 2 && f.block.Load() {
			select {
			case f.entered <- struct{}{}:
			default:
			}
			<-f.release
		}
		v.Held = 0
		v.Generation++
		v.Clock = c.Now.UnixMilli()
		m.SystemDeadline = c.Now.Add(20 * time.Millisecond).UnixMilli()
		return encode(m, v)
	}
	module.SaveControl = func(_ gameapi.Context, m gameapi.Match, saving bool) (gameapi.Match, error) {
		m.Paused = saving
		if saving {
			m.SystemDeadline = 0
			m.Actors = []int{}
			m.Attention = []int{}
		}
		return m, nil
	}
	module.ResumeSaved = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
		m.Paused = false
		m.Actors = []int{0}
		m.SystemDeadline = c.Now.Add(20 * time.Millisecond).UnixMilli()
		return m, nil
	}
	module.View = func(m gameapi.Match, _ int) (any, error) { return decode(m) }
	module.SyncSnapshot = module.View
	module.StreamView = func(m gameapi.Match, viewer int, _ string) (gameapi.StreamViewResult, error) {
		v, err := module.View(m, viewer)
		return gameapi.StreamViewResult{Data: v}, err
	}
	module.AcceptStale = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
	f.cfg = Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}
	var err error
	f.s, err = New(f.cfg, fstest.MapFS{"index.html": {Data: []byte("offline lifecycle E2E")}})
	if err != nil {
		t.Fatal(err)
	}
	f.ts = httptest.NewServer(f.s.Handler())
	t.Cleanup(func() { f.once.Do(func() { close(f.release) }); f.ts.Close(); f.s.Close() })
	return f
}

func (f *offlineFixture) create(t *testing.T, name string) (*testClient, string) {
	t.Helper()
	c := newClient(t, f.ts.URL)
	c.register(name)
	r := c.post("/api/rooms", map[string]any{"kind": "offline-fixture", "capacity": 1, "name": name}, 201)
	c.command(current(c), "start", nil, 200)
	return c, r["id"].(string)
}

func offlineSocket(t *testing.T, c *testClient) *websocket.Conn {
	t.Helper()
	conn := streamDial(t, c, true)
	streamUntil(t, conn, "state")
	go func() {
		for {
			if _, _, err := conn.Read(t.Context()); err != nil {
				return
			}
		}
	}()
	return conn
}

func offlineRead(t *testing.T, s *Server, id string) (*Room, offlinePosition, int64) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	r, err := cloneBotRoom(s.rooms[id])
	if err != nil {
		t.Fatal(err)
	}
	var v offlinePosition
	if err = json.Unmarshal(r.Module.Data, &v); err != nil {
		t.Fatal(err)
	}
	return r, v, r.gameNow(time.Now()).UnixMilli()
}

func offlineAt(room *Room) int64 {
	field := reflect.ValueOf(room).Elem().FieldByName("OfflineAtMS")
	if !field.IsValid() {
		return 0
	}
	return field.Int()
}

func offlineWait(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("offline lifecycle condition did not complete")
}

func TestRealtimeOfflineLastPlayerFreezeAndReconnectE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	a, id := f.create(t, "离线冻结玩家")
	first, second := offlineSocket(t, a), offlineSocket(t, a)
	viewer := newClient(t, f.ts.URL)
	viewer.register("离线冻结旁观者")
	viewer.post("/api/rooms/"+id+"/watch", map[string]any{}, 200)
	watch := offlineSocket(t, viewer)
	defer watch.CloseNow()
	a.command(current(a), "action", map[string]any{"drive": 1}, 200)
	oldPage := current(a)
	first.CloseNow()
	_, before, _ := offlineRead(t, f.s, id)
	time.Sleep(100 * time.Millisecond)
	r, after, _ := offlineRead(t, f.s, id)
	if after.Frames <= before.Frames || offlineAt(r) != 0 {
		t.Fatal("another owner connection was incorrectly frozen")
	}
	second.CloseNow()
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, id); return offlineAt(r) > 0 })
	r, frozen, clock := offlineRead(t, f.s, id)
	time.Sleep(160 * time.Millisecond)
	r, still, later := offlineRead(t, f.s, id)
	if !reflect.DeepEqual(frozen, still) || clock != later || r.Seats[0].AutoPlay {
		t.Fatal("offline room, clock or ownership advanced")
	}
	stranger := viewer.state()
	if stranger["room"] == nil {
		t.Fatal("observer lost its observation relationship")
	}
	r, _, _ = offlineRead(t, f.s, id)
	if offlineAt(r) == 0 {
		t.Fatal("observer resumed the offline owner")
	}
	reconnected := offlineSocket(t, a)
	defer reconnected.CloseNow()
	r, resumed, now := offlineRead(t, f.s, id)
	if offlineAt(r) != 0 || resumed.Held != 0 || resumed.Generation <= frozen.Generation || now < clock || now-clock > 150 {
		t.Fatal("reconnect replayed offline time or controls", frozen, resumed, now-clock)
	}
	a.command(oldPage, "action", map[string]any{"drive": 9}, 409)
	a.command(current(a), "save", nil, 200)
	if a.state()["room"] != nil {
		t.Fatal("save did not release the active seat")
	}
	count := f.timers.Load()
	time.Sleep(140 * time.Millisecond)
	if f.timers.Load() != count {
		t.Fatal("saved game continues to tick")
	}
	offlineEvidence(t, map[string]any{"passed": true, "scope": "authenticated HTTP, two owner WebSockets, observer, real timers, frozen clock, stale page and saved zero-tick", "frozen": frozen, "resumed": resumed, "offlineTimeNotReplayedMS": now - clock})
}

func TestRealtimeOfflineRecoveryDoesNotHoldPublicLockE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	fast, fastID := f.create(t, "恢复并发快端")
	slow, slowID := f.create(t, "恢复并发慢端")
	fastSocket, slowSocket := offlineSocket(t, fast), offlineSocket(t, slow)
	defer fastSocket.CloseNow()
	slowSocket.CloseNow()
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, slowID); return offlineAt(r) > 0 })
	f.block.Store(true)
	conn := streamDial(t, slow, true)
	defer conn.CloseNow()
	read := make(chan error, 1)
	go func() { _, _, err := conn.Read(t.Context()); read <- err }()
	select {
	case <-f.entered:
	case <-time.After(2 * time.Second):
		t.Fatal("recovery callback was not entered")
	}
	_, before, _ := offlineRead(t, f.s, fastID)
	start := time.Now()
	fast.command(current(fast), "action", map[string]any{"drive": 7}, 200)
	elapsed := time.Since(start)
	time.Sleep(100 * time.Millisecond)
	_, after, _ := offlineRead(t, f.s, fastID)
	if elapsed > 500*time.Millisecond || after.Frames <= before.Frames || after.Held != 7 {
		t.Fatal("slow recovery blocked a different room", elapsed, before, after)
	}
	conn.CloseNow()
	time.Sleep(40 * time.Millisecond)
	f.once.Do(func() { close(f.release) })
	select {
	case <-read:
	case <-time.After(2 * time.Second):
		t.Fatal("closed recovery did not finish")
	}
	time.Sleep(60 * time.Millisecond)
	r, _, _ := offlineRead(t, f.s, slowID)
	if offlineAt(r) == 0 {
		t.Fatal("disconnected recovery candidate resumed the room")
	}
	offlineEvidence(t, map[string]any{"passed": true, "fastInputMS": elapsed.Milliseconds(), "fastFramesWhileRecoveryBlocked": after.Frames - before.Frames, "closedRecoveryDiscarded": true})
}

func TestRealtimeOfflineResumeFailureAndRestartE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	a, id := f.create(t, "离线恢复事务")
	conn := offlineSocket(t, a)
	conn.CloseNow()
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, id); return offlineAt(r) > 0 })
	r, before, _ := offlineRead(t, f.s, id)
	if _, err := f.s.db.Exec("CREATE TRIGGER fail_offline_resume BEFORE UPDATE ON rooms BEGIN SELECT RAISE(ABORT,'offline resume rollback'); END"); err != nil {
		t.Fatal(err)
	}
	status, _ := a.request("GET", "/api/state", nil)
	if status < 500 {
		t.Fatal("failed resume was published as success", status)
	}
	next, after, _ := offlineRead(t, f.s, id)
	if offlineAt(next) != offlineAt(r) || !reflect.DeepEqual(before, after) {
		t.Fatal("failed resume changed the frozen room")
	}
	if _, err := f.s.db.Exec("DROP TRIGGER fail_offline_resume"); err != nil {
		t.Fatal(err)
	}
	f.ts.Close()
	if err := f.s.Close(); err != nil {
		t.Fatal(err)
	}
	var err error
	f.s, err = New(f.cfg, fstest.MapFS{"index.html": {Data: []byte("offline lifecycle E2E")}})
	if err != nil {
		t.Fatal(err)
	}
	f.ts = httptest.NewServer(f.s.Handler())
	a.base = f.ts.URL
	time.Sleep(150 * time.Millisecond)
	next, after, _ = offlineRead(t, f.s, id)
	if offlineAt(next) == 0 || after.Frames != before.Frames {
		t.Fatal("restart resumed an unobserved room")
	}
	room := current(a)
	if room["id"] != id {
		t.Fatal("reconnect replaced the match")
	}
	next, after, _ = offlineRead(t, f.s, id)
	if offlineAt(next) != 0 || after.Generation <= before.Generation {
		t.Fatal("authenticated reconnection failed")
	}
	offlineEvidence(t, map[string]any{"passed": true, "resumeFailureRolledBack": true, "restartFrozen": true, "sameRoomRestored": true})
}

func TestRealtimeOrdinaryRoomIgnoresOfflinePolicyE2E(t *testing.T) {
	f := newOfflineFixture(t, false)
	a, id := f.create(t, "原有实时调度")
	conn := offlineSocket(t, a)
	conn.CloseNow()
	_, before, _ := offlineRead(t, f.s, id)
	time.Sleep(130 * time.Millisecond)
	r, after, _ := offlineRead(t, f.s, id)
	if offlineAt(r) != 0 || after.Frames <= before.Frames {
		t.Fatal("default realtime room was frozen")
	}
	offlineEvidence(t, map[string]any{"passed": true, "defaultRoomFrames": after.Frames - before.Frames})
}

func TestRealtimeOfflineLogoutStopsResidualSocketE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	a, id := f.create(t, "登出残留连接")
	conn := offlineSocket(t, a)
	defer conn.CloseNow()
	a.post("/api/logout", map[string]any{}, 200)
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, id); return offlineAt(r) > 0 })
	_, before, _ := offlineRead(t, f.s, id)
	time.Sleep(130 * time.Millisecond)
	_, after, _ := offlineRead(t, f.s, id)
	if after.Frames != before.Frames {
		t.Fatal("logged-out session continues running")
	}
	offlineEvidence(t, map[string]any{"passed": true, "logoutStopsFrames": true})
}

func TestRealtimeOfflineHTTPOnlyActivityHasBoundedLeaseE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	_, id := f.create(t, "有界HTTP活动")
	deadline := time.Now().Add(8 * time.Second)
	frozen := false
	for time.Now().Before(deadline) {
		room, _, _ := offlineRead(t, f.s, id)
		if offlineAt(room) > 0 {
			frozen = true
			break
		}
		time.Sleep(40 * time.Millisecond)
	}
	if !frozen {
		t.Fatal("HTTP-only room was left running without an activity bound")
	}
	offlineEvidence(t, map[string]any{"passed": true, "unobservedHTTPRoomFrozenWithinMS": 8000})
}

func TestRealtimeOfflineLogoutPreservesOtherValidSessionE2E(t *testing.T) {
	f := newOfflineFixture(t, true)
	a, id := f.create(t, "多会话离线冻结")
	b := newClient(t, f.ts.URL)
	b.post("/api/login", map[string]any{"name": "多会话离线冻结", "password": "test-password-123"}, 200)
	first, second := offlineSocket(t, a), offlineSocket(t, b)
	defer first.CloseNow()
	defer second.CloseNow()
	a.post("/api/logout", map[string]any{}, 200)
	_, before, _ := offlineRead(t, f.s, id)
	time.Sleep(140 * time.Millisecond)
	room, after, _ := offlineRead(t, f.s, id)
	if offlineAt(room) != 0 || after.Frames <= before.Frames {
		t.Fatal("logging out one session froze another valid session")
	}
	b.post("/api/logout", map[string]any{}, 200)
	offlineWait(t, func() bool { room, _, _ := offlineRead(t, f.s, id); return offlineAt(room) > 0 })
	offlineEvidence(t, map[string]any{"passed": true, "otherSessionKeepsPlaying": true, "lastSessionLogoutFreezes": true})
}
