package studio

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestStudioProbeTurnLimits(t *testing.T) {
	for _, tc := range []struct {
		name      string
		realtime  bool
		finish    int
		wantMoves int
		wantError string
	}{
		{"turn-short", false, 767, 767, ""},
		{"turn-limit", false, 768, 768, ""},
		{"turn-over", false, 769, 768, "room.result"},
		{"live-short", true, 4095, 4095, ""},
		{"live-limit", true, 4096, 4096, ""},
		{"live-over", true, 4097, 4096, "room.result"},
		{"cancel", true, 1500, 768, "context canceled"},
		{"stalled", true, 1500, 769, "room.clock"},
		{"different", true, 1500, 768, "host.replay"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			source := "turnbased"
			if tc.realtime {
				source = "realtime"
			}
			m := gameapi.Module{Realtime: tc.realtime, MinPlayers: 2, MaxPlayers: 2}
			m.Configure = func(_ int, opts json.RawMessage) (json.RawMessage, error) { return opts, nil }
			m.Start = func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
				return gameapi.Match{Data: json.RawMessage("0"), Actors: []int{0, 1}, SystemDeadline: c.Now.UnixMilli() + 50}, nil
			}
			m.View = func(v gameapi.Match, _ int) (any, error) { return v.Data, nil }
			m.Reclaim = func(_ gameapi.Context, last gameapi.Match) (gameapi.Match, error) { return last, nil }
			m.BotAction = func(gameapi.Context, gameapi.Match) (json.RawMessage, error) {
				return json.RawMessage("1"), nil
			}
			calls := 0
			advance := func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
				calls++
				if c.Version != (calls+1)/2 || c.RequestedVersion != c.Version {
					t.Fatalf("missing replay at version %d, call %d", c.Version, calls)
				}
				if tc.realtime && (c.Actor != -1 || !c.Automated[0] || !c.Automated[1] || c.Now.UnixMilli()-last.SystemDeadline != 150) {
					t.Fatalf("wrong simulated clock or automation at step %d", c.Version)
				}
				last.Data = json.RawMessage(strconv.Itoa(c.Version))
				last.SystemDeadline = c.Now.UnixMilli() + 50
				if c.Version == 769 && tc.name == "stalled" {
					last.SystemDeadline = c.Now.UnixMilli()
				}
				if c.Version == 769 && tc.name == "different" && calls%2 == 0 {
					last.Data = json.RawMessage("0")
				}
				if c.Version == tc.finish {
					last.Actors = nil
					last.SystemDeadline = 0
					last.Result = &gameapi.Result{Ranks: []int{1, 2}, Winners: []int{0}}
				}
				return last, nil
			}
			m.OnTimer = advance
			m.Apply = func(c gameapi.Context, last gameapi.Match, action json.RawMessage) (gameapi.Match, error) {
				if string(action) != "1" {
					return last, errors.New("invalid action")
				}
				if tc.realtime {
					return last, nil
				}
				return advance(c, last)
			}
			rt := &Runtime{Module: m, Meta: Spec{Source: source, Players: []int{2}}}
			progress := 0
			got, err := ProbeProgress(ctx, rt, func(n, step int) {
				progress++
				if n != 2 || step != progress {
					t.Fatalf("unexpected probe progress %d/%d at %d", n, step, progress)
				}
				if tc.name == "cancel" && step == 769 {
					cancel()
				}
			})
			wantCalls := 2 * tc.wantMoves
			if tc.name == "different" {
				wantCalls += 2
			}
			if got.Moves != tc.wantMoves || calls != wantCalls || (err == nil) != (tc.wantError == "") || err != nil && !strings.HasPrefix(err.Error(), tc.wantError) {
				t.Fatalf("moves=%d calls=%d progress=%d error=%v, want moves=%d calls=%d error=%q", got.Moves, calls, progress, err, tc.wantMoves, wantCalls, tc.wantError)
			}
		})
	}
}
