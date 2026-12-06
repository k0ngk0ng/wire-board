package server

import (
	"archive/zip"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRedalertUnfilledRoomStartE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	archive, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &archive.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	module, err := redalert.NewModule(factory)
	if err != nil {
		t.Fatal(err)
	}
	records := []map[string]any{}
	type startScenario struct {
		name    string
		players int
		humans  int
		unready bool
		allied  bool
		want    int
	}
	cases := []startScenario{}
	for players := 2; players <= 8; players++ {
		cases = append(cases, startScenario{name: "mixed-" + strconv.Itoa(players), players: players, humans: 1, want: 200})
	}
	cases = append(cases,
		startScenario{name: "two-humans", players: 2, humans: 2, want: 200},
		startScenario{name: "one-player", players: 1, humans: 1, want: 400},
		startScenario{name: "unready-human", players: 2, humans: 2, unready: true, want: 400},
		startScenario{name: "only-allies", players: 2, humans: 1, allied: true, want: 400},
	)
	for _, scenario := range cases {
		t.Run(scenario.name, func(t *testing.T) {
			app, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{})
			if err != nil {
				t.Fatal(err)
			}
			defer app.Close()
			app.cancel()
			<-app.done
			server := httptest.NewServer(app.Handler())
			defer server.Close()
			owner := newClient(t, server.URL)
			owner.register("红警人数验收")
			factions := []int{1, 0, 1, 0, 1, 0, 1, 0}
			teams := []int{7, 3, 7, 3, 7, 3, 7, 3}
			if scenario.allied {
				teams[1] = 7
			}
			if scenario.name == "mixed-2" {
				for _, invalid := range []engine.WorldOptions{
					{Factions: []int{1}, Teams: teams},
					{Factions: append(append([]int{}, factions...), 0), Teams: append(append([]int{}, teams...), 1)},
					{Factions: []int{1, 0, 1, 0, 1, 0, 1, 2}, Teams: teams},
					{Factions: factions, Teams: []int{7, 3, 7, 3, 7, 3, 7, 8}},
				} {
					owner.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 2, "options": invalid}, 400)
				}
			}
			room := owner.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8, "options": engine.WorldOptions{Factions: factions, Teams: teams}}, 201)
			for seat := 1; seat < scenario.humans; seat++ {
				guest := newClient(t, server.URL)
				guest.register("红警第二名玩家")
				guest.command(current(owner), "join", nil, 200)
				if !scenario.unready {
					guest.command(current(guest), "ready", nil, 200)
				}
			}
			for seat := scenario.humans; seat < scenario.players; seat++ {
				owner.command(current(owner), "add_bot", nil, 200)
			}
			owner.command(current(owner), "ready", nil, 200)
			owner.command(current(owner), "start", nil, scenario.want)
			room = current(owner)
			if scenario.want == 400 {
				if room["status"] != "waiting" {
					t.Fatal("rejected start changed room", room["status"])
				}
				records = append(records, map[string]any{"case": scenario.name, "status": 400, "passed": true})
				return
			}
			if room["status"] != "playing" || len(room["seats"].([]any)) != scenario.players {
				t.Fatal("actual participants differ", room["status"], room["seats"])
			}
			optionsBody, _ := json.Marshal(room["options"])
			var preserved engine.WorldOptions
			if err := json.Unmarshal(optionsBody, &preserved); err != nil || len(preserved.Factions) != 8 || len(preserved.Teams) != 8 {
				t.Fatal("partial start discarded configured empty-seat choices", err)
			}
			for seat := 0; seat < 8; seat++ {
				if preserved.Factions[seat] != factions[seat] || preserved.Teams[seat] != teams[seat] {
					t.Fatal("partial start changed configured seat", seat)
				}
			}
			code, response := owner.request("GET", "/api/rooms/"+room["id"].(string)+"/sync", nil)
			if code != 200 {
				t.Fatal("checkpoint unavailable", code, response)
			}
			body, _ := json.Marshal(response["data"])
			var synced redalert.SyncView
			if err := json.Unmarshal(body, &synced); err != nil {
				t.Fatal(err)
			}
			if synced.View.Alive != 1<<scenario.players-1 {
				t.Fatal("empty seats joined the game", synced.View.Alive)
			}
			world, err := factory.RestoreBrowser(ctx, synced.Checkpoint)
			if err != nil {
				t.Fatal(err)
			}
			defer world.Close(ctx)
			for seat := 0; seat < scenario.players; seat++ {
				view, err := world.ControlView(ctx, seat)
				if err != nil || view.Faction != factions[seat] {
					t.Fatal("faction lost at partial start", seat, err)
				}
				for other := 0; other < scenario.players; other++ {
					if (view.Allies&(uint32(1)<<uint(other+12)) != 0) != (teams[seat] == teams[other]) {
						t.Fatal("alliance lost at partial start", seat, other)
					}
				}
			}
			if scenario.name == "two-humans" {
				app.mu.Lock()
				var timing struct {
					Anchor int64 `json:"anchor"`
				}
				err := json.Unmarshal(app.rooms[room["id"].(string)].Module.Data, &timing)
				app.mu.Unlock()
				if err != nil {
					t.Fatal(err)
				}
				for tick := 1; tick <= 15; tick++ {
					app.mu.Lock()
					err := app.runRealtimeModuleFrame(app.rooms[room["id"].(string)], time.UnixMilli(timing.Anchor+int64(tick)*1000/15))
					app.mu.Unlock()
					if err != nil {
						t.Fatal(err)
					}
				}
				body, _ := json.Marshal(current(owner)["game"].(map[string]any)["data"])
				var advanced redalert.View
				if err := json.Unmarshal(body, &advanced); err != nil || advanced.Frame != 60 {
					t.Fatal("fastest original speed did not advance 60 frames per second", advanced.Frame, err)
				}
				for frame := 0; frame < 60; frame++ {
					if err := world.Advance(ctx); err != nil {
						t.Fatal(err)
					}
				}
				crc, err := world.CRC(ctx)
				if err != nil || advanced.Digest != fmt.Sprintf("%08x", crc) {
					t.Fatal("fast simulation diverged from original frame replay", advanced.Digest, crc, err)
				}
			}
			records = append(records, map[string]any{"case": scenario.name, "players": scenario.players, "humans": scenario.humans, "status": 200, "nativeCheckpointVerified": true, "passed": true})
		})
	}
	output := filepath.Join("..", "..", ".local", "redalert", "verification", "waiting")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": !t.Failed(), "cases": records}, "", "  ")
	if err := os.WriteFile(filepath.Join(output, "http-start.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestRedalertConcurrentRoomsWithSlowSeatE2E(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	rules, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer rules.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &rules.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(context.Background())
	module, err := redalert.NewModule(factory)
	if err != nil {
		t.Fatal(err)
	}
	app, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	server := httptest.NewServer(app.Handler())
	defer server.Close()
	owners := []*testClient{newClient(t, server.URL), newClient(t, server.URL)}
	owners[0].register("双房间红警甲")
	owners[1].register("双房间红警乙")
	slow := newClient(t, server.URL)
	slow.register("红警慢连接")
	ids := []string{}
	for index, owner := range owners {
		room := owner.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8}, 201)
		ids = append(ids, room["id"].(string))
		if index == 0 {
			slow.command(current(owner), "join", nil, 200)
			slow.command(current(slow), "ready", nil, 200)
		}
		bots := 7
		if index == 0 {
			bots = 6
		}
		for bot := 0; bot < bots; bot++ {
			owner.command(current(owner), "add_bot", nil, 200)
		}
		owner.command(current(owner), "ready", nil, 200)
		owner.command(current(owner), "start", nil, 200)
	}
	transport := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		connection, err := (&net.Dialer{}).DialContext(ctx, network, address)
		if err == nil {
			if tcp, ok := connection.(*net.TCPConn); ok {
				err = tcp.SetReadBuffer(128)
			}
		}
		return connection, err
	}}
	defer transport.CloseIdleConnections()
	slowSocket, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/ws?stream=1", &websocket.DialOptions{HTTPClient: &http.Client{Jar: slow.client.Jar, Transport: transport}, CompressionMode: websocket.CompressionNoContextTakeover})
	if err != nil {
		t.Fatal(err)
	}
	defer slowSocket.CloseNow()
	var lock sync.Mutex
	frames := []int{0, 0}
	errors := make(chan error, 2)
	for index, owner := range owners {
		connection, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/api/ws?stream=1", &websocket.DialOptions{HTTPClient: owner.client, CompressionMode: websocket.CompressionNoContextTakeover})
		if err != nil {
			t.Fatal(err)
		}
		defer connection.CloseNow()
		go func(index int, connection *websocket.Conn) {
			for {
				_, body, err := connection.Read(ctx)
				if err != nil {
					select {
					case errors <- err:
					default:
					}
					return
				}
				var packet struct {
					Type string `json:"type"`
					Game struct {
						Data redalert.View `json:"data"`
					} `json:"game"`
				}
				if json.Unmarshal(body, &packet) == nil && packet.Type == "game" {
					lock.Lock()
					frames[index] = packet.Game.Data.Frame
					lock.Unlock()
				}
			}
		}(index, connection)
	}
	started := time.Now()
	timer := time.NewTimer(8 * time.Second)
	defer timer.Stop()
	select {
	case err := <-errors:
		t.Fatal(err)
	case <-timer.C:
	}
	lock.Lock()
	defer lock.Unlock()
	for index, frame := range frames {
		if frame < 75 {
			t.Error("slow seat stalled independent native room", index, frame)
		}
	}
	if current(slow)["seats"].([]any)[1].(map[string]any)["autoPlay"] == true {
		t.Error("slow connection silently enabled autoplay")
	}
	output := filepath.Join("..", "..", ".local", "redalert", "verification", "network")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": !t.Failed(), "rooms": 2, "seatsPerRoom": 8, "elapsedMS": time.Since(started).Milliseconds(), "frames": frames, "slowReceiveBufferBytes": 128, "slowApplicationReads": 0, "automaticAutoplay": false}, "", "  ")
	if err := os.WriteFile(filepath.Join(output, "concurrent-rooms.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
