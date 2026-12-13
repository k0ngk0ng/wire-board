package dotatest

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

type client struct {
	http  *http.Client
	base  string
	name  string
	nonce int
}

func (c *client) request(t *testing.T, method, path string, body any, status int, alternatives ...int) map[string]any {
	t.Helper()
	raw, _ := json.Marshal(body)
	request, _ := http.NewRequest(method, c.base+path, bytes.NewReader(raw))
	request.Header.Set("Content-Type", "application/json")
	response, err := c.http.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var value map[string]any
	err = json.NewDecoder(response.Body).Decode(&value)
	accepted := response.StatusCode == status
	for _, alternative := range alternatives {
		accepted = accepted || response.StatusCode == alternative
	}
	if err != nil || !accepted {
		t.Fatalf("%s %s status=%d expected=%d value=%v error=%v", method, path, response.StatusCode, status, value, err)
	}
	return value
}

func (c *client) room(t *testing.T) map[string]any {
	t.Helper()
	return c.request(t, "GET", "/api/state", nil, 200)["room"].(map[string]any)
}

func (c *client) command(t *testing.T, kind string, fields map[string]any, status int, alternatives ...int) map[string]any {
	t.Helper()
	room := c.room(t)
	c.nonce++
	body := map[string]any{"type": kind, "version": room["version"], "nonce": fmt.Sprintf("dota-%s-%012d", c.name, c.nonce)}
	for key, value := range fields {
		body[key] = value
	}
	return c.request(t, "POST", "/api/rooms/"+room["id"].(string), body, status, alternatives...)
}

func (c *client) snapshot(t *testing.T) map[string]any {
	t.Helper()
	room := c.room(t)
	return c.request(t, "GET", "/api/rooms/"+room["id"].(string)+"/sync", nil, 200)["data"].(map[string]any)
}

func (c *client) operation(t *testing.T, command string, sequence, arg int, fields map[string]any, status int, alternatives ...int) {
	t.Helper()
	value := map[string]any{"type": "operation", "epoch": c.snapshot(t)["epoch"], "sequence": sequence, "command": command, "arg": arg}
	for key, field := range fields {
		value[key] = field
	}
	c.command(t, "action", map[string]any{"action": value}, status, alternatives...)
}

func newPlatformMatch(t *testing.T, output string, module gameapi.Module) (*client, *client, *client, string) {
	t.Helper()
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	application, err := server.New(server.Config{DataDir: database, InviteCode: "dota-platform-acceptance", AdminUsername: "DotA验收管理员", AdminPassword: "dota-browser-test-password", ClientLoading: true, Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("DotA authenticated lifecycle")}})
	if err != nil {
		t.Fatal(err)
	}
	host := httptest.NewServer(application.Handler())
	t.Cleanup(func() { host.Close(); application.Close(); os.RemoveAll(database) })
	clients := []*client{}
	for index := 0; index < 3; index++ {
		jar, _ := cookiejar.New(nil)
		player := &client{http: &http.Client{Jar: jar, Timeout: 10 * time.Second}, base: host.URL, name: fmt.Sprintf("player%d", index)}
		if index == 0 {
			player.request(t, "POST", "/api/login", map[string]any{"name": "DotA验收管理员", "password": "dota-browser-test-password"}, 200)
		} else {
			player.request(t, "POST", "/api/register", map[string]any{"name": fmt.Sprintf("DotA玩家%d", index), "password": "dota-browser-test-password", "invite": "dota-platform-acceptance"}, 200)
		}
		clients = append(clients, player)
	}
	a, b, spectator := clients[0], clients[1], clients[2]
	created := a.request(t, "POST", "/api/rooms", map[string]any{"kind": "dota", "name": "DotA 原版对局验收", "capacity": 2}, 201)
	id := created["id"].(string)
	b.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "join", "version": a.room(t)["version"], "nonce": "dota-join-00000001"}, 200)
	a.command(t, "ready", nil, 200)
	b.command(t, "ready", nil, 200)
	a.command(t, "start", nil, 200)
	return a, b, spectator, id
}

func TestPlatformAuthenticatedLifecycle(t *testing.T) {
	output, err := filepath.Abs("../../../.local/dota/validation/platform/http")
	if err != nil {
		t.Fatal(err)
	}
	a, b, spectator, id := newPlatformMatch(t, output, dota.Module())
	before := a.snapshot(t)
	a.operation(t, "pick", 1, 0, nil, 400)
	for _, player := range []*client{a, b} {
		gate := player.room(t)["loading"].(map[string]any)
		fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": player.name}
		player.command(t, "load_begin", fields, 200)
		player.command(t, "load_ready", fields, 200)
	}
	opened := awaitTavernStock(t, a, 0)
	a.operation(t, "pick", 1, 0, map[string]any{"actor": 1}, 200)
	b.operation(t, "pick", 1, 1, nil, 200)
	selectionDeadline := time.Now().Add(10 * time.Second)
	for {
		selected := a.snapshot(t)["state"].(map[string]any)
		if selected["phase"] == "playing" {
			break
		}
		if time.Now().After(selectionDeadline) {
			t.Fatal("accepted hero choices did not reach the playing phase")
		}
		time.Sleep(50 * time.Millisecond)
	}
	a.operation(t, "stop", 1, 0, nil, 400, 409)
	sequenceBytes, err := json.Marshal(a.snapshot(t)["state"].(map[string]any)["sequences"])
	if err != nil {
		t.Fatal(err)
	}
	var sequences []int
	if err = json.Unmarshal(sequenceBytes, &sequences); err != nil || len(sequences) != 2 || sequences[0] != 1 || sequences[1] != 1 {
		t.Fatalf("Rejected duplicate changed actor sequences: %v", sequences)
	}
	spectator.request(t, "POST", "/api/rooms/"+id+"/watch", map[string]any{}, 200)
	snapshot := a.snapshot(t)
	spectator.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "action", "version": a.room(t)["version"], "nonce": "dota-observer-denied-0001", "action": map[string]any{"type": "operation", "epoch": snapshot["epoch"], "sequence": 2, "command": "move", "x": 0, "y": 0}}, 400, 409)
	a.operation(t, "learn", 2, 0, nil, 200)
	a.operation(t, "move", 3, 0, map[string]any{"x": -6200, "y": -6400}, 200)
	deadline := time.Now().Add(5 * time.Second)
	var final map[string]any
	for time.Now().Before(deadline) {
		final = a.snapshot(t)
		state := final["state"].(map[string]any)
		if state["phase"] == "playing" && int(state["frame"].(float64)) > opened+30 && len(state["pending"].([]any)) == 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	state := final["state"].(map[string]any)
	if state["phase"] != "playing" {
		t.Fatal("platform failed to begin", state["phase"])
	}
	var hero map[string]any
	for _, unit := range state["units"].([]any) {
		u := unit.(map[string]any)
		if u["id"] == float64(1) {
			hero = u
		}
	}
	if hero == nil || hero["key"] != "sven" || hero["skills"].([]any)[0] != float64(1) || hero["x"].(float64) <= -6864*256 {
		t.Fatal("authenticated input failed", hero)
	}
	if final["epoch"] != before["epoch"] {
		t.Fatal("loading changed match identity")
	}
	report := map[string]any{"passed": true, "loadingGate": true, "actorDerivedFromSession": true, "duplicateSequenceRejected": true, "observerRejected": true, "final": final}
	raw, _ := json.MarshalIndent(report, "", "  ")
	if err = os.WriteFile(filepath.Join(output, "result.json"), raw, 0644); err != nil {
		t.Fatal(err)
	}
}

func TestPlatformBrowserHost(t *testing.T) {
	if os.Getenv("DOTA_PLATFORM_BROWSER") != "1" {
		t.Skip("explicit browser acceptance host")
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(root, ".local/dota/validation/platform/browser")
	if err = os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.Remove(filepath.Join(output, "stop")); err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	cdnFiles := http.StripPrefix("/bga/", http.FileServer(http.Dir(filepath.Join(root, ".local/dota/platform/web-dist"))))
	cdn := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Timing-Allow-Origin", "*")
		cdnFiles.ServeHTTP(w, r)
	}))
	defer cdn.Close()
	build := exec.Command("node", "games/dota/build/platform-preview.mjs")
	build.Dir = root
	build.Env = append(os.Environ(), "DOTA_CDN_BASE_URL="+cdn.URL+"/bga/dota/", "CDN_ORIGIN="+cdn.URL, "DOTA_LOCAL_CDN_DIRECTORY=")
	log, err := build.CombinedOutput()
	if err != nil {
		t.Fatalf("DotA scoped platform build: %v\n%s", err, log)
	}
	if err = os.WriteFile(filepath.Join(output, "build.log"), log, 0644); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	application, err := server.New(server.Config{DataDir: database, InviteCode: "dota-platform-acceptance", AdminUsername: "DotA验收管理员", AdminPassword: "dota-browser-test-password", ClientLoading: true, Modules: []gameapi.Module{registeredDotaModule(t)}}, os.DirFS(filepath.Join(root, ".local/dota/platform/web-dist")))
	if err != nil {
		t.Fatal(err)
	}
	host := httptest.NewServer(application.Handler())
	t.Cleanup(func() { host.Close(); application.Close(); os.RemoveAll(database) })
	raw, _ := json.Marshal(map[string]any{"url": host.URL, "cdn": cdn.URL})
	if err = os.WriteFile(filepath.Join(output, "server.json"), raw, 0644); err != nil {
		t.Fatal(err)
	}
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	limit := time.NewTimer(20 * time.Minute)
	defer limit.Stop()
	for {
		select {
		case <-ticker.C:
			if _, err := os.Stat(filepath.Join(output, "stop")); err == nil {
				return
			}
		case <-limit.C:
			t.Fatal("DotA browser acceptance timed out")
		}
	}
}
