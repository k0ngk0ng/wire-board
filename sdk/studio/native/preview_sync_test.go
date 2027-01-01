package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestPredictionPreviewSyncIsReadOnly(t *testing.T) {
	calls := 0
	m := gameapi.Match{Schema: 1, Data: json.RawMessage(`{"frame":99}`), Actors: []int{0}, SystemDeadline: 123456}
	rt := &studio.Runtime{Meta: studio.Spec{Prediction: true}, Module: gameapi.Module{
		Realtime: true,
		SyncSnapshot: func(state gameapi.Match, seat int) (any, error) {
			calls++
			if seat != 0 || string(state.Data) != string(m.Data) {
				t.Fatal(seat, string(state.Data))
			}
			return response{"checkpoint": response{"frame": 99}}, nil
		},
		View: func(gameapi.Match, int) (any, error) { return response{"epoch": "same"}, nil },
	}}
	s := &session{runtime: rt, match: m, version: 7, n: 2}
	e := &engine{game: s}
	before, _ := json.Marshal(s.match)
	for _, terminal := range []bool{false, true} {
		if terminal {
			s.match.Result = &gameapi.Result{Winners: []int{0}}
			before, _ = json.Marshal(s.match)
		}
		value, err := e.handle(request{Op: "sync", Version: 7})
		if err != nil || value["version"] != 7 || value["serverNow"] == nil || value["data"] == nil {
			t.Fatal(value, err)
		}
		after, _ := json.Marshal(s.match)
		if string(before) != string(after) || s.version != 7 {
			t.Fatal("sync mutated preview", string(before), string(after), s.version)
		}
		view, err := s.view()
		if err != nil || view["prediction"] != true {
			t.Fatal(view, err)
		}
	}
	if calls != 2 {
		t.Fatal(calls)
	}
}

func TestPredictionPreviewSyncRejectsInvalidScope(t *testing.T) {
	for _, failure := range []string{"legacy", "turnbased", "waiting", "stale", "payload", "missing", "failed"} {
		t.Run(failure, func(t *testing.T) {
			rt := &studio.Runtime{Meta: studio.Spec{Prediction: true}, Module: gameapi.Module{Realtime: true, SyncSnapshot: func(gameapi.Match, int) (any, error) { return response{}, nil }}}
			s := &session{runtime: rt, match: gameapi.Match{Data: json.RawMessage("{}")}, version: 3, n: 2}
			q := request{Op: "sync", Version: 3}
			switch failure {
			case "legacy":
				rt.Meta.Prediction = false
			case "turnbased":
				rt.Module.Realtime = false
			case "waiting":
				s.waiting = true
			case "stale":
				q.Version = 2
			case "payload":
				q.Action = json.RawMessage("{}")
			case "missing":
				rt.Module.SyncSnapshot = nil
			case "failed":
				rt.Module.SyncSnapshot = func(gameapi.Match, int) (any, error) { return nil, errors.New("failed") }
			}
			if _, err := s.step(q); err == nil || s.version != 3 {
				t.Fatal(failure, err, s.version)
			}
		})
	}
}

func TestScanIgnoresProjectLocalBuildArtifacts(t *testing.T) {
	area := nativeTestBase(t)
	parent := filepath.Join(area, "tmp")
	if err := os.MkdirAll(parent, 0700); err != nil {
		t.Fatal(err)
	}
	dir, err := os.MkdirTemp(parent, "preview-scan-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	if err = os.WriteFile(filepath.Join(dir, "studio.json"), []byte(`{"source":"realtime"}`), 0600); err != nil {
		t.Fatal(err)
	}
	cache := filepath.Join(dir, ".local", "project", "studio-build", "old")
	if err = os.MkdirAll(cache, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(cache, "rules.wasm"), []byte{0, 97, 115, 109}, 0600); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	value, err := scan(root)
	if err != nil || len(value.files) != 1 || value.files["studio.json"] == nil {
		t.Fatal(value, err)
	}
	if _, err = os.Stat(cache); err != nil {
		t.Fatal("scan removed existing project cache", err)
	}
}
