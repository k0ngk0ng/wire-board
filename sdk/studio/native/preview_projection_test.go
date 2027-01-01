package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestPreviewProjectionKeepsCursorAcrossHistoryWindow(t *testing.T) {
	frame := 0
	views, snapshots := 0, 0
	rt := &studio.Runtime{Meta: studio.Spec{Prediction: true}, Module: gameapi.Module{
		Realtime: true,
		View: func(gameapi.Match, int) (any, error) {
			views++
			return nil, errors.New("ordinary prediction snapshots must use StreamView")
		},
		StreamView: func(_ gameapi.Match, seat int, previous string) (gameapi.StreamViewResult, error) {
			if seat != 0 {
				t.Fatal(seat)
			}
			if frame > 0 && previous != fmt.Sprint(frame-1) {
				t.Fatalf("cursor lost at frame %d: %q", frame, previous)
			}
			return gameapi.StreamViewResult{Cursor: fmt.Sprint(frame), Data: response{"frame": frame, "gap": frame > 120 && previous == ""}}, nil
		},
		SyncSnapshot: func(gameapi.Match, int) (any, error) { snapshots++; return response{}, nil },
	}}
	s := &session{runtime: rt, version: 1, n: 2}
	for frame = 0; frame < 260; frame++ {
		value, err := s.view()
		if err != nil {
			t.Fatal(err)
		}
		data := value["room"].(response)["game"].(response)["data"].(response)
		if data["gap"] != false || data["frame"] != frame {
			t.Fatal(data)
		}
	}
	if views != 0 || snapshots != 0 {
		t.Fatal(views, snapshots)
	}
}

func TestPreviewProjectionReusesUnchangedAndResetsOnBegin(t *testing.T) {
	unchanged := false
	seen := []string{}
	rt := &studio.Runtime{Meta: studio.Spec{Prediction: true}, Module: gameapi.Module{
		Realtime: true,
		StreamView: func(_ gameapi.Match, _ int, previous string) (gameapi.StreamViewResult, error) {
			seen = append(seen, previous)
			if unchanged {
				return gameapi.StreamViewResult{Unchanged: true}, nil
			}
			return gameapi.StreamViewResult{Cursor: "cursor", Data: response{"frame": 50}}, nil
		},
		Start: func(gameapi.Context, json.RawMessage) (gameapi.Match, error) { return gameapi.Match{}, nil },
	}}
	s := &session{runtime: rt, version: 1, n: 2, records: &previewRecords{}}
	first, err := s.view()
	if err != nil {
		t.Fatal(err)
	}
	unchanged = true
	next, err := s.view()
	if err != nil {
		t.Fatal(err)
	}
	a, _ := json.Marshal(first["room"].(response)["game"].(response)["data"])
	b, _ := json.Marshal(next["room"].(response)["game"].(response)["data"])
	if string(a) != string(b) || len(seen) != 2 || seen[1] != "cursor" {
		t.Fatal(seen, string(a), string(b))
	}
	unchanged = false
	if err = s.begin(); err != nil {
		t.Fatal(err)
	}
	if _, err = s.view(); err != nil || seen[len(seen)-1] != "" {
		t.Fatal(seen, err)
	}
}

func TestLegacyPreviewStillUsesView(t *testing.T) {
	views, streams := 0, 0
	s := &session{runtime: &studio.Runtime{Module: gameapi.Module{
		Realtime: true,
		View:     func(gameapi.Match, int) (any, error) { views++; return response{}, nil },
		StreamView: func(gameapi.Match, int, string) (gameapi.StreamViewResult, error) {
			streams++
			return gameapi.StreamViewResult{}, nil
		},
	}}, n: 2}
	if _, err := s.view(); err != nil || views != 1 || streams != 0 {
		t.Fatal(views, streams, err)
	}
}
