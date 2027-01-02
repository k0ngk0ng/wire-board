package studio

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestStudioPredictionPreviousInterface(t *testing.T) {
	api, err := os.ReadFile("../gameapi/module.go")
	if err != nil {
		t.Fatal(err)
	}
	storage, err := os.ReadFile("../gameapi/player_data.go")
	if err != nil {
		t.Fatal(err)
	}
	_, _, history := migrationFixture(t)
	prior := []byte(history["internal/gameapi/module.go"].Text)
	if Digest(prior) != "adf04a6ad689e52eb5f41b459c38bb14963b69e6d8ae4313e5eaaac7ba6338d5" {
		t.Fatal("expected authentic API before client rules")
	}
	base := &Project{Files: map[string][]byte{"internal/gameapi/module.go": api, "internal/gameapi/player_data.go": storage}}
	old := &Project{Files: map[string][]byte{"internal/gameapi/module.go": prior, "internal/gameapi/player_data.go": storage}}
	if err = CheckProject(base, old); err != nil {
		t.Fatal("previous fixed API rejected", err)
	}
	old.Files["internal/gameapi/module.go"] = append(prior, ' ')
	if CheckProject(base, old) == nil {
		t.Fatal("altered previous API accepted")
	}
	old.Files["internal/gameapi/module.go"] = prior
	old.Files["internal/gameapi/player_data.go"] = append(storage, ' ')
	if CheckProject(base, old) == nil {
		t.Fatal("storage protection bypassed")
	}
}

func predictionSpec() Spec {
	return Spec{Prediction: true, ID: "predict", Source: "realtime", Title: "预测", Version: "1.2.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "完整规则预测", Guide: "输入", Players: []int{2}, Options: json.RawMessage("{}")}
}

func TestStudioPredictionDeclaration(t *testing.T) {
	s := predictionSpec()
	if CheckSpec(s) != nil {
		t.Fatal("realtime prediction rejected")
	}
	s.Source = "turnbased"
	if CheckSpec(s) == nil {
		t.Fatal("turn based prediction admitted")
	}
}

func TestStudioPredictionProtectedSkill(t *testing.T) {
	if !Guidance("realtime", "SKILL.md") || !Guidance("blank", "SKILL.md") || !Guidance("turnbased", "SKILL.md") || !Guidance("pal", "SKILL.md") || Guidance("../invalid", "SKILL.md") || Guidance("pal", "other-root.md") {
		t.Fatal("trusted skill source scope missing")
	}
	original := &Project{Meta: predictionSpec(), Files: map[string][]byte{"SKILL.md": []byte("trusted instructions")}}
	for _, files := range []map[string][]byte{{}, {"SKILL.md": []byte("changed instructions")}} {
		changed := &Project{Meta: original.Meta, Files: files}
		if err := compareProject(original, changed); err == nil {
			t.Fatal("protected skill changed or deleted")
		}
	}
}

func TestStudioPredictionArtifactIdentity(t *testing.T) {
	o := Output{Digest: "source", Toolchain: "tool", Program: []byte("server"), Board: []byte("board"), Style: []byte("style")}
	legacy := Digest([]byte(Format + "|source|tool|" + Digest(o.Program) + "|" + Digest(o.Board) + "|" + Digest(o.Style)))
	if o.Identity() != legacy {
		t.Fatal("legacy artifact identity changed")
	}
	o.Browser = []byte("browser-one")
	first := o.Identity()
	o.Browser = []byte("browser-two")
	if first == legacy || first == o.Identity() {
		t.Fatal("browser program omitted from artifact identity")
	}
}

func TestStudioPredictionPayloadAndCSP(t *testing.T) {
	p := &Project{Meta: predictionSpec(), Digest: "project", Files: map[string][]byte{}}
	wasm := []byte{0, 97, 115, 109, 1, 0, 0, 0}
	o := Output{Digest: p.Digest, Board: []byte("globalThis.ready=true"), Browser: wasm}
	raw, err := Payload(p, o)
	if err != nil {
		t.Fatal(err)
	}
	var payload struct {
		Runtime struct {
			Program string `json:"program"`
		} `json:"runtime"`
	}
	if json.Unmarshal(raw, &payload) != nil || payload.Runtime.Program != base64.StdEncoding.EncodeToString(wasm) {
		t.Fatal("browser runtime missing from public payload")
	}
	page, csp, err := Shell(raw, o)
	if err != nil || !strings.Contains(csp, "'wasm-unsafe-eval'") || !strings.Contains(string(page), `id="runtime"`) {
		t.Fatal("browser runtime cannot initialize", err)
	}
	for _, required := range []string{"connect-src 'none'", "worker-src 'none'", "frame-src 'none'", "sandbox allow-scripts"} {
		if !strings.Contains(csp, required) {
			t.Fatal("sandbox relaxed", required)
		}
	}
	if strings.Contains(csp, "'unsafe-eval'") || strings.Contains(csp, "'unsafe-inline'") && strings.Contains(strings.Split(csp, ";")[1], "'unsafe-inline'") {
		t.Fatal("arbitrary script evaluation enabled")
	}
	for _, browser := range [][]byte{nil, []byte("not-wasm")} {
		o.Browser = browser
		if _, err := Payload(p, o); err == nil {
			t.Fatal("missing or invalid browser program admitted")
		}
	}
	p.Meta.Prediction = false
	o.Browser = wasm
	if _, err := Payload(p, o); err == nil {
		t.Fatal("undeclared browser program admitted")
	}
	o.Browser = nil
	_, csp, err = Shell([]byte(`{"assets":{},"board":"ok"}`), o)
	if err != nil || strings.Contains(csp, "wasm-unsafe-eval") {
		t.Fatal("legacy shell permissions changed")
	}
	if _, err := Load(context.Background(), predictionSpec(), o); err == nil {
		t.Fatal("runtime without browser artifact admitted")
	}
}

func TestShellPreservesLegacyRuntimeElementForOlderBoards(t *testing.T) {
	wasm := []byte{0, 97, 115, 109, 1, 0, 0, 0}
	modernPage, _, err := Shell(nil, Output{Board: []byte("const r = globalThis.__studioRuntime;"), Browser: wasm})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(modernPage), "binary:true") || strings.Contains(string(modernPage), `getElementById("runtime").textContent=JSON.stringify`) {
		t.Fatal("modern board should use binary handoff without #runtime JSON serialization")
	}
	legacyPage, _, err := Shell(nil, Output{Board: []byte(`JSON.parse(document.getElementById("runtime").textContent)`), Browser: wasm})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(legacyPage), "binary:true") || !strings.Contains(string(legacyPage), `getElementById("runtime").textContent=JSON.stringify`) {
		t.Fatal("legacy board without __studioRuntime must populate #runtime without binary transfer")
	}
}

func TestStudioPredictionPinnedStreams(t *testing.T) {
	seen := []string{}
	r := &Runtime{Code: Digest([]byte("first")), Meta: predictionSpec()}
	r.Module = gameapi.Module{ID: "ugc_predict", Realtime: true, View: func(gameapi.Match, int) (any, error) { return "public", nil }, ClientRules: func(json.RawMessage) (any, error) { return nil, nil }}
	r.Module.StreamView = func(m gameapi.Match, seat int, previous string) (gameapi.StreamViewResult, error) {
		seen = append(seen, previous)
		if previous == "cursor" {
			return gameapi.StreamViewResult{Unchanged: true}, nil
		}
		return gameapi.StreamViewResult{Data: "inputs", Cursor: "cursor"}, nil
	}
	r.Module.SyncSnapshot = func(m gameapi.Match, seat int) (any, error) {
		return map[string]any{"checkpoint": string(m.Data), "seat": seat}, nil
	}
	s := &Slot{}
	s.Activate(r)
	state, err := pin(r, gameapi.Match{Data: json.RawMessage(`{"world":1}`)}, nil)
	if err != nil {
		t.Fatal(err)
	}
	next := &Runtime{Code: Digest([]byte("next")), Meta: predictionSpec(), Module: r.Module}
	next.Module.SyncSnapshot = func(gameapi.Match, int) (any, error) { t.Fatal("unpinned recovery"); return nil, nil }
	s.Activate(next)
	m := s.Module()
	first, err := m.StreamView(state, 0, "")
	if err != nil || first.Cursor == "" || first.Data.(map[string]any)["view"] != "inputs" || first.Data.(map[string]any)["digest"] != r.Code {
		t.Fatal("custom incremental projection lost", first, err)
	}
	duplicate, err := m.StreamView(state, 0, first.Cursor)
	if err != nil || !duplicate.Unchanged || duplicate.Data != nil {
		t.Fatal("duplicate stream not suppressed", duplicate, err)
	}
	if _, err = m.StreamView(state, 1, first.Cursor); err != nil || seen[len(seen)-1] != "" {
		t.Fatal("audience cursor crossed seats", seen, err)
	}
	recovery, err := m.SyncSnapshot(state, 1)
	if err != nil {
		t.Fatal(err)
	}
	wrapped := recovery.(map[string]any)
	checkpoint := wrapped["view"].(map[string]any)
	if wrapped["digest"] != r.Code || checkpoint["checkpoint"] != `{"world":1}` || checkpoint["seat"] != 1 {
		t.Fatal("pinned checkpoint changed", recovery)
	}
}
