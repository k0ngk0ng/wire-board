package server

import (
	"archive/zip"
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRedalertBrowserFixture(t *testing.T) {
	if os.Getenv("WIRE_BOARD_REDALERT_BROWSER") != "1" {
		t.Skip("explicit browser fixture")
	}
	root, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(root, ".local", "redalert", "verification", "browser")
	waiting := os.Getenv("WIRE_BOARD_REDALERT_WAITING") == "1"
	if waiting {
		output = filepath.Join(root, ".local", "redalert", "verification", "waiting")
	}
	if os.Getenv("WIRE_BOARD_REDALERT_MOBILE") == "1" {
		waiting = true
		output = filepath.Join(root, ".local", "redalert", "verification", "mobile")
	}
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer bundle.Close()
	factory, err := engine.NewWorldFactory(context.Background(), program, &bundle.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(context.Background())
	module, err := redalert.NewModule(factory)
	if err != nil {
		t.Fatal(err)
	}
	web := os.Getenv("WIRE_BOARD_REDALERT_WEB_DIR")
	if web == "" {
		web = filepath.Join(output, "web-dist")
	}
	server, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", ClientLoading: true, Modules: []gameapi.Module{module}}, os.DirFS(web))
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	var trafficMu sync.Mutex
	traffic := map[string]int{}
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if waiting && r.URL.Path == "/src/qa-scene.js" {
			w.Header().Set("Content-Type", "text/javascript")
			http.ServeFile(w, r, filepath.Join(web, "assets", "qa-scene.js"))
			return
		}
		if r.URL.Path == "/qa/traffic" {
			trafficMu.Lock()
			defer trafficMu.Unlock()
			respond(w, 200, traffic)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/redalert/") {
			trafficMu.Lock()
			traffic[r.URL.Path]++
			trafficMu.Unlock()
		}
		server.Handler().ServeHTTP(w, r)
	})
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	httpServer := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	defer httpServer.Close()
	go httpServer.Serve(listener)
	url := "http://" + listener.Addr().String()
	setup := httptest.NewServer(server.Handler())
	player := newClient(t, setup.URL)
	player.register("红警浏览器验收")
	player.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8, "name": "红警正式页面验收"}, 201)
	participants := 8
	if waiting {
		participants = 2
	}
	for seat := 1; seat < participants; seat++ {
		player.command(current(player), "add_bot", nil, 200)
	}
	if !waiting {
		player.command(current(player), "ready", nil, 200)
	}
	observer := newClient(t, setup.URL)
	observer.register("红警浏览器旁观")
	room := current(player)
	setup.Close()
	fixture, _ := json.Marshal(map[string]any{"url": url, "name": "红警浏览器验收", "observer": "红警浏览器旁观", "password": "test-password-123", "room": room["id"]})
	if err := os.WriteFile(filepath.Join(output, "fixture.json"), append(fixture, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	deadline := time.NewTimer(15 * time.Minute)
	defer deadline.Stop()
	for {
		select {
		case <-ticker.C:
			if _, err := os.Stat(filepath.Join(output, "stop")); err == nil {
				return
			}
		case <-deadline.C:
			t.Fatal("redalert browser fixture timed out")
		}
	}
}
