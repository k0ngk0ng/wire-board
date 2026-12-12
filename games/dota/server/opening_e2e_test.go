package dota

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const tavernUnlockFrame = 300
const openingTick = 50 * time.Millisecond

func advanceOpening(t *testing.T, m gameapi.Module, ctx *gameapi.Context, match gameapi.Match, target int) gameapi.Match {
	t.Helper()
	anchor := deadlineAnchor(t, match)
	frame := deadlineRead(t, m, match).Frame
	if target < frame {
		t.Fatal("opening timer cannot run backwards", frame, target)
	}
	for frame < target {
		next := min(frame+120, target)
		tick := *ctx
		tick.Actor = -1
		tick.Now = time.UnixMilli(anchor).Add(time.Duration(next) * openingTick)
		current, err := m.OnTimer(tick, match)
		if err != nil {
			t.Fatal(err)
		}
		frame = deadlineRead(t, m, current).Frame
		if frame != next || deadlineAnchor(t, current) != anchor || current.SystemDeadline != tick.Now.UnixMilli()+50 {
			t.Fatal("opening timer skipped frames or shifted the match clock", frame, next)
		}
		match = current
		ctx.Now = tick.Now
	}
	return match
}

type openingHero struct {
	Actor int    `json:"actor"`
	Team  int    `json:"team"`
	Kind  string `json:"kind"`
	Key   string `json:"key"`
	Gold  int    `json:"gold"`
	X     int    `json:"x"`
	Y     int    `json:"y"`
}

type openingSnapshot struct {
	Frame     int    `json:"frame"`
	Phase     string `json:"phase"`
	Wave      int    `json:"wave"`
	Sequences []int  `json:"sequences"`
	Draft     struct {
		Opening struct {
			WaveAt int `json:"waveAt"`
		} `json:"opening"`
		Slots [][]int `json:"slots"`
	} `json:"draft"`
	Units []openingHero `json:"units"`
}

func openingState(t *testing.T, m gameapi.Module, match gameapi.Match, waveAt int) (openingSnapshot, map[int]openingHero) {
	t.Helper()
	view, err := m.SyncSnapshot(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	var state openingSnapshot
	if err = json.Unmarshal(view.(map[string]any)["state"].(json.RawMessage), &state); err != nil {
		t.Fatal(err)
	}
	if state.Draft.Opening.WaveAt != waveAt || state.Wave != 0 {
		t.Fatalf("opening frame %d wave=%d deadline=%d want %d", state.Frame, state.Wave, state.Draft.Opening.WaveAt, waveAt)
	}
	heroes := map[int]openingHero{}
	for _, unit := range state.Units {
		if unit.Kind == "creep" {
			t.Fatal("lane creep appeared before the opening wave", unit)
		}
		if unit.Kind != "hero" {
			continue
		}
		if _, found := heroes[unit.Actor]; found {
			t.Fatal("duplicate hero for seat", unit.Actor)
		}
		heroes[unit.Actor] = unit
	}
	return state, heroes
}

func openingAction(t *testing.T, m gameapi.Module, ctx gameapi.Context, match gameapi.Match, actor int, operation input, accept bool) gameapi.Match {
	t.Helper()
	before := deadlineRead(t, m, match)
	operation.Type = "operation"
	operation.Epoch = before.Epoch
	operation.Sequence = before.State.Sequences[actor] + 1
	payload, err := json.Marshal(operation)
	if err != nil {
		t.Fatal(err)
	}
	ctx.Actor = actor
	next, err := m.Apply(ctx, match, payload)
	if accept {
		if err != nil {
			t.Fatalf("%s rejected at %d for actor %d: %v", operation.Command, before.Frame, actor, err)
		}
		after := deadlineRead(t, m, next)
		if after.Revision != before.Revision+1 || after.State.Sequences[actor] != operation.Sequence || after.Frame != before.Frame {
			t.Fatal("accepted command changed the clock or lost its sequence", before.Frame, after.Frame)
		}
	} else if err == nil || !reflect.DeepEqual(next, match) || !reflect.DeepEqual(before, deadlineRead(t, m, match)) {
		t.Fatal("premature or forbidden hero pick was accepted or consumed a sequence", before.Frame, actor)
	}
	return next
}

func TestOpeningPublicRules(t *testing.T) {
	m := Module()
	now := time.UnixMilli(1800000000000)
	report := map[string]any{"identity": rulesIdentity, "stockStart": tavernUnlockFrame, "tickMs": 50}
	destination := filepath.Join("..", "..", "..", ".local", "dota", "validation", "opening-go")
	if err := os.MkdirAll(destination, 0755); err != nil {
		t.Fatal(err)
	}
	defer func() {
		report["passed"] = !t.Failed()
		deadlineWrite(t, destination, "engine.json", report)
	}()
	start := func(t *testing.T, selection string, teams []int) (gameapi.Context, gameapi.Match) {
		t.Helper()
		ctx := gameapi.Context{Now: now, Players: len(teams), Actor: 0, Automated: make([]bool, len(teams))}
		options, err := json.Marshal(map[string]any{"selection": selection, "playerTeams": teams, "preparationSeconds": 0})
		if err != nil {
			t.Fatal(err)
		}
		match, err := m.Start(ctx, options)
		if err != nil {
			t.Fatal(err)
		}
		return ctx, match
	}
	for _, mode := range []struct {
		selection string
		wave      int
	}{{"ap", 3020}, {"normal", 2120}} {
		t.Run(mode.selection+"-stock", func(t *testing.T) {
			ctx, match := start(t, mode.selection, []int{0, 1})
			choose := input{Command: "pick", Arg: 0}
			for _, frame := range []int{0, tavernUnlockFrame - 1, tavernUnlockFrame} {
				match = advanceOpening(t, m, &ctx, match, frame)
				state, heroes := openingState(t, m, match, mode.wave)
				if state.Phase != "picking" || len(heroes) != 0 || state.Sequences[0] != 0 {
					t.Fatal("unexpected initial selection", state.Frame, heroes)
				}
				bot := ctx
				bot.Automated = []bool{true, true}
				action, err := m.BotAction(bot, match)
				if err != nil {
					t.Fatal(err)
				}
				if frame < tavernUnlockFrame {
					if len(action) > 0 {
						t.Fatal("AI bypassed tavern stock", frame, string(action))
					}
					match = openingAction(t, m, ctx, match, 0, choose, false)
					continue
				}
				var order input
				if json.Unmarshal(action, &order) != nil || order.Command != "pick" || order.Sequence != 1 {
					t.Fatal("AI did not unlock on frame 300", string(action))
				}
				if _, err = m.Apply(bot, match, action); err != nil {
					t.Fatal("invalid first legal AI choice", err)
				}
			}
			match = openingAction(t, m, ctx, match, 0, choose, true)
			match = advanceOpening(t, m, &ctx, match, tavernUnlockFrame+2)
			state, heroes := openingState(t, m, match, mode.wave)
			first := heroes[0]
			if state.Phase != "picking" || len(heroes) != 1 || first.Key != "sven" {
				t.Fatal("first player absent during draft", state.Phase, heroes)
			}
			match = openingAction(t, m, ctx, match, 0, input{Command: "move", X: -6200, Y: -6400}, true)
			match = advanceOpening(t, m, &ctx, match, tavernUnlockFrame+14)
			state, heroes = openingState(t, m, match, mode.wave)
			if state.Phase != "picking" || len(heroes) != 1 || heroes[0].X == first.X && heroes[0].Y == first.Y {
				t.Fatal("selected hero could not move during the draft", first, heroes)
			}
			report[mode.selection] = map[string]any{"initial": first, "moved": heroes[0], "frame": state.Frame, "waveAt": mode.wave, "sequences": state.Sequences}
		})
	}
	for _, size := range []int{1, 5} {
		name := fmt.Sprintf("ap-%dv%d", size, size)
		t.Run(name, func(t *testing.T) {
			teams := make([]int, 2*size)
			for actor := range teams {
				teams[actor] = actor % 2
			}
			ctx, match := start(t, "ap", teams)
			match = advanceOpening(t, m, &ctx, match, tavernUnlockFrame)
			for actor := range teams {
				match = openingAction(t, m, ctx, match, actor, input{Command: "pick", Arg: actor}, true)
			}
			match = advanceOpening(t, m, &ctx, match, tavernUnlockFrame+2)
			state, heroes := openingState(t, m, match, 3020)
			if state.Phase != "playing" || len(heroes) != len(teams) {
				t.Fatal("full draft did not enter play", state.Phase, heroes)
			}
			gold := map[int]int{1: 4125, 5: 625}[size]
			for actor, team := range teams {
				hero, ok := heroes[actor]
				if !ok || hero.Team != team || hero.Gold != gold || state.Sequences[actor] != 1 {
					t.Fatalf("actor %d initial gold=%d want=%d, hero=%+v", actor, hero.Gold, gold, hero)
				}
			}
			report[name] = map[string]any{"frame": state.Frame, "heroes": heroes, "waveAt": state.Draft.Opening.WaveAt}
		})
	}
	t.Run("sd-immediate", func(t *testing.T) {
		ctx, match := start(t, "sd", []int{0, 1})
		initial, _ := openingState(t, m, match, 2420)
		if initial.Phase != "picking" || len(initial.Draft.Slots) != 2 {
			t.Fatal("missing SD pool")
		}
		for actor, choices := range initial.Draft.Slots {
			if len(choices) != 3 {
				t.Fatal("SD requires three initial choices", choices)
			}
			match = openingAction(t, m, ctx, match, actor, input{Command: "pick", Arg: choices[0]}, true)
		}
		match = advanceOpening(t, m, &ctx, match, 2)
		state, heroes := openingState(t, m, match, 2420)
		if state.Phase != "playing" || len(heroes) != 2 {
			t.Fatal("SD incorrectly waited for stock", heroes)
		}
		report["sd"] = map[string]any{"frame": state.Frame, "waveAt": state.Draft.Opening.WaveAt, "choices": initial.Draft.Slots}
	})
	t.Run("ar-ordered-restore", func(t *testing.T) {
		ctx, match := start(t, "ar", []int{1, 0})
		ctx.Automated = []bool{true, true}
		marks := []map[string]any{}
		var peer gameapi.Match
		for _, frame := range []int{0, 9, 10, 59, 60} {
			match = advanceOpening(t, m, &ctx, match, frame)
			state, heroes := openingState(t, m, match, 1820)
			if !reflect.DeepEqual(state.Sequences, []int{0, 0}) {
				t.Fatal("automatic selection consumed player commands", frame)
			}
			if frame < 60 {
				if state.Phase != "picking" {
					t.Fatal("AR ended the draft early", frame)
				}
				match = openingAction(t, m, ctx, match, 0, input{Command: "pick", Arg: 0}, false)
				if order, err := m.BotAction(ctx, match); err != nil || len(order) > 0 {
					t.Fatal("AI must wait for automatic assignment", frame, string(order), err)
				}
			}
			if frame < 10 && len(heroes) != 0 {
				t.Fatal("AR assigned an early hero", frame, heroes)
			}
			if frame >= 10 && frame < 60 && (len(heroes) != 1 || heroes[1].Key == "" || heroes[1].Team != 0) {
				t.Fatal("AR did not assign Sentinel first", frame, heroes)
			}
			if frame == 10 {
				var err error
				peer, err = m.Restore(ctx, deadlineJSON(t, match))
				if err != nil {
					t.Fatal(err)
				}
			}
			if frame > 10 {
				copyCtx := ctx
				peer = advanceOpening(t, m, &copyCtx, peer, frame)
				if deadlineChecksum(t, m, peer) != deadlineChecksum(t, m, match) {
					t.Fatal("AR restore lost assignment timing", frame)
				}
			}
			if frame == 60 && (state.Phase != "playing" || len(heroes) != 2 || heroes[0].Team != 1 || heroes[0].Key == heroes[1].Key) {
				t.Fatal("AR did not finish at Scourge's original slot", heroes)
			}
			marks = append(marks, map[string]any{"frame": frame, "phase": state.Phase, "heroes": heroes, "waveAt": state.Draft.Opening.WaveAt})
		}
		report["ar"] = marks
	})
}
