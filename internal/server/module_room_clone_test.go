package server

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/game"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRoomCloneOwnsOpaqueManualCheckpoint(t *testing.T) {
	for _, active := range []bool{false, true} {
		for _, empty := range []bool{false, true} {
			checkpoint := &SavedCheckpoint{Format: 1, MatchID: "original-match", Clock: 1234, SavedAt: 5678, Match: gameapi.Match{Schema: 1, Data: json.RawMessage("{\n \"state\": \"<&>\"\n}"), Actors: []int{0}, TimeoutActors: []int{0}, Attention: []int{0}, Eliminated: []int{1}, Log: []string{"original"}, Result: &gameapi.Result{Ranks: []int{1, 2}, Winners: []int{0}, Scores: []int{4, 0}, Details: json.RawMessage("{\n \"result\": \"<&>\"\n}")}}}
			if empty {
				checkpoint.Match.Attention = []int{}
			}
			room := &Room{ID: "original-room", Checkpoint: checkpoint}
			if active {
				room.Module = &gameapi.Match{Schema: 1, Data: json.RawMessage(`{"live":true}`)}
			}
			before, err := json.Marshal(room)
			if err != nil {
				t.Fatal(err)
			}
			next, err := cloneBotRoom(room)
			if err != nil {
				t.Fatal(err)
			}
			if next.Checkpoint == nil || next.Checkpoint == checkpoint {
				t.Fatal("manual checkpoint is missing or shared")
			}
			if !reflect.DeepEqual(next.Checkpoint, checkpoint) {
				t.Error("manual checkpoint was rewritten while copying the room")
			}
			if !bytes.Equal(next.Checkpoint.Match.Data, checkpoint.Match.Data) || !bytes.Equal(next.Checkpoint.Match.Result.Details, checkpoint.Match.Result.Details) {
				t.Error("manual checkpoint opaque bytes changed")
			}
			next.Checkpoint.Clock = 9999
			match := &next.Checkpoint.Match
			match.Data[0], match.Actors[0], match.TimeoutActors[0], match.Eliminated[0], match.Log[0] = '!', 1, 1, 0, "changed"
			if len(match.Attention) != 0 {
				match.Attention[0] = 1
			}
			match.Result.Ranks[0], match.Result.Winners[0], match.Result.Scores[0], match.Result.Details[0] = 2, 1, 0, '!'
			after, err := json.Marshal(room)
			if err != nil || !bytes.Equal(before, after) {
				t.Fatal("candidate checkpoint mutation changed the authoritative room", err)
			}
		}
	}
}

func BenchmarkRoomCloneRetainedCheckpoint(b *testing.B) {
	data := json.RawMessage(`{"native":"` + strings.Repeat("x", 1<<20) + `"}`)
	room := &Room{ID: "checkpoint-benchmark", Module: &gameapi.Match{Schema: 1, Data: json.RawMessage(`{"live":true}`)}, Checkpoint: &SavedCheckpoint{Format: 1, MatchID: "original", Match: gameapi.Match{Schema: 1, Data: data}}}
	b.ReportAllocs()
	b.SetBytes(int64(len(data)))
	b.ResetTimer()
	for b.Loop() {
		next, err := cloneBotRoom(room)
		if err != nil || len(next.Checkpoint.Match.Data) != len(data) {
			b.Fatal(err)
		}
	}
}

func TestCloneBotRoomDeepCopiesRealtimeModuleWithoutAliasing(t *testing.T) {
	room := &Room{
		ID:                 "rt-1",
		Name:               "room",
		Kind:               "studio:abc",
		Host:               "u1",
		Capacity:           2,
		Version:            14,
		SetupVersion:       3,
		Status:             "playing",
		MatchID:            "m-1",
		Updated:            100,
		LastActive:         100,
		LastActiveMS:       100500,
		ClockOffsetMS:      -20,
		LoadCompletedToken: "tok",
		Options:            json.RawMessage(`{"mode":"fast"}`),
		SaveVotes:          []string{"u1"},
		ResumeJoined:       []string{"u1", "u2"},
		Spectators:         []User{{ID: "s1", Name: "Spec"}},
		Chat:               []ChatMessage{{ID: "c1", Sender: User{ID: "u1", Name: "P1"}, Text: "hi", SentAt: 99, Nonce: "n1"}},
		Seats: []Seat{
			{User: User{ID: "u1", Name: "P1"}, Ready: true},
			{User: User{ID: "u2", Name: "P2"}, Bot: true, AutoPlay: true, Ready: true},
		},
		Game: &game.State{
			Kind:    "studio:abc",
			Turn:    2,
			Phase:   "module",
			Round:   1,
			Winners: []int{0},
			Log:     []string{"step-1"},
		},
		Module: &gameapi.Match{
			Schema:                3,
			Data:                  json.RawMessage(`{"frame":10}`),
			Actors:                []int{0, 1},
			TimeoutActors:         []int{0},
			Attention:             []int{},
			Eliminated:            []int{1},
			SystemDeadline:        1800000000050,
			PrivateSystemDeadline: true,
			Log:                   []string{"tick"},
		},
	}
	before, err := json.Marshal(room)
	if err != nil {
		t.Fatal(err)
	}
	cloned, err := cloneBotRoom(room)
	if err != nil {
		t.Fatal(err)
	}
	gotJSON, err := json.Marshal(cloned)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, gotJSON) {
		t.Fatalf("clone json mismatch:\n got=%s\nwant=%s", gotJSON, before)
	}
	if cloned.Game == room.Game || cloned.Module == room.Module {
		t.Fatal("cloned pointers alias original room")
	}
	cloned.Seats[0].Name = "MUT"
	cloned.SaveVotes[0] = "MUT"
	cloned.ResumeJoined[0] = "MUT"
	cloned.Options[0] = '!'
	cloned.Spectators[0].Name = "MUT"
	cloned.Chat[0].Text = "MUT"
	cloned.Game.Winners[0] = 9
	cloned.Game.Log[0] = "MUT"
	cloned.Module.Data[0] = '!'
	cloned.Module.Actors[0] = 9
	cloned.Module.TimeoutActors[0] = 9
	cloned.Module.Eliminated[0] = 9
	cloned.Module.Log[0] = "MUT"
	after, err := json.Marshal(room)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatalf("mutating cloned room mutated original: %v", err)
	}
	if cloned.Module.Attention == nil || len(cloned.Module.Attention) != 0 {
		t.Fatalf("empty non-nil Attention slice not preserved: %#v", cloned.Module.Attention)
	}
	if !canFastCloneBotRoom(room) {
		t.Fatal("plain realtime module room should use zero-JSON fast clone")
	}
}

func TestStreamEnvelopeFingerprintMatchesReferenceAndIgnoresVolatileFields(t *testing.T) {
	base := map[string]any{
		"serverInstance": "inst-1",
		"type":           "game",
		"roomId":         "room-1",
		"setupVersion":   2,
		"version":        10,
		"status":         "playing",
		"turnDeadline":   int64(0),
		"loading":        nil,
		"clockOffsetMs":  int64(-5),
		"serverNow":      int64(1800000000000),
		"game": map[string]any{
			"kind":           "studio:abc",
			"data":           nil,
			"actors":         []int{0, 1},
			"attention":      []int{0, 1},
			"eliminated":     []int(nil),
			"systemDeadline": int64(0),
			"finished":       false,
			"winners":        []int(nil),
			"log":            []string(nil),
			"phase":          "module",
			"turn":           0,
			"round":          1,
		},
	}
	fp1, err := streamEnvelopeFingerprint(base)
	if err != nil {
		t.Fatal(err)
	}
	base["version"] = 99
	base["serverNow"] = int64(1800000099999)
	fp2, err := streamEnvelopeFingerprint(base)
	if err != nil || fp1 != fp2 {
		t.Fatalf("volatile version/serverNow changed fingerprint: %v", err)
	}
	base["clockOffsetMs"] = int64(15)
	fp3, err := streamEnvelopeFingerprint(base)
	if err != nil || fp3 == fp1 {
		t.Fatalf("clockOffsetMs change did not alter fingerprint: %v", err)
	}
	base["clockOffsetMs"] = int64(-5)
	base["game"].(map[string]any)["paused"] = true
	fp4, err := streamEnvelopeFingerprint(base)
	if err != nil || fp4 == fp1 {
		t.Fatalf("paused change did not alter fingerprint: %v", err)
	}
}
