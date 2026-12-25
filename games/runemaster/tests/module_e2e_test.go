package runemaster_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	runemaster "github.com/k0ngk0ng/wire-board/games/runemaster/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func raw(value any) json.RawMessage {
	encoded, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	return encoded
}

func start(t *testing.T, seed int64) (gameapi.Module, gameapi.Match, gameapi.Context) {
	t.Helper()
	module := runemaster.Module()
	context := gameapi.Context{Actor: 0, Players: 1, Version: 1, RequestedVersion: 1, Now: time.Unix(seed, 0), Automated: []bool{false}}
	options, err := module.Configure(1, nil)
	if err != nil {
		t.Fatal(err)
	}
	match, err := module.Start(context, options)
	if err != nil {
		t.Fatal(err)
	}
	if err = module.ValidateMatch(match, 1); err != nil {
		t.Fatal(err)
	}
	return module, match, context
}

func state(t *testing.T, match gameapi.Match) runemaster.State {
	t.Helper()
	var value runemaster.State
	if err := json.Unmarshal(match.Data, &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func view(t *testing.T, module gameapi.Module, match gameapi.Match, seat int) runemaster.View {
	t.Helper()
	projection, err := module.View(match, seat)
	if err != nil {
		t.Fatal(err)
	}
	var value runemaster.View
	if err := json.Unmarshal(raw(projection), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func fixture(t *testing.T, match gameapi.Match, change func(*runemaster.State)) gameapi.Match {
	t.Helper()
	value := state(t, match)
	value.Score = 0
	value.Spirit = 40
	value.Target = 100000
	value.Board = make([]runemaster.Stone, 35)
	for index := range value.Board {
		value.Board[index] = runemaster.Stone{ID: index + 1, Color: (index/5*2 + index%5) % 5}
	}
	value.NextID = 36
	change(&value)
	match.Data = raw(value)
	return match
}

func action(t *testing.T, module gameapi.Module, match gameapi.Match, context gameapi.Context, kind string, a, b int) gameapi.Match {
	t.Helper()
	value := view(t, module, match, 0)
	next, err := module.Apply(context, match, raw(map[string]any{"type": kind, "session": value.Session, "revision": value.Revision, "a": a, "b": b}))
	if err != nil {
		t.Fatal(err)
	}
	if err = module.ValidateMatch(next, 1); err != nil {
		t.Fatal(err)
	}
	return next
}

func TestRuneMasterSingleTargetContract(t *testing.T) {
	module, match, context := start(t, 1700000000)
	if err := module.Validate(); err != nil {
		t.Fatal(err)
	}
	if module.ID != "runemaster" || module.MinPlayers != 1 || module.MaxPlayers != 1 || module.Realtime || module.BotAction == nil || module.Reclaim == nil || !module.SupportsSave || module.ResumeSaved == nil {
		t.Fatal("incomplete single-player module")
	}
	for _, players := range []int{0, 2, 32} {
		if _, err := module.Configure(players, nil); err == nil {
			t.Fatalf("accepted %d players", players)
		}
	}
	for _, options := range []string{`null`, `{"seed":1}`, `{"spirit":999}`, `{"target":-1}`, `{"target":1}`, `{} {}`} {
		if _, err := module.Configure(1, json.RawMessage(options)); err == nil {
			t.Fatalf("accepted invalid options %s", options)
		}
	}
	value := view(t, module, match, 0)
	if value.Columns != 5 || value.Rows != 7 || len(value.Board) != 35 || value.Score != 0 || value.Target != 5000 || value.Difficulty != "normal" || value.Spirit != 15 || value.Lives != 3 || value.Phase != "playing" || value.Session == "" || !match.Unrated {
		t.Fatal("incorrect initial single-target state")
	}
	for _, stone := range value.Board {
		if stone.Color < 0 || stone.Color > 4 || stone.ID < 1 {
			t.Fatal("invalid initial stone")
		}
	}
	projection, err := module.View(match, -1)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"seed"`, `"nextId"`, `"random"`} {
		if bytes.Contains(raw(projection), []byte(field)) {
			t.Fatalf("private field exposed %s", field)
		}
	}
	initialSeed := uint64(context.Now.UnixNano()) ^ 0x9e3779b97f4a7c15
	if bytes.Contains(raw(projection), []byte(fmt.Sprintf("%x", initialSeed))) {
		t.Fatal("session identifier exposes the initial random seed")
	}
}

func TestRuneMasterEightWaySetupSwaps(t *testing.T) {
	module, base, context := start(t, 1700000000)
	for _, neighbor := range []int{6, 7, 8, 11, 13, 16, 17, 18} {
		match := fixture(t, base, func(value *runemaster.State) {})
		before := state(t, match)
		next := action(t, module, match, context, "swap", 12, neighbor)
		after := view(t, module, next, 0)
		if len(after.Event.Frames) != 0 || after.Board[neighbor].ID != before.Board[12].ID || after.Board[12].ID != before.Board[neighbor].ID || after.Spirit != before.Spirit-1 || after.Moves != before.Moves+1 {
			t.Fatalf("eight-way setup swap %d changed rules", neighbor)
		}
		if !bytes.Equal(match.Data, raw(before)) {
			t.Fatal("input match mutated")
		}
	}
}

func TestRuneMasterInitialAndFirstMoveEventsAreContinuous(t *testing.T) {
	module, match, context := start(t, 1700000600)
	initial := view(t, module, match, 0)
	if initial.Event.ID != initial.Revision {
		t.Fatalf("initial event %d is inconsistent with revision %d", initial.Event.ID, initial.Revision)
	}
	previous := initial.Event.ID
	assertContinuous := func(current gameapi.Match) {
		t.Helper()
		value := view(t, module, current, 0)
		if value.Event.ID != previous+1 || value.Event.ID != value.Revision {
			t.Fatalf("event cursor would infer a gap: previous %d, event %d, revision %d", previous, value.Event.ID, value.Revision)
		}
		previous = value.Event.ID
	}
	match = fixture(t, match, func(value *runemaster.State) {
		value.Board[0].Color = 0
		value.Board[1].Color = 0
		value.Board[2].Color = 0
		value.Board[3].Color = 1
		value.Board[8].Color = 0
	})
	match = action(t, module, match, context, "swap", 3, 8)
	assertContinuous(match)
	if len(view(t, module, match, 0).Event.Frames) == 0 {
		t.Fatal("first-move fixture did not produce a visible match")
	}
	match = action(t, module, match, context, "hint", 0, 0)
	assertContinuous(match)
	var err error
	match, err = module.ResumeSaved(context, match)
	if err != nil {
		t.Fatal(err)
	}
	assertContinuous(match)
	match = fixture(t, match, func(value *runemaster.State) { value.Spirit = 1 })
	match = action(t, module, match, context, "swap", 12, 13)
	assertContinuous(match)
	match = action(t, module, match, context, "retry", 0, 0)
	assertContinuous(match)
}

func TestRuneMasterFourDirectionsAndLongLine(t *testing.T) {
	module, base, context := start(t, 1700000000)
	scenarios := []struct {
		name string
		line []int
		a    int
		b    int
	}{
		{"horizontal", []int{0, 1, 2, 3}, 3, 8},
		{"vertical", []int{0, 5, 10, 15}, 15, 16},
		{"descending", []int{0, 6, 12, 18}, 18, 17},
		{"ascending", []int{4, 8, 12, 16}, 16, 17},
		{"five", []int{0, 1, 2, 3, 4}, 4, 9},
	}
	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			match := fixture(t, base, func(value *runemaster.State) {
				for _, index := range scenario.line {
					value.Board[index].Color = 0
				}
				value.Board[scenario.a].Color = 1
				value.Board[scenario.b].Color = 0
			})
			next := action(t, module, match, context, "swap", scenario.a, scenario.b)
			value := view(t, module, next, 0)
			if len(value.Event.Frames) == 0 || value.Score <= 0 {
				t.Fatal("four-or-more match did not settle")
			}
			frame := value.Event.Frames[0]
			for _, index := range scenario.line {
				if !slices.Contains(frame.Matched, index) {
					t.Fatalf("missing matched index %d", index)
				}
			}
			if scenario.name == "five" && frame.Groups != 1 {
				t.Fatal("long line split into multiple matches")
			}
			for _, stone := range value.Board {
				if stone.ID < 1 || stone.Color < 0 || stone.Color > 4 {
					t.Fatal("unfilled cell after gravity")
				}
			}
		})
	}
}

func TestRuneMasterTupleIntersectionAndLastSpirit(t *testing.T) {
	module, base, context := start(t, 1700000001)
	match := fixture(t, base, func(value *runemaster.State) {
		for _, index := range []int{10, 11, 13, 2, 7, 17, 18} {
			value.Board[index].Color = 0
		}
		value.Board[12].Color = 1
		value.Board[22].Color = 1
		value.Board[2].Spirit = true
		value.Board[7].Spirit = true
		value.Spirit = 1
	})
	next := action(t, module, match, context, "swap", 12, 18)
	value := view(t, module, next, 0)
	if len(value.Event.Frames) == 0 || value.Event.Frames[0].Groups != 2 || len(value.Event.Frames[0].Matched) != 7 || value.Event.Frames[0].SpiritDelta != 4 || value.Spirit < 1 || value.Phase == "lost" {
		t.Fatalf("tuple intersection or last-spirit recovery failed %#v", value.Event)
	}
	match = fixture(t, base, func(value *runemaster.State) {
		value.Board[0].Color = 0
		value.Board[1].Color = 0
		value.Board[2].Color = 0
		value.Board[3].Color = 1
		value.Board[8].Color = 0
		value.Spirit = 1
		value.Target = 1
	})
	next = action(t, module, match, context, "swap", 3, 8)
	value = view(t, module, next, 0)
	if value.Phase != "won" || next.Result == nil || !slices.Equal(next.Result.Winners, []int{0}) || !next.Result.Unrated {
		t.Fatal("last spirit victory lost before match settled")
	}
	match = fixture(t, base, func(value *runemaster.State) { value.Spirit = 1; value.Lives = 0 })
	next = action(t, module, match, context, "swap", 12, 13)
	if view(t, module, next, 0).Phase != "lost" || next.Result == nil || len(next.Result.Winners) != 0 || !next.Result.Cooperative || !next.Result.Unrated {
		t.Fatal("single player failure recorded incorrectly")
	}
}

func TestRuneMasterLivesRetrySaveAndFinalFailure(t *testing.T) {
	module, base, context := start(t, 1700000500)
	match := fixture(t, base, func(value *runemaster.State) {
		value.Spirit = 1
		value.Score = 42
		value.Moves = 20
		value.Board[34].Frozen = true
	})
	match = action(t, module, match, context, "swap", 12, 13)
	before := state(t, match)
	if before.Phase != "retry" || before.Lives != 3 || match.Result != nil {
		t.Fatal("spirit exhaustion did not retain the remaining continue chances")
	}
	saved, err := module.ResumeSaved(context, match)
	if err != nil {
		t.Fatal(err)
	}
	resumed := state(t, saved)
	if resumed.Phase != "retry" || resumed.Lives != before.Lives || resumed.Spirit != before.Spirit || resumed.Score != before.Score || !reflect.DeepEqual(resumed.Board, before.Board) {
		t.Fatal("retry-stage save changed the pending attempt")
	}
	request, err := module.BotAction(context, saved)
	if err != nil {
		t.Fatal(err)
	}
	var botRequest map[string]json.RawMessage
	if err = json.Unmarshal(request, &botRequest); err != nil || string(botRequest["type"]) != `"retry"` {
		t.Fatal("bot cannot enter a legal continue")
	}
	next, err := module.Apply(context, saved, request)
	if err != nil {
		t.Fatal(err)
	}
	after := state(t, next)
	if after.Phase != "playing" || after.Lives != 2 || after.Score != 0 || after.Moves != 0 || after.Spirit != 15 || after.StormOffset != 0 || after.StormCount != 1 || after.Target != before.Target || after.Session != before.Session || after.Revision <= resumed.Revision || after.Seed == before.Seed {
		t.Fatal("retry did not create a new attempt within the same target")
	}
	for _, stone := range after.Board {
		if stone.Frozen || stone.Spirit || stone.SpiritLife != 0 {
			t.Fatal("retry retained old stone effects")
		}
	}
	if _, err = module.Apply(context, next, request); err == nil {
		t.Fatal("old retry request was accepted twice")
	}
	playingRetry := raw(map[string]any{"type": "retry", "session": after.Session, "revision": after.Revision})
	if _, err = module.Apply(context, next, playingRetry); err == nil {
		t.Fatal("playing attempt could regenerate resources")
	}
	for remaining := 2; remaining >= 0; remaining-- {
		next = fixture(t, next, func(value *runemaster.State) { value.Spirit = 1 })
		next = action(t, module, next, context, "swap", 12, 13)
		current := view(t, module, next, 0)
		if remaining == 0 {
			if current.Phase != "lost" || next.Result == nil || len(next.Result.Winners) != 0 {
				t.Fatal("exhausted continues did not produce final failure")
			}
			continue
		}
		if current.Phase != "retry" || current.Lives != remaining || next.Result != nil {
			t.Fatal("continue opportunity disappeared before selection")
		}
		next = action(t, module, next, context, "retry", 0, 0)
		if view(t, module, next, 0).Lives != remaining-1 {
			t.Fatal("retry did not spend exactly one opportunity")
		}
	}
	match = fixture(t, base, func(value *runemaster.State) { value.Spirit = 1 })
	match = action(t, module, match, context, "swap", 12, 13)
	match = action(t, module, match, context, "giveup", 0, 0)
	if view(t, module, match, 0).Phase != "lost" || match.Result == nil || !match.Result.Unrated {
		t.Fatal("explicit giveup did not settle a failed challenge")
	}
}

func TestRuneMasterOriginalScoring(t *testing.T) {
	module, base, context := start(t, 1700000100)
	scenarios := []struct {
		name  string
		lines [][]int
		a     int
		b     int
		score int
	}{
		{"four", [][]int{{0, 5, 10, 15}}, 10, 11, 100},
		{"five", [][]int{{0, 5, 10, 15, 20}}, 10, 11, 200},
		{"six", [][]int{{0, 5, 10, 15, 20, 25}}, 15, 16, 400},
		{"seven", [][]int{{0, 5, 10, 15, 20, 25, 30}}, 15, 16, 800},
		{"double-seven", [][]int{{15, 16, 17, 18}, {7, 12, 17, 22}}, 17, 21, 400},
		{"triple-ten", [][]int{{15, 16, 17, 18}, {7, 12, 17, 22}, {5, 11, 17, 23}}, 17, 21, 1600},
		{"disjoint-eight", [][]int{{0, 1, 2, 3}, {5, 6, 7, 8}}, 2, 7, 200},
		{"disjoint-nine", [][]int{{0, 1, 2, 3, 4}, {5, 6, 7, 8}}, 2, 7, 300},
		{"disjoint-ten", [][]int{{0, 1, 2, 3, 4}, {5, 6, 7, 8, 9}}, 2, 7, 400},
	}
	for _, scenario := range scenarios {
		t.Run(scenario.name, func(t *testing.T) {
			match := fixture(t, base, func(value *runemaster.State) {
				for index := range value.Board {
					value.Board[index].Color = (index/5*2+index%5)%4 + 1
				}
				for group, line := range scenario.lines {
					color := 0
					if scenario.name[0] == 'd' && scenario.name[1] == 'i' {
						color = group
					}
					for _, index := range line {
						value.Board[index].Color = color
					}
				}
				value.Board[scenario.a].Color = 4
				value.Board[scenario.b].Color = 0
				if scenario.name[0] == 'd' && scenario.name[1] == 'i' {
					value.Board[scenario.a].Color = 1
				}
			})
			next := action(t, module, match, context, "swap", scenario.a, scenario.b)
			frames := view(t, module, next, 0).Event.Frames
			if len(frames) == 0 || frames[0].ScoreDelta != scenario.score {
				t.Fatalf("original score differs: %v, expected %d", frames, scenario.score)
			}
			if scenario.name[0] == 'd' && scenario.name[1] == 'i' && frames[0].Groups != 1 {
				t.Fatal("different colors were combined into one tuple")
			}
		})
	}
}

func TestRuneMasterRejectedActionsAreAtomic(t *testing.T) {
	module, match, context := start(t, 1700000002)
	value := view(t, module, match, 0)
	good := map[string]any{"type": "swap", "session": value.Session, "revision": value.Revision, "a": 0, "b": 1}
	invalid := []map[string]any{
		{"a": -1}, {"a": 35}, {"b": 0}, {"b": 2}, {"b": 34}, {"a": 4, "b": 5}, {"revision": -1}, {"session": "old"}, {"type": "score"}, {"score": 100000}, {"spirit": 50}, {"board": []int{1}},
	}
	for _, patch := range invalid {
		request := map[string]any{}
		for key, item := range good {
			request[key] = item
		}
		for key, item := range patch {
			request[key] = item
		}
		before := append([]byte(nil), match.Data...)
		if _, err := module.Apply(context, match, raw(request)); err == nil {
			t.Fatalf("accepted invalid request %v", patch)
		}
		if !bytes.Equal(before, match.Data) {
			t.Fatal("invalid action mutated input")
		}
	}
	for _, seat := range []int{-1, 1} {
		wrong := context
		wrong.Actor = seat
		if _, err := module.Apply(wrong, match, raw(good)); err == nil {
			t.Fatal("non-player acted")
		}
	}
	for _, malformed := range []string{`null`, `{}`, string(raw(good)) + `{}`, `{"type":"swap","session":"x","revision":1,"a":0.5,"b":1}`} {
		if _, err := module.Apply(context, match, json.RawMessage(malformed)); err == nil {
			t.Fatalf("accepted malformed %s", malformed)
		}
	}
	next, err := module.Apply(context, match, raw(good))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = module.Apply(context, next, raw(good)); err == nil {
		t.Fatal("replayed action accepted")
	}
}

func TestRuneMasterSpiritAppearsAfterWholeComboAndExpires(t *testing.T) {
	foundCascade := false
	for game := 0; game < 100 && !foundCascade; game++ {
		module, match, context := start(t, 1700000200+int64(game))
		request, err := module.BotAction(context, match)
		if err != nil {
			t.Fatal(err)
		}
		match, err = module.Apply(context, match, request)
		if err != nil {
			t.Fatal(err)
		}
		value := view(t, module, match, 0)
		if len(value.Event.Frames) < 2 {
			continue
		}
		foundCascade = true
		for _, frame := range value.Event.Frames {
			for _, stone := range frame.Board {
				if stone.Spirit {
					t.Fatal("new spirit appeared before the whole combo completed")
				}
			}
		}
		for _, stone := range value.Board {
			if stone.Spirit && stone.SpiritLife != 5 {
				t.Fatal("new spirit did not receive five moves of life")
			}
		}
	}
	if !foundCascade {
		t.Fatal("did not reach a natural first-move cascade")
	}
	module, base, context := start(t, 1700000300)
	match := fixture(t, base, func(value *runemaster.State) {
		value.Board[34].Spirit = true
		value.Board[34].SpiritLife = 5
	})
	for remaining := 4; remaining >= 0; remaining-- {
		match = action(t, module, match, context, "swap", 12, 13)
		value := view(t, module, match, 0)
		if value.Board[34].SpiritLife != remaining || value.Board[34].Spirit != (remaining > 0) {
			t.Fatalf("spirit lifetime did not expire at move %d", 5-remaining)
		}
	}
}

func TestRuneMasterIceStormBoundariesAndFrozenMatches(t *testing.T) {
	module, base, context := start(t, 1700000400)
	scenarios := []struct {
		moves  int
		offset int
		count  int
		frozen int
		next   int
	}{
		{49, 0, 1, 0, 1},
		{50, 0, 1, 1, 1},
		{54, 5, 1, 0, 1},
		{55, 5, 1, 1, 1},
		{95, 45, 1, 2, 2},
		{100, 50, 2, 2, 2},
	}
	for _, scenario := range scenarios {
		t.Run(fmt.Sprintf("move-%d", scenario.moves+1), func(t *testing.T) {
			match := fixture(t, base, func(value *runemaster.State) {
				value.Moves = scenario.moves
				value.StormOffset = scenario.offset
				value.StormCount = scenario.count
				for index := range value.Board {
					value.Board[index].Spirit = true
					value.Board[index].SpiritLife = 5
				}
			})
			next := action(t, module, match, context, "swap", 12, 13)
			value := view(t, module, next, 0)
			if len(value.Event.Frozen) != scenario.frozen || state(t, next).StormCount != scenario.next {
				t.Fatalf("ice storm boundary differs on move %d", scenario.moves+1)
			}
			for _, index := range value.Event.Frozen {
				stone := value.Board[index]
				if !stone.Frozen || stone.Spirit || stone.SpiritLife != 0 {
					t.Fatal("freezing failed to remove the existing spirit")
				}
				request := raw(map[string]any{"type": "swap", "session": value.Session, "revision": value.Revision, "a": index, "b": (index + 1) % 35})
				if _, err := module.Apply(context, next, request); err == nil {
					t.Fatal("frozen stone could be swapped")
				}
			}
		})
	}
	match := fixture(t, base, func(value *runemaster.State) {
		value.Board[0].Color = 0
		value.Board[1].Color = 0
		value.Board[2].Color = 0
		value.Board[3].Color = 1
		value.Board[8].Color = 0
		value.Board[0].Frozen = true
	})
	next := action(t, module, match, context, "swap", 3, 8)
	value := view(t, module, next, 0)
	if len(value.Event.Frames) == 0 || !slices.Contains(value.Event.Frames[0].Matched, 0) {
		t.Fatal("frozen stone did not participate in matching")
	}
	for _, stone := range value.Board {
		if stone.ID == 1 {
			t.Fatal("matched frozen stone was retained below gravity")
		}
	}
}

func TestRuneMasterResumeAndTakeoverPreserveProgress(t *testing.T) {
	module, match, context := start(t, 1700000003)
	match = action(t, module, match, context, "swap", 0, 1)
	before := state(t, match)
	context.Now = context.Now.Add(48 * time.Hour)
	resumed, err := module.ResumeSaved(context, match)
	if err != nil {
		t.Fatal(err)
	}
	after := state(t, resumed)
	if !reflect.DeepEqual(before.Board, after.Board) || before.Score != after.Score || before.Spirit != after.Spirit || before.Seed != after.Seed || before.Tools != after.Tools || before.Moves != after.Moves || after.Revision <= before.Revision {
		t.Fatal("resume reset authoritative progress")
	}
	reclaimed, err := module.Reclaim(context, resumed)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(reclaimed.Data, resumed.Data) {
		t.Fatal("takeover changed rule state")
	}
	old := raw(map[string]any{"type": "swap", "session": before.Session, "revision": before.Revision, "a": 0, "b": 1})
	if _, err = module.Apply(context, resumed, old); err == nil {
		t.Fatal("saved input crossed resume boundary")
	}
}

func TestRuneMasterBotCompleteGamesAndReplay(t *testing.T) {
	root, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		_, moduleError := os.Stat(filepath.Join(root, "go.mod"))
		_, gameError := os.Stat(filepath.Join(root, "games", "runemaster", "tests", "module_e2e_test.go"))
		if moduleError == nil && gameError == nil {
			break
		}
		parent := filepath.Dir(root)
		if parent == root {
			t.Fatal("cannot locate repository for test artifacts")
		}
		root = parent
	}
	output := filepath.Join(root, ".local", "runemaster", "verification", "module")
	if err := os.MkdirAll(output, 0755); err != nil {
		t.Fatal(err)
	}
	file, err := os.Create(filepath.Join(output, "replay.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	encoder := json.NewEncoder(file)
	won := 0
	maxCombo := 0
	for game := 0; game < 30; game++ {
		module, match, context := start(t, 1700000000+int64(game))
		initial := match
		trace := []json.RawMessage{}
		for step := 0; step < 500 && match.Result == nil; step++ {
			request, err := module.BotAction(context, match)
			if err != nil || len(request) == 0 {
				t.Fatalf("bot idle in live game %d: %v", game, err)
			}
			trace = append(trace, request)
			match, err = module.Apply(context, match, request)
			if err != nil {
				t.Fatal(err)
			}
			if err = module.ValidateMatch(match, 1); err != nil {
				t.Fatal(err)
			}
			current := view(t, module, match, 0)
			for _, frame := range current.Event.Frames {
				maxCombo = max(maxCombo, frame.Combo)
			}
		}
		if match.Result == nil {
			t.Fatalf("bot did not finish game %d", game)
		}
		if len(match.Result.Winners) == 1 {
			won++
		}
		replayed := initial
		for _, request := range trace {
			replayed, err = module.Apply(context, replayed, request)
			if err != nil {
				t.Fatal(err)
			}
		}
		if !bytes.Equal(match.Data, replayed.Data) || !reflect.DeepEqual(match.Result, replayed.Result) {
			t.Fatal("deterministic replay diverged")
		}
		if err = encoder.Encode(map[string]any{"game": game, "initial": initial, "actions": trace, "final": match}); err != nil {
			t.Fatal(err)
		}
	}
	if won < 25 || maxCombo < 2 {
		t.Fatalf("bot completion and cascade coverage insufficient: won %d/30 max combo %d", won, maxCombo)
	}
	report := raw(map[string]any{"passed": true, "games": 30, "won": won, "maxCombo": maxCombo, "replay": "replay.jsonl"})
	if err = os.WriteFile(filepath.Join(output, "result.json"), report, 0644); err != nil {
		t.Fatal(err)
	}
	t.Log(fmt.Sprintf("finished %d/30 games with max combo %d", won, maxCombo))
}
