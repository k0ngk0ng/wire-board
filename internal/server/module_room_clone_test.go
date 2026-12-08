package server

import (
	"bytes"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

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
