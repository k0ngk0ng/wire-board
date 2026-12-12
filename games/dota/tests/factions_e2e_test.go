package dotatest

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestAuthenticatedFactionSelection(t *testing.T) {
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "factions")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(database)
	app, err := server.New(server.Config{DataDir: database, InviteCode: "teams-test", AdminUsername: "选边房主", AdminPassword: "team-choice-session", ClientLoading: true, Modules: []gameapi.Module{dota.Module()}}, fstest.MapFS{"index.html": {Data: []byte("Factions")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	host := httptest.NewServer(app.Handler())
	defer host.Close()
	login := func(n int, register bool) *client {
		jar, err := cookiejar.New(nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &client{http: &http.Client{Jar: jar, Timeout: 30 * time.Second}, base: host.URL, name: fmt.Sprintf("faction-%d", n)}
		name := fmt.Sprintf("选边玩家%d", n)
		if n == 0 {
			name = "选边房主"
		}
		if register {
			c.request(t, "POST", "/api/register", map[string]any{"name": name, "password": "team-choice-session", "invite": "teams-test"}, 200)
		} else {
			c.request(t, "POST", "/api/login", map[string]any{"name": name, "password": "team-choice-session"}, 200)
		}
		return c
	}
	owner := login(0, false)
	room := owner.request(t, "POST", "/api/rooms", map[string]any{"kind": "dota", "capacity": 10, "name": "近卫与天灾"}, 201)
	path := "/api/rooms/" + room["id"].(string)
	steps := []any{}
	verify := func(c *client, label string, expected ...int) {
		t.Helper()
		r := c.room(t)
		got := r["options"].(map[string]any)["factions"]
		encoded, _ := json.Marshal(got)
		var teams []int
		if err := json.Unmarshal(encoded, &teams); err != nil || !reflect.DeepEqual(teams, expected) || len(teams) != len(r["seats"].([]any)) {
			t.Fatalf("%s expected %v got %v", label, expected, got)
		}
		steps = append(steps, map[string]any{"stage": label, "teams": teams, "version": r["version"]})
	}
	choose := func(c *client, team int, status int) {
		t.Helper()
		c.command(t, "prepare", map[string]any{"action": map[string]any{"type": "faction", "team": team}}, status)
	}
	join := func(c *client, index int) {
		c.request(t, "POST", path, map[string]any{"type": "join", "version": owner.room(t)["version"], "nonce": fmt.Sprintf("join-team-%d", index)}, 200)
	}
	verify(owner, "created", 0)
	choose(owner, 1, 200)
	owner.command(t, "add_bot", nil, 200)
	verify(owner, "owner chooses Scourge", 1, 0)
	choose(owner, 0, 200)
	verify(owner, "bot fills opposing team", 0, 1)
	bot := owner.room(t)["seats"].([]any)[1].(map[string]any)["id"]
	users := []*client{owner}
	for i := 1; i <= 6; i++ {
		users = append(users, login(i, true))
		join(users[i], i)
		if i == 1 {
			verify(users[i], "human replaces provisional bot position", 0, 0, 1)
			owner.command(t, "remove_bot", map[string]any{"target": bot}, 200)
			verify(users[i], "remove middle bot", 0, 1)
			choose(users[i], 0, 200)
			owner.command(t, "ready", nil, 200)
			users[i].command(t, "ready", nil, 200)
			owner.command(t, "start", nil, 400)
			verify(owner, "empty faction rejected", 0, 0)
		}
	}
	verify(owner, "balanced joins", 0, 0, 1, 1, 0, 1, 0)
	for _, extra := range []map[string]any{{"type": "faction", "team": 2}, {"type": "faction", "team": -1}, {"type": "faction", "team": 0, "actor": 1}, {"type": "faction", "team": nil}, {"type": "faction", "team": 0, "seat": 5}} {
		owner.command(t, "prepare", map[string]any{"action": extra}, 400)
	}
	version := owner.room(t)["version"]
	choose(users[2], 0, 200)
	users[3].request(t, "POST", path, map[string]any{"type": "prepare", "version": version, "action": map[string]any{"type": "faction", "team": 0}, "nonce": "same-turn-competition"}, 409, 400)
	choose(users[3], 0, 400)
	verify(users[3], "capacity respected", 0, 0, 0, 1, 0, 1, 0)
	users[2].command(t, "leave", nil, 200)
	verify(owner, "leave middle human", 0, 0, 1, 0, 1, 0)
	owner.command(t, "room_settings", map[string]any{"capacity": 8, "options": map[string]any{"selection": "ar", "easy": true, "factions": []int{1, 1, 0, 1, 0, 1}}}, 200)
	verify(users[3], "settings preserve other people", 0, 0, 1, 0, 1, 0)
	owner.command(t, "leave", nil, 200)
	owner = users[1]
	verify(owner, "host transfer", 0, 1, 0, 1, 0)
	join(users[2], 8)
	verify(owner, "returner does not shift existing players", 0, 1, 0, 1, 0, 1)
	for _, c := range users[1:] {
		r := c.room(t)
		if !r["seats"].([]any)[int(r["you"].(float64))].(map[string]any)["ready"].(bool) {
			c.command(t, "ready", nil, 200)
		}
	}
	owner.command(t, "start", map[string]any{"options": map[string]any{"selection": "ap", "playerTeams": []int{1, 1, 1, 0, 0, 0}}}, 200)
	locked := owner.snapshot(t)["state"].(map[string]any)
	if fmt.Sprint(locked["playerTeams"]) != "[0 1 0 1 0 1]" || locked["options"].(map[string]any)["selection"] != "ar" {
		t.Fatal("start replaced the selected game or teams", locked["playerTeams"])
	}
	users[3].command(t, "prepare", map[string]any{"action": map[string]any{"type": "faction", "team": 0}}, 400, 409)
	if !reflect.DeepEqual(login(3, false).snapshot(t)["state"].(map[string]any)["playerTeams"], locked["playerTeams"]) {
		t.Fatal("login lost faction")
	}
	evidence, _ := json.MarshalIndent(map[string]any{"passed": true, "cases": steps, "playerTeams": locked["playerTeams"]}, "", "  ")
	if err := os.WriteFile(filepath.Join(output, "room.json"), evidence, 0644); err != nil {
		t.Fatal(err)
	}
}
