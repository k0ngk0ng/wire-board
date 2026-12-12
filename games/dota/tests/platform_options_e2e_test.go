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

func TestPlatformOptionsCreationAndLock(t *testing.T) {
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-options")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(database)
	application, err := server.New(server.Config{DataDir: database, InviteCode: "options-invite", AdminUsername: "房间验收主机", AdminPassword: "room-settings-test", ClientLoading: true, Modules: []gameapi.Module{dota.Module()}}, fstest.MapFS{"index.html": {Data: []byte("Room options test")}})
	if err != nil {
		t.Fatal(err)
	}
	defer application.Close()
	host := httptest.NewServer(application.Handler())
	defer host.Close()
	user := func(name string) *client {
		jar, err := cookiejar.New(nil)
		if err != nil {
			t.Fatal(err)
		}
		return &client{http: &http.Client{Jar: jar, Timeout: 20 * time.Second}, base: host.URL, name: name}
	}
	owner, guest := user("options-host"), user("options-guest")
	login := map[string]any{"name": "房间验收主机", "password": "room-settings-test"}
	owner.request(t, "POST", "/api/login", login, 200)
	guest.request(t, "POST", "/api/register", map[string]any{"name": "房间验收队友", "password": "guest-options-test", "invite": "options-invite"}, 200)
	created := owner.request(t, "POST", "/api/rooms", map[string]any{"kind": "dota", "name": "开局选项验收", "capacity": 10}, 201)
	id := created["id"].(string)
	evidence := []map[string]any{}
	verify := func(room map[string]any, mode string, easy bool, stage string) {
		t.Helper()
		config, ok := room["options"].(map[string]any)
		if !ok || config["selection"] != mode || config["easy"] != easy {
			t.Fatalf("%s returned wrong rules %v", stage, config)
		}
		evidence = append(evidence, map[string]any{"stage": stage, "selection": mode, "easy": easy, "phase": room["phase"]})
	}
	verify(owner.room(t), "ap", false, "created")
	guest.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "join", "version": owner.room(t)["version"], "nonce": "room-options-join-001"}, 200)
	guest.command(t, "ready", nil, 200)
	settings := func(mode string, easy bool) map[string]any {
		return map[string]any{"capacity": 10, "options": map[string]any{"selection": mode, "easy": easy}}
	}
	guest.command(t, "room_settings", settings("normal", true), 400)
	owner.command(t, "room_settings", settings("sd", false), 200)
	verify(guest.room(t), "sd", false, "guest sees SD")
	owner.command(t, "room_settings", settings("normal", true), 200)
	verify(guest.room(t), "normal", true, "guest sees normal plus EM")
	owner.command(t, "room_settings", settings("mixed", false), 400)
	verify(owner.room(t), "normal", true, "rejected invalid mode")
	owner.command(t, "room_settings", settings("ar", true), 200)
	verify(guest.room(t), "ar", true, "guest sees AR plus EM")
	seat := guest.room(t)["seats"].([]any)[1].(map[string]any)
	if seat["ready"] != true {
		t.Fatal("A settings edit reset guest readiness")
	}
	owner.command(t, "ready", nil, 200)
	owner.command(t, "start", nil, 200)
	before := owner.snapshot(t)
	initial := before["state"].(map[string]any)
	verify(initial, "ar", true, "loading checkpoint")
	if initial["phase"] != "picking" {
		t.Fatal("AR assigned heroes before the map clock started")
	}
	if len(initial["playerTeams"].([]any)) != 2 {
		t.Fatal("Unused capacity leaked into the actual teams")
	}
	for _, person := range []*client{owner, guest} {
		person.command(t, "room_settings", settings("ap", false), 400, 409)
		gate := person.room(t)["loading"].(map[string]any)
		fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": person.name}
		person.command(t, "load_begin", fields, 200)
		person.command(t, "load_ready", fields, 200)
	}
	owner.operation(t, "pick", 1, 0, nil, 400)
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if owner.snapshot(t)["state"].(map[string]any)["phase"] == "playing" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	playing := owner.snapshot(t)["state"].(map[string]any)
	if playing["phase"] != "playing" || int(playing["frame"].(float64)) < 60 {
		t.Fatalf("AR did not begin with two heroes %v", playing["phase"])
	}
	verify(playing, "ar", true, "playing")
	for _, action := range []string{"options", "room_settings"} {
		owner.command(t, action, settings("ap", false), 400, 409)
		verify(owner.room(t), "ar", true, fmt.Sprintf("locked %s", action))
	}
	owner.operation(t, "setMode", 1, 0, map[string]any{"selection": "ap", "easy": false}, 400, 409)
	reconnected := user("options-reconnect")
	reconnected.request(t, "POST", "/api/login", login, 200)
	restored := reconnected.snapshot(t)
	if restored["epoch"] != before["epoch"] {
		t.Fatal("reconnect restarted the match")
	}
	verify(restored["state"].(map[string]any), "ar", true, "reconnected")
	picker, visitor, _, _ := newPlatformMatch(t, output, dota.Module())
	for _, person := range []*client{picker, visitor} {
		gate := person.room(t)["loading"].(map[string]any)
		fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": person.name}
		person.command(t, "load_begin", fields, 200)
		person.command(t, "load_ready", fields, 200)
	}
	for _, action := range []string{"options", "room_settings"} {
		picker.command(t, action, map[string]any{"capacity": 2, "options": map[string]any{"selection": "ar", "easy": true}}, 400, 409)
		picking := visitor.snapshot(t)["state"].(map[string]any)
		if picking["phase"] != "picking" {
			t.Fatal("The default AP room stopped waiting for picks")
		}
		verify(picking, "ap", false, fmt.Sprintf("locked while picking %s", action))
	}
	body, err := json.MarshalIndent(map[string]any{"passed": true, "evidence": evidence}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(output, "platform.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}
