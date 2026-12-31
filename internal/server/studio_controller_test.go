package server

import (
	"net/http/httptest"
	"reflect"
	"testing"
	"testing/fstest"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestPublishedStudioControllerProfiles(t *testing.T) {
	cfg := Config{DataDir: t.TempDir(), InviteCode: "test-invite"}
	s, err := New(cfg, fstest.MapFS{"index.html": {Data: []byte("test")}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	stopBotTicker(s)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	a, b := newClient(t, ts.URL), newClient(t, ts.URL)
	a.register("Fighters")
	b.register("OtherPlayer")
	defer func() { s.mu.Lock(); clear(s.workshop.slots); s.mu.Unlock() }()
	add := func(id, layout string) {
		m := studio.Spec{ID: id, Source: "realtime", Title: "测试" + id}
		r := &studio.Runtime{Meta: m, Module: gameapi.Module{ID: m.Kind(), Realtime: true}, Code: studio.Digest([]byte(id))}
		if layout != "" {
			r.Module.Controls = &gameapi.ControllerDefinition{Layout: layout}
		}
		s.mu.Lock()
		s.installRuntime(r)
		s.mu.Unlock()
	}
	legacy := controllerProfileHTTP(t, a, "classic-2")
	legacy["keyboard"].(map[string]any)["a"] = "KeyP"
	a.post("/api/controllers/classic-2", legacy, 200)
	add("arena_pad", "classic-2")
	add("another_pad", "classic-2")
	add("third_pad", "md-6")
	add("no_pad", "")
	for _, id := range []string{"arena_pad", "realtime", "ugc_no_pad"} {
		if status, _ := a.request("GET", "/api/controllers?game="+id, nil); status != 404 {
			t.Fatal(id, status)
		}
	}
	const model = "game:ugc_arena_pad"
	status, data := a.request("GET", "/api/controllers?game=ugc_arena_pad", nil)
	if status != 200 {
		t.Fatal(status, data)
	}
	profiles := data["profiles"].(map[string]any)
	models := data["models"].([]any)
	if len(models) != 1 || len(profiles) != 1 || models[0].(map[string]any)["id"] != model || models[0].(map[string]any)["layout"] != "classic-2" {
		t.Fatal(data)
	}
	p := profiles[model].(map[string]any)
	if p["keyboard"].(map[string]any)["a"] != "KeyK" {
		t.Fatal("leaked legacy profile")
	}
	p["keyboard"].(map[string]any)["a"] = "KeyV"
	p["keyboardAlt"] = map[string]any{"a": []any{"KeyO"}}
	p["gamepads"] = map[string]any{"standard:Pad A": padConfig(2)}
	p["gamepadDevice"] = "standard:Pad A"
	saved := a.post("/api/controllers/"+model, p, 200)
	a.post("/api/controllers/"+model, p, 409)
	if !reflect.DeepEqual(saved, controllerProfileHTTP(t, a, model)) {
		t.Fatal("profile did not persist")
	}
	for _, got := range []map[string]any{controllerProfileHTTP(t, a, "game:ugc_another_pad"), controllerProfileHTTP(t, b, model)} {
		if got["keyboard"].(map[string]any)["a"] != "KeyK" || got["gamepadDevice"] != nil || got["gamepads"] != nil {
			t.Fatal("leaked profile", got)
		}
	}
	if controllerProfileHTTP(t, a, "game:ugc_third_pad")["keyboard"].(map[string]any)["x"] != "KeyU" {
		t.Fatal("MD preset lost")
	}
}
