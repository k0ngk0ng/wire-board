package dotatest

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func TestPlatformTenSeatAuthenticatedLifecycle(t *testing.T) {
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(root, ".local/dota/validation/team-seats/http")
	if err = os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	application, err := server.New(server.Config{DataDir: database, InviteCode: "dota-team-acceptance", AdminUsername: "DotA阵营管理员", AdminPassword: "dota-team-test-password", ClientLoading: true, Modules: []gameapi.Module{dota.Module()}}, fstest.MapFS{"index.html": {Data: []byte("DotA authenticated ten-seat lifecycle")}})
	if err != nil {
		t.Fatal(err)
	}
	host := httptest.NewServer(application.Handler())
	t.Cleanup(func() { host.Close(); application.Close(); os.RemoveAll(database) })
	players := []*client{}
	for index := 0; index < 3; index++ {
		jar, _ := cookiejar.New(nil)
		player := &client{http: &http.Client{Jar: jar, Timeout: 15 * time.Second}, base: host.URL, name: fmt.Sprintf("team-player%d", index)}
		if index == 0 {
			player.request(t, "POST", "/api/login", map[string]any{"name": "DotA阵营管理员", "password": "dota-team-test-password"}, 200)
		} else {
			player.request(t, "POST", "/api/register", map[string]any{"name": fmt.Sprintf("DotA阵营玩家%d", index), "password": "dota-team-test-password", "invite": "dota-team-acceptance"}, 200)
		}
		players = append(players, player)
	}
	a, b, spectator := players[0], players[1], players[2]
	created := a.request(t, "POST", "/api/rooms", map[string]any{"kind": "dota", "name": "DotA 五对五验收", "capacity": 10}, 201)
	id := created["id"].(string)
	for index := 0; index < 4; index++ {
		a.command(t, "add_bot", nil, 200)
	}
	b.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "join", "version": a.room(t)["version"], "nonce": "dota-team-join-00000001"}, 200)
	for index := 0; index < 4; index++ {
		a.command(t, "add_bot", nil, 200)
	}
	a.command(t, "ready", nil, 200)
	b.command(t, "ready", nil, 200)
	a.command(t, "start", nil, 200)
	before := a.snapshot(t)
	b.operation(t, "pick", 1, 18, nil, 400)
	for _, player := range []*client{a, b} {
		gate := player.room(t)["loading"].(map[string]any)
		fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": player.name}
		player.command(t, "load_begin", fields, 200)
		player.command(t, "load_ready", fields, 200)
	}
	opened := awaitTavernStock(t, b, 18)
	a.operation(t, "pick", 1, 0, nil, 200)
	b.operation(t, "pick", 1, 18, map[string]any{"actor": 0}, 200)
	deadline := time.Now().Add(10 * time.Second)
	var final map[string]any
	for time.Now().Before(deadline) {
		final = b.snapshot(t)
		state := final["state"].(map[string]any)
		if state["phase"] == "playing" && int(state["frame"].(float64)) > opened+10 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	state := final["state"].(map[string]any)
	if state["phase"] != "playing" || final["actor"] != float64(5) || len(state["sequences"].([]any)) != 10 {
		t.Fatal("ten occupied platform seats failed to enter original two-faction battle", state["phase"], final["actor"])
	}
	var hero map[string]any
	seen := map[string]bool{}
	for _, unit := range state["units"].([]any) {
		value := unit.(map[string]any)
		if value["kind"] != "hero" {
			continue
		}
		key := value["key"].(string)
		if seen[key] {
			t.Fatal("bot reused a chosen hero", key)
		}
		seen[key] = true
		if value["actor"] == float64(5) {
			hero = value
		}
	}
	if len(seen) != 10 || hero == nil || hero["key"] != "warlock" || hero["team"] != float64(1) {
		t.Fatal("human seat five was reassigned or lost its Scourge hero", seen, hero)
	}
	b.operation(t, "hold", 2, 0, map[string]any{"actor": 9}, 200)
	b.operation(t, "stop", 2, 0, nil, 400, 409)
	spectator.request(t, "POST", "/api/rooms/"+id+"/watch", map[string]any{}, 200)
	spectator.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "action", "version": a.room(t)["version"], "nonce": "dota-team-observer-denied-0001", "action": map[string]any{"type": "operation", "epoch": final["epoch"], "sequence": 3, "command": "hold"}}, 400, 409)
	jar, _ := cookiejar.New(nil)
	reconnected := &client{http: &http.Client{Jar: jar, Timeout: 15 * time.Second}, base: host.URL, name: "team-reconnected"}
	reconnected.request(t, "POST", "/api/login", map[string]any{"name": "DotA阵营玩家1", "password": "dota-team-test-password"}, 200)
	restored := reconnected.snapshot(t)
	if restored["actor"] != float64(5) || restored["epoch"] != before["epoch"] {
		t.Fatal("reconnection changed actor, faction or original match", restored["actor"])
	}
	fields := map[string]any{"enabled": true}
	reconnected.command(t, "autoplay", fields, 200)
	fields["enabled"] = false
	reconnected.command(t, "autoplay", fields, 200)
	after := reconnected.snapshot(t)
	if after["epoch"] != before["epoch"] || after["actor"] != float64(5) {
		t.Fatal("manual takeover reset the match or seat")
	}
	report := map[string]any{"passed": true, "scope": "Real authenticated10-seat platform room with humans in both factions/eight bots/loading/seat-five authority/reconnect/autoplay", "humans": []int{0, 5}, "bots": 8, "heroes": len(seen), "final": after}
	body, _ := json.MarshalIndent(report, "", "  ")
	if err = os.WriteFile(filepath.Join(output, "result.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}
