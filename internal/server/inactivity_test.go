package server

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func idleTick(s *Server, now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.expireIdleRooms(now)
}

func TestInactiveGamesCloseWithoutAwardingResults(t *testing.T) {
	for _, kind := range []string{"splendor", "rail", "catan", "carcassonne", "sanguosha"} {
		t.Run(kind, func(t *testing.T) {
			s, _, clients, id := autoPlayTable(t, kind)
			now := time.Now().Truncate(time.Second)
			r := s.rooms[id]
			r.LastActive = now.Add(-10*time.Minute + time.Second).Unix()
			version := r.Version
			idleTick(s, now)
			if s.rooms[id].Status != "playing" {
				t.Fatal("closed active room before 10 minutes")
			}
			idleTick(s, now.Add(time.Second))
			r = s.rooms[id]
			if r.Status != "closed" || r.CloseReason != "inactive" || r.TurnDeadline != 0 || r.BotAt != 0 || r.Version != version+1 || r.Game.Finished {
				t.Fatal("idle closure changed game outcome or left a clock running")
			}
			state := clients[0].state()
			if len(state["rooms"].([]any)) != 0 || state["room"].(map[string]any)["closeReason"] != "inactive" {
				t.Fatal("closed table still advertised or unexplained")
			}
			for _, seat := range r.Seats {
				rating, err := s.rating(seat.ID)
				if err != nil || rating.Played != 0 {
					t.Fatal("idle closure changed rating", rating, err)
				}
			}
			var raw []byte
			if err := s.db.QueryRow("SELECT snapshot FROM match_history WHERE id=?", r.MatchID).Scan(&raw); err != nil {
				t.Fatal(err)
			}
			var record MatchRecord
			if err := json.Unmarshal(raw, &record); err != nil || record.Status != "closed" || record.Rated {
				t.Fatal("idle game not archived as aborted")
			}
			for _, p := range record.Players {
				if p.Won {
					t.Fatal("idle game awarded a winner")
				}
			}
			idleTick(s, now.Add(48*time.Hour))
			if s.rooms[id].Version != version+1 {
				t.Fatal("closed same room again")
			}
			clients[0].command(current(clients[0]), "rematch", nil, 200)
			if s.rooms[id].Status != "waiting" || s.rooms[id].CloseReason != "" || s.rooms[id].LastActive < now.Unix() {
				t.Fatal("rematch did not restore active room")
			}
		})
	}
}

func TestInactiveWaitingRoomClosesWithoutHistory(t *testing.T) {
	s, ts := setupServer(t)
	stopBotTicker(s)
	a := newClient(t, ts.URL)
	a.register("等待玩家")
	b := newClient(t, ts.URL)
	b.register("大厅观察者")
	r := a.post("/api/rooms", map[string]any{"name": "空闲牌桌", "kind": "splendor", "capacity": 2}, 201)
	id := r["id"].(string)
	now := time.Now().Truncate(time.Second)

	s.rooms[id].LastActive = now.Add(-10*time.Minute + time.Second).Unix()
	idleTick(s, now)
	if s.rooms[id].Status != "waiting" || len(b.state()["rooms"].([]any)) != 1 {
		t.Fatal("waiting room closed before 10 minutes")
	}

	s.rooms[id].LastActive = now.Add(-10 * time.Minute).Unix()
	a.command(r, "ready", nil, 409)
	room := current(a)
	if room["status"] != "closed" || room["closeReason"] != "waiting_timeout" {
		t.Fatalf("waiting room not closed with waiting_timeout: status=%v closeReason=%v", room["status"], room["closeReason"])
	}
	if len(b.state()["rooms"].([]any)) != 0 {
		t.Fatal("closed waiting room still advertised in lobby")
	}
	version := s.rooms[id].Version
	idleTick(s, now.Add(20*time.Minute))
	if s.rooms[id].Version != version {
		t.Fatal("closed waiting room mutated again")
	}
	var count int
	if err := s.db.QueryRow("SELECT count(*) FROM match_history").Scan(&count); err != nil || count != 0 {
		t.Fatal("unstarted game created a match", err)
	}
	a.command(current(a), "leave", nil, 200)
	if len(s.rooms) != 0 {
		t.Fatal("closed empty room retained")
	}
}

func TestWaitingRoom10MinuteBoundaryRenewalRestartAndPlaying(t *testing.T) {
	s, ts := setupServer(t)
	stopBotTicker(s)
	a := newClient(t, ts.URL)
	a.register("建房玩家")
	b := newClient(t, ts.URL)
	b.register("观战聊天玩家")
	r := a.post("/api/rooms", map[string]any{"name": "未开局房间", "kind": "splendor", "capacity": 2}, 201)
	id := r["id"].(string)

	nearly := time.Now().Truncate(time.Second).Add(-9 * time.Minute)
	s.rooms[id].LastActive = nearly.Unix()
	a.state()
	b.state()
	a.post("/api/rooms/"+id+"/chat", map[string]any{"text": "再等等", "nonce": randomID(12)}, 201)
	if s.rooms[id].LastActive != nearly.Unix() {
		t.Fatal("passive read or chat renewed waiting room deadline")
	}

	a.command(current(a), "ready", nil, 200)
	if s.rooms[id].LastActive <= nearly.Unix() {
		t.Fatal("waiting room command did not renew 10-minute deadline")
	}
	idleTick(s, nearly.Add(10*time.Minute))
	if s.rooms[id].Status != "waiting" {
		t.Fatal("active waiting room closed after command renewal")
	}

	past := time.Now().Truncate(time.Second).Add(-10 * time.Minute)
	s.rooms[id].Updated = past.Unix()
	s.rooms[id].LastActive = past.Unix()
	if err := s.save(s.rooms[id]); err != nil {
		t.Fatal(err)
	}
	ts.Close()
	s.Close()
	restarted, err := New(s.cfg, s.files)
	if err != nil {
		t.Fatal(err)
	}
	defer restarted.Close()
	stopBotTicker(restarted)
	if restarted.rooms[id].Status != "closed" || restarted.rooms[id].CloseReason != "waiting_timeout" {
		t.Fatalf("restarted server did not close 10m waiting room: status=%s reason=%s", restarted.rooms[id].Status, restarted.rooms[id].CloseReason)
	}

	s2, _, _, playingID := autoPlayTable(t, "splendor")
	now2 := time.Now().Truncate(time.Second)
	s2.rooms[playingID].LastActive = now2.Add(-10 * time.Minute).Unix()
	idleTick(s2, now2)
	if s2.rooms[playingID].Status != "closed" || s2.rooms[playingID].CloseReason != "inactive" {
		t.Fatal("playing room did not close after 10 minutes")
	}
}

func TestInactiveDeadlineIgnoresObserversChatAndTimeouts(t *testing.T) {
	s, ts, clients, id := autoPlayTable(t, "rail")
	a := clients[0]
	v := newClient(t, ts.URL)
	v.register("看牌玩家")
	now := time.Now().Truncate(time.Second)
	s.rooms[id].LastActive = now.Add(-roomIdleLimit + 10*time.Second).Unix()
	s.rooms[id].TurnDeadline = now.Add(-time.Second).UnixMilli()
	last := s.rooms[id].LastActive
	a.state()
	v.post("/api/rooms/"+id+"/watch", map[string]any{}, 200)
	a.post("/api/rooms/"+id+"/chat", map[string]any{"text": "等等朋友", "nonce": randomID(12)}, 201)
	s.mu.Lock()
	s.expireSetups(now)
	s.mu.Unlock()
	if s.rooms[id].Game.Rail.Setup || s.rooms[id].Updated != now.Unix() || s.rooms[id].LastActive != last {
		t.Fatal("forced setup counted as activity")
	}
	idleTick(s, now.Add(10*time.Second))
	if s.rooms[id].Status != "closed" {
		t.Fatal("passive activity prevented closure")
	}
	v.post("/api/rooms/"+id+"/watch", map[string]any{"leave": true}, 200)
	v.post("/api/rooms/"+id+"/watch", map[string]any{}, 400)
}

func TestInactiveDeadlineRenewedByPlayOnly(t *testing.T) {
	s, _, clients, id := autoPlayTable(t, "splendor")
	nearlyExpired := time.Now().Add(-10*time.Minute + time.Minute).Unix()
	s.rooms[id].LastActive = nearlyExpired
	clients[0].command(current(clients[0]), "action", game.Action{Type: "reserve", Tier: 1}, 200)
	if s.rooms[id].LastActive <= nearlyExpired {
		t.Fatal("human action did not renew inactivity")
	}
	setAutoPlay(clients[1], current(clients[1]), true, 200)
	s.rooms[id].LastActive = nearlyExpired
	botTick(s, id)
	if s.rooms[id].LastActive != nearlyExpired {
		t.Fatal("autoplay renewed inactivity")
	}
	idleTick(s, time.Unix(nearlyExpired, 0).Add(10*time.Minute))
	if s.rooms[id].Status != "closed" {
		t.Fatal("unattended managed room stayed open")
	}
}

func TestInactiveRoomsCloseAfterRestartAndLegacyMigration(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		t.Run(map[bool]string{false: "persisted deadline", true: "legacy updated time"}[legacy], func(t *testing.T) {
			s, ts, clients, id := autoPlayTable(t, "splendor")
			r := s.rooms[id]
			r.Updated = time.Now().Add(-10 * time.Minute).Unix()
			r.LastActive = r.Updated
			if legacy {
				r.LastActive = 0
			}
			if err := s.save(r); err != nil {
				t.Fatal(err)
			}
			ts.Close()
			s.Close()
			restarted, err := New(s.cfg, s.files)
			if err != nil {
				t.Fatal(err)
			}
			defer restarted.Close()
			stopBotTicker(restarted)
			if restarted.rooms[id].Status != "closed" {
				t.Fatal("restart reset idle deadline")
			}
			ts2 := httptest.NewServer(restarted.Handler())
			defer ts2.Close()
			clients[0].base = ts2.URL
			if current(clients[0])["closeReason"] != "inactive" {
				t.Fatal("close reason missing after restart")
			}
		})
	}
}

func TestInactiveTimerRunsWithoutBrowser(t *testing.T) {
	s, ts := setupServer(t)
	a := newClient(t, ts.URL)
	a.register("暂离玩家")
	r := a.post("/api/rooms", map[string]any{"name": "无人牌桌", "kind": "splendor", "capacity": 2}, 201)
	id := r["id"].(string)
	s.mu.Lock()
	s.rooms[id].LastActive = time.Now().Add(-10 * time.Minute).Unix()
	s.mu.Unlock()
	until := time.Now().Add(3 * time.Second)
	for time.Now().Before(until) {
		s.mu.Lock()
		closed := s.rooms[id].Status == "closed" && s.rooms[id].CloseReason == "waiting_timeout"
		s.mu.Unlock()
		if closed {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatal("background timer did not close abandoned waiting room after 10 minutes")
}

func TestInactiveRealCommandBoundaryHTTP(t *testing.T) {
	s, _, clients, id := autoPlayTable(t, "splendor")
	a, b := clients[0], clients[1]
	a.command(current(a), "action", game.Action{Type: "reserve", Tier: 1}, 200)
	earlier := time.Now().Add(-9 * time.Minute).Unix()
	s.rooms[id].LastActive = earlier
	request := map[string]any{"type": "action", "action": game.Action{Type: "reserve", Tier: 1}, "nonce": randomID(12), "version": current(b)["version"]}
	start := time.Now().UnixMilli()
	b.post("/api/rooms/"+id, request, 200)
	end := time.Now().UnixMilli()
	var last int64
	if err := s.db.QueryRow("SELECT json_extract(snapshot,'$.lastActiveMs') FROM rooms WHERE id=?", id).Scan(&last); err != nil || last < start || last > end {
		t.Fatal("non-host action did not persist the correct last activity", last, err)
	}
	b.post("/api/rooms/"+id, request, 200)
	a.command(current(a), "join", nil, 200)
	setAutoPlay(a, current(a), false, 200)
	deadline := time.UnixMilli(last).Add(10 * time.Minute)
	idleTick(s, deadline.Add(-time.Millisecond))
	if current(a)["status"] != "playing" {
		t.Fatal("closed before 600000ms")
	}
	version := s.rooms[id].Version
	idleTick(s, deadline)
	idleTick(s, deadline.Add(time.Millisecond))
	if current(b)["closeReason"] != "inactive" || s.rooms[id].Version != version+1 {
		t.Fatal("duplicate, reconnect or no-op control changed the deadline")
	}
}

func TestInactiveRealtimeFramesAndOperationsHTTP(t *testing.T) {
	m := realtimeFixture(true, time.Second, 0, "")
	m.IsPlayerInput = func(c gameapi.Context, before gameapi.Match, raw json.RawMessage) bool {
		var p realtimePosition
		var input struct{ Manual bool }
		if json.Unmarshal(before.Data, &p) != nil || json.Unmarshal(raw, &input) != nil || c.Automated[c.Actor] || c.InputReceivedAt.IsZero() {
			panic("invalid callback context")
		}
		before.Data[0], raw[0] = '!', '!'
		return input.Manual && c.Actor == 1 && p.Inputs[1] == 0
	}
	m.IsHostControl = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
	f, guest, _ := realtimeControlTable(t, m, false)
	s, id := f.s, f.id
	old := time.Now().Add(-9 * time.Minute).Truncate(time.Second)
	s.rooms[id].LastActive = old.Unix()
	f.frame(time.Now().Add(2 * time.Second))
	if s.rooms[id].LastActive != old.Unix() || realtimeData(t, current(f.a)).Inputs[2] != 1 {
		t.Fatal("automatic realtime inputs renewed the deadline or were dropped")
	}
	f.a.command(current(f.a), "action", map[string]any{"drive": 1}, 200)
	if s.rooms[id].LastActive != old.Unix() || realtimeData(t, current(f.a)).Inputs[0] != 1 {
		t.Fatal("sync-only frame renewed the deadline or was dropped")
	}
	guest.command(current(guest), "action", map[string]any{"manual": true}, 400)
	if s.rooms[id].LastActive != old.Unix() {
		t.Fatal("rejected input renewed activity")
	}
	c := streamDial(t, guest, true)
	defer c.CloseNow()
	streamUntil(t, c, "state")
	req := map[string]any{"type": "input", "roomId": id, "version": current(guest)["version"], "nonce": randomID(12), "action": map[string]any{"drive": 1, "manual": true}}
	streamSend(t, c, req)
	if ack := streamUntil(t, c, "ack"); int(ack["status"].(float64)) != 200 {
		t.Fatal("guest operation failed", ack)
	}
	s.mu.Lock()
	renewed := s.rooms[id].LastActive
	s.rooms[id].LastActive = old.Unix()
	s.mu.Unlock()
	if renewed <= old.Unix() {
		t.Fatal("guest operation did not renew the deadline")
	}
	streamSend(t, c, req)
	if ack := streamUntil(t, c, "ack"); int(ack["status"].(float64)) != 200 {
		t.Fatal("duplicate was not acknowledged", ack)
	}
	idleTick(s, old.Add(10*time.Minute))
	if current(guest)["closeReason"] != "inactive" {
		t.Fatal("duplicate guest operation renewed activity")
	}
}

func TestInactiveRealtimeAutoplayHostAndLatePacketHTTP(t *testing.T) {
	m := realtimeFixture(true, time.Second, 0, "")
	m.IsPlayerInput = func(gameapi.Context, gameapi.Match, json.RawMessage) bool {
		panic("automated seat classified as a player")
	}
	m.IsHostControl = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
	f := newRealtimeTable(t, m, false)
	setAutoPlay(f.a, current(f.a), true, 200)
	old := time.Now().Add(-9 * time.Minute).Unix()
	f.s.rooms[f.id].LastActive = old
	f.a.command(current(f.a), "action", map[string]any{"drive": 1}, 200)
	if f.s.rooms[f.id].LastActive != old {
		t.Fatal("automated host packet renewed activity")
	}
	c := streamDial(t, f.a, true)
	defer c.CloseNow()
	streamUntil(t, c, "state")
	f.s.mu.Lock()
	f.s.rooms[f.id].LastActive = time.Now().Add(-10 * time.Minute).Unix()
	f.s.mu.Unlock()
	streamSend(t, c, map[string]any{"type": "input", "roomId": f.id, "version": current(f.a)["version"], "nonce": randomID(12), "action": map[string]any{"drive": 1}})
	if ack := streamUntil(t, c, "ack"); int(ack["status"].(float64)) == 200 || current(f.a)["closeReason"] != "inactive" {
		t.Fatal("late packet revived expired game", ack)
	}
}

func TestInactiveClientLoadingAndOfflineHTTP(t *testing.T) {
	h := newPausedTimerHTTP(t, "normal", true, false)
	old := time.Now().Add(-9 * time.Minute).Truncate(time.Second)
	h.s.rooms[h.id].LastActive = old.Unix()
	gate := loadInfo(t, h.a)
	for _, command := range []string{"load_begin", "load_ready"} {
		if code, value := loadingCommand(h.a, current(h.a), command, gate["token"].(string), gate["build"].(string), "idle-load"); code != 200 {
			t.Fatal(code, value)
		}
	}
	h.s.rooms[h.id].OfflineAtMS = time.Now().UnixMilli()
	idleTick(h.s, old.Add(10*time.Minute))
	if current(h.a)["closeReason"] != "inactive" {
		t.Fatal("loading or offline clock retained an unattended match")
	}
}

func TestInactiveLivePlayingTimerHTTP(t *testing.T) {
	f := newRealtimeTable(t, realtimeFixture(true, 100*time.Millisecond, 0, ""), true)
	f.s.mu.Lock()
	f.s.rooms[f.id].LastActive = time.Now().Add(-10 * time.Minute).Unix()
	f.s.mu.Unlock()
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); {
		if current(f.a)["closeReason"] == "inactive" {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("live scheduler did not close game with running bots")
}

func TestInactiveUncommittedClosureRejectsRealtimeInputHTTP(t *testing.T) {
	f := newRealtimeTable(t, realtimeFixture(true, time.Second, 0, ""), false)
	s, id := f.s, f.id
	before := current(f.a)
	old := time.Now().Add(-10 * time.Minute).Unix()
	s.rooms[id].LastActive = old
	if _, err := s.db.Exec("CREATE TRIGGER reject_idle_close BEFORE UPDATE ON rooms WHEN json_extract(NEW.snapshot,'$.status')='closed' BEGIN SELECT RAISE(ABORT,'idle close blocked'); END"); err != nil {
		t.Fatal(err)
	}
	f.a.command(before, "action", map[string]any{"drive": 1}, 500)
	if s.rooms[id].LastActive != old || current(f.a)["version"] != before["version"] {
		t.Fatal("a failed closure published a partial update")
	}
	if _, err := s.db.Exec("DROP TRIGGER reject_idle_close"); err != nil {
		t.Fatal(err)
	}
	idleTick(s, time.Now())
	if current(f.a)["closeReason"] != "inactive" {
		t.Fatal("failed closure was not retried")
	}
}

func TestInactiveRealtimeOfflineReconnectHTTP(t *testing.T) {
	f := newOfflineFixture(t, true)
	stopBotTicker(f.s)
	a, id := f.create(t, "离线重连")
	first := offlineSocket(t, a)
	request := map[string]any{"type": "action", "action": map[string]any{"drive": 1}, "nonce": randomID(12), "version": current(a)["version"]}
	a.post("/api/rooms/"+id, request, 200)
	first.CloseNow()
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, id); return offlineAt(r) > 0 })
	old := time.Now().Add(-9 * time.Minute).Truncate(time.Millisecond)
	f.s.mu.Lock()
	f.s.rooms[id].recordPlayerActivity(old)
	f.s.mu.Unlock()
	second := offlineSocket(t, a)
	a.post("/api/rooms/"+id, request, 200)
	reconnected, _, _ := offlineRead(t, f.s, id)
	if reconnected.LastActiveMS != old.UnixMilli() || reconnected.OfflineAtMS != 0 {
		t.Fatal("reconnect or replay renewed activity")
	}
	second.CloseNow()
	offlineWait(t, func() bool { r, _, _ := offlineRead(t, f.s, id); return offlineAt(r) > 0 })
	idleTick(f.s, old.Add(10*time.Minute))
	closed, before, _ := offlineRead(t, f.s, id)
	if current(a)["closeReason"] != "inactive" {
		t.Fatal("offline match did not expire")
	}
	after, state, _ := offlineRead(t, f.s, id)
	if after.Version != closed.Version || before.Generation != state.Generation || after.OfflineAtMS != 0 {
		t.Fatal("closed game restored on read or kept an offline clock")
	}
	a.post("/api/saves/"+id+"/resume", map[string]any{}, 400)
	a.command(current(a), "action", map[string]any{"drive": 1}, 400)
	a.command(current(a), "rematch", nil, 200)
	a.command(current(a), "start", nil, 200)
	fresh, _, _ := offlineRead(t, f.s, id)
	if fresh.Status != "playing" || fresh.MatchID == closed.MatchID || fresh.OfflineAtMS != 0 {
		t.Fatal("new game inherited expired match or offline freeze")
	}
}
