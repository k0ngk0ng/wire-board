package football_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	game "github.com/k0ngk0ng/wire-board/games/football/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

type footballHTTPPerson struct {
	t      *testing.T
	base   string
	client *http.Client
	serial int
}

type footballHTTPRoom struct {
	host     *server.Server
	endpoint *httptest.Server
	people   []*footballHTTPPerson
}

func loadFootballControls(t *testing.T) *gameapi.ControllerDefinition {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "controls.json"))
	if err != nil {
		t.Fatal(err)
	}
	var definition gameapi.ControllerDefinition
	if err = json.Unmarshal(raw, &definition); err != nil {
		t.Fatal(err)
	}
	return &definition
}

func (person *footballHTTPPerson) request(method, path string, body any, status int) map[string]any {
	person.t.Helper()
	var payload []byte
	if body != nil {
		var err error
		payload, err = json.Marshal(body)
		if err != nil {
			person.t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, person.base+path, bytes.NewReader(payload))
	if err != nil {
		person.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := person.client.Do(req)
	if err != nil {
		person.t.Fatal(err)
	}
	defer resp.Body.Close()
	var decoded map[string]any
	dec := json.NewDecoder(resp.Body)
	dec.UseNumber()
	if err = dec.Decode(&decoded); err != nil {
		person.t.Fatal(err)
	}
	if resp.StatusCode != status {
		person.t.Fatalf("%s %s: status %d want %d body=%v", method, path, resp.StatusCode, status, decoded)
	}
	return decoded
}

func (person *footballHTTPPerson) state() map[string]any {
	return person.request("GET", "/api/state", nil, 200)
}

func (person *footballHTTPPerson) room() map[string]any {
	return person.state()["room"].(map[string]any)
}

func (person *footballHTTPPerson) command(kind string, fields map[string]any, status int) map[string]any {
	room := person.room()
	person.serial++
	body := map[string]any{"type": kind, "version": room["version"], "nonce": fmt.Sprintf("fb-%d-%d", time.Now().UnixNano(), person.serial)}
	for key, value := range fields {
		body[key] = value
	}
	return person.request("POST", "/api/rooms/"+room["id"].(string), body, status)
}

func newFootballHTTPRoom(t *testing.T, humans int) *footballHTTPRoom {
	t.Helper()
	module := game.Module()
	module.Controls = loadFootballControls(t)
	host, err := server.New(server.Config{
		DataDir:       t.TempDir(),
		InviteCode:    "football-http-test",
		AdminUsername: "绿茵测试管理员",
		AdminPassword: "football-local-password",
		Modules:       []gameapi.Module{module},
	}, fstest.MapFS{"index.html": {Data: []byte("Football HTTP acceptance")}})
	if err != nil {
		t.Fatal(err)
	}
	endpoint := httptest.NewServer(host.Handler())
	t.Cleanup(func() {
		endpoint.Close()
		host.Close()
	})
	room := &footballHTTPRoom{host: host, endpoint: endpoint}
	for i := range humans {
		jar, _ := cookiejar.New(nil)
		person := &footballHTTPPerson{t: t, base: endpoint.URL, client: &http.Client{Jar: jar, Timeout: 10 * time.Second}}
		if i == 0 {
			person.request("POST", "/api/login", map[string]any{"name": "绿茵测试管理员", "password": "football-local-password"}, 200)
		} else {
			person.request("POST", "/api/register", map[string]any{"name": fmt.Sprintf("绿茵玩家%d", i), "password": "football-local-password", "invite": "football-http-test"}, 200)
		}
		room.people = append(room.people, person)
	}
	return room
}

func waitFootballHTTP(t *testing.T, person *footballHTTPPerson, predicate func(map[string]any) bool) map[string]any {
	t.Helper()
	until := time.Now().Add(5 * time.Second)
	for time.Now().Before(until) {
		data := person.room()["game"].(map[string]any)["data"].(map[string]any)
		if predicate(data) {
			return data
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatal("football authoritative state did not reach expected condition")
	return nil
}

func jsonInt(value any) int64 {
	number, ok := value.(json.Number)
	if !ok {
		return 0
	}
	parsed, _ := number.Int64()
	return parsed
}

func TestFootballHTTPControllerSettingsRoundtrip(t *testing.T) {
	room := newFootballHTTPRoom(t, 1)
	host := room.people[0]
	settings := host.request("GET", "/api/controllers?game=football", nil, 200)
	models := settings["models"].([]any)
	found := false
	for _, entry := range models {
		model := entry.(map[string]any)
		if model["id"] == "game:football" {
			found = true
			buttons := model["buttons"].([]any)
			if len(buttons) != 10 {
				t.Fatalf("expected 10 classic PES football buttons, got %d", len(buttons))
			}
			defaults := model["defaults"].(map[string]any)
			defKeys := defaults["keyboard"].(map[string]any)
			wantKeys := map[string]string{
				"up":      "ArrowUp",
				"down":    "ArrowDown",
				"left":    "ArrowLeft",
				"right":   "ArrowRight",
				"pass":    "KeyX",
				"shoot":   "KeyD",
				"loft":    "KeyA",
				"through": "KeyW",
				"sprint":  "KeyE",
				"switch":  "KeyQ",
			}
			for id, want := range wantKeys {
				if defKeys[id] != want {
					t.Fatalf("default key for %s = %v, want %s", id, defKeys[id], want)
				}
			}
			defAlt := defaults["keyboardAlt"].(map[string]any)
			passAlt := defAlt["pass"].([]any)
			if len(passAlt) != 1 || passAlt[0] != "KeyS" {
				t.Fatalf("expected pass keyboardAlt [KeyS], got %v", passAlt)
			}
		}
	}
	if !found {
		t.Fatal("missing game:football controller model")
	}
	profiles := settings["profiles"].(map[string]any)
	profile := profiles["game:football"].(map[string]any)
	keyboard := profile["keyboard"].(map[string]any)
	keyboard["pass"] = "KeyJ"
	host.request("POST", "/api/controllers/game:football", profile, 200)
	reloaded := host.request("GET", "/api/controllers?game=football", nil, 200)
	savedKeyboard := reloaded["profiles"].(map[string]any)["game:football"].(map[string]any)["keyboard"].(map[string]any)
	if savedKeyboard["pass"] != "KeyJ" {
		t.Fatalf("expected saved pass binding KeyJ, got %v", savedKeyboard["pass"])
	}
}

func TestFootballHTTPStreamInputAutoplayAndTwoHumanEligibility(t *testing.T) {
	room := newFootballHTTPRoom(t, 2)
	p0, p1 := room.people[0], room.people[1]
	available := p0.state()["availableGames"].([]any)
	published := false
	for _, id := range available {
		if id == "football" {
			published = true
		}
	}
	if !published {
		t.Fatal("football must be published by default")
	}
	created := p0.request("POST", "/api/rooms", map[string]any{
		"kind":     "football",
		"name":     "绿茵双人测试",
		"capacity": 2,
		"options":  map[string]any{"format": "11v11", "matchSeconds": 120, "stadium": "day", "difficulty": "normal", "overtime": "draw"},
	}, 201)
	roomID := created["id"].(string)
	p1.request("POST", "/api/rooms/"+roomID, map[string]any{"type": "join", "version": p0.room()["version"], "nonce": "fb-p1-join"}, 200)
	p0.command("ready", nil, 200)
	p1.command("ready", nil, 200)
	p0.command("start", nil, 200)

	initialRoom := p0.room()
	seats := initialRoom["seats"].([]any)
	if len(seats) != 2 {
		t.Fatalf("expected 2 seats, got %d", len(seats))
	}
	for idx, entry := range seats {
		seatMap := entry.(map[string]any)
		if seatMap["bot"] == true || seatMap["autoPlay"] == true {
			t.Fatalf("expected human seat %d without bot/autoplay, got %v", idx, seatMap)
		}
	}

	kickoffData := waitFootballHTTP(t, p0, func(data map[string]any) bool {
		return data["phase"] == "kickoff"
	})
	epoch := kickoffData["epoch"].(string)
	controlledID := jsonInt(kickoffData["controlled"].([]any)[0])
	initialX := int64(0)
	for _, item := range kickoffData["players"].([]any) {
		pl := item.(map[string]any)
		if jsonInt(pl["id"]) == controlledID {
			initialX = jsonInt(pl["x"])
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(room.endpoint.URL, "http")+"/api/ws?stream=1", &websocket.DialOptions{HTTPClient: p0.client})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()

	st := p0.state()
	curRoom := st["room"].(map[string]any)
	inputMsg, _ := json.Marshal(map[string]any{
		"type":           "input",
		"serverInstance": st["serverInstance"],
		"roomId":         roomID,
		"version":        curRoom["version"],
		"nonce":          "ws-move-1",
		"action": map[string]any{
			"type":    "input",
			"epoch":   epoch,
			"seq":     1,
			"moveX":   1000,
			"moveY":   0,
			"buttons": 16,
			"cancel":  false,
		},
	})
	if err = conn.Write(ctx, websocket.MessageText, inputMsg); err != nil {
		t.Fatal(err)
	}
	acked := false
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) && !acked {
		_, raw, readErr := conn.Read(ctx)
		if readErr != nil {
			t.Fatal(readErr)
		}
		var packet map[string]any
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		if dec.Decode(&packet) != nil {
			continue
		}
		if packet["type"] == "ack" && packet["nonce"] == "ws-move-1" {
			if jsonInt(packet["status"]) != 200 {
				t.Fatalf("expected ws ack 200, got %v", packet)
			}
			acked = true
		}
	}
	if !acked {
		t.Fatal("missing ws input ack")
	}

	waitFootballHTTP(t, p0, func(data map[string]any) bool {
		if jsonInt(data["appliedSeq"].([]any)[0]) < 1 {
			return false
		}
		for _, item := range data["players"].([]any) {
			pl := item.(map[string]any)
			if jsonInt(pl["id"]) == controlledID && jsonInt(pl["x"]) > initialX+200 {
				return true
			}
		}
		return false
	})

	p0.command("autoplay", map[string]any{"enabled": true}, 200)
	p0.command("autoplay", map[string]any{"enabled": false}, 200)

	botRoom := newFootballHTTPRoom(t, 1)
	botHost := botRoom.people[0]
	botHost.request("POST", "/api/rooms", map[string]any{
		"kind":     "football",
		"name":     "绿茵人机房",
		"capacity": 2,
		"options":  map[string]any{"format": "11v11", "matchSeconds": 120},
	}, 201)
	botHost.command("add_bot", nil, 200)
	botHost.command("ready", nil, 200)
	botHost.command("start", nil, 200)
	botState := botHost.room()
	botSeats := botState["seats"].([]any)
	if botSeats[1].(map[string]any)["bot"] != true {
		t.Fatalf("expected seat 1 to be a computer player, got %v", botSeats[1])
	}
}
