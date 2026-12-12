package dotatest

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"os"
	"path/filepath"
	"testing"
	"time"

	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
)

func TestPlatformPreparationTime(t *testing.T) {
	out := filepath.Join("..", "..", "..", ".local", "dota", "validation", "preparation-go")
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	owner, guest, third, id := newPlatformMatch(t, out, dota.Module())
	steps := []map[string]any{}
	verify := func(person *client, label string, seconds, waveAt int) string {
		t.Helper()
		data := person.room(t)
		epoch := ""
		if waveAt > 0 {
			snapshot := person.snapshot(t)
			epoch = snapshot["epoch"].(string)
			data = snapshot["state"].(map[string]any)
			wave := data["draft"].(map[string]any)["opening"].(map[string]any)["waveAt"]
			if fmt.Sprint(wave) != fmt.Sprint(waveAt) {
				t.Fatalf("%s wave=%v want %d", label, wave, waveAt)
			}
		}
		options := data["options"].(map[string]any)
		value, present := options["preparationSeconds"]
		if seconds == 60 && present || seconds != 60 && (!present || fmt.Sprint(value) != fmt.Sprint(seconds)) {
			t.Fatal(label, options, seconds)
		}
		steps = append(steps, map[string]any{"stage": label, "seconds": seconds, "waveAt": waveAt, "options": options, "frame": data["frame"]})
		return epoch
	}
	release := func(players ...*client) {
		t.Helper()
		for _, player := range players {
			gate := player.room(t)["loading"].(map[string]any)
			fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": player.name}
			player.command(t, "load_begin", fields, 200)
			player.command(t, "load_ready", fields, 200)
		}
	}
	settings := func(seconds any) map[string]any {
		return map[string]any{"capacity": 4, "options": map[string]any{"selection": "ar", "easy": true, "preparationSeconds": seconds}}
	}
	verify(owner, "default minute", 60, 1200)
	release(owner, guest)
	owner.command(t, "close", nil, 200)
	owner.command(t, "rematch", nil, 200)
	owner.command(t, "room_settings", settings(30), 200)
	verify(guest, "custom length", 30, 0)
	stale := guest.room(t)["version"]
	third.request(t, "POST", "/api/rooms/"+id, map[string]any{"type": "join", "version": stale, "nonce": "preparation-join-0001"}, 200)
	third.command(t, "ready", nil, 200)
	old := settings(120)
	old["type"], old["version"], old["nonce"] = "room_settings", stale, "preparation-stale-0002"
	owner.request(t, "POST", "/api/rooms/"+id, old, 409)
	guest.command(t, "room_settings", settings(60), 400)
	for _, value := range []any{nil, "60", 75, false} {
		owner.command(t, "room_settings", settings(value), 400)
	}
	owner.command(t, "room_settings", map[string]any{"capacity": 4, "roomPassword": ""}, 200)
	guest.command(t, "prepare", map[string]any{"action": map[string]any{"type": "faction", "team": 0}}, 200)
	owner.command(t, "prepare", map[string]any{"action": map[string]any{"type": "faction", "team": 1}}, 200)
	owner.command(t, "add_bot", nil, 200)
	verify(third, "join, password and faction changes", 30, 0)
	bot := owner.room(t)["seats"].([]any)[3].(map[string]any)
	owner.command(t, "remove_bot", map[string]any{"target": bot["id"]}, 200)
	verify(guest, "after bot removal", 30, 0)
	owner.command(t, "start", map[string]any{"options": settings(0)["options"]}, 200)
	first := verify(owner, "server locked 30 seconds", 30, 600)
	guest.command(t, "options", settings(180), 400, 409)
	release(owner, guest, third)
	until := time.Now().Add(10 * time.Second)
	for time.Now().Before(until) && owner.snapshot(t)["state"].(map[string]any)["phase"] != "playing" {
		time.Sleep(100 * time.Millisecond)
	}
	if owner.snapshot(t)["state"].(map[string]any)["phase"] != "playing" {
		t.Fatal("AR never entered play")
	}
	owner.command(t, "room_settings", settings(60), 400, 409)
	owner.operation(t, "setMode", 1, 0, map[string]any{"preparationSeconds": 180}, 400, 409)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	returned := &client{http: &http.Client{Jar: jar, Timeout: 15 * time.Second}, base: owner.base, name: "preparation-reconnected"}
	returned.request(t, "POST", "/api/login", map[string]any{"name": "DotA玩家1", "password": "dota-browser-test-password"}, 200)
	if verify(returned, "reconnected", 30, 600) != first {
		t.Fatal("login restarted the match")
	}
	owner.command(t, "close", nil, 200)
	owner.command(t, "rematch", nil, 200)
	verify(returned, "same room", 30, 0)
	owner.command(t, "start", nil, 200)
	second := verify(returned, "fresh match", 30, 600)
	if second == first || fmt.Sprint(returned.snapshot(t)["frame"]) != "0" {
		t.Fatal("new opening retained prior clock")
	}
	release(owner, returned, third)
	owner.command(t, "close", nil, 200)
	owner.command(t, "rematch", nil, 200)
	owner.command(t, "room_settings", settings(60), 200)
	verify(third, "explicit default omitted", 60, 0)
	owner.command(t, "room_settings", settings(0), 200)
	owner.command(t, "leave", nil, 200)
	returned.command(t, "prepare", map[string]any{"action": map[string]any{"type": "faction", "team": 1}}, 200)
	verify(returned, "new host keeps original duration", 0, 0)
	returned.command(t, "start", nil, 200)
	verify(third, "AR original duration", 0, 1820)
	body, err := json.MarshalIndent(map[string]any{"passed": true, "steps": steps}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(out, "platform.json"), body, 0644); err != nil {
		t.Fatal(err)
	}
}
