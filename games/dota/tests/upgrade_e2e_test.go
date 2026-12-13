package dotatest

import (
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
	"testing/fstest"
	"time"

	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestPlatformUpgradeAndRestart(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	docker, err := os.ReadFile(filepath.Join(root, "Dockerfile"))
	if err != nil {
		t.Fatal(err)
	}
	label := regexp.MustCompile(`(?m)^LABEL io\.github\.k0ngk0ng\.wire-board\.storage-generation="([0-9]+)"$`).FindSubmatch(docker)
	if len(label) != 2 {
		t.Fatal("storage label missing")
	}
	generation, err := strconv.Atoi(string(label[1]))
	if err != nil || generation <= 13 {
		t.Fatal("generation 13 cannot resume browser-hosted rooms", generation)
	}
	out := filepath.Join(root, ".local", "dota", "validation", "upgrade")
	if err = os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	dir, err := os.MkdirTemp(out, "room-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	config := server.Config{DataDir: dir, InviteCode: "upgrade-test", AdminUsername: "验收主机", AdminPassword: "test-room-upgrade-login", Modules: []gameapi.Module{dota.Module()}}
	var app *server.Server
	var host *httptest.Server
	closeHost := func() {
		if host != nil {
			host.Close()
			app.Close()
			host = nil
		}
	}
	defer closeHost()
	restart := func() {
		closeHost()
		app, err = server.New(config, fstest.MapFS{"index.html": {Data: []byte("upgrade")}})
		if err != nil {
			t.Fatal(err)
		}
		host = httptest.NewServer(app.Handler())
	}
	login := func(name, route string) *client {
		jar, err := cookiejar.New(nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &client{name: name, base: host.URL, http: &http.Client{Jar: jar, Timeout: 10 * time.Second}}
		c.request(t, "POST", "/api/"+route, map[string]any{"name": name, "password": config.AdminPassword, "invite": config.InviteCode}, 200)
		return c
	}
	restart()
	admin := login(config.AdminUsername, "login")
	admin.request(t, "POST", "/api/admin/games/dota", map[string]bool{"enabled": false}, 200)
	restart()
	admin = login(config.AdminUsername, "login")
	options := map[string]any{"kind": "dota", "capacity": 2, "name": "恢复验收"}
	admin.request(t, "POST", "/api/rooms", options, 403)
	admin.request(t, "POST", "/api/admin/games/dota", map[string]bool{"enabled": true}, 200)
	second := login("验收队友", "register")
	room := admin.request(t, "POST", "/api/rooms", options, 201)
	second.request(t, "POST", "/api/rooms/"+room["id"].(string), map[string]any{"type": "join", "version": room["version"], "nonce": "upgrade-join-0000001"}, 200)
	admin.command(t, "ready", nil, 200)
	second.command(t, "ready", nil, 200)
	admin.command(t, "start", nil, 200)
	awaitTavernStock(t, admin, 0)
	admin.operation(t, "pick", 1, 0, nil, 200)
	second.operation(t, "pick", 1, 1, nil, 200)
	await := func(c *client, sequence int) map[string]any {
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			snapshot := c.snapshot(t)
			state := snapshot["state"].(map[string]any)
			if state["phase"] == "playing" && len(state["pending"].([]any)) == 0 && int(state["sequences"].([]any)[0].(float64)) == sequence {
				return snapshot
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("room did not apply the requested operations")
		return nil
	}
	await(admin, 1)
	admin.operation(t, "move", 2, 0, map[string]any{"x": -6200, "y": -6400}, 200)
	before := await(admin, 2)
	restart()
	admin = login(config.AdminUsername, "login")
	second = login("验收队友", "login")
	admin.nonce = 1000
	after := await(admin, 2)
	if admin.room(t)["id"] != room["id"] || second.room(t)["id"] != room["id"] || before["epoch"] != after["epoch"] || before["identity"] != after["identity"] || after["actor"] != float64(0) || second.snapshot(t)["actor"] != float64(1) || after["frame"].(float64) < before["frame"].(float64) {
		t.Fatal("room, player identity or clock changed on restart")
	}
	state := after["state"].(map[string]any)
	teams := state["playerTeams"].([]any)
	if len(teams) != 2 || teams[0] != float64(0) || teams[1] != float64(1) {
		t.Fatal("unexpected team mapping", teams)
	}
	heroes := map[int]string{}
	for _, row := range state["units"].([]any) {
		unit := row.(map[string]any)
		id := int(unit["id"].(float64))
		if id == 1 || id == 2 {
			heroes[id] = unit["key"].(string)
		}
	}
	if heroes[1] != "sven" || heroes[2] != "sniper" {
		t.Fatal("restored heroes changed", heroes)
	}
	admin.operation(t, "stop", 3, 0, nil, 200)
	end := await(admin, 3)
	body, err := json.MarshalIndent(map[string]any{"passed": true, "generation": generation, "hiddenAfterRestart": true, "heroes": heroes, "identity": end["identity"], "beforeFrame": before["frame"], "afterFrame": after["frame"], "stopFrame": end["frame"], "sequences": end["state"].(map[string]any)["sequences"]}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(out, "result.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}
