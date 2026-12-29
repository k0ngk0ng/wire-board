package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func playerDataServer(t *testing.T, cfg Config) (*Server, *httptest.Server) {
	t.Helper()
	s, err := New(cfg, fstest.MapFS{"index.html": {Data: []byte("studio")}})
	if err != nil {
		t.Fatal(err)
	}
	stopBotTicker(s)
	ts := httptest.NewServer(s.Handler())
	return s, ts
}

func playerDataRoom(a, b *testClient, kind string) string {
	r := a.post("/api/rooms", map[string]any{"name": "云记录", "kind": kind, "capacity": 2}, 201)
	b.command(r, "join", nil, 200)
	a.command(current(a), "ready", nil, 200)
	b.command(current(b), "ready", nil, 200)
	a.command(current(a), "start", nil, 200)
	return r["id"].(string)
}

func readyPlayerDataRoom(clients ...*testClient) {
	for _, c := range clients {
		r := current(c)
		if !r["seats"].([]any)[int(r["you"].(float64))].(map[string]any)["ready"].(bool) {
			c.command(r, "ready", nil, 200)
		}
	}
}

func storageExec(t *testing.T, s *Server, sql string, args ...any) {
	t.Helper()
	if _, err := s.db.Exec(sql, args...); err != nil {
		t.Fatal(err)
	}
}

func storageCount(t *testing.T, s *Server, want int) {
	t.Helper()
	var count int
	if err := s.db.QueryRow("SELECT count(*) FROM studio_player_data").Scan(&count); err != nil || count != want {
		t.Fatal("record count", count, want, err)
	}
}

func TestStudioPlayerDataWASMHTTP(t *testing.T) {
	root, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	bridge, err := os.ReadFile("../../sdk/studio/build/bridge.go.in")
	if err != nil {
		t.Fatal(err)
	}
	main := filepath.Join(dir, "main.go")
	if err = os.WriteFile(main, bytes.ReplaceAll(bridge, []byte("SOURCE_ID"), []byte("turnbased")), 0600); err != nil {
		t.Fatal(err)
	}
	overlay, err := json.Marshal(map[string]any{"Replace": map[string]string{
		filepath.Join(root, "games/turnbased/server/module.go"):      filepath.Join(root, "sdk/studio/starters/turnbased/server/module.go.in"),
		filepath.Join(root, "sdk/studio/starters/turnbased/main.go"): main,
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "overlay.json"), overlay, 0600); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "rules.wasm")
	cmd := exec.Command("go", "build", "-overlay", filepath.Join(dir, "overlay.json"), "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/turnbased")
	cmd.Dir = root
	cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build official Studio starter: %v %s", err, out)
	}
	program, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	spec := studio.Spec{ID: "record_demo", Source: "turnbased", Title: "取石", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "取石", Guide: "取完获胜", Players: []int{2}, Options: json.RawMessage("{}")}
	rt, err := studio.Load(context.Background(), spec, studio.Output{Program: program, Digest: studio.Digest(program)})
	if err != nil {
		t.Fatal(err)
	}
	slot := &studio.Slot{}
	slot.Activate(rt)
	defer slot.Close()
	if _, err = studio.Probe(context.Background(), rt); err != nil {
		t.Fatal(err)
	}
	cfg := Config{DataDir: dir, InviteCode: "test-invite", Modules: []gameapi.Module{slot.Module()}}
	s, ts := playerDataServer(t, cfg)
	defer func() { ts.Close(); s.Close() }()
	a, b, observer := newClient(t, ts.URL), newClient(t, ts.URL), newClient(t, ts.URL)
	a.register("取石甲")
	b.register("取石乙")
	observer.register("取石旁观")
	id := playerDataRoom(a, b, spec.Kind())
	observer.post("/api/rooms/"+id+"/watch", map[string]any{}, 200)
	view := func(c *testClient) map[string]any {
		return current(c)["game"].(map[string]any)["data"].(map[string]any)["view"].(map[string]any)
	}
	if view(a)["played"] != float64(0) || view(observer)["played"] != nil {
		t.Fatal("initial or spectator view", view(a), view(observer))
	}
	for step, player := range []*testClient{a, b, a} {
		player.command(current(player), "action", map[string]any{"type": "take", "count": 2, "step": step}, 200)
	}
	storageCount(t, s, 0)
	before := current(b)
	body := map[string]any{"type": "action", "nonce": randomID(12), "version": before["version"], "action": map[string]any{"type": "take", "count": 1, "step": 3, "userId": "forged", "playerWrites": []any{1}}}
	observer.post("/api/rooms/"+id, body, 400)
	storageExec(t, s, "CREATE TRIGGER block_record BEFORE INSERT ON studio_player_data WHEN (SELECT count(*) FROM studio_player_data)>0 BEGIN SELECT RAISE(ABORT,'rollback second seat'); END")
	b.post("/api/rooms/"+id, body, 500)
	storageExec(t, s, "DROP TRIGGER block_record")
	storageCount(t, s, 0)
	if !reflect.DeepEqual(before, current(b)) {
		t.Fatal("room changed on failed storage transaction")
	}
	storageExec(t, s, "CREATE TRIGGER block_action BEFORE INSERT ON actions BEGIN SELECT RAISE(ABORT,'rollback action'); END")
	b.post("/api/rooms/"+id, body, 500)
	storageExec(t, s, "DROP TRIGGER block_action")
	storageCount(t, s, 0)
	var history int
	if err = s.db.QueryRow("SELECT count(*) FROM match_history").Scan(&history); err != nil || history != 0 {
		t.Fatal("partial archive", history, err)
	}
	responses := make(chan int, 2)
	for range 2 {
		go func() {
			status, _ := b.request("POST", "/api/rooms/"+id, body)
			responses <- status
		}()
	}
	for range 2 {
		if status := <-responses; status != 200 {
			t.Fatal("retry failed", status)
		}
	}
	storageCount(t, s, 2)
	if view(b)["played"] != float64(1) || view(observer)["played"] != nil {
		t.Fatal("unexpected result view")
	}
	var leaks int
	if err := s.db.QueryRow("SELECT count(*) FROM rooms WHERE instr(snapshot, 'playerWrites')>0 OR instr(snapshot, 'playerData')>0").Scan(&leaks); err != nil || leaks != 0 {
		t.Fatal("transient records persisted in room", leaks, err)
	}
	ts.Close()
	s.Close()
	s, ts = playerDataServer(t, cfg)
	a.base, b.base, observer.base = ts.URL, ts.URL, ts.URL
	a.command(current(a), "rematch", nil, 200)
	readyPlayerDataRoom(a, b)
	a.command(current(a), "start", nil, 200)
	if view(a)["played"] != float64(1) || view(b)["played"] != float64(1) {
		t.Fatal("missing record after restart", view(a), view(b))
	}
	t.Logf("Studio WASM %s, authenticated replay, rollback, restart and rematch verified", rt.Code)
}

func playerDataFixture(id string) gameapi.Module {
	m := acceptanceModule()
	m.ID = id
	m.PlayerSlots = map[string]int{"secret": 2, "stats": 1}
	m.Start = func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
		secrets := make([]string, c.Players)
		for seat := range c.Players {
			if _, err := c.PlayerData.Load(seat, "secret", &secrets[seat]); err != nil {
				return gameapi.Match{}, err
			}
		}
		data, _ := json.Marshal(secrets)
		return gameapi.Match{Schema: 1, Data: data, Actors: []int{0}, SystemDeadline: c.Now.Add(time.Hour).UnixMilli()}, nil
	}
	m.Apply = func(c gameapi.Context, m gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
		var a struct{ Type string }
		if err := json.Unmarshal(raw, &a); err != nil {
			return m, err
		}
		switch a.Type {
		case "clear":
			m.DeletePlayerData(c.Actor, "secret")
		case "bad":
			m.DeletePlayerData(c.Actor, "unknown")
		case "escape":
			m.DeletePlayerData(7, "secret")
		default:
			if err := m.SavePlayerData(c.Actor, "secret", "private-marker"); err != nil {
				return m, err
			}
			if err := m.SavePlayerData(c.Actor, "stats", 42); err != nil {
				return m, err
			}
		}
		m.Actors = []int{1 - c.Actor}
		return m, nil
	}
	m.View = func(m gameapi.Match, seat int) (any, error) {
		var values []string
		if err := json.Unmarshal(m.Data, &values); err != nil {
			return nil, err
		}
		if seat < 0 {
			return "", nil
		}
		return values[seat], nil
	}
	m.OnTimer = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
		m.SystemDeadline = 0
		err := m.SavePlayerData(0, "stats", 43)
		return m, err
	}
	m.BotAction = func(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
		return json.RawMessage(`{"type":"move"}`), nil
	}
	return m
}

func TestStudioPlayerDataIsolationHTTP(t *testing.T) {
	m, other := playerDataFixture("ugc_first"), playerDataFixture("ugc_second")
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{m, other}}
	s, ts := playerDataServer(t, cfg)
	defer func() { ts.Close(); s.Close() }()
	a, b := newClient(t, ts.URL), newClient(t, ts.URL)
	a.register("记录玩家甲")
	b.register("记录玩家乙")
	r := soloRoom(t, a, m.ID)
	id := r["id"].(string)
	for _, op := range []string{"bad", "escape"} {
		a.command(current(a), "action", map[string]string{"type": op}, 400)
	}
	storageCount(t, s, 0)
	a.command(current(a), "action", map[string]string{"type": "move", "userId": "forged", "gameId": other.ID}, 200)
	botTick(s, id)
	storageCount(t, s, 2)
	s.mu.Lock()
	err := s.runModuleTimer(s.rooms[id], time.Now().Add(2*time.Hour))
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	var data []byte
	if err = s.db.QueryRow("SELECT data FROM studio_player_data WHERE slot='stats'").Scan(&data); err != nil || string(data) != "43" {
		t.Fatal("missing timer update", string(data), err)
	}
	a.command(current(a), "close", nil, 200)
	a.command(current(a), "leave", nil, 200)
	playerDataRoom(b, a, other.ID)
	if current(a)["game"].(map[string]any)["data"] != "" {
		t.Fatal("another project saw data")
	}
	b.command(current(b), "close", nil, 200)
	a.command(current(a), "leave", nil, 200)
	b.command(current(b), "leave", nil, 200)
	id = playerDataRoom(b, a, m.ID)
	if current(a)["game"].(map[string]any)["data"] != "private-marker" {
		t.Fatal("record did not follow account")
	}
	raw, _ := json.Marshal(b.state())
	if strings.Contains(string(raw), "private-marker") || strings.Contains(string(raw), "playerStorage") {
		t.Fatal("another seat saw private data")
	}
	ts.Close()
	s.Close()
	s, ts = playerDataServer(t, cfg)
	a.base, b.base = ts.URL, ts.URL
	b.command(current(b), "action", map[string]string{"type": "clear"}, 200)
	a.command(current(a), "action", map[string]string{"type": "clear"}, 200)
	storageCount(t, s, 1)
	b.command(current(b), "action", map[string]string{"type": "clear"}, 200)
	a.command(current(a), "action", map[string]string{"type": "move"}, 200)
	storageCount(t, s, 2)
	b.command(current(b), "action", map[string]string{"type": "clear"}, 200)
	before := current(a)
	storageExec(t, s, "UPDATE studio_player_data SET revision='newer' WHERE slot='secret'")
	a.command(before, "action", map[string]string{"type": "clear"}, 409)
	if !reflect.DeepEqual(before, current(a)) {
		t.Fatal("stale revision changed room")
	}
	storageCount(t, s, 2)
	b.command(current(b), "close", nil, 200)
	b.command(current(b), "rematch", nil, 200)
	readyPlayerDataRoom(b, a)
	storageExec(t, s, "UPDATE studio_player_data SET schema_version=3 WHERE slot='secret'")
	b.command(current(b), "start", nil, 400)
	storageExec(t, s, "UPDATE studio_player_data SET schema_version=1 WHERE slot='secret'")
	b.command(current(b), "start", nil, 200)
	if current(a)["game"].(map[string]any)["data"] != "private-marker" {
		t.Fatal("prior compatible record lost")
	}
	t.Log("account, project, slot, deletion, timer, bot, restart, conflict and schema checks verified")
}
