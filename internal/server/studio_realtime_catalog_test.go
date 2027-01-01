package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioRealtimeCatalog(t *testing.T) {
	const kind = "ugc_arena"
	slot := &studio.Slot{}
	app := &Server{gameKinds: []string{kind}, workshop: &workshop{slots: map[string]*studio.Slot{kind: slot}}}
	for _, enabled := range []bool{true, false} {
		r := &studio.Runtime{Meta: studio.Spec{ID: "arena", Source: "realtime", Brief: "author only"}, Code: strings.Repeat("a", 64), FrameHash: strings.Repeat("b", 64), FrameSize: 1337}
		if enabled {
			r.Meta.Prediction = true
			r.Module.Realtime = true
			r.Module.Prepare = func(gameapi.PreparationContext, json.RawMessage, json.RawMessage) (json.RawMessage, error) {
				return nil, nil
			}
		}
		slot.Activate(r)
		entries := app.studioCatalog()
		if len(entries) != 1 {
			t.Fatalf("publication missing: %v", entries)
		}
		item := entries[0]
		if item["realtime"] != enabled || item["preparation"] != enabled || item["frameHash"] != r.FrameHash || item["frameSize"] != r.FrameSize || item["digest"] != r.Code {
			t.Fatalf("untrusted or missing session capabilities: %v", item)
		}
		if item["prediction"] != enabled {
			t.Fatal("trusted local rules capability missing", item)
		}
		if item["meta"].(studio.Spec).Brief != "" || r.Meta.Brief == "" {
			t.Fatal("public registration must redact private author brief without changing the project")
		}
	}
}

func TestStudioRealtimeReportScope(t *testing.T) {
	app := &Server{cfg: Config{StudioToken: strings.Repeat("k", 32)}}
	p := &studio.Project{Meta: studio.Spec{Source: "blank", Players: []int{2}}}
	output := studio.Output{Toolchain: "sha256:" + strings.Repeat("0", 64)}
	turn := app.studioProof(p, output, 5, "test", true)
	if strings.Contains(string(turn), "realtime") || !app.validStudioProof(p, output, turn, "test", true) {
		t.Fatal("legacy proofs must keep their previous format")
	}
	p.Meta.Source = "realtime"
	live := app.studioProof(p, output, 5, "test", true)
	if !strings.Contains(string(live), `"realtime":true`) || !app.validStudioProof(p, output, live, "test", true) || app.validStudioProof(p, output, turn, "test", true) {
		t.Fatal("reviewer must be able to distinguish realtime and turn-based packages")
	}
}
