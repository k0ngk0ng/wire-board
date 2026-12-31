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

func TestPublishedStudioFCCombo(t *testing.T) {
	s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite"}, fstest.MapFS{"index.html": {Data: []byte("test")}})
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	stopBotTicker(s)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	a, b := newClient(t, ts.URL), newClient(t, ts.URL)
	a.register("ComboA")
	b.register("ComboB")
	defer func() { s.mu.Lock(); clear(s.workshop.slots); s.mu.Unlock() }()
	const kind = "ugc_fc_arena"
	const model = "game:" + kind
	install := func(enabled bool) {
		t.Helper()
		m := studio.Spec{ID: "fc_arena", Source: "realtime", Players: []int{2}, Title: "组合键测试"}
		controls := &gameapi.ControllerDefinition{Layout: "classic-2"}
		if enabled {
			controls.Actions = []gameapi.ControllerAction{{ID: "ab"}}
		}
		r := &studio.Runtime{Meta: m, Module: gameapi.Module{ID: m.Kind(), Realtime: true, Controls: controls}, Code: studio.Digest([]byte(m.Title))}
		s.mu.Lock()
		defer s.mu.Unlock()
		if err := s.acceptRuntime(r); err != nil {
			t.Fatal(err)
		}
		s.installRuntime(r)
	}
	install(false)
	legacy := controllerProfileHTTP(t, a, model)
	if _, ok := legacy["keyboard"].(map[string]any)["ab"]; ok {
		t.Fatal("legacy layout unexpectedly changed")
	}
	legacy["keyboard"].(map[string]any)["left"] = "KeyL"
	legacy["gamepads"] = map[string]any{"standard:InUse": padConfig(4), "standard:Available": padConfig(3), "raw:Available": padConfig(2)}
	a.post("/api/controllers/"+model, legacy, 200)
	install(true)
	status, data := b.request("GET", "/api/controllers?game="+kind, nil)
	if status != 200 {
		t.Fatal(status, data)
	}
	d := data["models"].([]any)[0].(map[string]any)
	fresh := controllerProfileHTTP(t, b, model)
	if d["layout"] != "classic-2" || len(d["buttons"].([]any)) != 11 || fresh["keyboard"].(map[string]any)["ab"] != "KeyL" {
		t.Fatal("missing FC combo", d)
	}
	mapping := d["standardGamepad"].(map[string]any)
	if len(mapping) != 11 || mapping["ab"].([]any)[0].(map[string]any)["index"] != float64(4) || len(mapping["up"].([]any)) != 2 {
		t.Fatal(mapping)
	}
	stored := controllerProfileHTTP(t, a, model)
	keys := stored["keyboard"].(map[string]any)
	if keys["ab"] != "" || keys["left"] != "KeyL" {
		t.Fatal("migration changed old binding", keys)
	}
	pads := stored["gamepads"].(map[string]any)
	for device, n := range map[string]int{"standard:Available": 1, "standard:InUse": 0, "raw:Available": 0} {
		v := pads[device].(map[string]any)["bindings"].(map[string]any)["ab"]
		if bindings, ok := v.([]any); !ok || len(bindings) != n {
			t.Fatal(device, v)
		}
	}
	keys["ab"] = "KeyJ"
	a.post("/api/controllers/"+model, stored, 400)
	keys["ab"] = "KeyV"
	stored["keyboardAlt"] = map[string]any{"ab": []string{"KeyC"}}
	bindings := pads["standard:InUse"].(map[string]any)["bindings"].(map[string]any)
	bindings["ab"] = bindings["a"]
	a.post("/api/controllers/"+model, stored, 400)
	bindings["ab"] = []any{map[string]any{"type": "button", "index": 5}}
	saved := a.post("/api/controllers/"+model, stored, 200)
	if !reflect.DeepEqual(saved, controllerProfileHTTP(t, a, model)) {
		t.Fatal("did not persist")
	}
	if !reflect.DeepEqual(fresh, controllerProfileHTTP(t, b, model)) {
		t.Fatal("cross account override")
	}
	install(false)
	rolled := controllerProfileHTTP(t, a, model)
	if _, ok := rolled["keyboard"].(map[string]any)["ab"]; ok {
		t.Fatal("rolled back layout exposed combo")
	}
	a.post("/api/controllers/"+model, saved, 400)
	install(true)
	if !reflect.DeepEqual(saved, controllerProfileHTTP(t, a, model)) {
		t.Fatal("rollback discarded combo bindings")
	}
	for _, id := range []string{"classic-2", "md-6"} {
		if _, ok := controllerProfileHTTP(t, b, id)["keyboard"].(map[string]any)["ab"]; ok {
			t.Fatal("unexpected shared combo", id)
		}
	}
}
