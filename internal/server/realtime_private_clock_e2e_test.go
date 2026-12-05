package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRealtimePrivateClockPreservesCommandCursorE2E(t *testing.T) {
	reports := []map[string]any{}
	for _, private := range []bool{false, true} {
		module := realtimeFixture(true, time.Hour, 0, "")
		module.SyncSnapshot = module.View
		originalStart := module.Start
		module.Start = func(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
			match, err := originalStart(ctx, raw)
			match.PrivateSystemDeadline = private
			return match, err
		}
		empty := 0
		module.StreamView = func(match gameapi.Match, seat int, cursor string) (gameapi.StreamViewResult, error) {
			var state realtimePosition
			if err := json.Unmarshal(match.Data, &state); err != nil {
				return gameapi.StreamViewResult{}, err
			}
			if cursor == "" {
				empty++
			} else if before, err := strconv.Atoi(cursor); err == nil && state.Frames-before < 3 {
				return gameapi.StreamViewResult{Unchanged: true}, nil
			}
			return gameapi.StreamViewResult{Data: map[string]any{"f": state.Frames, "a": seat}, Cursor: strconv.Itoa(state.Frames)}, nil
		}
		fixture := newRealtimeTable(t, module, false)
		initial := current(fixture.a)["game"].(map[string]any)
		deadline := int64(initial["systemDeadline"].(float64))
		if (deadline == 0) != private {
			t.Fatal("public timer contract changed", private, initial)
		}
		request := cursorRequest(t, fixture.a)
		_, cursor, ok := fixture.s.streamGameCursor(request, streamConnectionCursor{})
		if !ok {
			t.Fatal("initial command stream failed")
		}
		sent, unchanged := 1, 0
		for frame := 1; frame <= 240; frame++ {
			fixture.s.mu.Lock()
			due := fixture.s.rooms[fixture.id].Module.SystemDeadline
			err := fixture.s.runRealtimeModuleFrame(fixture.s.rooms[fixture.id], time.UnixMilli(due))
			fixture.s.mu.Unlock()
			if err != nil {
				t.Fatal(err)
			}
			packet, next, valid := fixture.s.streamGameCursor(request, cursor)
			if !valid {
				t.Fatal("stream failed", frame)
			}
			if _, same := packet.(streamGameUnchanged); same {
				unchanged++
			} else {
				sent++
			}
			cursor = next
		}
		if private && (empty != 1 || sent != 81 || unchanged != 160) {
			t.Fatalf("private simulation clock reset command history: empty=%d sent=%d unchanged=%d", empty, sent, unchanged)
		}
		reports = append(reports, map[string]any{"private": private, "frames": 240, "sent": sent, "unchanged": unchanged, "emptyCursorCalls": empty})
	}
	output := filepath.Join("..", "..", ".local", "redalert", "verification", "platform")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	body, _ := json.MarshalIndent(map[string]any{"passed": true, "cases": reports}, "", "  ")
	if err := os.WriteFile(filepath.Join(output, "private-clock.json"), append(body, '\n'), 0644); err != nil {
		t.Fatal(err)
	}
}
