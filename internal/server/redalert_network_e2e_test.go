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
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type redalertWireCounter struct {
	read    atomic.Int64
	written atomic.Int64
	active  *atomic.Bool
}
type redalertMeasuredConnection struct {
	net.Conn
	counter *redalertWireCounter
}

func (c *redalertMeasuredConnection) Read(body []byte) (int, error) {
	count, err := c.Conn.Read(body)
	if c.counter.active.Load() {
		c.counter.read.Add(int64(count))
	}
	return count, err
}
func (c *redalertMeasuredConnection) Write(body []byte) (int, error) {
	count, err := c.Conn.Write(body)
	if c.counter.active.Load() {
		c.counter.written.Add(int64(count))
	}
	return count, err
}

func TestRedalertEightSeatNetworkBudgetE2E(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	root := filepath.Join("..", "..", ".local", "redalert", "verification", "network")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	resources, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer resources.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &resources.Reader)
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
	httpServer := httptest.NewServer(app.Handler())
	defer httpServer.Close()
	clients := make([]*testClient, 8)
	for seat := range clients {
		clients[seat] = newClient(t, httpServer.URL)
		clients[seat].register(fmt.Sprintf("红警网络%d", seat+1))
	}
	room := clients[0].post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8}, 201)
	id := room["id"].(string)
	for seat := 1; seat < 8; seat++ {
		clients[seat].command(current(clients[0]), "join", nil, 200)
	}
	for _, client := range clients {
		client.command(current(client), "ready", nil, 200)
	}
	clients[0].command(current(clients[0]), "start", nil, 200)
	room = current(clients[0])
	code, response := clients[0].request("GET", "/api/rooms/"+id+"/sync", nil)
	if code != 200 {
		t.Fatal(code)
	}
	encoded, _ := json.Marshal(response["data"])
	var initial redalert.SyncView
	if err := json.Unmarshal(encoded, &initial); err != nil {
		t.Fatal(err)
	}
	local, err := factory.RestoreBrowser(ctx, initial.Checkpoint)
	if err != nil {
		t.Fatal(err)
	}
	positions := make([]engine.WorldObject, 8)
	for seat := range positions {
		view, err := local.ControlView(ctx, seat)
		if err != nil {
			t.Fatal(err)
		}
		for _, object := range view.Objects {
			if object.Owner == seat+12 && object.Name == "MCV" {
				positions[seat] = object
			}
		}
		if positions[seat].Name == "" {
			t.Fatal("missing authenticated command target", seat)
		}
	}
	local.Close(ctx)
	var measuring atomic.Bool
	counters := make([]*redalertWireCounter, 8)
	connections := make([]*websocket.Conn, 8)
	var statsMu sync.Mutex
	gameBytes := make([]int64, 8)
	ackBytes := make([]int64, 8)
	networkBytes := make([]int64, 8)
	frames := make([]int, 8)
	lastApplied := make([]int64, 8)
	acknowledgements := make([]int, 8)
	latency := []int64{}
	sent := map[string]time.Time{}
	lastDigest := make([]int, 8)
	failures := make(chan error, 32)
	for seat, client := range clients {
		counter := &redalertWireCounter{active: &measuring}
		counters[seat] = counter
		dialer := net.Dialer{}
		transport := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			connection, err := dialer.DialContext(ctx, network, address)
			if err != nil {
				return nil, err
			}
			return &redalertMeasuredConnection{Conn: connection, counter: counter}, nil
		}}
		networkClient := &http.Client{Jar: client.client.Jar, Transport: transport, Timeout: 10 * time.Second}
		connection, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(httpServer.URL, "http")+"/api/ws?stream=1", &websocket.DialOptions{HTTPClient: networkClient, CompressionMode: websocket.CompressionNoContextTakeover})
		if err != nil {
			t.Fatal(err)
		}
		connection.SetReadLimit(2 << 20)
		connections[seat] = connection
		streamUntil(t, connection, "state")
		go func(seat int, connection *websocket.Conn) {
			for {
				_, body, err := connection.Read(ctx)
				if err != nil {
					return
				}
				var packet map[string]any
				if err := json.Unmarshal(body, &packet); err != nil {
					select {
					case failures <- err:
					default:
					}
					return
				}
				if !measuring.Load() {
					continue
				}
				statsMu.Lock()
				switch packet["type"] {
				case "game":
					gameBytes[seat] += int64(len(body))
					data := packet["game"].(map[string]any)["data"].(map[string]any)
					frames[seat] = int(data["f"].(float64))
					lastApplied[seat] = int64(data["s"].(float64))
					if digest, ok := data["h"].(string); ok && digest != "" {
						frame := int(data["hf"].(float64))
						if frame <= lastDigest[seat] {
							select {
							case failures <- fmt.Errorf("duplicate native checksum at frame %d", frame):
							default:
							}
						}
						lastDigest[seat] = frame
					}
				case "ack":
					ackBytes[seat] += int64(len(body))
					if int(packet["status"].(float64)) != 200 {
						select {
						case failures <- fmt.Errorf("input rejected: %v", packet):
						default:
						}
					}
					acknowledgements[seat]++
					if at, ok := sent[packet["nonce"].(string)]; ok {
						latency = append(latency, time.Since(at).Microseconds())
					}
				case "network":
					networkBytes[seat] += int64(len(body))
				}
				statsMu.Unlock()
			}
		}(seat, connection)
	}
	defer func() {
		measuring.Store(false)
		for _, connection := range connections {
			connection.CloseNow()
		}
	}()
	time.Sleep(600 * time.Millisecond)
	started := time.Now()
	measuring.Store(true)
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for sequence := 1; sequence <= 28; sequence++ {
		for seat, connection := range connections {
			object := positions[seat]
			offset := 96
			if (sequence/2)%2 == 1 {
				offset = -96
			}
			nonce := fmt.Sprintf("redalert-network-%d-%d", seat, sequence)
			action := map[string]any{"kind": "command", "units": []engine.UnitRef{{object.Type, object.ID}}}
			if sequence%2 == 0 {
				target := positions[(seat+1)%len(positions)]
				action["objectType"], action["id"] = target.Type+1, target.ID
			} else {
				action["x"], action["y"] = object.CenterX+offset, object.CenterY
			}
			packet := map[string]any{"type": "input", "roomId": id, "version": room["version"], "nonce": nonce, "action": map[string]any{"epoch": initial.View.Epoch, "sequence": sequence, "action": action}}
			body, _ := json.Marshal(packet)
			statsMu.Lock()
			sent[nonce] = time.Now()
			statsMu.Unlock()
			if err := connection.Write(ctx, websocket.MessageText, body); err != nil {
				t.Fatal(err)
			}
		}
		<-ticker.C
	}
	elapsed := time.Since(started).Milliseconds()
	measuring.Store(false)
	statsMu.Lock()
	defer statsMu.Unlock()
	select {
	case err := <-failures:
		t.Error(err)
	default:
	}
	sort.Slice(latency, func(left, right int) bool { return latency[left] < latency[right] })
	rows := []map[string]any{}
	maxRate := int64(0)
	for seat, counter := range counters {
		rate := (counter.read.Load() + counter.written.Load()) * 1000 / elapsed
		maxRate = max(maxRate, rate)
		rows = append(rows, map[string]any{"seat": seat, "wireReceived": counter.read.Load(), "wireSent": counter.written.Load(), "wireBytesPerSecond": rate, "gameJSONBytes": gameBytes[seat], "ackJSONBytes": ackBytes[seat], "networkJSONBytes": networkBytes[seat], "acks": acknowledgements[seat], "applied": lastApplied[seat], "frame": frames[seat]})
		if acknowledgements[seat] != 28 || lastApplied[seat] != 28 {
			t.Error("received/applied commands missing", seat, acknowledgements[seat], lastApplied[seat])
		}
	}
	report := map[string]any{"passed": !t.Failed() && maxRate <= 4096, "scope": "real HTTP, authenticated eight-human WebSockets, native wall-clock authority; socket bytes include WebSocket framing and platform network metadata, exclude TCP/IP and TLS headers", "players": 8, "commandsPerPlayerPerSecond": 2, "selectedUnits": 1, "groundAndObjectCommands": true, "checksumsSentOnce": true, "elapsedMS": elapsed, "maxWireBytesPerSecond": maxRate, "budgetBytesPerSecond": 4096, "seats": rows, "ackP95Microseconds": latency[len(latency)*95/100]}
	output, _ := json.MarshalIndent(report, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "eight-seat-wire.json"), append(output, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	if maxRate > 4096 {
		t.Fatal("RTS socket traffic exceeded frozen budget", maxRate)
	}
}

func TestRedalertOneVsThreeStreamEfficiencyE2E(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	root := filepath.Join("..", "..", ".local", "redalert", "verification", "network")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	resources, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer resources.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &resources.Reader)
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
	httpServer := httptest.NewServer(app.Handler())
	defer httpServer.Close()
	owner := newClient(t, httpServer.URL)
	owner.register("红警一打三验收")
	owner.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 4, "options": map[string]any{"map": "UNKNOWN_MAP"}}, 400)
	room := owner.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 4, "options": map[string]any{"map": "DESOLATE"}}, 201)
	id := room["id"].(string)
	for seat := 0; seat < 3; seat++ {
		owner.command(current(owner), "add_bot", nil, 200)
	}
	owner.command(current(owner), "ready", nil, 200)
	owner.command(current(owner), "start", nil, 200)
	var measuring atomic.Bool
	counter := &redalertWireCounter{active: &measuring}
	dialer := net.Dialer{}
	transport := &http.Transport{DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
		connection, err := dialer.DialContext(ctx, network, address)
		if err != nil {
			return nil, err
		}
		return &redalertMeasuredConnection{Conn: connection, counter: counter}, nil
	}}
	networkClient := &http.Client{Jar: owner.client.Jar, Transport: transport, Timeout: 10 * time.Second}
	connection, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(httpServer.URL, "http")+"/api/ws?stream=1", &websocket.DialOptions{HTTPClient: networkClient, CompressionMode: websocket.CompressionNoContextTakeover})
	if err != nil {
		t.Fatal(err)
	}
	defer connection.CloseNow()
	connection.SetReadLimit(2 << 20)
	initial := streamUntil(t, connection, "state")
	initialData := initial["state"].(map[string]any)["room"].(map[string]any)["game"].(map[string]any)["data"].(map[string]any)
	if initialData["m"] != "DESOLATE" {
		t.Fatalf("selected map was not delivered in initial stream state: %v", initialData["m"])
	}
	var statsMu sync.Mutex
	gamePackets := 0
	gameBytes := int64(0)
	lastFrame := 0
	lastApplied := int64(0)
	appliedAt := time.Time{}
	failures := make(chan error, 8)
	go func() {
		for {
			_, body, err := connection.Read(ctx)
			if err != nil {
				return
			}
			var packet map[string]any
			if err := json.Unmarshal(body, &packet); err != nil {
				select {
				case failures <- err:
				default:
				}
				return
			}
			if !measuring.Load() {
				continue
			}
			if packet["type"] == "game" {
				statsMu.Lock()
				gamePackets++
				gameBytes += int64(len(body))
				data := packet["game"].(map[string]any)["data"].(map[string]any)
				lastFrame = int(data["f"].(float64))
				applied := int64(data["s"].(float64))
				if applied > lastApplied {
					lastApplied = applied
					if applied == 1 {
						appliedAt = time.Now()
					}
				}
				statsMu.Unlock()
			}
		}
	}()
	time.Sleep(500 * time.Millisecond)
	started := time.Now()
	measuring.Store(true)
	time.Sleep(2500 * time.Millisecond)
	room = current(owner)
	sentAt := time.Now()
	orderPacket, _ := json.Marshal(map[string]any{"type": "input", "roomId": id, "version": room["version"], "nonce": "one-vs-three-dismiss", "action": map[string]any{"epoch": initialData["e"], "sequence": 1, "action": map[string]any{"kind": "dismiss"}}})
	if err := connection.Write(ctx, websocket.MessageText, orderPacket); err != nil {
		t.Fatal(err)
	}
	time.Sleep(2500 * time.Millisecond)
	elapsed := time.Since(started).Milliseconds()
	measuring.Store(false)
	statsMu.Lock()
	defer statsMu.Unlock()
	select {
	case err := <-failures:
		t.Fatal(err)
	default:
	}
	packetsPerSecond := gamePackets * 1000 / int(elapsed)
	wireRate := (counter.read.Load() + counter.written.Load()) * 1000 / elapsed
	humanApplyMS := int64(-1)
	if !appliedAt.IsZero() {
		humanApplyMS = appliedAt.Sub(sentAt).Milliseconds()
	}
	report := map[string]any{"passed": lastFrame >= 240 && packetsPerSecond <= 9 && wireRate <= 2048 && lastApplied == 1 && humanApplyMS >= 0 && humanApplyMS <= 350, "players": 4, "bots": 3, "map": "DESOLATE", "elapsedMS": elapsed, "lastFrame": lastFrame, "gamePackets": gamePackets, "packetsPerSecond": packetsPerSecond, "gameJSONBytes": gameBytes, "wireBytesPerSecond": wireRate, "humanApplied": lastApplied, "humanApplyMS": humanApplyMS}
	output, _ := json.MarshalIndent(report, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "one-vs-three-stream.json"), append(output, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
	if lastFrame < 240 {
		t.Fatalf("1v3 server simulation fell behind 60 FPS: frame=%d", lastFrame)
	}
	if lastApplied != 1 || humanApplyMS < 0 || humanApplyMS > 350 {
		t.Fatalf("human input confirmation delayed in 1v3: applied=%d ms=%d", lastApplied, humanApplyMS)
	}
	if packetsPerSecond > 9 {
		t.Fatalf("1v3 bot stream spammed too many packets per second: %d", packetsPerSecond)
	}
	if wireRate > 2048 {
		t.Fatalf("1v3 wire traffic exceeded budget: %d B/s", wireRate)
	}
}
