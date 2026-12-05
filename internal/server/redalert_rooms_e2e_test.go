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
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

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
