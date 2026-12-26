package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"testing/fstest"

	gomoku "github.com/k0ngk0ng/wire-board/games/gomoku/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestLibraryPurchaseAndLaunchHTTP(t *testing.T) {
	files := fstest.MapFS{
		"index.html":              {Data: []byte("<title>Joyverse</title>")},
		"game-load-manifest.json": {Data: []byte(`{"build":"test-build","assetBase":"/","games":{"gomoku":[{"url":"/assets/board.js","bytes":4}],"catan":[{"url":"/assets/table.js","bytes":4}]},"owners":{"assets/board.js":"gomoku","assets/table.js":"catan"}}`)},
		"assets/board.js":         {Data: []byte("move")},
		"assets/table.js":         {Data: []byte("roll")},
	}
	config := Config{InviteCode: "test-invite", DataDir: t.TempDir(), Modules: []gameapi.Module{gomoku.Module()}, RequireLibrary: true, ClientLoading: true}
	var app *Server
	var site *httptest.Server
	boot := func() {
		var err error
		app, err = New(config, files)
		if err != nil {
			t.Fatal(err)
		}
		site = httptest.NewServer(app.Handler())
	}
	boot()
	stop := func() {
		site.Close()
		if err := app.Close(); err != nil {
			t.Fatal(err)
		}
	}
	defer stop()
	a, b, c := newClient(t, site.URL), newClient(t, site.URL), newClient(t, site.URL)
	order := func(ids ...string) map[string]any { return map[string]any{"games": ids} }
	const endpoint = "/api/library/purchase"
	c.post(endpoint, order("gomoku"), 401)
	a.register("Alice")
	b.register("Bruno")
	c.register("Charlie")
	owns := func(client *testClient, kind string) bool {
		return slices.Contains(client.state()["library"].([]any), any(kind))
	}
	if owns(a, "gomoku") || owns(b, "gomoku") {
		t.Fatal("fresh library must be empty")
	}
	if code, _ := b.request("GET", "/api/games/gomoku/content", nil); code != 403 {
		t.Fatal(code)
	}
	create := map[string]any{"kind": "gomoku", "capacity": 2}
	a.post("/api/rooms", create, 403)
	a.post(endpoint, order("gomoku", "unknown"), 400)
	if owns(a, "gomoku") {
		t.Fatal("batch was not atomic")
	}
	a.post(endpoint, map[string]any{"games": []string{"gomoku"}, "price": 100}, 400)
	app.mu.Lock()
	app.hiddenGames["catan"] = true
	app.mu.Unlock()
	a.post(endpoint, order("gomoku", "catan"), 403)
	if owns(a, "gomoku") {
		t.Fatal("hidden game purchase mutated library")
	}
	app.mu.Lock()
	delete(app.hiddenGames, "catan")
	app.mu.Unlock()
	a.post(endpoint, order("gomoku", "gomoku", "catan"), 200)
	a.post(endpoint, order("gomoku"), 200)
	if len(a.state()["library"].([]any)) != 2 || !owns(a, "catan") || owns(b, "gomoku") {
		t.Fatal("wrong ownership")
	}
	a.post("/api/rooms", create, 409)
	code, content := a.request("GET", "/api/games/gomoku/content", nil)
	if code != 200 {
		t.Fatal(code, content)
	}
	send := func(client *testClient, path string, body any, revision string, status int) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(body)
		request, _ := http.NewRequest("POST", client.base+path, bytes.NewReader(raw))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Game-Revision", revision)
		res, err := client.client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		obj := map[string]any{}
		if err = json.NewDecoder(res.Body).Decode(&obj); err != nil || res.StatusCode != status {
			t.Fatalf("want %d got %d %#v", status, res.StatusCode, obj)
		}
		return obj
	}
	revision := content["revision"].(string)
	send(a, "/api/rooms", create, "outdated", 409)
	room := send(a, "/api/rooms", create, revision, 201)
	path := "/api/rooms/" + room["id"].(string)
	join := map[string]any{"type": "join", "version": room["version"], "nonce": "join-bruno"}
	send(b, path, join, revision, 403)
	b.post(endpoint, order("gomoku"), 200)
	b.post(path, join, 409)
	send(b, path, join, revision, 200)
	send(c, path+"/watch", map[string]any{}, revision, 403)
	for _, client := range []*testClient{a, b} {
		state := current(client)
		client.command(state, "ready", nil, 409)
		send(client, path, map[string]any{"type": "ready", "version": state["version"], "nonce": randomID(10)}, revision, 200)
	}
	a.command(current(a), "start", nil, 409)
	send(a, path, map[string]any{"type": "start", "version": current(a)["version"], "nonce": randomID(10)}, revision, 200)
	if current(a)["loading"] == nil {
		t.Fatal("missing loading barrier")
	}
	cid := c.state()["user"].(map[string]any)["id"].(string)
	for i := 0; i < 60; i++ {
		kind := "catan"
		if i == 0 {
			kind = "gomoku"
		}
		match := fmt.Sprintf("legacy-%d", i)
		record, _ := json.Marshal(map[string]any{"kind": kind, "status": "finished"})
		if _, err := app.db.Exec("INSERT INTO match_history(id,ended,snapshot) VALUES(?,?,?)", match, i, record); err != nil {
			t.Fatal(err)
		}
		if _, err := app.db.Exec("INSERT INTO match_members(match_id,user_id) VALUES(?,?)", match, cid); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := app.db.Exec("DELETE FROM library_games WHERE kind='gomoku'"); err != nil {
		t.Fatal(err)
	}
	for trial := 0; trial < 2; trial++ {
		stop()
		boot()
		a.base, b.base, c.base = site.URL, site.URL, site.URL
		if !owns(c, "gomoku") || !owns(c, "catan") || len(c.state()["library"].([]any)) != 2 || !owns(a, "gomoku") || !owns(b, "gomoku") || owns(b, "catan") {
			t.Fatal("incorrect backfill", trial)
		}
	}
	t.Log("guest, free checkout, retry, hidden game, server launch, stale client, full history and active players verified")
}
