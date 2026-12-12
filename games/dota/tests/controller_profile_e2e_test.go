package dotatest

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/games"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func registeredDotaModule(t *testing.T) gameapi.Module {
	t.Helper()
	for _, module := range games.Modules() {
		if module.ID == "dota" {
			return module
		}
	}
	t.Fatal("DotA is missing from the platform registry")
	return gameapi.Module{}
}

func TestDotaControllerProfileHTTP(t *testing.T) {
	output := filepath.Join("..", "..", "..", ".local", "dota", "validation", "controller-profile")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	database, err := os.MkdirTemp(output, "database-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(database)
	app, err := server.New(server.Config{DataDir: database, InviteCode: "dota-pad", Modules: []gameapi.Module{registeredDotaModule(t)}}, fstest.MapFS{"index.html": {Data: []byte("DotA")}})
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	host := httptest.NewServer(app.Handler())
	defer host.Close()

	type fields = map[string]any
	const query = "/api/controllers?game=dota"
	const save = "/api/controllers/game:dota"
	account := func(name string) *client {
		t.Helper()
		jar, err := cookiejar.New(nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &client{http: &http.Client{Jar: jar, Timeout: 15 * time.Second}, base: host.URL, name: name}
		c.request(t, "GET", query, nil, 401)
		c.request(t, "POST", save, fields{}, 401)
		c.request(t, "POST", "/api/register", fields{"name": name, "password": "dota-pad-test", "invite": "dota-pad"}, 200)
		return c
	}
	first, second := account("DotAPlayerOne"), account("DotAPlayerTwo")
	read := func(c *client) fields {
		t.Helper()
		return c.request(t, "GET", query, nil, 200)["profiles"].(fields)["game:dota"].(fields)
	}
	requireEqual := func(stage string, got, want any) {
		t.Helper()
		actual, err := json.Marshal(got)
		if err != nil {
			t.Fatal(err)
		}
		expected, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(actual, expected) {
			t.Fatalf("%s got %v, want %v", stage, got, want)
		}
	}
	getOther := func() fields {
		return first.request(t, "GET", "/api/controllers?game=splendor", nil, 200)
	}
	other := getOther()
	response := first.request(t, "GET", query, nil, 200)
	requireEqual("model count", len(response["models"].([]any)), 1)
	requireEqual("profile count", len(response["profiles"].(fields)), 1)
	model := response["models"].([]any)[0].(fields)
	requireEqual("model ID", model["id"], "game:dota")
	requireEqual("game ID", model["gameId"], "dota")
	requireEqual("layout", model["layout"], "game")
	requireEqual("hold actions", model["continuous"], nil)
	requireEqual("turbo actions", model["turboTargets"], nil)
	defaults := model["defaults"].(fields)
	requireEqual("initial profile", read(first), defaults)
	requireEqual("default aliases", defaults["keyboardAlt"], nil)
	keys := fields{}
	labels := map[string]string{}
	for _, button := range model["buttons"].([]any) {
		b := button.(fields)
		labels[b["id"].(string)] = b["label"].(string)
	}
	fallbacks, _ := model["keyboardFallbacks"].(fields)
	requireEqual("fallback count", len(fallbacks), 6)
	pad := model["standardGamepad"].(fields)
	requireEqual("action count", len(model["buttons"].([]any)), 12)
	requireEqual("standard pad count", len(pad), 12)
	padButton := func(id string, index int) {
		t.Helper()
		requireEqual(id+" label", labels[id] != "", true)
		requireEqual(id+" gamepad", pad[id], []any{fields{"type": "button", "index": index}})
	}
	for slot, position := range []string{"左上", "右上", "左中", "右中", "左下", "右下"} {
		item, skill := fmt.Sprintf("item%d", slot+1), fmt.Sprintf("skill%d", slot+1)
		keys[item] = []string{"Numpad7", "Numpad8", "Numpad4", "Numpad5", "Numpad1", "Numpad2"}[slot]
		keys[skill] = ""
		requireEqual(item+" position", strings.Contains(labels[item], position), true)
		requireEqual(skill+" original hotkey", fallbacks[skill], "英雄原键")
		requireEqual(item+" no fallback", fallbacks[item], nil)
		requireEqual(skill+" label", strings.Contains(labels[skill], "未绑定"), false)
		requireEqual(skill+" additional", strings.Contains(labels[skill], "附加"), slot >= 4)
		padButton(item, []int{6, 7, 14, 15, 12, 13}[slot])
		padButton(skill, slot)
	}
	requireEqual("keyboard defaults", defaults["keyboard"], keys)
	current := first.request(t, "POST", save, defaults, 200)
	requireEqual("save defaults", read(first), current)
	requireEqual("saved keys", current["keyboard"], keys)

	custom := read(first)
	bound := custom["keyboard"].(fields)
	bound["item1"], bound["item6"], bound["skill1"], bound["skill4"], bound["skill6"] = "KeyZ", "KeyX", "KeyQ", "KeyR", "KeyF"
	custom["keyboardAlt"] = fields{"item1": []any{"Numpad7"}, "skill1": []any{"KeyV"}}
	const standard, raw = "standard:DotA Pad", "raw:DotA Stick"
	custom["gamepadDevice"] = standard
	custom["gamepads"] = fields{
		standard: fields{"deadzone": 0.25, "bindings": pad},
		raw:      fields{"deadzone": 0.2, "bindings": fields{"item1": []any{fields{"type": "axis", "index": 1, "direction": -1}}}},
	}
	saved := first.request(t, "POST", save, custom, 200)
	requireEqual("revision", saved["revision"], 2)
	first.request(t, "POST", "/api/logout", fields{}, 200)
	first.request(t, "GET", query, nil, 401)
	first.request(t, "POST", "/api/login", fields{"name": first.name, "password": "dota-pad-test"}, 200)
	requireEqual("login persistence", read(first), saved)
	requireEqual("saved keyboard", saved["keyboard"], bound)
	requireEqual("saved aliases", saved["keyboardAlt"], custom["keyboardAlt"])
	requireEqual("saved gamepads", saved["gamepads"], custom["gamepads"])
	requireEqual("selected gamepad", saved["gamepadDevice"], standard)
	requireEqual("account isolation", read(second), defaults)
	requireEqual("game isolation", getOther(), other)
	requireEqual("defaults unchanged", first.request(t, "GET", query, nil, 200)["models"], response["models"])

	current["keyboardAlt"] = fields{}
	first.request(t, "POST", save, current, 409)
	requireEqual("stale edit rejected", read(first), saved)
	rejected := []string{}
	reject := func(name string, edit func(fields)) {
		t.Helper()
		bad := read(first)
		edit(bad)
		first.request(t, "POST", save, bad, 400)
		requireEqual(name, read(first), saved)
		rejected = append(rejected, name)
	}
	reject("duplicate primary", func(p fields) { p["keyboard"].(fields)["skill2"] = "KeyZ" })
	reject("duplicate alternate", func(p fields) { p["keyboardAlt"].(fields)["skill2"] = []string{"KeyZ"} })
	reject("reserved key", func(p fields) { p["keyboard"].(fields)["skill2"] = "Escape" })
	reject("duplicate button", func(p fields) {
		p["gamepads"].(fields)[standard].(fields)["bindings"].(fields)["skill2"] = pad["item1"]
	})

	legacy := fields{"revision": saved["revision"], "keyboard": maps.Clone(bound), "turboHz": saved["turboHz"]}
	legacy["keyboard"].(fields)["skill4"] = "KeyB"
	legacySaved := first.request(t, "POST", save, legacy, 200)
	requireEqual("keyboard-only edit", legacySaved["keyboard"], legacy["keyboard"])
	for _, key := range []string{"gamepads", "gamepadDevice", "keyboardAlt"} {
		requireEqual("omitted "+key, legacySaved[key], saved[key])
	}
	remaining := read(first)
	delete(remaining["gamepads"].(fields), standard)
	remaining["gamepadDevice"] = raw
	first.request(t, "POST", save, remaining, 200)
	requireEqual("clear one pad", read(first)["gamepads"], fields{raw: saved["gamepads"].(fields)[raw]})

	clear := read(first)
	for action := range keys {
		clear["keyboard"].(fields)[action] = ""
	}
	clear["keyboardAlt"], clear["gamepads"], clear["gamepadDevice"] = fields{}, fields{}, "none"
	first.request(t, "POST", save, clear, 200)
	cleared := read(first)
	requireEqual("cleared keys", cleared["keyboard"], clear["keyboard"])
	requireEqual("cleared aliases", cleared["keyboardAlt"], nil)
	requireEqual("cleared gamepads", cleared["gamepads"], nil)
	requireEqual("disabled gamepad", cleared["gamepadDevice"], "none")
	reset := maps.Clone(defaults)
	reset["revision"], reset["gamepadDevice"] = cleared["revision"], ""
	first.request(t, "POST", save, reset, 200)
	restored := read(first)
	requireEqual("restored bindings", restored["keyboard"], keys)
	requireEqual("restored device", restored["gamepadDevice"], "")
	requireEqual("other account unchanged", read(second), defaults)
	report := fields{"passed": true, "model": model, "custom": saved, "rejected": rejected, "cleared": cleared, "restored": restored, "staleStatus": 409, "anonymousStatus": 401}
	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(output, "http.json"), data, 0644); err != nil {
		t.Fatal(err)
	}
}
