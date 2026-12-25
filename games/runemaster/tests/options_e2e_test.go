package runemaster_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	runemaster "github.com/k0ngk0ng/wire-board/games/runemaster/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type runeOptionProjection struct {
	runemaster.View
	Difficulty    string `json:"difficulty"`
	InitialSpirit int    `json:"initialSpirit"`
	ContinueLimit int    `json:"continueLimit"`
	StormStart    int    `json:"stormStart"`
}

func runeOptionView(t *testing.T, module gameapi.Module, match gameapi.Match) runeOptionProjection {
	t.Helper()
	projection, err := module.View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	var value runeOptionProjection
	if err = json.Unmarshal(raw(projection), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func runeOptionReport(t *testing.T, data map[string]any) {
	t.Helper()
	t.Cleanup(func() {
		out := filepath.Join("..", "..", "..", ".local", "runemaster", "verification", "options", t.Name())
		if err := os.MkdirAll(out, 0755); err != nil {
			t.Error(err)
			return
		}
		data["passed"] = !t.Failed()
		data["test"] = t.Name()
		encoded, err := json.MarshalIndent(data, "", "  ")
		if err == nil {
			err = os.WriteFile(filepath.Join(out, "report.json"), encoded, 0600)
		}
		if err != nil {
			t.Error(err)
		}
	})
}

func runeOptionStart(t *testing.T, mode string, target int, seed int64) (gameapi.Module, gameapi.Match, gameapi.Context) {
	t.Helper()
	module := runemaster.Module()
	options, err := module.Configure(1, raw(map[string]any{"difficulty": mode, "target": target}))
	if err != nil {
		t.Fatal(err)
	}
	context := gameapi.Context{Actor: 0, Players: 1, Version: 1, RequestedVersion: 1, Now: time.Unix(seed, 0), Automated: []bool{false}}
	match, err := module.Start(context, options)
	if err != nil {
		t.Fatal(err)
	}
	if err = module.ValidateMatch(match, 1); err != nil {
		t.Fatal(err)
	}
	return module, match, context
}

func TestRuneMasterTargetOptionsValidateIntegerBoundaries(t *testing.T) {
	module := runemaster.Module()
	report := map[string]any{"scope": "public Configure and Start, integer boundaries and legacy defaults"}
	runeOptionReport(t, report)
	defaultOptions, err := module.Configure(1, nil)
	if err != nil {
		t.Fatal(err)
	}
	defaultMap := map[string]json.RawMessage{}
	if err = json.Unmarshal(defaultOptions, &defaultMap); err != nil || len(defaultMap) != 2 || string(defaultMap["difficulty"]) != `"normal"` || string(defaultMap["target"]) != `5000` {
		t.Fatal("new room defaults are not Normal and 5000", string(defaultOptions), err)
	}
	empty, err := module.Configure(1, raw(map[string]any{}))
	if err != nil || !bytes.Equal(empty, defaultOptions) {
		t.Fatal("nil and empty object options differ", err)
	}
	for _, input := range []struct {
		Options string
		Mode    string
		Target  int
	}{{`{"difficulty":"hard"}`, "hard", 5000}, {`{"target":700}`, "normal", 700}, {`{"difficulty":"easy","target":500}`, "easy", 500}} {
		configured, err := module.Configure(1, json.RawMessage(input.Options))
		if err != nil {
			t.Fatal(err)
		}
		var actual runemaster.Options
		if err = json.Unmarshal(configured, &actual); err != nil || actual.Difficulty != input.Mode || actual.Target != input.Target {
			t.Fatal("partial options changed explicit values", string(configured), err)
		}
	}
	for _, target := range []int{100, 101, 499, 500, 501, 999999, 1000000} {
		for _, mode := range []string{"easy", "normal", "hard"} {
			_, match, _ := runeOptionStart(t, mode, target, 1700010000+int64(target))
			value := runeOptionView(t, module, match)
			limit := 3
			if mode == "hard" {
				limit = 1
			}
			if value.Difficulty != mode || value.Target != target || value.InitialSpirit != 15 || value.Spirit != 15 || value.ContinueLimit != limit || value.Lives != limit || value.StormStart != 50 || value.Columns != 5 || value.Rows != 7 {
				t.Fatal("configured mode did not reach the actual initial game", mode, target, value)
			}
		}
	}
	for _, input := range []string{`null`, `[]`, `true`, `{} {}`, `{"target":99}`, `{"target":1000001}`, `{"target":-1}`, `{"target":0}`, `{"target":100.5}`, `{"target":"500"}`, `{"target":true}`, `{"target":null}`, `{"difficulty":null}`, `{"difficulty":""}`, `{"difficulty":"medium"}`, `{"difficulty":"EASY"}`, `{"difficulty":1}`, `{"difficulty":false}`, `{"target":500,"seed":1}`, `{"spirit":99}`} {
		if _, err = module.Configure(1, json.RawMessage(input)); err == nil {
			t.Fatalf("invalid room options accepted: %s", input)
		}
	}
	for _, players := range []int{0, 2, 32} {
		if _, err = module.Configure(players, defaultOptions); err == nil {
			t.Fatal("multi-seat difficulty configuration accepted", players)
		}
	}
	report["validTargets"] = []int{100, 101, 499, 500, 501, 999999, 1000000}
	report["defaultOptions"] = defaultMap
}

func TestRuneMasterDifficultyNaturalGamesReplayAndStayUnrated(t *testing.T) {
	for index, mode := range []string{"easy", "normal", "hard"} {
		t.Run(mode, func(t *testing.T) {
			module, match, context := runeOptionStart(t, mode, 700, 1700011000+int64(index))
			initial := match
			report := map[string]any{"scope": "natural public module game with production computer policy and deterministic replay", "options": map[string]any{"difficulty": mode, "target": 700}, "context": context, "initial": initial}
			runeOptionReport(t, report)
			trace := []map[string]any{}
			for step := 0; step < 500 && match.Result == nil; step++ {
				request, err := module.BotAction(context, match)
				if err != nil || len(request) == 0 {
					t.Fatal("computer could not progress configured game", err)
				}
				match, err = module.Apply(context, match, request)
				if err != nil {
					t.Fatal(err)
				}
				if err = module.ValidateMatch(match, 1); err != nil {
					t.Fatal(err)
				}
				value := runeOptionView(t, module, match)
				if value.Difficulty != mode || value.Target != 700 || !match.Unrated {
					t.Fatal("configured rules changed in play", value)
				}
				digest := sha256.Sum256(raw(match))
				trace = append(trace, map[string]any{"action": request, "sha256": fmt.Sprintf("%x", digest)})
			}
			final := runeOptionView(t, module, match)
			if match.Result == nil || !match.Result.Unrated || !match.Result.Cooperative || (final.Phase != "won" && final.Phase != "lost") || final.Phase == "won" && final.Score < final.Target {
				t.Fatal("configured natural game lacked its valid terminal result", final)
			}
			beforeRestart := append([]byte(nil), match.Data...)
			terminalRestart := raw(map[string]any{"type": "restart", "session": final.Session, "revision": final.Revision})
			if _, err := module.Apply(context, match, terminalRestart); err == nil || !bytes.Equal(beforeRestart, match.Data) {
				t.Fatal("completed match accepted restart or changed its final state")
			}
			replay := initial
			for step, record := range trace {
				var err error
				replay, err = module.Apply(context, replay, record["action"].(json.RawMessage))
				if err != nil {
					t.Fatal("configured replay failed", step, err)
				}
				digest := sha256.Sum256(raw(replay))
				if fmt.Sprintf("%x", digest) != record["sha256"] {
					t.Fatal("configured replay diverged", step)
				}
			}
			report["trace"], report["final"] = trace, match
		})
	}
}

func TestRuneMasterConfiguredHintRetryRestartAndOldSave(t *testing.T) {
	for index, mode := range []string{"easy", "normal", "hard"} {
		t.Run(mode, func(t *testing.T) {
			module, match, context := runeOptionStart(t, mode, 12345, 1700012000+int64(index))
			report := map[string]any{"scope": "public module hint, serialized save recovery, natural exhaustion, continue and manual restart", "difficulty": mode}
			runeOptionReport(t, report)
			initial := runeOptionView(t, module, match)
			match = action(t, module, match, context, "hint", 0, 0)
			hinted := runeOptionView(t, module, match)
			if hinted.Spirit != initial.Spirit || hinted.Lives != initial.Lives || hinted.Target != 12345 || hinted.Difficulty != mode || len(hinted.Hint) != 2 {
				t.Fatal("hint altered configured resources", hinted)
			}
			var saved gameapi.Match
			if err := json.Unmarshal(raw(match), &saved); err != nil {
				t.Fatal(err)
			}
			resumed, err := module.ResumeSaved(context, saved)
			if err != nil {
				t.Fatal(err)
			}
			restored := runeOptionView(t, module, resumed)
			if restored.Difficulty != mode || restored.Target != hinted.Target || restored.Spirit != hinted.Spirit || restored.Lives != hinted.Lives || !reflect.DeepEqual(restored.Board, hinted.Board) {
				t.Fatal("serialized configured game did not restore", restored)
			}
			match = resumed
			a, b := -1, -1
			for first, stone := range restored.Board {
				for second := first + 1; second < len(restored.Board); second++ {
					dx, dy := second%5-first%5, second/5-first/5
					if dx >= -1 && dx <= 1 && dy >= -1 && dy <= 1 && restored.Board[second].Color == stone.Color {
						a, b = first, second
						break
					}
				}
				if a >= 0 {
					break
				}
			}
			if a < 0 {
				t.Fatal("fixed natural seed lacks a passive layout swap")
			}
			for move := 0; move < initial.InitialSpirit; move++ {
				match = action(t, module, match, context, "swap", a, b)
			}
			exhausted := runeOptionView(t, module, match)
			if exhausted.Phase != "retry" || exhausted.Spirit != 0 || exhausted.Score != 0 || exhausted.Lives != initial.Lives {
				t.Fatal("passive natural swaps did not reach expected continue", exhausted)
			}
			fresh, err := module.Apply(context, match, raw(map[string]any{"type": "restart", "session": exhausted.Session, "revision": exhausted.Revision}))
			if err != nil {
				t.Fatal("restart from continue screen failed", err)
			}
			freshView := runeOptionView(t, module, fresh)
			if freshView.Phase != "playing" || freshView.Session == exhausted.Session || freshView.Lives != initial.Lives || freshView.Target != 12345 || freshView.Difficulty != mode {
				t.Fatal("restart from continue did not restore configured attempt", freshView)
			}
			match = action(t, module, match, context, "retry", 0, 0)
			continued := runeOptionView(t, module, match)
			if continued.Lives != initial.Lives-1 || continued.Spirit != 15 || continued.Score != 0 || continued.Moves != 0 || continued.Target != 12345 || continued.Difficulty != mode {
				t.Fatal("continue did not preserve configured rules", continued)
			}
			old := raw(map[string]any{"type": "restart", "session": continued.Session, "revision": continued.Revision})
			before := state(t, match)
			for _, actor := range []int{-1, 1} {
				wrong := context
				wrong.Actor = actor
				if _, err = module.Apply(wrong, match, old); err == nil {
					t.Fatal("another seat accepted restart", actor)
				}
			}
			restarted, err := module.Apply(context, match, old)
			if err != nil {
				t.Fatal("manual restart failed", err)
			}
			next := runeOptionView(t, module, restarted)
			if next.Session == continued.Session || next.Difficulty != mode || next.Target != 12345 || next.Spirit != 15 || next.Score != 0 || next.Moves != 0 || next.Lives != initial.Lives || next.Event.ID != next.Revision || next.Event.Kind != "restart" || next.Phase != "playing" || reflect.DeepEqual(next.Board, continued.Board) || state(t, restarted).Seed == before.Seed {
				t.Fatal("restart did not create a fresh configured attempt", next)
			}
			if _, err = module.Apply(context, restarted, old); err == nil {
				t.Fatal("old restart was accepted twice")
			}
			for _, stone := range next.Board {
				if stone.Spirit || stone.Frozen || stone.SpiritLife != 0 {
					t.Fatal("restart retained old rune effects")
				}
			}
			report["initial"], report["continued"], report["restarted"] = initial, continued, next
		})
	}
	t.Run("legacy", func(t *testing.T) {
		module, match, context := start(t, 1700013000)
		var legacy map[string]json.RawMessage
		if err := json.Unmarshal(match.Data, &legacy); err != nil {
			t.Fatal(err)
		}
		delete(legacy, "difficulty")
		legacy["target"] = raw(500)
		match.Data = raw(legacy)
		before := view(t, module, match, 0)
		var err error
		match, err = module.ResumeSaved(context, match)
		if err != nil {
			t.Fatal("legacy saved game cannot resume", err)
		}
		after := runeOptionView(t, module, match)
		if after.Difficulty != "easy" || after.Target != 500 || after.Spirit != before.Spirit || after.Lives != 3 || !reflect.DeepEqual(after.Board, before.Board) {
			t.Fatal("legacy save compatibility changed game", after)
		}
		runeOptionReport(t, map[string]any{"before": before, "after": after, "scope": "schema 1 state without difficulty remains readable"})
	})
}
