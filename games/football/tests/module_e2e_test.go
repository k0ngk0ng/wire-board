package football_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
	game "github.com/k0ngk0ng/wire-board/games/football/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func encodeJSON(t *testing.T, value any) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func stepToPlay(t *testing.T, state *engine.State) {
	t.Helper()
	engine.Advance(state, state.PhaseUntil)
	if state.Phase != "kickoff" {
		t.Fatalf("expected kickoff after countdown, got %s", state.Phase)
	}
	seq := state.Inputs[state.KickoffSide].ReceivedSeq + 1
	if err := engine.QueueInput(state, state.KickoffSide, engine.Input{Seq: seq, MoveX: 1000, MoveY: 0, Buttons: 0}); err != nil {
		t.Fatal(err)
	}
	engine.Advance(state, state.Frame+1)
	if state.Phase != "play" {
		t.Fatalf("expected play after kickoff input, got %s", state.Phase)
	}
	_ = engine.QueueInput(state, state.KickoffSide, engine.Input{Seq: seq + 1})
	engine.Advance(state, state.Frame+1)
}

func TestFootballConfigureValidation(t *testing.T) {
	module := game.Module()
	if err := module.Validate(); err != nil {
		t.Fatal(err)
	}
	if _, err := module.Configure(1, nil); err == nil {
		t.Fatal("expected error for 1 player")
	}
	if _, err := module.Configure(3, nil); err == nil {
		t.Fatal("expected error for 3 players")
	}
	validRaw, err := module.Configure(2, nil)
	if err != nil {
		t.Fatal(err)
	}
	var defaults engine.Options
	if err = json.Unmarshal(validRaw, &defaults); err != nil {
		t.Fatal(err)
	}
	if defaults.Format != "5v5" || defaults.MatchSeconds != 180 || defaults.Stadium != "day" || defaults.Difficulty != "normal" || defaults.Overtime != "draw" {
		t.Fatalf("unexpected defaults: %+v", defaults)
	}
	invalidCases := []map[string]any{
		{"format": "11v11"},
		{"matchSeconds": 999},
		{"stadium": "snow"},
		{"difficulty": "impossible"},
		{"overtime": "penalties"},
		{"unknownField": true},
	}
	for _, bad := range invalidCases {
		if _, err := module.Configure(2, encodeJSON(t, bad)); err == nil {
			t.Fatalf("expected invalid options error for %+v", bad)
		}
	}
}

func TestFootballDemoFeelMovementAndStamina(t *testing.T) {
	state, err := engine.New(engine.DefaultOptions(), 42)
	if err != nil {
		t.Fatal(err)
	}
	if state.Phase != "countdown" {
		t.Fatalf("expected countdown phase, got %s", state.Phase)
	}
	startX := state.Players[state.Controlled[0]].X
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 1, MoveX: 1000})
	engine.Advance(state, 10)
	if state.Players[state.Controlled[0]].X != startX {
		t.Fatal("player moved during countdown")
	}
	engine.Advance(state, state.PhaseUntil)
	if state.Phase != "kickoff" {
		t.Fatalf("expected kickoff, got %s", state.Phase)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 2, MoveX: 1000})
	wantNormal := []int{18, 36, 54, 72, 90, 105, 105}
	for i, want := range wantNormal {
		engine.Advance(state, state.Frame+1)
		got := state.Players[state.Controlled[0]].VX
		if got != want {
			t.Fatalf("normal step %d: vx=%d want %d", i, got, want)
		}
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 3, MoveX: 1000, Buttons: engine.BtnSprint})
	for range 6 {
		engine.Advance(state, state.Frame+1)
	}
	runner := state.Players[state.Controlled[0]]
	if runner.VX != 155 {
		t.Fatalf("sprint dribble vx=%d want 155", runner.VX)
	}
	if runner.Stamina >= 1000 {
		t.Fatalf("expected stamina drain during sprint, got %d", runner.Stamina)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 4, MoveX: 0, Buttons: 0})
	prevVX := runner.VX
	engine.Advance(state, state.Frame+1)
	if state.Players[state.Controlled[0]].VX != prevVX-18 {
		t.Fatalf("expected decel by 18 from %d, got %d", prevVX, state.Players[state.Controlled[0]].VX)
	}
	for range 20 {
		engine.Advance(state, state.Frame+1)
	}
	if state.Players[state.Controlled[0]].VX != 0 {
		t.Fatalf("expected stop, got vx=%d", state.Players[state.Controlled[0]].VX)
	}
	if state.Players[state.Controlled[0]].Stamina <= runner.Stamina || state.Players[state.Controlled[0]].Stamina > 1000 {
		t.Fatalf("stamina recovery out of range: before=%d after=%d", runner.Stamina, state.Players[state.Controlled[0]].Stamina)
	}
}

func TestFootballActionsPassThroughLoftShotCancelTackle(t *testing.T) {
	state, err := engine.New(engine.DefaultOptions(), 7)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, state)
	carrier := state.Controlled[0]
	state.Ball.Owner = carrier
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 10, MoveX: 1000, Buttons: engine.BtnShoot})
	for range 25 {
		engine.Advance(state, state.Frame+1)
	}
	if state.Players[carrier].Charge != 25 {
		t.Fatalf("expected charge 25, got %d", state.Players[carrier].Charge)
	}
	if state.Players[carrier].VX > 45 {
		t.Fatalf("expected charging speed <= 45, got %d", state.Players[carrier].VX)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 11, Cancel: true})
	engine.Advance(state, state.Frame+10)
	if state.Players[carrier].Charge != 0 || state.Ball.Owner != carrier {
		t.Fatalf("expected cancel to clear charge without shooting: charge=%d owner=%d", state.Players[carrier].Charge, state.Ball.Owner)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 12, MoveX: 1000, Buttons: engine.BtnShoot})
	for range 15 {
		engine.Advance(state, state.Frame+1)
	}
	if state.Players[carrier].Charge < 10 {
		t.Fatalf("expected shot charge before fake shot, got %d", state.Players[carrier].Charge)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 13, MoveX: 1000, Buttons: engine.BtnShoot | engine.BtnPass})
	engine.Advance(state, state.Frame+2)
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 14, MoveX: 1000, Buttons: 0})
	engine.Advance(state, state.Frame+6)
	if state.Players[carrier].Charge != 0 || state.Ball.Owner != carrier {
		t.Fatalf("expected PES fake shot (pass while charging shoot) to cancel shot and keep ball: charge=%d owner=%d", state.Players[carrier].Charge, state.Ball.Owner)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 15, MoveX: 1000, Buttons: engine.BtnShoot})
	for range 30 {
		engine.Advance(state, state.Frame+1)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 16, MoveX: 1000, Buttons: 0})
	engine.Advance(state, state.Frame+8)
	if state.Ball.Owner != -1 || state.Ball.VX <= 700 || state.Ball.Z <= engine.BallRadius {
		t.Fatalf("expected launched charged shot, ball=%+v", state.Ball)
	}

	loftState, err := engine.New(engine.DefaultOptions(), 9)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, loftState)
	_ = engine.QueueInput(loftState, 0, engine.Input{Seq: 20, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(loftState, loftState.Frame+1)
	_ = engine.QueueInput(loftState, 0, engine.Input{Seq: 21, MoveX: 1000, Buttons: 0})
	peakZ := 0
	bounced := false
	prevVZ := 0
	for range 80 {
		engine.Advance(loftState, loftState.Frame+1)
		if loftState.Ball.Z > peakZ {
			peakZ = loftState.Ball.Z
		}
		if prevVZ < -40 && loftState.Ball.VZ > 0 {
			bounced = true
		}
		prevVZ = loftState.Ball.VZ
	}
	if peakZ < 1500 || !bounced {
		t.Fatalf("expected loft peak >= 1500 and bounce, peakZ=%d bounced=%v", peakZ, bounced)
	}

	passState, err := engine.New(engine.DefaultOptions(), 11)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, passState)
	initialActor := passState.Controlled[0]
	_ = engine.QueueInput(passState, 0, engine.Input{Seq: 30, MoveX: 0, MoveY: -1000, Buttons: engine.BtnPass})
	engine.Advance(passState, passState.Frame+1)
	_ = engine.QueueInput(passState, 0, engine.Input{Seq: 31})
	engine.Advance(passState, passState.Frame+10)
	if passState.Ball.Owner == initialActor {
		t.Fatal("expected ball released on pass")
	}
	if passState.Controlled[0] == initialActor {
		t.Fatal("expected control to switch toward pass target")
	}

	tackleState, err := engine.New(engine.DefaultOptions(), 13)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, tackleState)
	blueID := tackleState.Controlled[0]
	redID := tackleState.Controlled[1]
	tackleState.Players[blueID].X = 0
	tackleState.Players[blueID].Y = 0
	tackleState.Players[blueID].FacingX = 1000
	tackleState.Players[blueID].FacingY = 0
	tackleState.Ball.Owner = blueID
	tackleState.Ball.X = engine.DribbleOffset
	tackleState.Ball.Y = 0
	tackleState.Ball.Z = engine.BallRadius
	tackleState.Players[redID].X = 950
	tackleState.Players[redID].Y = 0
	tackleState.Players[redID].FacingX = -1000
	tackleState.Players[redID].FacingY = 0
	_ = engine.QueueInput(tackleState, 1, engine.Input{Seq: 1, MoveX: -1000, Buttons: engine.BtnLoft})
	engine.Advance(tackleState, tackleState.Frame+10)
	if tackleState.Ball.Owner == blueID {
		t.Fatal("expected PES loft/circle slide tackle on defense to dispossess blue carrier")
	}
	if tackleState.Ball.ControlLockPlayer != blueID || tackleState.Ball.ControlLockUntil <= tackleState.Frame {
		t.Fatalf("expected control lock on tackled player %d, got player=%d until=%d frame=%d", blueID, tackleState.Ball.ControlLockPlayer, tackleState.Ball.ControlLockUntil, tackleState.Frame)
	}

	pesDefense, err := engine.New(engine.DefaultOptions(), 17)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, pesDefense)
	bCarrier := pesDefense.Controlled[0]
	rDefender := pesDefense.Controlled[1]
	pesDefense.Players[bCarrier].X = 28000
	pesDefense.Players[bCarrier].Y = 0
	pesDefense.Ball.Owner = bCarrier
	pesDefense.Ball.X = 28480
	pesDefense.Ball.Y = 0
	pesDefense.Players[rDefender].X = 31000
	pesDefense.Players[rDefender].Y = 0
	var rKeeperIdx int
	var rHelperIdx int
	for i := range pesDefense.Players {
		if pesDefense.Players[i].Side == 1 && pesDefense.Players[i].Role == "keeper" {
			rKeeperIdx = i
		} else if pesDefense.Players[i].Side == 1 && i != rDefender {
			rHelperIdx = i
		}
	}
	pesDefense.Players[rHelperIdx].X = 35000
	pesDefense.Players[rHelperIdx].Y = 4000
	startKeeperX := pesDefense.Players[rKeeperIdx].X
	startHelperX := pesDefense.Players[rHelperIdx].X
	startDefX := pesDefense.Players[rDefender].X
	_ = engine.QueueInput(pesDefense, 1, engine.Input{Seq: 1, MoveX: 0, MoveY: 0, Buttons: engine.BtnPass | engine.BtnShoot | engine.BtnThrough})
	engine.Advance(pesDefense, pesDefense.Frame+18)
	if pesDefense.Players[rDefender].X >= startDefX-300 {
		t.Fatalf("expected PES pass-button hold on defense to auto-press toward carrier: start=%d now=%d", startDefX, pesDefense.Players[rDefender].X)
	}
	if pesDefense.Players[rHelperIdx].X >= startHelperX-300 {
		t.Fatalf("expected PES shoot-button hold on defense to call teammate press: start=%d now=%d", startHelperX, pesDefense.Players[rHelperIdx].X)
	}
	if pesDefense.Players[rKeeperIdx].X >= startKeeperX-300 {
		t.Fatalf("expected PES through-button hold on defense to rush goalkeeper out: start=%d now=%d", startKeeperX, pesDefense.Players[rKeeperIdx].X)
	}
}

func TestFootballGoalBoundariesPostAndSetPieces(t *testing.T) {
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius, 0, 500) != 0 {
		t.Fatal("ball exactly on goal line boundary must not score")
	}
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius+1, 0, 500) != 1 {
		t.Fatal("ball 1mm past right goal line must score")
	}
	if engine.IsGoal(-engine.PitchHalfX-engine.BallRadius, 0, 500) != 0 {
		t.Fatal("ball on left goal line boundary must not score")
	}
	if engine.IsGoal(-engine.PitchHalfX-engine.BallRadius-1, 0, 500) != -1 {
		t.Fatal("ball 1mm past left goal line must score")
	}
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius+1, engine.GoalHalfY-60, 500) != 0 {
		t.Fatal("ball touching post boundary must not score")
	}
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius+1, engine.GoalHalfY-61, 500) != 1 {
		t.Fatal("ball 1mm inside post boundary must score")
	}
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius+1, 0, engine.GoalHeight-60) != 0 {
		t.Fatal("ball touching crossbar boundary must not score")
	}
	if engine.IsGoal(engine.PitchHalfX+engine.BallRadius+1, 0, engine.GoalHeight-61) != 1 {
		t.Fatal("ball 1mm under crossbar boundary must score")
	}

	state, err := engine.New(engine.DefaultOptions(), 21)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, state)
	state.Ball.Owner = -1
	state.Ball.LastTouch = state.Controlled[0]
	state.Ball.LastTouchSide = 0
	state.Ball.X = engine.PitchHalfX - 200
	state.Ball.Y = 0
	state.Ball.Z = 600
	state.Ball.VX = 900
	state.Ball.VY = 0
	state.Ball.VZ = 0
	for i := range state.Players {
		if state.Players[i].Role == "keeper" {
			state.Players[i].Y = 3000
		}
	}
	engine.Advance(state, state.Frame+3)
	if state.Score[0] != 1 || state.Phase != "goal" {
		t.Fatalf("expected blue goal, score=%v phase=%s", state.Score, state.Phase)
	}
	engine.Advance(state, state.PhaseUntil)
	if state.Phase != "kickoff" || state.KickoffSide != 1 {
		t.Fatalf("expected red kickoff after blue goal, phase=%s side=%d", state.Phase, state.KickoffSide)
	}

	postState, err := engine.New(engine.DefaultOptions(), 23)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, postState)
	postState.Ball.Owner = -1
	postState.Ball.X = engine.PitchHalfX - 300
	postState.Ball.Y = engine.GoalHalfY
	postState.Ball.Z = 1000
	postState.Ball.VX = 400
	postState.Ball.VY = 0
	postState.Ball.VZ = 0
	engine.Advance(postState, postState.Frame+2)
	if postState.Phase == "goal" || postState.Ball.VX >= 0 {
		t.Fatalf("expected post rebound without goal, phase=%s ball=%+v", postState.Phase, postState.Ball)
	}

	throwState, err := engine.New(engine.DefaultOptions(), 25)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, throwState)
	throwState.Ball.Owner = -1
	throwState.Ball.LastTouchSide = 0
	throwState.Ball.X = 5000
	throwState.Ball.Y = engine.PitchHalfY - 100
	throwState.Ball.Z = engine.BallRadius
	throwState.Ball.VX = 0
	throwState.Ball.VY = 400
	engine.Advance(throwState, throwState.Frame+2)
	if throwState.Phase != "throw_in" || throwState.SetPieceSide != 1 {
		t.Fatalf("expected red throw-in, phase=%s side=%d", throwState.Phase, throwState.SetPieceSide)
	}

	cornerState, err := engine.New(engine.DefaultOptions(), 27)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, cornerState)
	cornerState.Ball.Owner = -1
	cornerState.Ball.LastTouchSide = 1
	cornerState.Ball.X = engine.PitchHalfX - 100
	cornerState.Ball.Y = 12000
	cornerState.Ball.Z = engine.BallRadius
	cornerState.Ball.VX = 400
	cornerState.Ball.VY = 0
	engine.Advance(cornerState, cornerState.Frame+2)
	if cornerState.Phase != "corner" || cornerState.SetPieceSide != 0 {
		t.Fatalf("expected blue corner kick, phase=%s side=%d", cornerState.Phase, cornerState.SetPieceSide)
	}

	goalKickState, err := engine.New(engine.DefaultOptions(), 29)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, goalKickState)
	goalKickState.Ball.Owner = -1
	goalKickState.Ball.LastTouchSide = 0
	goalKickState.Ball.X = engine.PitchHalfX - 100
	goalKickState.Ball.Y = 12000
	goalKickState.Ball.Z = engine.BallRadius
	goalKickState.Ball.VX = 400
	goalKickState.Ball.VY = 0
	engine.Advance(goalKickState, goalKickState.Frame+2)
	if goalKickState.Phase != "goal_kick" || goalKickState.SetPieceSide != 1 {
		t.Fatalf("expected red goal kick, phase=%s side=%d", goalKickState.Phase, goalKickState.SetPieceSide)
	}
}

func TestFootballHalftimeDrawAndGoldenGoal(t *testing.T) {
	module := game.Module()
	base := time.Unix(1700000000, 0)
	match, err := module.Start(gameapi.Context{Players: 2, Now: base}, encodeJSON(t, map[string]any{"format": "3v3", "matchSeconds": 120, "overtime": "draw"}))
	if err != nil {
		t.Fatal(err)
	}
	now := base
	sawHalftime := false
	sawSecondHalf := false
	for step := 0; step < 4500 && match.Result == nil; step++ {
		now = now.Add(34 * time.Millisecond)
		match, err = module.OnTimer(gameapi.Context{Actor: -1, Players: 2, Now: now}, match)
		if err != nil {
			t.Fatal(err)
		}
		rawView, err := module.View(match, 0)
		if err != nil {
			t.Fatal(err)
		}
		view := rawView.(game.View)
		if view.Phase == "halftime" {
			sawHalftime = true
		}
		if view.Half == 2 {
			sawSecondHalf = true
			if view.AttackDir[0] != -1 || view.AttackDir[1] != 1 {
				t.Fatalf("expected swapped attack directions in second half, got %v", view.AttackDir)
			}
		}
	}
	if !sawHalftime || !sawSecondHalf {
		t.Fatalf("expected halftime and second half, halftime=%v secondHalf=%v", sawHalftime, sawSecondHalf)
	}
	if match.Result == nil || !match.Result.Draw || len(match.Result.Winners) != 0 || match.Result.Ranks[0] != 1 || match.Result.Ranks[1] != 1 {
		t.Fatalf("expected explicit draw result, got %+v", match.Result)
	}

	goldenState, err := engine.New(engine.Options{Format: "3v3", MatchSeconds: 120, Stadium: "day", Difficulty: "normal", Overtime: "golden"}, 31)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, goldenState)
	goldenState.Half = 2
	goldenState.AttackDir = [2]int{-1, 1}
	goldenState.MatchClockFrame = goldenState.HalfFrames*2 - 2
	engine.Advance(goldenState, goldenState.Frame+5)
	if goldenState.Half != 3 || goldenState.Finished {
		t.Fatalf("expected golden goal overtime entry, half=%d phase=%s finished=%v", goldenState.Half, goldenState.Phase, goldenState.Finished)
	}
	if goldenState.Phase == "kickoff" {
		_ = engine.QueueInput(goldenState, goldenState.KickoffSide, engine.Input{Seq: 99, MoveX: -1000})
		engine.Advance(goldenState, goldenState.Frame+1)
	}
	goldenState.Ball.Owner = -1
	goldenState.Ball.LastTouchSide = 1
	goldenState.Ball.X = engine.PitchHalfX - 150
	goldenState.Ball.Y = 0
	goldenState.Ball.Z = 500
	goldenState.Ball.VX = 900
	goldenState.Ball.VY = 0
	for i := range goldenState.Players {
		if goldenState.Players[i].Role == "keeper" {
			goldenState.Players[i].Y = 3000
		}
	}
	engine.Advance(goldenState, goldenState.Frame+3)
	if !goldenState.Finished || goldenState.Score[1] != 1 {
		t.Fatalf("expected golden goal to immediately finish match for red, finished=%v score=%v", goldenState.Finished, goldenState.Score)
	}
}

func TestFootballBotsCompleteAllFormatsAndReclaimRestore(t *testing.T) {
	module := game.Module()
	report := map[string]any{}
	for _, format := range []string{"3v3", "5v5", "7v7"} {
		base := time.Unix(1700001000, 0)
		match, err := module.Start(gameapi.Context{Players: 2, Now: base, Automated: []bool{true, true}}, encodeJSON(t, map[string]any{"format": format, "matchSeconds": 120, "difficulty": "hard"}))
		if err != nil {
			t.Fatal(err)
		}
		now := base
		actionsApplied := 0
		for step := 0; step < 5200 && match.Result == nil; step++ {
			now = now.Add(34 * time.Millisecond)
			for seat := range 2 {
				rawAction, err := module.BotAction(gameapi.Context{Actor: seat, Players: 2, Now: now, Automated: []bool{true, true}}, match)
				if err != nil {
					t.Fatal(err)
				}
				if len(rawAction) > 0 {
					match, err = module.Apply(gameapi.Context{Actor: seat, Players: 2, Now: now, InputReceivedAt: now, Automated: []bool{true, true}}, match, rawAction)
					if err != nil {
						t.Fatal(err)
					}
					actionsApplied++
				}
			}
			match, err = module.OnTimer(gameapi.Context{Actor: -1, Players: 2, Now: now, Automated: []bool{true, true}}, match)
			if err != nil {
				t.Fatal(err)
			}
			if step == 400 {
				reclaimed, err := module.Reclaim(gameapi.Context{Actor: 0, Players: 2, Now: now, Automated: []bool{true, true}}, match)
				if err != nil {
					t.Fatal(err)
				}
				restored, err := module.Restore(gameapi.Context{Actor: -1, Players: 2, Now: now}, reclaimed)
				if err != nil {
					t.Fatal(err)
				}
				match = restored
			}
		}
		if match.Result == nil {
			t.Fatalf("bot match %s did not finish", format)
		}
		if err := module.ValidateMatch(match, 2); err != nil {
			t.Fatal(err)
		}
		if actionsApplied < 20 {
			t.Fatalf("expected active bot gameplay in %s, got %d actions", format, actionsApplied)
		}
		report[format] = map[string]any{"scores": match.Result.Scores, "draw": match.Result.Draw, "winners": match.Result.Winners, "actionsApplied": actionsApplied}
	}

	outDir := filepath.Join("..", "..", "..", ".local", "football", "verification")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outDir, "bot-matches.json"), append(encodeJSON(t, map[string]any{"passed": true, "formats": report}), '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestFootballInvalidInputsAndStreamRelease(t *testing.T) {
	module := game.Module()
	base := time.Unix(1700002000, 0)
	match, err := module.Start(gameapi.Context{Players: 2, Now: base}, nil)
	if err != nil {
		t.Fatal(err)
	}
	rawView, err := module.View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	view := rawView.(game.View)
	badPayloads := []map[string]any{
		{"type": "input", "epoch": "wrong", "seq": 1, "moveX": 0, "moveY": 0, "buttons": 0},
		{"type": "input", "epoch": view.Epoch, "seq": 0, "moveX": 0, "moveY": 0, "buttons": 0},
		{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 1500, "moveY": 0, "buttons": 0},
		{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 0, "moveY": 0, "buttons": 999},
		{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 500, "moveY": 0, "buttons": 0, "cancel": true},
		{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 0, "moveY": 0, "buttons": 0, "extra": 1},
	}
	for _, payload := range badPayloads {
		raw := encodeJSON(t, payload)
		if _, err := module.Apply(gameapi.Context{Actor: 0, Players: 2, Now: base, InputReceivedAt: base}, match, raw); err == nil {
			t.Fatalf("expected rejection for payload %+v", payload)
		}
	}
	releasePayload := encodeJSON(t, map[string]any{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 0, "moveY": 0, "buttons": 0, "cancel": true})
	if !module.IsInputRelease(gameapi.Context{Actor: 0, Players: 2, Now: base, InputReceivedAt: base}, match, releasePayload) {
		t.Fatal("expected pure cancel release to be accepted by IsInputRelease")
	}
	heldPayload := encodeJSON(t, map[string]any{"type": "input", "epoch": view.Epoch, "seq": 1, "moveX": 1000, "moveY": 0, "buttons": 0, "cancel": false})
	if module.IsInputRelease(gameapi.Context{Actor: 0, Players: 2, Now: base, InputReceivedAt: base}, match, heldPayload) {
		t.Fatal("expected held movement to be rejected by IsInputRelease")
	}
	stream1, err := module.StreamView(match, 0, "")
	if err != nil || stream1.Cursor == "" {
		t.Fatalf("expected valid stream view, err=%v cursor=%q", err, stream1.Cursor)
	}
	stream2, err := module.StreamView(match, 0, "stale:0:0")
	if err != nil {
		t.Fatal(err)
	}
	if !stream2.Data.(game.View).Recover {
		t.Fatal("expected recover flag on mismatched stream cursor")
	}
	syncView, err := module.SyncSnapshot(match, 0)
	if err != nil || !syncView.(game.View).Recover {
		t.Fatalf("expected sync snapshot recover view, err=%v", err)
	}
}
