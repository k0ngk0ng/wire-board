package server

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRoomReadinessLifecycleHTTP(t *testing.T) {
	module := acceptanceModule()
	module.MaxPlayers = 4
	module.Configure = func(_ int, _ json.RawMessage) (json.RawMessage, error) {
		return json.RawMessage(`{}`), nil
	}
	solo := module
	solo.ID, solo.MinPlayers, solo.MaxPlayers = "solo-ready", 1, 1
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module, solo}}, fstest.MapFS{"index.html": {Data: []byte("readiness")}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	host, peer, other := newClient(t, ts.URL), newClient(t, ts.URL), newClient(t, ts.URL)
	host.register("准备房主验收")
	peer.register("准备同桌验收")
	other.register("准备访客验收")
	room := host.post("/api/rooms", map[string]any{"kind": module.ID, "capacity": 4}, 201)
	peer.command(room, "join", nil, 200)
	host.command(current(host), "ready", nil, 200)
	peer.command(current(peer), "ready", nil, 200)
	assertReady := func() {
		t.Helper()
		for _, entry := range current(host)["seats"].([]any) {
			if entry.(map[string]any)["ready"] != true {
				t.Fatal("room update cleared readiness", current(host))
			}
		}
	}
	for _, command := range []map[string]any{{"type": "room_settings", "capacity": 3}, {"type": "options", "options": map[string]any{}}, {"type": "add_bot"}} {
		room = current(host)
		command["version"], command["nonce"] = room["version"], randomID(12)
		host.post("/api/rooms/"+room["id"].(string), command, 200)
		assertReady()
	}
	room = current(host)
	target := room["seats"].([]any)[2].(map[string]any)["id"]
	host.post("/api/rooms/"+room["id"].(string), map[string]any{"type": "remove_bot", "target": target, "version": room["version"], "nonce": randomID(12)}, 200)
	assertReady()
	other.command(current(host), "join", nil, 200)
	other.command(current(other), "leave", nil, 200)
	assertReady()
	host.command(current(host), "start", nil, 200)
	host.command(current(host), "close", nil, 200)
	peer.command(current(peer), "rematch", nil, 400)
	host.command(current(host), "rematch", nil, 200)
	assertReady()
	host.command(current(host), "start", nil, 200)
	host.command(current(host), "close", nil, 200)
	host.command(current(host), "leave", nil, 200)
	peer.command(current(peer), "leave", nil, 200)
	other.post("/api/rooms", map[string]any{"kind": solo.ID, "capacity": 1}, 201)
	if current(other)["seats"].([]any)[0].(map[string]any)["ready"] != true {
		t.Fatal("single-player room is not ready on entry")
	}
	other.command(current(other), "start", nil, 200)
	out := filepath.Join("..", "..", ".local", "room-flow", "verification", "readiness-http.json")
	if err := os.MkdirAll(filepath.Dir(out), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(out, []byte(`{"passed":true,"scope":"Authenticated HTTP, SQLite, sticky readiness, partial room start, multiplayer rematch authorization and solo auto-ready"}`), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestRoomParticipantOptionsHTTP(t *testing.T) {
	module := acceptanceModule()
	module.MaxPlayers = 4
	module.Configure = func(players int, raw json.RawMessage) (json.RawMessage, error) {
		var options struct {
			Characters []int `json:"characters"`
		}
		if err := json.Unmarshal(raw, &options); err != nil || len(options.Characters) != players {
			return nil, errors.New("characters must match participants")
		}
		return json.Marshal(options)
	}
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("participant options")}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	host, peer := newClient(t, ts.URL), newClient(t, ts.URL)
	host.register("人数房主验收")
	peer.register("人数同桌验收")
	room := host.post("/api/rooms", map[string]any{"kind": module.ID, "capacity": 4, "options": map[string]any{"characters": []int{0, 1, 2, 3}}}, 201)
	peer.command(room, "join", nil, 200)
	host.command(current(host), "ready", nil, 200)
	peer.command(current(peer), "ready", nil, 200)
	room = current(host)
	host.post("/api/rooms/"+room["id"].(string), map[string]any{"type": "start", "version": room["version"], "nonce": randomID(12), "options": map[string]any{"characters": []int{0}}}, 400)
	room = current(host)
	host.post("/api/rooms/"+room["id"].(string), map[string]any{"type": "start", "version": room["version"], "nonce": randomID(12), "options": map[string]any{"characters": []int{0, 1}}}, 200)
	if int(current(host)["capacity"].(float64)) != 4 || len(current(host)["options"].(map[string]any)["characters"].([]any)) != 4 {
		t.Fatal("starting partial room lost empty-seat configuration")
	}
}

func TestExistingSoloWaitingRoomDefaultsReadyHTTP(t *testing.T) {
	module := acceptanceModule()
	module.ID, module.MinPlayers, module.MaxPlayers = "solo-ready", 1, 1
	module.Configure = func(_ int, _ json.RawMessage) (json.RawMessage, error) { return json.RawMessage(`{}`), nil }
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module, acceptanceModule()}}
	files := fstest.MapFS{"index.html": {Data: []byte("existing solo readiness")}}
	s, err := New(cfg, files)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	defer func() { ts.Close(); s.Close() }()
	host, peer := newClient(t, ts.URL), newClient(t, ts.URL)
	host.register("旧单人房间")
	peer.register("旧多人房间")
	room := host.post("/api/rooms", map[string]any{"kind": module.ID, "capacity": 1}, 201)
	peer.post("/api/rooms", map[string]any{"kind": "acceptance", "capacity": 2}, 201)
	id := room["id"].(string)
	s.mu.Lock()
	s.rooms[id].Seats[0].Ready = false
	err = s.save(s.rooms[id])
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	ts.Close()
	s.Close()
	s, err = New(cfg, files)
	if err != nil {
		t.Fatal(err)
	}
	ts = httptest.NewServer(s.Handler())
	host.base, peer.base = ts.URL, ts.URL
	if current(host)["seats"].([]any)[0].(map[string]any)["ready"] != true {
		t.Fatal("existing single-player waiting room was not prepared")
	}
	if current(peer)["seats"].([]any)[0].(map[string]any)["ready"] != false {
		t.Fatal("multiplayer room was prepared without consent")
	}
	host.command(current(host), "start", nil, 200)
}
