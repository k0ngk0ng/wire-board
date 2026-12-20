package server

// Failure inventory before implementation: room activity has only an opaque ID;
// last leave deletes its context; reused user/current-room metadata labels an
// earlier game incorrectly; archive search/pagination is unavailable; legacy
// records without roomId disappear; ordinary/revoked users gain admin history;
// room passwords, game hands or chat leak through archived snapshots.
import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestAdminRoomHistoryUnratedWinnersHTTP(t *testing.T) {
	m := acceptanceModule()
	m.MaxPlayers = 3
	m.Configure = func(int, json.RawMessage) (json.RawMessage, error) { return json.RawMessage(`{}`), nil }
	m.Apply = func(_ gameapi.Context, match gameapi.Match, _ json.RawMessage) (gameapi.Match, error) {
		match.Actors, match.TimeoutActors, match.Deadline = nil, nil, 0
		match.Result = &gameapi.Result{Unrated: true, Team: true, Winners: []int{0, 2}, Ranks: []int{1, 3, 1}, Scores: []int{0, 8, 0}, Details: json.RawMessage(`{"private":"private-result"}`)}
		return match, nil
	}
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", AdminUsername: "ModuleRoot", AdminPassword: "module-root-test-123", Modules: []gameapi.Module{m}}
	s, err := New(cfg, fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	stopBotTicker(s)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	admin, owner := newClient(t, ts.URL), newClient(t, ts.URL)
	admin.post("/api/login", map[string]string{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, 200)
	owner.register("联队队长")
	uid := owner.state()["user"].(map[string]any)["id"].(string)
	owner.post("/api/rooms", map[string]any{"kind": m.ID, "name": "组队对战", "capacity": 3}, 201)
	for _, op := range []string{"add_bot", "add_bot", "ready", "start"} {
		owner.command(current(owner), op, nil, 200)
	}
	finish := func() map[string]any {
		owner.command(current(owner), "action", map[string]string{"type": "finish"}, 200)
		return current(owner)["result"].(map[string]any)
	}
	check := func(id string, known bool) {
		t.Helper()
		code, page := admin.request("GET", "/api/admin/rooms/history?q="+url.QueryEscape(id), nil)
		if code != 200 || len(page["entries"].([]any)) != 1 {
			t.Fatal("missing history", code, page)
		}
		entry := page["entries"].([]any)[0].(map[string]any)
		if entry["id"] != id || entry["rated"] != false || entry["unrated"] != true || entry["details"] != nil || entry["options"] != nil {
			t.Errorf("incorrect public summary: %v", entry)
		}
		for i, v := range entry["players"].([]any) {
			p := v.(map[string]any)
			if p["won"] != (known && i != 1) || p["ratingDelta"] != nil || i == 0 && int(p["score"].(float64)) != 0 {
				t.Errorf("seat %d, known=%t: %v", i, known, p)
			}
		}
	}
	first := finish()
	id := first["id"].(string)
	replaceArchive := func(record map[string]any) {
		t.Helper()
		raw, err := json.Marshal(record)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = s.db.Exec("UPDATE match_history SET snapshot=? WHERE id=?", raw, id); err != nil {
			t.Fatal(err)
		}
	}
	replaceArchive(first)
	check(id, true)
	p := first["players"].([]any)[1].(map[string]any)
	seatID := p["id"]
	p["id"] = "different-player"
	replaceArchive(first)
	check(id, false)
	p["id"] = seatID
	replaceArchive(first)
	owner.command(current(owner), "rematch", nil, 200)
	owner.command(current(owner), "start", nil, 200)
	second := finish()
	check(id, false)
	owner.command(current(owner), "leave", nil, 200)
	check(second["id"].(string), true)
	code, profile := owner.request("GET", "/api/players/"+uid, nil)
	if code != 200 || int(profile["stats"].(map[string]any)[m.ID].(map[string]any)["wins"].(float64)) != 0 {
		t.Fatal("unrated victory changed profile statistics", profile)
	}
	if rating, err := s.rating(uid); err != nil || rating.Played != 0 {
		t.Fatal("unrated result changed competitive ratings", rating, err)
	}
}

func TestAdminRoomHistoryOutcomesHTTP(t *testing.T) {
	s, ts, admin := adminServer(t)
	for i, example := range []struct {
		id, status, outcome             string
		cooperative, unrated, draw, won bool
	}{
		{"victory", "finished", "", false, false, false, true},
		{"loss", "finished", "failed", true, false, false, false},
		{"clear", "finished", "cleared", true, true, false, false},
		{"draw", "finished", "", false, false, true, false},
		{"unknown", "finished", "", false, true, false, false},
		{"practice", "finished", "", false, true, false, false},
		{"timeout", "closed", "expired", true, false, false, false},
		{"abandon", "closed", "abandoned", true, false, false, false},
		{"cancel", "closed", "cancelled", true, false, false, false},
		{"interrupt", "closed", "interrupted", true, false, false, false},
		{"closed", "closed", "", false, false, false, false},
		{"legacy", "finished", "", true, false, false, false},
	} {
		score := 0
		record := MatchRecord{ID: example.id, Kind: "splendor", Status: example.status, Room: "周末的房间", Cooperative: example.cooperative, Outcome: example.outcome, Draw: example.draw, Unrated: example.unrated, Ended: 1797651000 - int64(i)}
		record.Players = []MatchPlayer{{User: User{ID: "a", Name: "晚风拂过山间的松林"}, Score: &score, Won: example.won}}
		if example.id != "practice" {
			record.Players = append(record.Players, MatchPlayer{User: User{ID: "b", Name: "电脑 1"}, Bot: true})
		}
		raw, err := json.Marshal(record)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = s.db.Exec("INSERT INTO match_history(id,ended,snapshot) VALUES(?,?,?)", record.ID, record.Ended, raw); err != nil {
			t.Fatal(err)
		}
	}
	code, page := admin.request("GET", "/api/admin/rooms/history", nil)
	if code != 200 || len(page["entries"].([]any)) != 12 {
		t.Fatal("history unavailable", code, page)
	}
	for _, v := range page["entries"].([]any) {
		entry := v.(map[string]any)
		switch entry["id"] {
		case "loss", "legacy":
			if entry["cooperative"] != true || entry["outcome"] != "failed" {
				t.Error("missing cooperative loss", entry)
			}
		case "clear":
			if entry["outcome"] != "cleared" || entry["unrated"] != true {
				t.Error("missing practice clear", entry)
			}
		case "timeout":
			if entry["status"] != "closed" || entry["outcome"] != "expired" {
				t.Error("missing expiry loss", entry)
			}
		}
	}
	if os.Getenv("WIRE_BOARD_ADMIN_HISTORY_BROWSER") == "1" {
		cmd := exec.Command("node", "scripts/platform-admin/check-history-results.mjs", ts.URL)
		cmd.Dir, cmd.Stdout, cmd.Stderr = "../..", os.Stdout, os.Stderr
		if err := cmd.Run(); err != nil {
			t.Fatal(err)
		}
	}
}

func TestAdminActivityRoomContextAndArchiveSearchHTTP(t *testing.T) {
	s, ts, root := adminServer(t)
	owner, other := newClient(t, ts.URL), newClient(t, ts.URL)
	owner.register("历史牌桌玩家")
	other.register("非管理员历史访客")
	uid := owner.state()["user"].(map[string]any)["id"].(string)
	makeMatch := func(kind, name string) (string, string) {
		owner.post("/api/rooms", map[string]any{"kind": kind, "name": name, "capacity": 2, "password": "private-room-password-only"}, 201)
		room := current(owner)
		rid := room["id"].(string)
		live := managed(t, root, uid)
		if live["roomKind"] != kind || live["roomName"] != name || live["roomGameName"] == "" {
			t.Fatal("live activity omitted its game", live)
		}
		owner.command(room, "add_bot", nil, 200)
		owner.command(current(owner), "ready", nil, 200)
		owner.command(current(owner), "start", nil, 200)
		mid := current(owner)["matchId"].(string)
		owner.command(current(owner), "close", nil, 200)
		owner.command(current(owner), "leave", nil, 200)
		return rid, mid
	}
	rid, mid := makeMatch("splendor", "查询%_特殊牌桌")
	_, activity := root.request("GET", "/api/admin/users/"+uid+"/activity", nil)
	for _, raw := range activity["entries"].([]any) {
		entry := raw.(map[string]any)
		if entry["action"] == "register" {
			continue
		}
		room, ok := entry["room"].(map[string]any)
		if !ok || room["id"] != rid || room["kind"] != "splendor" || room["name"] != "查询%_特殊牌桌" || room["gameName"] != "璀璨宝石" {
			t.Fatal("activity lost actual game/room context after deletion", entry)
		}
	}
	makeMatch("carcassonne", "另一种游戏")
	path := "/api/admin/rooms/history"
	code, page := root.request("GET", path+"?roomId="+strings.ToUpper(rid), nil)
	if code != 200 || len(page["entries"].([]any)) != 1 {
		t.Fatal("closed table cannot be queried by room ID", code, page)
	}
	record := page["entries"].([]any)[0].(map[string]any)
	if record["id"] != mid || record["roomId"] != rid || record["kind"] != "splendor" || record["gameName"] != "璀璨宝石" || record["status"] != "closed" {
		t.Fatal("wrong archived identity", record)
	}
	for query, want := range map[string]int{"q=" + url.QueryEscape("%_"): 1, "kind=carcassonne": 1, "userId=" + uid: 2, "q=" + url.QueryEscape("历史牌桌玩家"): 2, "q=" + url.QueryEscape("璀璨宝石"): 1} {
		_, p := root.request("GET", path+"?"+query, nil)
		if len(p["entries"].([]any)) != want {
			t.Fatal("archive filter", query, p)
		}
	}
	// Old immutable archives remain searchable even when they predate roomId.
	if _, e := s.db.Exec("UPDATE match_history SET snapshot=json_remove(snapshot,'$.roomId') WHERE id=?", mid); e != nil {
		t.Fatal(e)
	}
	_, legacy := root.request("GET", path+"?q="+url.QueryEscape("查询%_特殊牌桌"), nil)
	if len(legacy["entries"].([]any)) != 1 {
		t.Fatal("legacy archive disappeared", legacy)
	}
	_, linked := root.request("GET", path+"?roomId="+rid, nil)
	if len(linked["entries"].([]any)) != 1 {
		t.Fatal("explicit activity match link did not resolve legacy archive", linked)
	}
	raw, _ := json.Marshal(linked)
	for _, secret := range []string{"private-room-password-only", "reserved", "tokens", "password", "chat", "deck"} {
		if strings.Contains(string(raw), secret) {
			t.Fatal("archive disclosed private content", secret)
		}
	}
	for i := 0; i < 51; i++ {
		makeMatch("splendor", fmt.Sprintf("翻页验收 %02d", i))
	}
	_, first := root.request("GET", path, nil)
	if len(first["entries"].([]any)) != 50 || first["hasMore"] != true || first["nextBefore"] == "" {
		t.Fatal("archive first page", first)
	}
	_, second := root.request("GET", path+"?before="+url.QueryEscape(first["nextBefore"].(string)), nil)
	ids := map[string]bool{}
	for _, p := range []map[string]any{first, second} {
		for _, e := range p["entries"].([]any) {
			id := e.(map[string]any)["id"].(string)
			if ids[id] {
				t.Fatal("duplicate archive row", id)
			}
			ids[id] = true
		}
	}
	if len(ids) != 53 || second["hasMore"] != false {
		t.Fatal("missing old archives", len(ids), second)
	}
	if code, _ := other.request("GET", path, nil); code != 403 {
		t.Fatal("non-admin archive access", code)
	}
	root.post("/api/admin/users/"+other.state()["user"].(map[string]any)["id"].(string), map[string]any{"action": "role", "role": "admin"}, 200)
	if code, _ := other.request("GET", path, nil); code != 200 {
		t.Fatal("delegated admin cannot inspect history", code)
	}
	root.post("/api/admin/users/"+other.state()["user"].(map[string]any)["id"].(string), map[string]any{"action": "role", "role": "player"}, 200)
	if code, _ := other.request("GET", path, nil); code != 403 {
		t.Fatal("revoked admin retained history access", code)
	}
	if code, _ := newClient(t, ts.URL).request("GET", path, nil); code != 401 {
		t.Fatal("anonymous archive access", code)
	}
	for _, bad := range []string{"?before=invalid", "?q=" + strings.Repeat("x", 301)} {
		if code, _ := root.request("GET", path+bad, nil); code != 400 {
			t.Fatal("invalid archive query", bad, code)
		}
	}
	cfg := s.cfg
	ts.Close()
	s.Close()
	restored, e := New(cfg, fstest.MapFS{"index.html": {Data: []byte("Wire Board")}})
	if e != nil {
		t.Fatal(e)
	}
	defer restored.Close()
	after := httptest.NewServer(restored.Handler())
	defer after.Close()
	root = newClient(t, after.URL)
	root.post("/api/login", map[string]any{"name": cfg.AdminUsername, "password": cfg.AdminPassword}, 200)
	_, again := root.request("GET", path+"?roomId="+rid, nil)
	if len(again["entries"].([]any)) != 1 {
		t.Fatal("archive link lost on restart", again)
	}
	_, activity = root.request("GET", "/api/admin/users/"+uid+"/activity", nil)
	if len(activity["entries"].([]any)) != 50 {
		t.Fatal("activity pagination lost after schema migration")
	}
}
