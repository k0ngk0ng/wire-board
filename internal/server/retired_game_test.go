package server

import (
	"bytes"
	"net/http/httptest"
	"slices"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestDotaRequiresRegisteredModuleHTTP(t *testing.T) {
	s, _, root := adminServer(t)
	if slices.Contains(s.availableGames(), "dota") {
		t.Fatal("unregistered game is listed")
	}
	root.post("/api/rooms", map[string]any{"kind": "dota", "name": "Retired", "capacity": 2}, 400)
	root.post("/api/admin/games/dota", map[string]bool{"enabled": true}, 404)
	if _, e := game.New("dota", 2); e == nil {
		t.Fatal("legacy engine still accepts dota")
	}
}

func TestDotaModuleRestoresAlongsideRetiredRooms(t *testing.T) {
	module := acceptanceModule()
	module.ID, module.Name = "dota", "DotA"
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}
	files := fstest.MapFS{"index.html": {Data: []byte("test")}}
	waitingID, playingID := func() (string, string) {
		s, err := New(cfg, files)
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		ts := httptest.NewServer(s.Handler())
		defer ts.Close()
		player := newClient(t, ts.URL)
		player.register("dota-player")
		create := func(c *testClient) map[string]any {
			return c.post("/api/rooms", map[string]any{"kind": "dota", "capacity": 2, "name": "DotA"}, 201)
		}
		playing := create(player)
		guest := newClient(t, ts.URL)
		guest.register("dota-guest")
		guest.command(playing, "join", nil, 200)
		player.command(current(player), "ready", nil, 200)
		guest.command(current(guest), "ready", nil, 200)
		player.command(current(player), "start", nil, 200)
		waiter := newClient(t, ts.URL)
		waiter.register("dota-waiter")
		waiting := create(waiter)
		for _, raw := range []string{
			`{"id":"old-lobby","kind":"dota","status":"waiting"}`,
			`{"id":"old-match","kind":"dota","status":"playing","options":{"old":true},"game":{"kind":"dota","dota":{"sequence":3}}}`,
		} {
			if _, err := s.db.Exec("INSERT INTO rooms(id,snapshot) VALUES(json_extract(?, '$.id'),?)", raw, raw); err != nil {
				t.Fatal(err)
			}
		}
		return waiting["id"].(string), playing["id"].(string)
	}()
	restored, err := New(cfg, files)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	if room := restored.rooms[waitingID]; room == nil || room.Status != "waiting" {
		t.Fatal("registered DotA lobby missing after restart")
	}
	if room := restored.rooms[playingID]; room == nil || room.Module == nil {
		t.Fatal("registered DotA match missing after restart")
	}
	if restored.rooms["old-lobby"] != nil || restored.rooms["old-match"] != nil {
		t.Fatal("legacy lobby or match restored as DotA")
	}
}

func TestRetiredDotaRestorePreservesStoredHistory(t *testing.T) {
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite"}
	files := fstest.MapFS{"index.html": {Data: []byte("test")}}
	s, e := New(cfg, files)
	if e != nil {
		t.Fatal(e)
	}
	raw := []byte(`{"id":"retired","kind":"dota","status":"playing","version":2,"game":{"kind":"dota","dota":{"sequence":3,"privateLegacyData":[1,2,3]}},"options":{"old":true}}`)
	if _, e = s.db.Exec("INSERT INTO rooms(id,snapshot) VALUES(?,?)", "retired", raw); e != nil {
		t.Fatal(e)
	}
	if _, e = s.db.Exec("INSERT INTO match_history(id,ended,snapshot) VALUES(?,?,?)", "historic-dota", 1, raw); e != nil {
		t.Fatal(e)
	}
	s.Close()
	s, e = New(cfg, files)
	if e != nil {
		t.Fatal(e)
	}
	defer s.Close()
	if s.rooms["retired"] != nil {
		t.Fatal("retired room restored as live")
	}
	for _, table := range []string{"rooms", "match_history"} {
		var got []byte
		if e = s.db.QueryRow("SELECT snapshot FROM " + table).Scan(&got); e != nil || !bytes.Equal(raw, got) {
			t.Fatalf("%s bytes changed: %v", table, e)
		}
	}
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	c := newClient(t, ts.URL)
	c.register("after-retirement")
	c.post("/api/rooms", map[string]any{"kind": "splendor", "name": "Still available", "capacity": 2}, 201)
}
