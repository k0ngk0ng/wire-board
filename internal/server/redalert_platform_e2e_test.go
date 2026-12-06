package server

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	redalert "github.com/k0ngk0ng/wire-board/games/redalert/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRedalertAuthenticatedEightSeatStreamE2E(t *testing.T) {
	ctx := context.Background()
	program, err := os.ReadFile(os.Getenv("REDALERT_WORLD_WASM"))
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := zip.OpenReader(filepath.Join(os.Getenv("REDALERT_RULES_ASSETS"), "rules.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer bundle.Close()
	factory, err := engine.NewWorldFactory(ctx, program, &bundle.Reader)
	if err != nil {
		t.Fatal(err)
	}
	defer factory.Close(ctx)
	module, err := redalert.NewModule(factory)
	if err != nil {
		t.Fatal(err)
	}
	config := Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}
	server, err := New(config, fstest.MapFS{})
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	server.cancel()
	<-server.done
	httpServer := httptest.NewServer(server.Handler())
	defer httpServer.Close()
	player := newClient(t, httpServer.URL)
	player.register("红警流验收")
	code, settings := player.request("GET", "/api/controllers?game=redalert", nil)
	if code != 200 || len(settings["models"].([]any)) != 1 {
		t.Fatal("missing original RTS controller model", code, settings)
	}
	profile := settings["profiles"].(map[string]any)["game:redalert"].(map[string]any)
	keys := profile["keyboard"].(map[string]any)
	if keys["stop"] != "KeyS" || keys["confirm"] != "Enter" || keys["group1"] != "Digit1" {
		t.Fatal("original RTS defaults differ", keys)
	}
	keys["stop"] = "KeyQ"
	profile["gamepadDevice"] = "standard:RTS Virtual"
	profile["gamepads"] = map[string]any{"standard:RTS Virtual": map[string]any{"deadzone": json.Number("0.25"), "bindings": settings["models"].([]any)[0].(map[string]any)["standardGamepad"]}}
	saved := player.post("/api/controllers/game:redalert", profile, 200)
	if saved["keyboard"].(map[string]any)["stop"] != "KeyQ" {
		t.Fatal("RTS remapping did not persist")
	}
	player.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8, "options": map[string]any{"factions": []int{0}}}, 400)
	factions := []int{1, 0, 1, 0, 0, 1, 0, 1}
	teams := []int{0, 0, 1, 1, 2, 2, 3, 3}
	room := player.post("/api/rooms", map[string]any{"kind": "redalert", "capacity": 8, "options": map[string]any{"factions": factions, "teams": teams}}, 201)
	id := room["id"].(string)
	for seat := 1; seat < 8; seat++ {
		player.command(current(player), "add_bot", nil, 200)
	}
	player.command(current(player), "ready", nil, 200)
	player.command(current(player), "start", nil, 200)
	conn := streamDial(t, player, true)
	initial := streamUntil(t, conn, "state")
	packet := initial["state"].(map[string]any)["room"].(map[string]any)
	var view redalert.View
	decode := func(packet map[string]any) {
		t.Helper()
		body, _ := json.Marshal(packet["game"].(map[string]any)["data"])
		if err := json.Unmarshal(body, &view); err != nil {
			t.Fatal(err)
		}
	}
	decode(packet)
	if view.Actor != 0 || view.Frame != 0 || len(view.Commands) != 0 {
		t.Fatalf("invalid initial operation stream: %+v", view)
	}
	code, response := player.request("GET", "/api/rooms/"+id+"/sync", nil)
	if code != 200 {
		t.Fatal("authenticated initial checkpoint denied", code)
	}
	body, _ := json.Marshal(response["data"])
	var sync redalert.SyncView
	if err := json.Unmarshal(body, &sync); err != nil {
		t.Fatal(err)
	}
	local, err := factory.RestoreBrowser(ctx, sync.Checkpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer local.Close(ctx)
	projection, err := local.View(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	if projection.Faction != factions[0] || projection.Allies&(1<<13) == 0 {
		t.Fatal("room factions or native alliance ignored", projection.Faction, projection.Allies)
	}

	var mcv engine.WorldObject
	for _, object := range projection.Objects {
		if object.Owner >= 12 && object.Owner != 12 && projection.Allies&(uint32(1)<<uint(object.Owner)) == 0 {
			t.Fatal("initial enemy rendered outside vision")
		}
		if object.Name == "MCV" && object.Owner == 12 {
			mcv = object
		}
	}
	if mcv.Name == "" {
		t.Fatal("no original MCV in local rules")
	}
	if err := local.Action(ctx, 0, engine.WorldAction{Kind: "select", ObjectType: mcv.Type, ID: mcv.ID}); err != nil {
		t.Fatal(err)
	}
	room = current(player)
	streamSend(t, conn, map[string]any{"type": "input", "roomId": id, "version": room["version"], "nonce": "redalert-composite-order", "action": redalert.Input{Epoch: view.Epoch, Sequence: 1, Action: engine.WorldAction{Kind: "command", Units: []engine.UnitRef{{mcv.Type, mcv.ID}}, X: mcv.CenterX, Y: mcv.CenterY}}})
	ack := streamUntil(t, conn, "ack")
	if int(ack["status"].(float64)) != 200 {
		t.Fatal("native composite command not accepted", ack)
	}

	committed := map[int][]byte{}
	for step := 0; step < 5; step++ {
		server.mu.Lock()
		due := server.rooms[id].Module.SystemDeadline
		err := server.runRealtimeModuleFrame(server.rooms[id], time.UnixMilli(due))
		var snapshot redalert.SyncView
		if err == nil {
			value, snapErr := module.SyncSnapshot(*server.rooms[id].Module, 0)
			if snapErr != nil {
				err = snapErr
			} else {
				snapshot = value.(redalert.SyncView)
			}
		}
		if err == nil {
			committed[snapshot.View.Frame] = snapshot.Checkpoint
		}
		server.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	room = current(player)
	player.command(room, "action", redalert.Input{Epoch: view.Epoch, Sequence: 1, Action: engine.WorldAction{Kind: "stop"}}, 400)
	player.command(current(player), "action", redalert.Input{Epoch: "old", Sequence: 2, Action: engine.WorldAction{Kind: "stop"}}, 400)
	localFrame := 0
	for localFrame < 1 {
		packet = streamUntil(t, conn, "game")
		decode(packet)
		for frame := localFrame + 1; frame <= view.Frame; frame++ {
			for _, command := range view.Commands {
				if command.Frame == frame {
					if err := local.Action(ctx, command.Actor, command.Action); err != nil {
						t.Fatal(err)
					}
				}
			}
			if err := local.Advance(ctx); err != nil {
				t.Fatal(err)
			}
		}
		localFrame = view.Frame
	}
	if view.Applied != 1 || view.Received != 1 {
		t.Fatalf("receive/apply confirmation is incorrect: %+v", view)
	}
	fullState := current(player)["game"].(map[string]any)["data"].(map[string]any)
	if len(fullState["c"].([]any)) == 0 {
		t.Fatal("full room state omitted recent commands")
	}
	code, response = player.request("GET", "/api/rooms/"+id+"/sync", nil)
	if code != 200 {
		t.Fatal("recovery checkpoint denied", code)
	}
	body, _ = json.Marshal(response["data"])
	if err := json.Unmarshal(body, &sync); err != nil {
		t.Fatal(err)
	}
	authority, err := factory.RestoreBrowser(ctx, committed[localFrame])
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close(ctx)
	left, err := local.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	right, err := authority.Overview(ctx)
	if err != nil {
		t.Fatal(err)
	}
	leftJSON, _ := json.Marshal(left)
	rightJSON, _ := json.Marshal(right)
	if string(leftJSON) != string(rightJSON) {
		t.Fatal("local operation replay differs from authority")
	}
	observer := newClient(t, httpServer.URL)
	observer.register("红警旁观验收")
	observer.post("/api/rooms/"+id+"/watch", map[string]any{}, 200)
	code, observed := observer.request("GET", "/api/rooms/"+id+"/sync", nil)
	if code != 200 {
		t.Fatal("spectator projection unavailable", code)
	}
	encoded, _ := json.Marshal(observed["data"])
	var observation redalert.SyncView
	if err := json.Unmarshal(encoded, &observation); err != nil {
		t.Fatal(err)
	}
	if len(observation.Checkpoint) != 0 || len(observation.View.Visible) == 0 || observation.View.Actor != -1 {
		t.Fatal("spectator received native memory or no visible battle")
	}
	reader, err := gzip.NewReader(bytes.NewReader(observation.View.Visible))
	if err != nil {
		t.Fatal(err)
	}
	var visible engine.WorldView
	if err := json.NewDecoder(reader).Decode(&visible); err != nil {
		t.Fatal(err)
	}
	reader.Close()
	if visible.Frame != observation.View.Frame || observation.View.Frame != sync.View.Frame || visible.Credits != 0 || visible.Power != 0 || visible.Demand != 0 || len(visible.Buildables) != 0 || visible.Placement != "" {
		t.Fatal("spectator projection leaks private production or resources")
	}
	for _, object := range visible.Objects {
		if object.Selected {
			t.Fatal("spectator projection leaks local selection")
		}
	}
	for frame := 0; frame < 240; frame++ {
		server.mu.Lock()
		due := server.rooms[id].Module.SystemDeadline
		err := server.runRealtimeModuleFrame(server.rooms[id], time.UnixMilli(due))
		server.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	full := current(player)
	fullBody, _ := json.Marshal(full["game"].(map[string]any)["data"])
	var fullView redalert.View
	if err := json.Unmarshal(fullBody, &fullView); err != nil {
		t.Fatal(err)
	}
	if fullView.HistoryFloor <= 0 {
		t.Fatal("full room state cannot resume a client within the command window")
	}
	resetPacket, _, valid := server.streamGameCursor(cursorRequest(t, player), streamConnectionCursor{})
	if !valid {
		t.Fatal("reset stream failed")
	}
	resetBody, _ := json.Marshal(resetPacket.(map[string]any)["game"].(map[string]any)["data"])
	var resetView redalert.View
	if err := json.Unmarshal(resetBody, &resetView); err != nil {
		t.Fatal(err)
	}
	if !resetView.Resync || resetView.HistoryFloor != fullView.HistoryFloor || len(resetView.Commands) != len(fullView.Commands) {
		t.Fatal("reset cursor lost bounded replay history")
	}
	root := filepath.Join("..", "..", ".local", "redalert", "verification", "platform")
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	packetJSON, _ := json.Marshal(packet)
	if err := os.WriteFile(filepath.Join(root, "observer-visible.bin"), observation.View.Visible, 0644); err != nil {
		t.Fatal(err)
	}
	observerPacket, err := json.Marshal(observation.View)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "observer-packet.json"), observerPacket, 0644); err != nil {
		t.Fatal(err)
	}
	report, _ := json.MarshalIndent(map[string]any{"passed": true, "seats": 8, "nativeFrame": view.Frame, "receivedSequence": view.Received, "appliedSequence": view.Applied, "staleRejected": true, "initialVisibility": true, "webSocketBytes": len(packetJSON)}, "", "  ")
	if err := os.WriteFile(filepath.Join(root, "http-stream.json"), append(report, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
