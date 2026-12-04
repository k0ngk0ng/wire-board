package football_test

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
	game "github.com/k0ngk0ng/wire-board/games/football/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Clean(filepath.Join(wd, "..", "..", ".."))
}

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
	side := state.KickoffSide
	seq := state.Inputs[side].ReceivedSeq + 1
	if err := engine.QueueInput(state, side, engine.Input{Seq: seq, MoveX: -state.AttackDir[side] * 1000, MoveY: 500, Buttons: engine.BtnPass}); err != nil {
		t.Fatal(err)
	}
	engine.Advance(state, state.Frame+1)
	if state.Phase != "play" {
		t.Fatalf("expected play after kickoff pass, got %s", state.Phase)
	}
	_ = engine.QueueInput(state, side, engine.Input{Seq: seq + 1})
	kicked := false
	for range 45 {
		engine.Advance(state, state.Frame+1)
		if !kicked && state.Ball.Owner == -1 {
			kicked = true
		}
		if kicked && state.Ball.Owner >= 0 && state.Players[state.Ball.Owner].Side == side && state.Ball.Owner == state.Controlled[side] {
			break
		}
	}
	for range 25 {
		engine.Advance(state, state.Frame+1)
		allIdle := true
		for i := range state.Players {
			if state.Players[i].ActionTick != 0 {
				allIdle = false
				break
			}
		}
		ctrl := state.Controlled[side]
		if allIdle && state.Players[ctrl].VX == 0 && state.Players[ctrl].VY == 0 {
			break
		}
	}
}

func findRoleIndex(state *engine.State, side int, role string) int {
	for i := range state.Players {
		if state.Players[i].Side == side && state.Players[i].Role == role {
			return i
		}
	}
	return -1
}

func TestFootballConfigureValidationAnd11v11Formation(t *testing.T) {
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
	if defaults.Format != "11v11" || defaults.MatchSeconds != 180 || defaults.GameSpeed != 50 || defaults.Stadium != "day" || defaults.Difficulty != "normal" || defaults.Overtime != "draw" {
		t.Fatalf("unexpected defaults: %+v", defaults)
	}
	for _, speed := range []int{50, 75, 100} {
		raw, err := module.Configure(2, encodeJSON(t, map[string]any{"gameSpeed": speed, "overtime": "penalties"}))
		if err != nil {
			t.Fatalf("expected valid gameSpeed=%d and overtime=penalties, err=%v", speed, err)
		}
		var parsed engine.Options
		if err = json.Unmarshal(raw, &parsed); err != nil || parsed.GameSpeed != speed || parsed.Overtime != "penalties" {
			t.Fatalf("unexpected parsed options: %+v err=%v", parsed, err)
		}
		if engine.EffectiveFPS(parsed) != engine.FPS*speed/100 {
			t.Fatalf("effective FPS for %d = %d want %d", speed, engine.EffectiveFPS(parsed), engine.FPS*speed/100)
		}
	}
	invalidCases := []map[string]any{
		{"format": "3v3"},
		{"format": "5v5"},
		{"format": "7v7"},
		{"format": "9v9"},
		{"matchSeconds": 999},
		{"gameSpeed": 25},
		{"gameSpeed": 150},
		{"stadium": "snow"},
		{"difficulty": "impossible"},
		{"overtime": "sudden_unknown"},
		{"unknownField": true},
	}
	for _, bad := range invalidCases {
		if _, err := module.Configure(2, encodeJSON(t, bad)); err == nil {
			t.Fatalf("expected invalid options error for %+v", bad)
		}
	}
	state, err := engine.New(engine.DefaultOptions(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Players) != 22 {
		t.Fatalf("expected 22 players for 11v11, got %d", len(state.Players))
	}
	counts := [2]int{}
	keepers := [2]int{}
	for _, p := range state.Players {
		counts[p.Side]++
		if p.Role == "keeper" {
			keepers[p.Side]++
		}
	}
	if counts[0] != 11 || counts[1] != 11 || keepers[0] != 1 || keepers[1] != 1 {
		t.Fatalf("expected 11 players and 1 keeper per side, counts=%v keepers=%v", counts, keepers)
	}
	if state.Referee.Action == "" {
		t.Fatalf("expected initialized referee, got %+v", state.Referee)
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
	takerStartX := state.Players[state.Controlled[0]].X
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 2, MoveX: 1000})
	engine.Advance(state, state.Frame+4)
	if state.Phase != "kickoff" || state.Players[state.Controlled[0]].X != takerStartX {
		t.Fatalf("must not dribble directly out of kickoff, phase=%s x=%d want %d", state.Phase, state.Players[state.Controlled[0]].X, takerStartX)
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 3, MoveX: -1000, MoveY: 500, Buttons: engine.BtnPass})
	engine.Advance(state, state.Frame+1)
	_ = engine.QueueInput(state, 0, engine.Input{Seq: 4})
	kickedKO := false
	for range 45 {
		engine.Advance(state, state.Frame+1)
		if !kickedKO && state.Ball.Owner == -1 {
			kickedKO = true
		}
		if kickedKO && state.Ball.Owner >= 0 && state.Ball.Owner == state.Controlled[0] {
			break
		}
	}
	for range 25 {
		engine.Advance(state, state.Frame+1)
		if state.Players[state.Controlled[0]].ActionTick == 0 && state.Players[state.Controlled[0]].VX == 0 && state.Players[state.Controlled[0]].VY == 0 {
			break
		}
	}
	ctrlID := state.Controlled[0]
	for i := range state.Players {
		if i != ctrlID && state.Players[i].Role != "keeper" {
			state.Players[i].X = -42000
			state.Players[i].Y = -28000
		}
	}
	state.Players[ctrlID].X = -20000
	state.Players[ctrlID].Y = 0
	state.Players[ctrlID].VX = 0
	state.Players[ctrlID].VY = 0
	state.Players[ctrlID].Stamina = engine.MaxStamina
	state.Ball.Owner = ctrlID
	seq := state.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(state, 0, engine.Input{Seq: seq, MoveX: 1000})
	wantNormal := []int{18, 36, 54, 72, 90, 105, 105}
	for i, want := range wantNormal {
		engine.Advance(state, state.Frame+1)
		got := state.Players[state.Controlled[0]].VX
		if got != want {
			t.Fatalf("normal step %d: vx=%d want %d", i, got, want)
		}
	}
	_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 1, MoveX: 1000, Buttons: engine.BtnSprint})
	for range 6 {
		engine.Advance(state, state.Frame+1)
	}
	runner := state.Players[state.Controlled[0]]
	if runner.VX != 155 {
		t.Fatalf("sprint dribble vx=%d want 155", runner.VX)
	}
	if runner.Stamina >= 1000 || runner.Stamina < 980 {
		t.Fatalf("expected reasonable stamina drain (-2/tick) during 6 sprint ticks, got %d", runner.Stamina)
	}
	for range 120 {
		engine.Advance(state, state.Frame+1)
	}
	if state.Players[state.Controlled[0]].Stamina < 700 {
		t.Fatalf("stamina drains too fast: after 126 sprint ticks expected >= 700 remaining, got %d", state.Players[state.Controlled[0]].Stamina)
	}
	runner = state.Players[state.Controlled[0]]
	_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 2, MoveX: 0, Buttons: 0})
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

	exState, err := engine.New(engine.DefaultOptions(), 43)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, exState)
	pID := exState.Controlled[0]
	exState.Players[pID].Stamina = 10
	exState.Players[pID].Exhausted = false
	exState.Players[pID].X = -20000
	exState.Players[pID].Y = 0
	for i := range exState.Players {
		if i != pID {
			exState.Players[i].X = 40000
			exState.Players[i].Y = 25000
		}
	}
	exState.Ball.Owner = pID
	seq = exState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(exState, 0, engine.Input{Seq: seq, MoveX: 1000, Buttons: engine.BtnSprint})
	engine.Advance(exState, exState.Frame+6)
	if exState.Players[pID].Stamina != 0 || !exState.Players[pID].Exhausted {
		t.Fatalf("expected stamina to hit 0 and trigger exhaustion, stamina=%d exhausted=%v", exState.Players[pID].Stamina, exState.Players[pID].Exhausted)
	}
	engine.Advance(exState, exState.Frame+12)
	if exState.Players[pID].VX >= engine.DribbleSpeed {
		t.Fatalf("exhausted player must not sprint or reach full dribble speed, vx=%d", exState.Players[pID].VX)
	}
	_ = engine.QueueInput(exState, 0, engine.Input{Seq: seq + 1, MoveX: 1000, Buttons: 0})
	stamBeforeJog := exState.Players[pID].Stamina
	engine.Advance(exState, exState.Frame+20)
	stamAfterJog := exState.Players[pID].Stamina
	if stamAfterJog-stamBeforeJog < 35 || stamAfterJog-stamBeforeJog > 45 {
		t.Fatalf("expected steady jog stamina recovery (+2/tick), before=%d after=%d", stamBeforeJog, stamAfterJog)
	}
	_ = engine.QueueInput(exState, 0, engine.Input{Seq: seq + 2, MoveX: 0, Buttons: 0})
	engine.Advance(exState, exState.Frame+40)
	if exState.Players[pID].Stamina < 200 || exState.Players[pID].Exhausted {
		t.Fatalf("expected standing recovery to clear exhaustion (>=200), stamina=%d exhausted=%v", exState.Players[pID].Stamina, exState.Players[pID].Exhausted)
	}
}

func TestFootballLongRangeShotAccuracyAndScoring(t *testing.T) {
	cases := []struct {
		name     string
		startX   int
		startY   int
		moveX    int
		moveY    int
		charge   int
		wantMinY int
		wantMaxY int
		mustGoal bool
	}{
		{name: "34mTopCornerLongShot", startX: 18500, startY: 0, moveX: 1000, moveY: 0, charge: 40, wantMinY: -700, wantMaxY: 700, mustGoal: true},
		{name: "32mDiagonalTopCorner", startX: 20500, startY: -9000, moveX: 1000, moveY: 1000, charge: 38, wantMinY: 1700, wantMaxY: 3400, mustGoal: true},
		{name: "28mOnlyUpTopCorner", startX: 24500, startY: 4000, moveX: 0, moveY: -1000, charge: 32, wantMinY: -3400, wantMaxY: -1700, mustGoal: true},
		{name: "25mFacingBackStillTargetsGoal", startX: 27500, startY: 0, moveX: -1000, moveY: 0, charge: 30, wantMinY: -700, wantMaxY: 700, mustGoal: true},
		{name: "16mBoxLowFinish", startX: 36500, startY: -3000, moveX: 1000, moveY: -1000, charge: 24, wantMinY: -3400, wantMaxY: -1700, mustGoal: true},
	}

	for idx, tc := range cases {
		state, err := engine.New(engine.DefaultOptions(), uint64(100+idx))
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, state)
		shooter := state.Controlled[0]
		for i := range state.Players {
			if i == shooter {
				state.Players[i].X = tc.startX
				state.Players[i].Y = tc.startY
				state.Players[i].VX = 0
				state.Players[i].VY = 0
				state.Players[i].FacingX = 1000
				state.Players[i].FacingY = 0
			} else if state.Players[i].Role == "keeper" {
				state.Players[i].Y = 18000
			} else {
				state.Players[i].X = -46000
				state.Players[i].Y = -28000
			}
		}
		state.Ball.Owner = shooter
		state.Ball.X = tc.startX + engine.DribbleOffset
		state.Ball.Y = tc.startY
		state.Ball.Z = engine.BallRadius

		seq := state.Inputs[0].ReceivedSeq + 1
		_ = engine.QueueInput(state, 0, engine.Input{Seq: seq, MoveX: tc.moveX, MoveY: tc.moveY, Buttons: engine.BtnShoot})
		for range tc.charge {
			engine.Advance(state, state.Frame+1)
		}
		_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 1, MoveX: tc.moveX, MoveY: tc.moveY, Buttons: 0})
		kicked := false
		projectedY := 0
		for range 120 {
			engine.Advance(state, state.Frame+1)
			if !kicked && state.Ball.Owner == -1 {
				kicked = true
				if state.Ball.VX <= 0 {
					t.Fatalf("%s: expected positive VX toward right goal, got vx=%d", tc.name, state.Ball.VX)
				}
				toGoalX := engine.PitchHalfX - state.Ball.X
				projectedY = state.Ball.Y + int(int64(toGoalX)*int64(state.Ball.VY)/int64(state.Ball.VX))
			}
			if state.Score[0] > 0 {
				break
			}
		}
		if !kicked {
			t.Fatalf("%s: shot was never kicked", tc.name)
		}
		if projectedY < tc.wantMinY || projectedY > tc.wantMaxY {
			t.Fatalf("%s: projectedY at goal line = %d, want [%d, %d]", tc.name, projectedY, tc.wantMinY, tc.wantMaxY)
		}
		if tc.mustGoal && state.Score[0] != 1 {
			t.Fatalf("%s: expected long shot to reach and score on target, ball=%+v score=%v", tc.name, state.Ball, state.Score)
		}
	}
}

func TestFootballPassWaitsForReceptionAndThroughBallWorks(t *testing.T) {
	passState, err := engine.New(engine.DefaultOptions(), 11)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, passState)
	passerID := passState.Controlled[0]
	receiverID := 1
	for i := range passState.Players {
		if i == passerID {
			passState.Players[i].X = 0
			passState.Players[i].Y = 0
			passState.Players[i].FacingX = 1000
			passState.Players[i].FacingY = 0
		} else if i == receiverID {
			passState.Players[i].X = 12000
			passState.Players[i].Y = 0
			passState.Players[i].VX = 0
			passState.Players[i].VY = 0
		} else if passState.Players[i].Side == 1 && passState.Players[i].Role != "keeper" {
			passState.Players[i].X = 40000
			passState.Players[i].Y = 25000
		} else if passState.Players[i].Role != "keeper" {
			passState.Players[i].X = -30000
			passState.Players[i].Y = -20000
		}
	}
	passState.Ball.Owner = passerID
	seq := passState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(passState, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: 0, Buttons: engine.BtnPass})
	engine.Advance(passState, passState.Frame+1)
	_ = engine.QueueInput(passState, 0, engine.Input{Seq: seq + 1, MoveX: 0, MoveY: 1000, Buttons: 0})
	engine.Advance(passState, passState.Frame+6)
	if passState.Ball.Owner != -1 {
		t.Fatalf("expected ball in flight after pass, owner=%d", passState.Ball.Owner)
	}
	if passState.Controlled[0] != passerID {
		t.Fatalf("expected control to remain on passer %d while ball is in flight, switched early to %d", passerID, passState.Controlled[0])
	}
	if passState.Ball.PassTarget != receiverID {
		t.Fatalf("expected pass target %d, got %d", receiverID, passState.Ball.PassTarget)
	}
	caught := false
	for range 70 {
		engine.Advance(passState, passState.Frame+1)
		if passState.Ball.Owner == receiverID {
			caught = true
			break
		}
	}
	if !caught {
		t.Fatalf("expected receiver %d to cleanly trap pass even while user holds orthogonal direction, ball=%+v receiver=(%d,%d)", receiverID, passState.Ball, passState.Players[receiverID].X, passState.Players[receiverID].Y)
	}
	if passState.Controlled[0] != receiverID {
		t.Fatalf("expected control to switch to receiver %d upon catching ball, got %d", receiverID, passState.Controlled[0])
	}

	throughState, err := engine.New(engine.DefaultOptions(), 15)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, throughState)
	midID := 4
	strikerID := 0
	throughState.Controlled[0] = midID
	for i := range throughState.Players {
		if i == midID {
			throughState.Players[i].X = 2000
			throughState.Players[i].Y = 0
			throughState.Players[i].FacingX = 1000
			throughState.Players[i].FacingY = 0
		} else if i == strikerID {
			throughState.Players[i].X = 15000
			throughState.Players[i].Y = -2000
			throughState.Players[i].VX = 0
			throughState.Players[i].VY = 0
		} else if throughState.Players[i].Side == 1 && throughState.Players[i].Role != "keeper" {
			throughState.Players[i].X = 16000
			throughState.Players[i].Y = 9000
		} else if throughState.Players[i].Role != "keeper" {
			throughState.Players[i].X = -32000
			throughState.Players[i].Y = 20000
		}
	}
	throughState.Ball.Owner = midID
	tSeq := throughState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(throughState, 0, engine.Input{Seq: tSeq, MoveX: 1000, MoveY: 0, Buttons: engine.BtnThrough})
	engine.Advance(throughState, throughState.Frame+1)
	_ = engine.QueueInput(throughState, 0, engine.Input{Seq: tSeq + 1, MoveX: 0, MoveY: 0, Buttons: 0})
	engine.Advance(throughState, throughState.Frame+6)
	if throughState.Ball.Owner != -1 || throughState.Ball.PassKind != "through" || throughState.Ball.PassTarget != strikerID {
		t.Fatalf("expected active through ball to striker %d, ball=%+v", strikerID, throughState.Ball)
	}
	if throughState.Ball.PassTargetX <= 18500 {
		t.Fatalf("expected through ball lead ahead of runner (15000), got targetX=%d", throughState.Ball.PassTargetX)
	}
	runnerStartX := throughState.Players[strikerID].X
	caughtThrough := false
	for range 90 {
		engine.Advance(throughState, throughState.Frame+1)
		if throughState.Ball.Owner == strikerID {
			caughtThrough = true
			break
		}
	}
	if !caughtThrough {
		t.Fatalf("expected striker to sprint onto through ball and receive it, striker=(%d,%d) ball=%+v", throughState.Players[strikerID].X, throughState.Players[strikerID].Y, throughState.Ball)
	}
	if throughState.Players[strikerID].X <= runnerStartX+3500 {
		t.Fatalf("expected striker to advance significantly behind defense, startX=%d endX=%d", runnerStartX, throughState.Players[strikerID].X)
	}
	if throughState.Controlled[0] != strikerID {
		t.Fatalf("expected control to switch to striker %d upon receiving through ball, got %d", strikerID, throughState.Controlled[0])
	}
}

func TestFootballLoftPassAccurateLandingAndReception(t *testing.T) {
	cases := []struct {
		name      string
		passerX   int
		passerY   int
		receiverX int
		receiverY int
		aimX      int
		aimY      int
		charge    int
		asKeeper  bool
	}{
		{name: "short12mLoft", passerX: -6000, passerY: 0, receiverX: 6000, receiverY: 0, aimX: 1000, aimY: 0, charge: 8},
		{name: "mid24mLoft", passerX: -12000, passerY: -4000, receiverX: 12000, receiverY: -4000, aimX: 1000, aimY: 0, charge: 20},
		{name: "crossField40mDiagonalLoft", passerX: -16000, passerY: -18000, receiverX: 18000, receiverY: 14000, aimX: 730, aimY: 680, charge: 36},
		{name: "keeper38mAccuratePunt", passerX: -46000, passerY: 0, receiverX: -8000, receiverY: 6000, aimX: 980, aimY: 160, charge: 36, asKeeper: true},
	}

	for idx, tc := range cases {
		state, err := engine.New(engine.DefaultOptions(), uint64(300+idx))
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, state)
		passerID := state.Controlled[0]
		receiverID := 1
		if receiverID == passerID {
			receiverID = 0
		}
		if tc.asKeeper {
			passerID = findRoleIndex(state, 0, "keeper")
			state.Controlled[0] = passerID
			state.Players[passerID].KeeperHold = 1
		}
		for i := range state.Players {
			if i == passerID {
				state.Players[i].X = tc.passerX
				state.Players[i].Y = tc.passerY
				state.Players[i].VX = 0
				state.Players[i].VY = 0
				state.Players[i].FacingX = tc.aimX
				state.Players[i].FacingY = tc.aimY
			} else if i == receiverID {
				state.Players[i].X = tc.receiverX
				state.Players[i].Y = tc.receiverY
				state.Players[i].VX = 0
				state.Players[i].VY = 0
			} else if state.Players[i].Side == 1 && state.Players[i].Role != "keeper" {
				state.Players[i].X = 42000
				state.Players[i].Y = -26000
			} else if state.Players[i].Role != "keeper" {
				state.Players[i].X = -42000
				state.Players[i].Y = 26000
			}
		}
		state.Ball.Owner = passerID
		state.Ball.X = tc.passerX + engine.DribbleOffset
		state.Ball.Y = tc.passerY
		state.Ball.Z = engine.BallRadius

		seq := state.Inputs[0].ReceivedSeq + 1
		_ = engine.QueueInput(state, 0, engine.Input{Seq: seq, MoveX: tc.aimX, MoveY: tc.aimY, Buttons: engine.BtnLoft})
		for range tc.charge {
			engine.Advance(state, state.Frame+1)
		}
		if state.Players[passerID].Charge < tc.charge-1 {
			t.Fatalf("%s: expected loft charge to accumulate while holding BtnLoft, got %d", tc.name, state.Players[passerID].Charge)
		}
		_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 1, MoveX: tc.aimX, MoveY: tc.aimY, Buttons: 0})
		engine.Advance(state, state.Frame+1)
		_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 2, MoveX: 0, MoveY: -1000, Buttons: 0})
		engine.Advance(state, state.Frame+7)
		if state.Ball.Owner != -1 || state.Ball.PassKind != "loft" || state.Ball.PassTarget != receiverID {
			t.Fatalf("%s: expected loft pass targeting %d, ball=%+v", tc.name, receiverID, state.Ball)
		}
		peakZ := state.Ball.Z
		caught := false
		for range 100 {
			engine.Advance(state, state.Frame+1)
			if state.Ball.Z > peakZ {
				peakZ = state.Ball.Z
			}
			if state.Ball.Owner == receiverID {
				caught = true
				break
			}
		}
		if peakZ <= 2000 {
			t.Fatalf("%s: expected real high aerial loft arc peakZ > 2000, got %d", tc.name, peakZ)
		}
		if !caught {
			r := state.Players[receiverID]
			t.Fatalf("%s: loft pass missed receiver %d; receiver=(%d,%d) target=(%d,%d) ball=(%d,%d,%d)", tc.name, receiverID, r.X, r.Y, state.Ball.PassTargetX, state.Ball.PassTargetY, state.Ball.X, state.Ball.Y, state.Ball.Z)
		}
		if state.Controlled[0] != receiverID {
			t.Fatalf("%s: expected control switch to receiver %d after loft catch, got %d", tc.name, receiverID, state.Controlled[0])
		}
	}
}

func TestFootballHalfCourtShotLowGoalRateAndSmartKeeper(t *testing.T) {
	for _, difficulty := range []string{"normal", "hard", "easy"} {
		goals := 0
		saves := 0
		total := 24
		aims := []int{-1000, -650, 0, 650, 1000}
		charges := []int{44, 52, 60}
		starts := []int{0, -4500}
		for i := range total {
			opts := engine.DefaultOptions()
			opts.Difficulty = difficulty
			state, err := engine.New(opts, uint64(500+i*17))
			if err != nil {
				t.Fatal(err)
			}
			stepToPlay(t, state)
			shooter := state.Controlled[0]
			redKeeper := findRoleIndex(state, 1, "keeper")
			startX := starts[i%len(starts)]
			startY := ((i % 3) - 1) * 4500
			for pIdx := range state.Players {
				if pIdx == shooter {
					state.Players[pIdx].X = startX
					state.Players[pIdx].Y = startY
					state.Players[pIdx].VX = 0
					state.Players[pIdx].VY = 0
					state.Players[pIdx].FacingX = 1000
					state.Players[pIdx].FacingY = 0
				} else if pIdx == redKeeper {
					state.Players[pIdx].X = 49800
					state.Players[pIdx].Y = 0
					state.Players[pIdx].VX = 0
					state.Players[pIdx].VY = 0
				} else {
					state.Players[pIdx].X = -46000
					state.Players[pIdx].Y = -28000
				}
			}
			state.Ball.Owner = shooter
			state.Ball.X = startX + engine.DribbleOffset
			state.Ball.Y = startY
			state.Ball.Z = engine.BallRadius

			aimY := aims[i%len(aims)]
			charge := charges[(i/len(aims))%len(charges)]
			seq := state.Inputs[0].ReceivedSeq + 1
			_ = engine.QueueInput(state, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: engine.BtnShoot})
			for range charge {
				engine.Advance(state, state.Frame+1)
			}
			_ = engine.QueueInput(state, 0, engine.Input{Seq: seq + 1, MoveX: 1000, MoveY: aimY, Buttons: 0})
			for range 120 {
				engine.Advance(state, state.Frame+1)
				if state.Score[0] > 0 || state.Stats[1].Saves > 0 || state.Phase != "play" {
					break
				}
			}
			if state.Score[0] > 0 {
				goals++
			}
			if state.Stats[1].Saves > 0 {
				saves++
			}
		}
		maxAllowed := 2
		if difficulty == "hard" {
			maxAllowed = 1
		} else if difficulty == "easy" {
			maxAllowed = 5
		}
		if goals > maxAllowed {
			t.Fatalf("half-court shot goal rate too high on %s: %d/%d scored (saves=%d, maxAllowed=%d)", difficulty, goals, total, saves, maxAllowed)
		}
	}

	dipState, err := engine.New(engine.DefaultOptions(), 777)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, dipState)
	rk := findRoleIndex(dipState, 1, "keeper")
	dipState.Players[rk].X = 49600
	dipState.Players[rk].Y = 0
	dipState.Players[rk].VX = 0
	dipState.Players[rk].VY = 0
	for i := range dipState.Players {
		if i != rk {
			dipState.Players[i].X = -45000
			dipState.Players[i].Y = -26000
		}
	}
	dipState.Ball.Owner = -1
	dipState.Ball.LastTouchSide = 0
	dipState.Ball.X = 6000
	dipState.Ball.Y = 0
	dipState.Ball.Z = 200
	dipState.Ball.VX = 1040
	dipState.Ball.VY = 38
	dipState.Ball.VZ = 468
	for range 75 {
		engine.Advance(dipState, dipState.Frame+1)
		if dipState.Score[0] > 0 || dipState.Stats[1].Saves > 0 || dipState.Phase != "play" {
			break
		}
	}
	if dipState.Score[0] > 0 || dipState.Stats[1].Saves == 0 {
		t.Fatalf("normal keeper must drop back and save high dipping 46m shot instead of letting it sail overhead, score=%v saves=%d keeper=(%d,%d) ball=(%d,%d,%d)", dipState.Score, dipState.Stats[1].Saves, dipState.Players[rk].X, dipState.Players[rk].Y, dipState.Ball.X, dipState.Ball.Y, dipState.Ball.Z)
	}

	overState, err := engine.New(engine.DefaultOptions(), 778)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, overState)
	rk2 := findRoleIndex(overState, 1, "keeper")
	overState.Players[rk2].X = 50200
	overState.Players[rk2].Y = 0
	overState.Players[rk2].VX = 0
	overState.Players[rk2].VY = 0
	for i := range overState.Players {
		if i != rk2 {
			overState.Players[i].X = -45000
			overState.Players[i].Y = -26000
		}
	}
	overState.Ball.Owner = -1
	overState.Ball.LastTouchSide = 0
	overState.Ball.X = 28000
	overState.Ball.Y = 980
	overState.Ball.Z = 600
	overState.Ball.VX = 860
	overState.Ball.VY = 0
	overState.Ball.VZ = 40
	maxY := 0
	for range 40 {
		engine.Advance(overState, overState.Frame+1)
		if overState.Players[rk2].Y > maxY {
			maxY = overState.Players[rk2].Y
		}
		if overState.Score[0] > 0 || overState.Stats[1].Saves > 0 {
			break
		}
	}
	if overState.Score[0] > 0 || overState.Stats[1].Saves == 0 || maxY > 1750 {
		t.Fatalf("keeper must not overshoot target Y=980 during dive, score=%v saves=%d maxY=%d keeper=(%d,%d)", overState.Score, overState.Stats[1].Saves, maxY, overState.Players[rk2].X, overState.Players[rk2].Y)
	}
}

func TestFootballKeeperDiveAndPlayerControl(t *testing.T) {
	diveState, err := engine.New(engine.DefaultOptions(), 19)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, diveState)
	redKeeper := findRoleIndex(diveState, 1, "keeper")
	diveState.Players[redKeeper].X = 50200
	diveState.Players[redKeeper].Y = 0
	diveState.Players[redKeeper].VX = 0
	diveState.Players[redKeeper].VY = 0
	for i := range diveState.Players {
		if i != redKeeper {
			diveState.Players[i].X = -35000
			diveState.Players[i].Y = -20000
		}
	}
	diveState.Ball.Owner = -1
	diveState.Ball.LastTouchSide = 0
	diveState.Ball.X = 32000
	diveState.Ball.Y = 2100
	diveState.Ball.Z = 600
	diveState.Ball.VX = 920
	diveState.Ball.VY = 0
	diveState.Ball.VZ = 40
	sawDive := false
	maxDiveVY := 0
	for range 30 {
		engine.Advance(diveState, diveState.Frame+1)
		k := diveState.Players[redKeeper]
		if k.Action == "dive" && k.DiveDir == 1 {
			sawDive = true
		}
		if k.VY > maxDiveVY {
			maxDiveVY = k.VY
		}
	}
	if !sawDive || maxDiveVY <= engine.OffBallSprint {
		t.Fatalf("expected keeper real diving save impulse (>%d), sawDive=%v maxDiveVY=%d keeper=%+v", engine.OffBallSprint, sawDive, maxDiveVY, diveState.Players[redKeeper])
	}
	if diveState.Stats[1].Saves == 0 {
		t.Fatalf("expected diving keeper to register a save, stats=%+v score=%v ball=%+v", diveState.Stats[1], diveState.Score, diveState.Ball)
	}

	easyDive, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 180, GameSpeed: 50, Stadium: "day", Difficulty: "easy", Overtime: "draw"}, 21)
	if err != nil {
		t.Fatal(err)
	}
	hardDive, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 180, GameSpeed: 50, Stadium: "day", Difficulty: "hard", Overtime: "draw"}, 21)
	if err != nil {
		t.Fatal(err)
	}
	runCornerShot := func(st *engine.State) (bool, int) {
		stepToPlay(t, st)
		rk := findRoleIndex(st, 1, "keeper")
		st.Players[rk].X = 50200
		st.Players[rk].Y = 0
		st.Players[rk].VX = 0
		st.Players[rk].VY = 0
		for i := range st.Players {
			if i != rk {
				st.Players[i].X = -35000
				st.Players[i].Y = -20000
			}
		}
		st.Ball.Owner = -1
		st.Ball.LastTouchSide = 0
		st.Ball.X = 33000
		st.Ball.Y = 2550
		st.Ball.Z = 900
		st.Ball.VX = 1040
		st.Ball.VY = 0
		st.Ball.VZ = 20
		peakVY := 0
		for range 32 {
			engine.Advance(st, st.Frame+1)
			if st.Players[rk].VY > peakVY {
				peakVY = st.Players[rk].VY
			}
		}
		return st.Score[0] > 0, peakVY
	}
	easyScored, easyPeakVY := runCornerShot(easyDive)
	_, hardPeakVY := runCornerShot(hardDive)
	if !easyScored {
		t.Fatalf("expected fast corner shot to beat easy difficulty keeper, easyScore=%v easySaves=%d", easyDive.Score, easyDive.Stats[1].Saves)
	}
	if hardPeakVY <= easyPeakVY {
		t.Fatalf("expected hard keeper dive impulse (%d) to exceed easy keeper (%d)", hardPeakVY, easyPeakVY)
	}

	ctrlState, err := engine.New(engine.DefaultOptions(), 20)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, ctrlState)
	blueKeeper := findRoleIndex(ctrlState, 0, "keeper")
	ctrlState.Players[blueKeeper].X = -50000
	ctrlState.Players[blueKeeper].Y = 0
	ctrlState.Ball.Owner = -1
	ctrlState.Ball.LastTouchSide = 1
	ctrlState.Ball.X = -49400
	ctrlState.Ball.Y = 0
	ctrlState.Ball.Z = 500
	ctrlState.Ball.VX = -240
	ctrlState.Ball.VY = 0
	ctrlState.Ball.VZ = 0
	engine.Advance(ctrlState, ctrlState.Frame+5)
	if ctrlState.Ball.Owner != blueKeeper {
		t.Fatalf("expected blue keeper %d to catch ball, owner=%d", blueKeeper, ctrlState.Ball.Owner)
	}
	if ctrlState.Controlled[0] != blueKeeper {
		t.Fatalf("expected seat 0 to take control of keeper %d after catch, controlled=%d", blueKeeper, ctrlState.Controlled[0])
	}
	seq := ctrlState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(ctrlState, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: 1000, Buttons: 0})
	engine.Advance(ctrlState, ctrlState.Frame+65)
	if ctrlState.Ball.Owner != blueKeeper {
		t.Fatalf("expected player-controlled keeper to keep ball beyond old 28-frame auto-kick, owner=%d", ctrlState.Ball.Owner)
	}
	if ctrlState.Players[blueKeeper].X <= -48000 || ctrlState.Players[blueKeeper].Y <= 1000 {
		t.Fatalf("expected player to walk keeper inside box, pos=(%d,%d)", ctrlState.Players[blueKeeper].X, ctrlState.Players[blueKeeper].Y)
	}
	_ = engine.QueueInput(ctrlState, 0, engine.Input{Seq: seq + 1, MoveX: 1000, MoveY: 0, Buttons: engine.BtnLoft})
	engine.Advance(ctrlState, ctrlState.Frame+1)
	_ = engine.QueueInput(ctrlState, 0, engine.Input{Seq: seq + 2, MoveX: 1000, MoveY: 0, Buttons: 0})
	engine.Advance(ctrlState, ctrlState.Frame+12)
	if ctrlState.Ball.Owner == blueKeeper || ctrlState.Ball.VX <= 200 {
		t.Fatalf("expected player-triggered keeper punt downfield, ball=%+v", ctrlState.Ball)
	}
}

func TestFootballSlideTackleKnockdownFoulsCardsAndReferee(t *testing.T) {
	cleanState, err := engine.New(engine.DefaultOptions(), 33)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, cleanState)
	blueID := cleanState.Controlled[0]
	redID := cleanState.Controlled[1]
	cleanState.Players[blueID].X = 0
	cleanState.Players[blueID].Y = 0
	cleanState.Players[blueID].FacingX = 1000
	cleanState.Players[blueID].FacingY = 0
	cleanState.Ball.Owner = blueID
	cleanState.Ball.X = engine.DribbleOffset
	cleanState.Ball.Y = 0
	cleanState.Players[redID].X = 1050
	cleanState.Players[redID].Y = 0
	cleanState.Players[redID].FacingX = -1000
	cleanState.Players[redID].FacingY = 0
	_ = engine.QueueInput(cleanState, 1, engine.Input{Seq: 1, MoveX: -1000, Buttons: engine.BtnLoft})
	engine.Advance(cleanState, cleanState.Frame+10)
	if cleanState.Ball.Owner == blueID {
		t.Fatal("expected clean front slide tackle to dispossess carrier")
	}
	if cleanState.Players[blueID].Action != "fallen" {
		t.Fatalf("expected slide-tackled player to fall down (fallen), got action=%s", cleanState.Players[blueID].Action)
	}
	if cleanState.Phase != "play" {
		t.Fatalf("expected clean front ball-first slide tackle not to trigger foul, phase=%s", cleanState.Phase)
	}
	engine.Advance(cleanState, cleanState.Frame+55)
	if cleanState.Players[blueID].Action == "fallen" {
		t.Fatal("expected fallen player to recover after FallenTicks")
	}

	pressState, err := engine.New(engine.DefaultOptions(), 34)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, pressState)
	pb := pressState.Controlled[0]
	pr := pressState.Controlled[1]
	pressState.Players[pb].X = 0
	pressState.Players[pb].Y = 0
	pressState.Players[pb].FacingX = 1000
	pressState.Players[pb].FacingY = 0
	pressState.Ball.Owner = pb
	pressState.Ball.X = engine.DribbleOffset
	pressState.Ball.Y = 0
	pressState.Players[pr].X = 720
	pressState.Players[pr].Y = 0
	pressState.Players[pr].FacingX = -1000
	pressState.Players[pr].FacingY = 0
	_ = engine.QueueInput(pressState, 1, engine.Input{Seq: 1, Buttons: engine.BtnPass})
	engine.Advance(pressState, pressState.Frame+3)
	if pressState.Ball.Owner != pr {
		t.Fatalf("expected standing press poke to win ball cleanly, owner=%d", pressState.Ball.Owner)
	}
	if pressState.Players[pb].Action == "fallen" || pressState.Phase != "play" {
		t.Fatalf("standing press must not knock victim down or commit foul, action=%s phase=%s", pressState.Players[pb].Action, pressState.Phase)
	}

	foulState, err := engine.New(engine.DefaultOptions(), 35)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, foulState)
	fb := foulState.Controlled[0]
	fr := foulState.Controlled[1]
	foulState.Players[fb].X = 12000
	foulState.Players[fb].Y = 0
	foulState.Players[fb].FacingX = 1000
	foulState.Players[fb].FacingY = 0
	foulState.Ball.Owner = fb
	foulState.Ball.X = 12480
	foulState.Ball.Y = 0
	foulState.Players[fr].X = 11100
	foulState.Players[fr].Y = 0
	foulState.Players[fr].FacingX = 1000
	foulState.Players[fr].FacingY = 0
	_ = engine.QueueInput(foulState, 1, engine.Input{Seq: 1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(foulState, foulState.Frame+10)
	if foulState.Phase != "foul" {
		t.Fatalf("expected slide tackle from behind to trigger foul phase, got %s", foulState.Phase)
	}
	if foulState.Players[fb].Action != "fallen" {
		t.Fatalf("expected fouled victim to be knocked down, got %s", foulState.Players[fb].Action)
	}
	if foulState.Stats[1].Fouls < 1 || foulState.Stats[1].YellowCards < 1 || foulState.Players[fr].YellowCards != 1 {
		t.Fatalf("expected foul and yellow card recorded, stats=%+v player=%+v", foulState.Stats[1], foulState.Players[fr])
	}
	if foulState.Referee.Card != "yellow" {
		t.Fatalf("expected referee to show yellow card, ref=%+v", foulState.Referee)
	}
	engine.Advance(foulState, foulState.PhaseUntil+1)
	if foulState.Phase != "free_kick" || foulState.SetPieceSide != 0 {
		t.Fatalf("expected free_kick for blue after foul pause, phase=%s side=%d", foulState.Phase, foulState.SetPieceSide)
	}

	penState, err := engine.New(engine.DefaultOptions(), 36)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, penState)
	pBlue := penState.Controlled[0]
	pRed := penState.Controlled[1]
	penState.Players[pRed].YellowCards = 1
	penState.Players[pBlue].X = 43000
	penState.Players[pBlue].Y = 2000
	penState.Players[pBlue].FacingX = 1000
	penState.Players[pBlue].FacingY = 0
	penState.Ball.Owner = pBlue
	penState.Ball.X = 43480
	penState.Ball.Y = 2000
	penState.Players[pRed].X = 42150
	penState.Players[pRed].Y = 2000
	penState.Players[pRed].FacingX = 1000
	penState.Players[pRed].FacingY = 0
	_ = engine.QueueInput(penState, 1, engine.Input{Seq: 1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(penState, penState.Frame+10)
	if penState.Phase != "foul" || !penState.FoulIsPenalty {
		t.Fatalf("expected penalty foul inside box, phase=%s isPen=%v", penState.Phase, penState.FoulIsPenalty)
	}
	if !penState.Players[pRed].SentOff || penState.Stats[1].RedCards != 1 {
		t.Fatalf("expected second yellow to send offender off, player=%+v stats=%+v", penState.Players[pRed], penState.Stats[1])
	}
	engine.Advance(penState, penState.PhaseUntil+1)
	if penState.Phase != "penalty" || penState.SetPieceSide != 0 {
		t.Fatalf("expected penalty kick phase for blue, phase=%s side=%d", penState.Phase, penState.SetPieceSide)
	}
	redKeeper := findRoleIndex(penState, 1, "keeper")
	if penState.Controlled[1] != redKeeper {
		t.Fatalf("expected defending seat 1 to control keeper %d during penalty, controlled=%d", redKeeper, penState.Controlled[1])
	}
	if penState.Ball.X != 41500 || penState.Ball.Y != 0 {
		t.Fatalf("expected penalty ball at (41500, 0), got (%d, %d)", penState.Ball.X, penState.Ball.Y)
	}
}

func TestFootballSecondYellowDirectSendOffAndRefereeCloseUp(t *testing.T) {
	st, err := engine.New(engine.DefaultOptions(), 77)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, st)
	victimIdx := st.Controlled[0]
	offenderIdx := st.Controlled[1]
	sentCount := 0
	for i := range st.Players {
		if st.Players[i].Side == 1 && st.Players[i].Role != "keeper" && i != offenderIdx && sentCount < 4 {
			st.Players[i].SentOff = true
			sentCount++
		}
	}
	st.Players[offenderIdx].YellowCards = 1
	st.Referee.X = -40000
	st.Referee.Y = -28000
	st.Players[victimIdx].X = 12000
	st.Players[victimIdx].Y = 0
	st.Players[victimIdx].FacingX = 1000
	st.Players[victimIdx].FacingY = 0
	st.Ball.Owner = victimIdx
	st.Ball.X = 12480
	st.Ball.Y = 0
	st.Players[offenderIdx].X = 11100
	st.Players[offenderIdx].Y = 0
	st.Players[offenderIdx].FacingX = 1000
	st.Players[offenderIdx].FacingY = 0

	_ = engine.QueueInput(st, 1, engine.Input{Seq: 1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(st, st.Frame+10)

	if st.Phase != "foul" {
		t.Fatalf("expected foul phase, got %s", st.Phase)
	}
	if st.FoulCard != "second_yellow" {
		t.Fatalf("expected second_yellow foulCard, got %q", st.FoulCard)
	}
	if st.FoulActor != offenderIdx {
		t.Fatalf("expected foulActor=%d, got %d", offenderIdx, st.FoulActor)
	}
	if st.Players[offenderIdx].YellowCards != 2 || !st.Players[offenderIdx].SentOff {
		t.Fatalf("expected second yellow to record 2 yellows and immediately send off offender even with 4 prior reds, got %+v", st.Players[offenderIdx])
	}
	if st.Controlled[1] == offenderIdx {
		t.Fatalf("expected control switched away from sent-off player %d", offenderIdx)
	}
	if st.Stats[1].YellowCards < 1 || st.Stats[1].RedCards != 1 {
		t.Fatalf("expected both yellow and red stats incremented on second yellow, got %+v", st.Stats[1])
	}
	dx := int64(st.Referee.X - st.FoulSpotX)
	dy := int64(st.Referee.Y - st.FoulSpotY)
	if dx*dx+dy*dy > int64(5000)*int64(5000) {
		t.Fatalf("expected referee positioned near foul spot for close-up, ref=(%d,%d) spot=(%d,%d)", st.Referee.X, st.Referee.Y, st.FoulSpotX, st.FoulSpotY)
	}
	if st.Referee.Card != "yellow" {
		t.Fatalf("expected referee to show second yellow first during close-up, got %q", st.Referee.Card)
	}
	engine.Advance(st, st.PhaseUntil-2)
	if st.Referee.Card != "red" {
		t.Fatalf("expected referee to switch from yellow to red card during second-yellow close-up, got %q", st.Referee.Card)
	}

	mod := game.Module()
	rawMatch := encodeJSON(t, map[string]any{"schema": 1, "epoch": "0123456789abcdef01234567", "baseAt": int64(1000), "world": st})
	rawView, err := mod.View(gameapi.Match{Data: rawMatch}, 0)
	if err != nil {
		t.Fatal(err)
	}
	var view struct {
		FoulActor int    `json:"foulActor"`
		FoulCard  string `json:"foulCard"`
	}
	if err := json.Unmarshal(encodeJSON(t, rawView), &view); err != nil {
		t.Fatal(err)
	}
	if view.FoulActor != offenderIdx || view.FoulCard != "second_yellow" {
		t.Fatalf("expected view to expose foulActor=%d and foulCard=second_yellow, got actor=%d card=%q", offenderIdx, view.FoulActor, view.FoulCard)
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
	for i := range throwState.Players {
		if throwState.Players[i].Side == 1 && throwState.Players[i].Role != "keeper" {
			throwState.Players[i].X = 2000
			throwState.Players[i].Y = 23000
		}
	}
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
	if throwState.SetPieceReady {
		t.Fatal("expected throw-in taker to run over naturally instead of teleporting instantly")
	}
	takerID := throwState.SetPieceTaker
	if throwState.Players[takerID].Y > engine.PitchHalfY-3000 {
		t.Fatalf("expected taker not teleported to sideline immediately, takerY=%d", throwState.Players[takerID].Y)
	}
	arrived := false
	for range 160 {
		engine.Advance(throwState, throwState.Frame+1)
		if throwState.SetPieceReady {
			arrived = true
			break
		}
	}
	if !arrived || throwState.Ball.Owner != takerID || throwState.Ball.Z < 1700 {
		t.Fatalf("expected taker to arrive and hold ball overhead for throw-in, arrived=%v owner=%d z=%d", arrived, throwState.Ball.Owner, throwState.Ball.Z)
	}
	tSeq := throwState.Inputs[1].ReceivedSeq + 1
	_ = engine.QueueInput(throwState, 1, engine.Input{Seq: tSeq, MoveX: -500, MoveY: -1000, Buttons: engine.BtnPass})
	engine.Advance(throwState, throwState.Frame+2)
	if throwState.Players[takerID].Action != "throw_in" {
		t.Fatalf("expected overhead hand throw_in action instead of foot kick, got action=%s", throwState.Players[takerID].Action)
	}
	_ = engine.QueueInput(throwState, 1, engine.Input{Seq: tSeq + 1, MoveX: -500, MoveY: -1000, Buttons: 0})
	threwOverhead := false
	for range 14 {
		engine.Advance(throwState, throwState.Frame+1)
		if throwState.Ball.Owner == -1 && throwState.Ball.Z >= 1600 {
			threwOverhead = true
			break
		}
	}
	if !threwOverhead {
		t.Fatalf("expected throw-in ball to launch from overhead height, ball=%+v", throwState.Ball)
	}

	cornerState, err := engine.New(engine.DefaultOptions(), 27)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, cornerState)
	for i := range cornerState.Players {
		if cornerState.Players[i].Side == 0 && cornerState.Players[i].Role != "keeper" {
			cornerState.Players[i].X = 36000
			cornerState.Players[i].Y = 18000
		}
	}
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
	if cornerState.SetPieceReady {
		t.Fatal("expected corner taker to run naturally to corner flag instead of teleporting")
	}
	cornerArrived := false
	for range 220 {
		engine.Advance(cornerState, cornerState.Frame+1)
		if cornerState.SetPieceReady {
			cornerArrived = true
			break
		}
	}
	if !cornerArrived || cornerState.Ball.Owner != cornerState.SetPieceTaker {
		t.Fatalf("expected corner taker to reach corner flag, arrived=%v owner=%d taker=%d", cornerArrived, cornerState.Ball.Owner, cornerState.SetPieceTaker)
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

func TestFootballBotBylineShootingAndFull11v11Match(t *testing.T) {
	bylineCases := []struct {
		name        string
		x           int
		y           int
		prevButtons int
		wantShot    bool
	}{
		{name: "nearPostGoalLine", x: 50400, y: 3800, prevButtons: 0, wantShot: true},
		{name: "stuckHeldShootNearByline", x: 49500, y: 10500, prevButtons: engine.BtnShoot, wantShot: true},
		{name: "wideBylineCrossOrCutIn", x: 51200, y: 24500, prevButtons: engine.BtnLoft, wantShot: false},
	}
	for idx, bc := range bylineCases {
		bylineState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 180, GameSpeed: 50, Stadium: "day", Difficulty: "normal", Overtime: "draw"}, uint64(51+idx))
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, bylineState)
		carrier := bylineState.Controlled[0]
		bylineState.Players[carrier].X = bc.x
		bylineState.Players[carrier].Y = bc.y
		bylineState.Players[carrier].FacingX = 1000
		bylineState.Players[carrier].FacingY = 0
		bylineState.Ball.Owner = carrier
		bylineState.Ball.X = bc.x + engine.DribbleOffset
		bylineState.Ball.Y = bc.y
		bylineState.Inputs[0].PrevButtons = bc.prevButtons
		for i := range bylineState.Players {
			if bylineState.Players[i].Side == 1 && bylineState.Players[i].Role != "keeper" {
				bylineState.Players[i].X = 10000
				bylineState.Players[i].Y = 20000
			} else if bylineState.Players[i].Side == 0 && i != carrier && bylineState.Players[i].Role != "keeper" {
				bylineState.Players[i].X = 43000
				bylineState.Players[i].Y = 0
			}
		}
		decisive := false
		for range 80 {
			inp := engine.BotInput(bylineState, 0)
			_ = engine.QueueInput(bylineState, 0, inp)
			engine.Advance(bylineState, bylineState.Frame+1)
			if bc.wantShot && bylineState.Stats[0].Shots > 0 {
				decisive = true
				break
			}
			if !bc.wantShot && (bylineState.Stats[0].Shots > 0 || bylineState.Stats[0].Passes > 0) {
				decisive = true
				break
			}
		}
		if !decisive {
			t.Fatalf("%s: expected decisive shot/cross near byline without wiggling, pos=(%d,%d) stats=%+v", bc.name, bylineState.Players[carrier].X, bylineState.Players[carrier].Y, bylineState.Stats[0])
		}
	}

	module := game.Module()
	base := time.Unix(1700001000, 0)
	match, err := module.Start(gameapi.Context{Players: 2, Now: base, Automated: []bool{true, true}}, encodeJSON(t, map[string]any{"format": "11v11", "matchSeconds": 120, "gameSpeed": 100, "difficulty": "hard"}))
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
		t.Fatal("11v11 bot match did not finish")
	}
	if err := module.ValidateMatch(match, 2); err != nil {
		t.Fatal(err)
	}
	if actionsApplied < 50 {
		t.Fatalf("expected active bot gameplay in 11v11, got %d actions", actionsApplied)
	}
	rawView, err := module.View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	finalView := rawView.(game.View)
	totalShots := finalView.Stats[0].Shots + finalView.Stats[1].Shots
	if totalShots < 2 {
		t.Fatalf("expected active shooting in 11v11 bot match, stats=%+v", finalView.Stats)
	}
	outDir := filepath.Join("..", "..", "..", ".local", "football", "verification")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outDir, "bot-matches.json"), append(encodeJSON(t, map[string]any{
		"passed": true,
		"format": "11v11",
		"scores": match.Result.Scores,
		"draw":   match.Result.Draw,
		"stats":  finalView.Stats,
	}), '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestFootballHalftimeDrawAndGoldenGoal(t *testing.T) {
	module := game.Module()
	base := time.Unix(1700000000, 0)
	match, err := module.Start(gameapi.Context{Players: 2, Now: base}, encodeJSON(t, map[string]any{"format": "11v11", "matchSeconds": 120, "overtime": "draw"}))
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

	goldenState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 120, GameSpeed: 50, Stadium: "day", Difficulty: "normal", Overtime: "golden"}, 31)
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
		_ = engine.QueueInput(goldenState, goldenState.KickoffSide, engine.Input{Seq: 99, MoveX: -goldenState.AttackDir[goldenState.KickoffSide] * 1000, Buttons: engine.BtnPass})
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

	penState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 120, GameSpeed: 100, Stadium: "day", Difficulty: "normal", Overtime: "penalties"}, 77)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, penState)
	penState.Half = 2
	penState.AttackDir = [2]int{-1, 1}
	penState.MatchClockFrame = penState.HalfFrames*2 - 2
	engine.Advance(penState, penState.Frame+5)
	if penState.Half != 4 || penState.Phase != "shootout_aim" || penState.Shootout == nil || penState.Finished {
		t.Fatalf("expected penalty shootout entry on tie, half=%d phase=%s shootout=%+v finished=%v", penState.Half, penState.Phase, penState.Shootout, penState.Finished)
	}
	for range 3000 {
		if penState.Finished {
			break
		}
		for seat := range 2 {
			inp := engine.BotInput(penState, seat)
			_ = engine.QueueInput(penState, seat, inp)
		}
		engine.Advance(penState, penState.Frame+1)
	}
	if !penState.Finished || penState.Shootout == nil || penState.Shootout.Goals[0] == penState.Shootout.Goals[1] {
		t.Fatalf("expected penalty shootout to decide a unique winner, finished=%v shootout=%+v", penState.Finished, penState.Shootout)
	}
	if penState.Shootout.KicksTaken[0] < 3 || penState.Shootout.KicksTaken[1] < 3 {
		t.Fatalf("expected authentic multi-round penalty shootout, shootout=%+v", penState.Shootout)
	}
}

func TestFootballBallRadiusPlayerSwitch(t *testing.T) {
	st, err := engine.New(engine.DefaultOptions(), 88)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, st)
	for i := range st.Players {
		if st.Players[i].Role != "keeper" {
			st.Players[i].X = -46000
			st.Players[i].Y = -30000
			st.Players[i].VX = 0
			st.Players[i].VY = 0
		}
	}
	st.Ball.Owner = -1
	st.Ball.X = 0
	st.Ball.Y = 0
	st.Ball.Z = engine.BallRadius
	st.Ball.VX = 0
	st.Ball.VY = 0
	st.Ball.VZ = 0

	pNear := 0
	pSecond := 1
	pThird := 2
	pFarLeft := 3
	st.Controlled[0] = pFarLeft
	st.Players[pNear].X = 3000
	st.Players[pNear].Y = 0
	st.Players[pSecond].X = 7500
	st.Players[pSecond].Y = 2000
	st.Players[pThird].X = -11000
	st.Players[pThird].Y = 4000
	st.Players[pFarLeft].X = -38000
	st.Players[pFarLeft].Y = 0

	seq := st.Inputs[0].ReceivedSeq + 1
	pressSwitch := func(mx, my int) int {
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq, MoveX: mx, MoveY: my, Buttons: engine.BtnSwitch})
		seq++
		engine.Advance(st, st.Frame+1)
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq, MoveX: 0, MoveY: 0, Buttons: 0})
		seq++
		engine.Advance(st, st.Frame+1)
		return st.Controlled[0]
	}

	got1 := pressSwitch(-1000, 0)
	if got1 != pNear {
		t.Fatalf("expected Switch while holding Left to ignore direction and pick nearest to ball (%d), got %d", pNear, got1)
	}
	got2 := pressSwitch(-1000, 0)
	if got2 != pSecond {
		t.Fatalf("expected 2nd Switch in cycle window to pick 2nd nearest in ball radius (%d), got %d", pSecond, got2)
	}
	got3 := pressSwitch(1000, 0)
	if got3 != pThird {
		t.Fatalf("expected 3rd Switch in cycle window to pick 3rd nearest in ball radius (%d), got %d", pThird, got3)
	}
	got4 := pressSwitch(0, 0)
	if got4 != pNear {
		t.Fatalf("expected 4th Switch to wrap back to nearest (%d) and never jump to faraway player (%d), got %d", pNear, pFarLeft, got4)
	}
	got5 := pressSwitch(0, 0)
	if got5 != pSecond {
		t.Fatalf("expected switch to pSecond (%d), got %d", pSecond, got5)
	}
	engine.Advance(st, st.Frame+90)
	st.Players[pNear].X = 3000
	st.Players[pNear].Y = 0
	st.Players[pSecond].X = 7500
	st.Players[pSecond].Y = 2000
	st.Players[pThird].X = -11000
	st.Players[pThird].Y = 4000
	st.Ball.Owner = -1
	st.Ball.X = 0
	st.Ball.Y = 0
	st.Controlled[0] = pSecond
	gotReset := pressSwitch(0, 0)
	if gotReset != pNear {
		t.Fatalf("expected Switch after cycle window expiry to restart from nearest (%d), got %d", pNear, gotReset)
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

func TestFootballRealtimeDeferredInputAndSparseDeltaStream(t *testing.T) {
	module := game.Module()
	if module.RealtimeDeferredInput == nil {
		t.Fatal("expected RealtimeDeferredInput to prevent per-input broadcast storms in 2-player matches")
	}
	if !module.RealtimeDeferredInput(encodeJSON(t, map[string]any{"type": "input", "epoch": "0123456789abcdef01234567", "seq": 1, "moveX": 1000, "moveY": 0, "buttons": 0, "cancel": false})) {
		t.Fatal("expected ordinary movement input to be deferred until simulation tick")
	}
	if module.RealtimeDeferredInput(encodeJSON(t, map[string]any{"type": "input", "epoch": "0123456789abcdef01234567", "seq": 2, "moveX": 0, "moveY": 0, "buttons": 0, "cancel": true})) {
		t.Fatal("expected cancel release input to broadcast immediately, not defer")
	}
	if module.RealtimeDeferredInput(encodeJSON(t, map[string]any{"type": "unknown"})) {
		t.Fatal("expected unknown action not to defer")
	}

	base := time.Unix(1700003000, 0)
	opts := encodeJSON(t, engine.Options{Format: "11v11", MatchSeconds: 120, GameSpeed: 50, Stadium: "day", Difficulty: "normal", Overtime: "penalties"})
	match, err := module.Start(gameapi.Context{Players: 2, Now: base}, opts)
	if err != nil {
		t.Fatal(err)
	}

	init0, err := module.StreamView(match, 0, "")
	if err != nil || init0.Unchanged || init0.Cursor == "" {
		t.Fatalf("expected initial full stream snapshot for seat 0, err=%v unchanged=%v cursorLen=%d", err, init0.Unchanged, len(init0.Cursor))
	}
	full0, ok := init0.Data.(game.View)
	if !ok || full0.Schema != 1 || len(full0.Players) != 22 {
		t.Fatalf("expected schema 1 full view on empty cursor, got %T", init0.Data)
	}
	fullRaw, err := json.Marshal(full0)
	if err != nil {
		t.Fatal(err)
	}

	same0, err := module.StreamView(match, 0, init0.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	if !same0.Unchanged || same0.Cursor != init0.Cursor {
		t.Fatalf("expected Unchanged=true on identical match snapshot, got unchanged=%v", same0.Unchanged)
	}

	crossSeat, err := module.StreamView(match, 1, init0.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	crossView, ok := crossSeat.Data.(game.View)
	if !ok || !crossView.Recover || crossView.You != 1 {
		t.Fatalf("expected cross-seat cursor to trigger full recover view for seat 1, got %T", crossSeat.Data)
	}

	cursors := [2]string{init0.Cursor, ""}
	init1, err := module.StreamView(match, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	cursors[1] = init1.Cursor

	type wireStep struct {
		Packet   json.RawMessage `json:"packet"`
		Expected game.View       `json:"expected"`
	}
	steps := make([]wireStep, 0, 120)
	steps = append(steps, wireStep{Packet: fullRaw, Expected: full0})

	now := base
	seqs := [2]int64{0, 0}
	deltaSizes := make([]int, 0, 100)
	sawPlayDelta := false
	for tick := 1; tick <= 140; tick++ {
		if match.SystemDeadline > 0 {
			now = time.UnixMilli(match.SystemDeadline)
		} else {
			now = now.Add(34 * time.Millisecond)
		}
		if tick >= 62 && tick%3 == 0 {
			seqs[0]++
			mx := 1000
			my := 400
			btns := engine.BtnSprint
			if tick == 63 {
				mx = -1000
				my = 500
				btns = engine.BtnPass
			} else if tick == 81 {
				btns = engine.BtnPass
			} else if tick == 96 {
				btns = engine.BtnShoot
			} else if tick == 105 {
				btns = 0
			}
			in0 := encodeJSON(t, map[string]any{"type": "input", "epoch": full0.Epoch, "seq": seqs[0], "moveX": mx, "moveY": my, "buttons": btns, "cancel": false})
			match, err = module.Apply(gameapi.Context{Actor: 0, Players: 2, Now: now, InputReceivedAt: now}, match, in0)
			if err != nil {
				t.Fatal(err)
			}
			seqs[1]++
			in1 := encodeJSON(t, map[string]any{"type": "input", "epoch": full0.Epoch, "seq": seqs[1], "moveX": -1000, "moveY": -350, "buttons": engine.BtnPass, "cancel": false})
			match, err = module.Apply(gameapi.Context{Actor: 1, Players: 2, Now: now, InputReceivedAt: now}, match, in1)
			if err != nil {
				t.Fatal(err)
			}
		}
		match, err = module.OnTimer(gameapi.Context{Players: 2, Now: now}, match)
		if err != nil {
			t.Fatal(err)
		}
		res0, err := module.StreamView(match, 0, cursors[0])
		if err != nil {
			t.Fatal(err)
		}
		if res0.Unchanged {
			continue
		}
		cursors[0] = res0.Cursor
		delta0, ok := res0.Data.(game.DeltaView)
		if !ok || delta0.Schema != 2 {
			t.Fatalf("tick %d: expected schema 2 DeltaView, got %T", tick, res0.Data)
		}
		rawDelta, err := json.Marshal(delta0)
		if err != nil {
			t.Fatal(err)
		}
		expectedRaw, err := module.View(match, 0)
		if err != nil {
			t.Fatal(err)
		}
		expectedView := expectedRaw.(game.View)
		if expectedView.Phase == "play" {
			sawPlayDelta = true
			deltaSizes = append(deltaSizes, len(rawDelta))
		}
		steps = append(steps, wireStep{Packet: rawDelta, Expected: expectedView})

		res1, err := module.StreamView(match, 1, cursors[1])
		if err != nil {
			t.Fatal(err)
		}
		if !res1.Unchanged {
			cursors[1] = res1.Cursor
			if _, ok := res1.Data.(game.DeltaView); !ok {
				t.Fatalf("tick %d: expected seat 1 DeltaView, got %T", tick, res1.Data)
			}
		}
	}
	if !sawPlayDelta || len(deltaSizes) < 30 {
		t.Fatalf("expected >= 30 active-play delta frames, got %d", len(deltaSizes))
	}
	total := 0
	maxSize := 0
	for _, size := range deltaSizes {
		total += size
		if size > maxSize {
			maxSize = size
		}
	}
	avgSize := total / len(deltaSizes)
	t.Logf("football stream payload bytes: full=%d activeDeltaAvg=%d activeDeltaMax=%d frames=%d", len(fullRaw), avgSize, maxSize, len(deltaSizes))
	if avgSize*6 >= len(fullRaw) || avgSize > 900 || maxSize > 1600 {
		t.Fatalf("delta payload too large: full=%d avg=%d max=%d (want avg<900, avg*6<full, max<=1600)", len(fullRaw), avgSize, maxSize)
	}

	var st struct {
		Schema int          `json:"schema"`
		Epoch  string       `json:"epoch"`
		BaseAt int64        `json:"baseAt"`
		World  engine.State `json:"world"`
	}
	if err := json.Unmarshal(match.Data, &st); err != nil {
		t.Fatal(err)
	}
	st.World.Half = 2
	st.World.AttackDir = [2]int{-1, 1}
	st.World.MatchClockFrame = st.World.HalfFrames*2 - 1
	engine.Advance(&st.World, st.World.Frame+4)
	if st.World.Shootout == nil {
		t.Fatalf("expected shootout entry, phase=%s half=%d", st.World.Phase, st.World.Half)
	}
	match.Data = encodeJSON(t, st)
	soRes, err := module.StreamView(match, 0, cursors[0])
	if err != nil {
		t.Fatal(err)
	}
	soDelta, ok := soRes.Data.(game.DeltaView)
	if !ok || soDelta.Schema != 2 {
		t.Fatalf("expected DeltaView on shootout transition, got %T", soRes.Data)
	}
	soRaw, err := json.Marshal(soDelta)
	if err != nil {
		t.Fatal(err)
	}
	soExpRaw, err := module.View(match, 0)
	if err != nil {
		t.Fatal(err)
	}
	steps = append(steps, wireStep{Packet: soRaw, Expected: soExpRaw.(game.View)})

	payload, err := json.Marshal(steps)
	if err != nil {
		t.Fatal(err)
	}
	script := `
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeFootballStreamData } from "./games/football/web/stream-delta.ts";
const steps = JSON.parse(readFileSync(0, "utf8"));
let current;
for (let i = 0; i < steps.length; i += 1) {
  const { packet, expected } = steps[i];
  const prevEventId = current ? current.eventId : 0;
  current = mergeFootballStreamData(current, packet);
  const expEvents = i === 0 ? expected.events : (expected.events || []).filter(e => e.id > prevEventId);
  const normalized = { ...expected, events: expEvents, recover: Boolean(expected.recover) };
  const actual = { ...current, recover: Boolean(current.recover) };
  assert.deepEqual(actual, normalized, "mismatch at step " + i + " frame=" + expected.frame);
}
`
	cmd := exec.Command("node", "--experimental-strip-types", "--input-type=module", "-e", script)
	cmd.Dir = repoRoot(t)
	cmd.Stdin = bytes.NewReader(payload)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("cross-language Go->TS delta reconstruction failed: %v\n%s", err, string(out))
	}
}

func TestFootballNoStealFromBehind(t *testing.T) {
	st, err := engine.New(engine.DefaultOptions(), 201)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, st)
	carrier := st.Controlled[0]
	chaser := st.Controlled[1]
	for i := range st.Players {
		if i != carrier && i != chaser && st.Players[i].Role != "keeper" {
			st.Players[i].X = -45000
			st.Players[i].Y = -28000
		}
	}
	st.Players[carrier].X = 0
	st.Players[carrier].Y = 0
	st.Players[carrier].FacingX = 1000
	st.Players[carrier].FacingY = 0
	st.Ball.Owner = carrier
	st.Ball.X = engine.DribbleOffset
	st.Ball.Y = 0

	st.Players[chaser].X = -680
	st.Players[chaser].Y = 0
	st.Players[chaser].FacingX = 1000
	st.Players[chaser].FacingY = 0
	seq0 := st.Inputs[0].ReceivedSeq + 1
	seq1 := st.Inputs[1].ReceivedSeq + 1
	_ = engine.QueueInput(st, 0, engine.Input{Seq: seq0, MoveX: 1000, MoveY: 0, Buttons: 0})
	_ = engine.QueueInput(st, 1, engine.Input{Seq: seq1, MoveX: 1000, MoveY: 0, Buttons: engine.BtnPass | engine.BtnSprint})
	for range 12 {
		engine.Advance(st, st.Frame+1)
		if st.Ball.Owner != carrier {
			t.Fatalf("standing poke from directly behind must NOT steal ball, owner=%d carrier=(%d,%d) chaser=(%d,%d)", st.Ball.Owner, st.Players[carrier].X, st.Players[carrier].Y, st.Players[chaser].X, st.Players[chaser].Y)
		}
	}

	st.Players[carrier].X = 10000
	st.Players[carrier].Y = 0
	st.Players[carrier].VX = 0
	st.Players[carrier].VY = 0
	st.Players[carrier].FacingX = 1000
	st.Players[carrier].FacingY = 0
	st.Ball.Owner = carrier
	st.Ball.X = 10480
	st.Ball.Y = 0
	st.Players[chaser].X = 9550
	st.Players[chaser].Y = 480
	st.Players[chaser].FacingX = 707
	st.Players[chaser].FacingY = -707
	_ = engine.QueueInput(st, 0, engine.Input{Seq: seq0 + 1, MoveX: 1000, MoveY: 0, Buttons: 0})
	_ = engine.QueueInput(st, 1, engine.Input{Seq: seq1 + 1, MoveX: 707, MoveY: -707, Buttons: engine.BtnPass})
	engine.Advance(st, st.Frame+4)
	if st.Ball.Owner != carrier {
		t.Fatalf("standing poke from rear-diagonal must NOT steal ball, owner=%d", st.Ball.Owner)
	}

	botState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 180, GameSpeed: 50, Stadium: "day", Difficulty: "hard", Overtime: "draw"}, 202)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, botState)
	bc := botState.Controlled[0]
	bd := botState.Controlled[1]
	for i := range botState.Players {
		if i != bc && i != bd && botState.Players[i].Role != "keeper" {
			botState.Players[i].X = -45000
			botState.Players[i].Y = -28000
		}
	}
	botState.Players[bc].X = 0
	botState.Players[bc].Y = 0
	botState.Players[bc].FacingX = 1000
	botState.Players[bc].FacingY = 0
	botState.Ball.Owner = bc
	botState.Ball.X = engine.DribbleOffset
	botState.Ball.Y = 0
	botState.Players[bd].X = -700
	botState.Players[bd].Y = 0
	botState.Players[bd].FacingX = 1000
	botState.Players[bd].FacingY = 0
	bSeq0 := botState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(botState, 0, engine.Input{Seq: bSeq0, MoveX: 1000, MoveY: 0, Buttons: 0})
	for range 10 {
		bi := engine.BotInput(botState, 1)
		_ = engine.QueueInput(botState, 1, bi)
		engine.Advance(botState, botState.Frame+1)
		if botState.Ball.Owner == bd {
			t.Fatalf("hard bot chasing directly behind carrier must NOT steal ball through carrier's back, carrier=(%d,%d) bot=(%d,%d)", botState.Players[bc].X, botState.Players[bc].Y, botState.Players[bd].X, botState.Players[bd].Y)
		}
	}
}

func TestFootballTwoManKickoffAndBotKickoff(t *testing.T) {
	st, err := engine.New(engine.DefaultOptions(), 205)
	if err != nil {
		t.Fatal(err)
	}
	engine.Advance(st, st.PhaseUntil)
	if st.Phase != "kickoff" || st.KickoffSide != 0 {
		t.Fatalf("expected blue kickoff, phase=%s side=%d", st.Phase, st.KickoffSide)
	}
	nearCenterCount := 0
	for _, p := range st.Players {
		if p.Side == 0 && p.Role != "keeper" {
			dx := int64(p.X)
			dy := int64(p.Y)
			if dx*dx+dy*dy <= int64(5000)*int64(5000) {
				nearCenterCount++
			}
		}
	}
	if nearCenterCount < 2 {
		t.Fatalf("expected two kickoff players near center spot, got %d", nearCenterCount)
	}
	takerID := st.SetPieceTaker
	startX, startY := st.Players[takerID].X, st.Players[takerID].Y
	_ = engine.QueueInput(st, 0, engine.Input{Seq: 1, MoveX: 1000, MoveY: 0, Buttons: engine.BtnSprint})
	engine.Advance(st, st.Frame+6)
	if st.Phase != "kickoff" || st.Players[takerID].X != startX || st.Players[takerID].Y != startY {
		t.Fatalf("kickoff taker must NOT dribble directly without passing, phase=%s pos=(%d,%d)", st.Phase, st.Players[takerID].X, st.Players[takerID].Y)
	}

	botKick, err := engine.New(engine.DefaultOptions(), 206)
	if err != nil {
		t.Fatal(err)
	}
	engine.Advance(botKick, botKick.PhaseUntil)
	taker0 := botKick.SetPieceTaker
	kicked := false
	partnerReceived := false
	for range 60 {
		bi := engine.BotInput(botKick, 0)
		_ = engine.QueueInput(botKick, 0, bi)
		engine.Advance(botKick, botKick.Frame+1)
		if !kicked && botKick.Ball.Owner == -1 {
			kicked = true
			if botKick.Ball.VX > 100 {
				t.Fatalf("bot kickoff must pass back/sideways to kickoff partner, NOT forward to opponent, vx=%d vy=%d", botKick.Ball.VX, botKick.Ball.VY)
			}
		}
		if kicked && botKick.Ball.Owner >= 0 {
			owner := botKick.Players[botKick.Ball.Owner]
			if owner.Side != 0 || owner.ID == taker0 {
				t.Fatalf("bot kickoff must be received by own teammate (not opponent and not double-touched by taker), owner=%d side=%d taker=%d", owner.ID, owner.Side, taker0)
			}
			partnerReceived = true
			break
		}
	}
	if !kicked || !partnerReceived {
		t.Fatalf("expected bot 2-man kickoff pass received by partner, kicked=%v received=%v ball=%+v", kicked, partnerReceived, botKick.Ball)
	}
}

func TestFootballFreeKickWallAttackersAndBotStrategy(t *testing.T) {
	fkState, err := engine.New(engine.DefaultOptions(), 210)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, fkState)
	victim := fkState.Controlled[0]
	offender := fkState.Controlled[1]
	fkState.Players[victim].X = 29000
	fkState.Players[victim].Y = 3000
	fkState.Players[victim].FacingX = 1000
	fkState.Players[victim].FacingY = 0
	fkState.Ball.Owner = victim
	fkState.Ball.X = 29480
	fkState.Ball.Y = 3000
	fkState.Players[offender].X = 28100
	fkState.Players[offender].Y = 3000
	fkState.Players[offender].FacingX = 1000
	fkState.Players[offender].FacingY = 0
	seq1 := fkState.Inputs[1].ReceivedSeq + 1
	_ = engine.QueueInput(fkState, 1, engine.Input{Seq: seq1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(fkState, fkState.Frame+10)
	if fkState.Phase != "foul" {
		t.Fatalf("expected foul phase, got %s", fkState.Phase)
	}
	engine.Advance(fkState, fkState.PhaseUntil+1)
	if fkState.Phase != "free_kick" || fkState.SetPieceSide != 0 {
		t.Fatalf("expected blue free_kick near penalty box, phase=%s side=%d", fkState.Phase, fkState.SetPieceSide)
	}

	countWall := func(st *engine.State) int {
		count := 0
		for _, p := range st.Players {
			if p.Side == 1 && p.Role != "keeper" && !p.SentOff {
				dx := int64(p.X - st.SetPieceX)
				dy := int64(p.Y - st.SetPieceY)
				d := dx*dx + dy*dy
				if d >= int64(8400)*int64(8400) && d <= int64(10800)*int64(10800) && p.X > st.SetPieceX+6000 {
					count++
				}
			}
		}
		return count
	}
	initialWall := countWall(fkState)
	if initialWall < 3 {
		t.Fatalf("expected at least 3-man wall for edge-of-box free kick, got %d", initialWall)
	}
	engine.Advance(fkState, fkState.Frame+40)
	afterWall := countWall(fkState)
	if afterWall < 3 {
		t.Fatalf("wall must NOT scatter while waiting for free kick, before=%d after40Ticks=%d", initialWall, afterWall)
	}
	attackersUp := 0
	for _, p := range fkState.Players {
		if p.Side == 0 && p.ID != fkState.SetPieceTaker && p.Role != "keeper" && !p.SentOff && p.X >= 31000 {
			attackersUp++
		}
	}
	if attackersUp < 3 {
		t.Fatalf("expected attacking teammates to push up into box/attacking zone during free kick, got %d", attackersUp)
	}

	shotSeen := false
	for range 120 {
		bi := engine.BotInput(fkState, 0)
		_ = engine.QueueInput(fkState, 0, bi)
		engine.Advance(fkState, fkState.Frame+1)
		if fkState.Stats[0].Shots > 0 {
			shotSeen = true
			break
		}
	}
	if !shotSeen {
		t.Fatalf("expected bot taking 23.5m free kick to charge and take direct shot, stats=%+v phase=%s", fkState.Stats[0], fkState.Phase)
	}

	deepFK, err := engine.New(engine.DefaultOptions(), 211)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, deepFK)
	dv := deepFK.Controlled[0]
	do := deepFK.Controlled[1]
	deepFK.Players[dv].X = -22000
	deepFK.Players[dv].Y = 0
	deepFK.Players[dv].FacingX = 1000
	deepFK.Players[dv].FacingY = 0
	deepFK.Ball.Owner = dv
	deepFK.Ball.X = -21520
	deepFK.Ball.Y = 0
	deepFK.Players[do].X = -22900
	deepFK.Players[do].Y = 0
	deepFK.Players[do].FacingX = 1000
	deepFK.Players[do].FacingY = 0
	dSeq1 := deepFK.Inputs[1].ReceivedSeq + 1
	_ = engine.QueueInput(deepFK, 1, engine.Input{Seq: dSeq1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(deepFK, deepFK.Frame+10)
	engine.Advance(deepFK, deepFK.PhaseUntil+1)
	if deepFK.Phase != "free_kick" {
		t.Fatalf("expected deep free_kick, got %s", deepFK.Phase)
	}
	deepPassKind := ""
	deepReceivedByOwn := false
	for range 160 {
		bi := engine.BotInput(deepFK, 0)
		_ = engine.QueueInput(deepFK, 0, bi)
		engine.Advance(deepFK, deepFK.Frame+1)
		if deepPassKind == "" && deepFK.Ball.Owner == -1 && deepFK.Ball.PassKind != "" {
			deepPassKind = deepFK.Ball.PassKind
		}
		if deepPassKind != "" && deepFK.Ball.Owner >= 0 {
			if deepFK.Players[deepFK.Ball.Owner].Side == 0 {
				deepReceivedByOwn = true
			}
			break
		}
	}
	if deepPassKind != "pass" || !deepReceivedByOwn {
		t.Fatalf("expected bot deep own-half free kick to play smart short pass to teammate instead of blind punt, passKind=%q ownReceived=%v", deepPassKind, deepReceivedByOwn)
	}
}

func TestFootballLoftChargeGoalKickAndAerialHeaders(t *testing.T) {
	runFreeLoft := func(chargeTicks int) (int, int) {
		st, err := engine.New(engine.DefaultOptions(), 220)
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, st)
		pID := st.Controlled[0]
		for i := range st.Players {
			if i != pID {
				st.Players[i].X = -46000
				st.Players[i].Y = -28000
			}
		}
		st.Players[pID].X = -30000
		st.Players[pID].Y = 0
		st.Players[pID].VX = 0
		st.Players[pID].VY = 0
		st.Players[pID].FacingX = 1000
		st.Players[pID].FacingY = 0
		st.Ball.Owner = pID
		st.Ball.X = -29520
		st.Ball.Y = 0
		st.Ball.Z = engine.BallRadius
		seq := st.Inputs[0].ReceivedSeq + 1
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: 0, Buttons: engine.BtnLoft})
		for range chargeTicks {
			engine.Advance(st, st.Frame+1)
		}
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq + 1, MoveX: 1000, MoveY: 0, Buttons: 0})
		peakZ := 0
		landX := -30000
		launched := false
		for range 120 {
			engine.Advance(st, st.Frame+1)
			if st.Ball.Owner == -1 {
				launched = true
			}
			if launched {
				if st.Ball.Z > peakZ {
					peakZ = st.Ball.Z
				}
				if st.Ball.Z == engine.BallRadius && peakZ > 500 {
					landX = st.Ball.X
					break
				}
			}
		}
		return peakZ, landX - (-30000)
	}
	shortPeak, shortDist := runFreeLoft(4)
	fullPeak, fullDist := runFreeLoft(46)
	if fullPeak <= shortPeak+2500 || fullDist <= shortDist+15000 {
		t.Fatalf("full loft charge must launch dramatically higher and farther than short tap: short=(peak=%d,dist=%d) full=(peak=%d,dist=%d)", shortPeak, shortDist, fullPeak, fullDist)
	}

	gkState, err := engine.New(engine.DefaultOptions(), 221)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, gkState)
	gkState.Ball.Owner = -1
	gkState.Ball.LastTouchSide = 1
	gkState.Ball.X = -engine.PitchHalfX + 100
	gkState.Ball.Y = 10000
	gkState.Ball.Z = engine.BallRadius
	gkState.Ball.VX = -400
	gkState.Ball.VY = 0
	engine.Advance(gkState, gkState.Frame+2)
	if gkState.Phase != "goal_kick" || gkState.SetPieceSide != 0 {
		t.Fatalf("expected blue goal_kick, phase=%s side=%d", gkState.Phase, gkState.SetPieceSide)
	}
	gkPeakZ := 0
	gkMaxX := -engine.PitchHalfX
	kickedGK := false
	for range 170 {
		bi := engine.BotInput(gkState, 0)
		_ = engine.QueueInput(gkState, 0, bi)
		engine.Advance(gkState, gkState.Frame+1)
		if gkState.Phase == "play" && gkState.Ball.Owner == -1 {
			kickedGK = true
		}
		if kickedGK {
			if gkState.Ball.Z > gkPeakZ {
				gkPeakZ = gkState.Ball.Z
			}
			if gkState.Ball.X > gkMaxX {
				gkMaxX = gkState.Ball.X
			}
		}
	}
	if !kickedGK || gkPeakZ < 5500 || gkMaxX < -2000 {
		t.Fatalf("goal kick must be a booming high punt toward/past halfway, kicked=%v peakZ=%d maxX=%d", kickedGK, gkPeakZ, gkMaxX)
	}

	headState, err := engine.New(engine.DefaultOptions(), 222)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, headState)
	attacker := headState.Controlled[0]
	defender := headState.Controlled[1]
	for i := range headState.Players {
		if i != attacker && i != defender && headState.Players[i].Role != "keeper" {
			headState.Players[i].X = -42000
			headState.Players[i].Y = -28000
		}
	}
	headState.Players[attacker].X = 41500
	headState.Players[attacker].Y = 0
	headState.Players[attacker].FacingX = 1000
	headState.Players[attacker].FacingY = 0
	headState.Players[defender].X = 42300
	headState.Players[defender].Y = 300
	headState.Players[defender].FacingX = -1000
	headState.Players[defender].FacingY = 0
	headState.Ball.Owner = -1
	headState.Ball.LastTouchSide = 0
	headState.Ball.PassKind = "loft"
	headState.Ball.PassTarget = attacker
	headState.Ball.PassTargetX = 41500
	headState.Ball.PassTargetY = 0
	headState.Ball.X = 41500
	headState.Ball.Y = 200
	headState.Ball.Z = 2250
	headState.Ball.VX = 0
	headState.Ball.VY = -30
	headState.Ball.VZ = -90
	hSeq := headState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(headState, 0, engine.Input{Seq: hSeq, MoveX: 1000, MoveY: 700, Buttons: engine.BtnShoot})
	sawHeaderAction := false
	sawHeaderEvent := false
	for range 25 {
		engine.Advance(headState, headState.Frame+1)
		if headState.Players[attacker].Action == "header" || headState.Players[defender].Action == "header" {
			sawHeaderAction = true
		}
		for _, ev := range headState.Events {
			if ev.Kind == "header" {
				sawHeaderEvent = true
			}
		}
		if sawHeaderAction && sawHeaderEvent {
			break
		}
	}
	if !sawHeaderAction || !sawHeaderEvent {
		t.Fatalf("expected aerial header duel with header action and event, action=%v event=%v ball=%+v", sawHeaderAction, sawHeaderEvent, headState.Ball)
	}
}

func TestFootballBackPassViolationAndHeaderException(t *testing.T) {
	footState, err := engine.New(engine.DefaultOptions(), 230)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, footState)
	blueKeeper := findRoleIndex(footState, 0, "keeper")
	blueDef := footState.Controlled[0]
	for i := range footState.Players {
		if i != blueKeeper && i != blueDef {
			footState.Players[i].X = 35000
			footState.Players[i].Y = 22000
		}
	}
	footState.Players[blueKeeper].X = -49500
	footState.Players[blueKeeper].Y = 0
	footState.Players[blueDef].X = -41000
	footState.Players[blueDef].Y = 0
	footState.Players[blueDef].FacingX = -1000
	footState.Players[blueDef].FacingY = 0
	footState.Ball.Owner = blueDef
	footState.Ball.X = -41480
	footState.Ball.Y = 0
	footState.Ball.Z = engine.BallRadius
	seq := footState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(footState, 0, engine.Input{Seq: seq, MoveX: -1000, MoveY: 0, Buttons: engine.BtnPass})
	engine.Advance(footState, footState.Frame+1)
	_ = engine.QueueInput(footState, 0, engine.Input{Seq: seq + 1})
	receivedFoot := false
	for range 45 {
		engine.Advance(footState, footState.Frame+1)
		if footState.Ball.Owner == blueKeeper {
			receivedFoot = true
			break
		}
	}
	if !receivedFoot {
		t.Fatalf("expected keeper to receive ground foot back-pass at feet, ball=%+v", footState.Ball)
	}
	if footState.Players[blueKeeper].KeeperHold != 0 || footState.Ball.Z != engine.BallRadius {
		t.Fatalf("keeper must NOT pick up teammate foot back-pass in hands, keeperHold=%d ballZ=%d", footState.Players[blueKeeper].KeeperHold, footState.Ball.Z)
	}

	violState, err := engine.New(engine.DefaultOptions(), 231)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, violState)
	vk := findRoleIndex(violState, 0, "keeper")
	vd := violState.Controlled[0]
	for i := range violState.Players {
		if i != vk && i != vd {
			violState.Players[i].X = 35000
			violState.Players[i].Y = 22000
		}
	}
	violState.Players[vk].X = -49500
	violState.Players[vk].Y = 0
	violState.Players[vd].X = -42500
	violState.Players[vd].Y = 0
	violState.Players[vd].FacingX = -1000
	violState.Players[vd].FacingY = 0
	violState.Ball.Owner = vd
	violState.Ball.X = -42980
	violState.Ball.Y = 0
	violState.Ball.Z = engine.BallRadius
	vSeq := violState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(violState, 0, engine.Input{Seq: vSeq, MoveX: -1000, MoveY: 0, Buttons: engine.BtnLoft})
	engine.Advance(violState, violState.Frame+4)
	_ = engine.QueueInput(violState, 0, engine.Input{Seq: vSeq + 1, MoveX: -1000, MoveY: 0, Buttons: 0})
	sawBackpassViolation := false
	for range 55 {
		engine.Advance(violState, violState.Frame+1)
		if violState.Phase == "backpass" {
			sawBackpassViolation = true
			break
		}
	}
	if !sawBackpassViolation {
		t.Fatalf("expected back-pass violation when keeper catches aerial foot loft from teammate, phase=%s keeperHold=%d ball=%+v", violState.Phase, violState.Players[vk].KeeperHold, violState.Ball)
	}
	engine.Advance(violState, violState.PhaseUntil+1)
	if violState.Phase != "free_kick" || violState.SetPieceSide != 1 {
		t.Fatalf("expected opponent indirect free_kick after back-pass violation, phase=%s side=%d", violState.Phase, violState.SetPieceSide)
	}

	headBackState, err := engine.New(engine.DefaultOptions(), 232)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, headBackState)
	hk := findRoleIndex(headBackState, 0, "keeper")
	hd := headBackState.Controlled[0]
	for i := range headBackState.Players {
		if i != hk && i != hd {
			headBackState.Players[i].X = 35000
			headBackState.Players[i].Y = 22000
		}
	}
	headBackState.Players[hk].X = -49500
	headBackState.Players[hk].Y = 0
	headBackState.Players[hd].X = -44000
	headBackState.Players[hd].Y = 0
	headBackState.Players[hd].FacingX = -1000
	headBackState.Players[hd].FacingY = 0
	headBackState.Ball.Owner = -1
	headBackState.Ball.LastTouchSide = 1
	headBackState.Ball.X = -44000
	headBackState.Ball.Y = 0
	headBackState.Ball.Z = 2050
	headBackState.Ball.VX = -20
	headBackState.Ball.VY = 0
	headBackState.Ball.VZ = -60
	hbSeq := headBackState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(headBackState, 0, engine.Input{Seq: hbSeq, MoveX: -1000, MoveY: 0, Buttons: engine.BtnPass})
	engine.Advance(headBackState, headBackState.Frame+1)
	_ = engine.QueueInput(headBackState, 0, engine.Input{Seq: hbSeq + 1})
	caughtLegalHeader := false
	for range 55 {
		engine.Advance(headBackState, headBackState.Frame+1)
		if headBackState.Phase == "backpass" {
			t.Fatal("teammate HEADER back to own keeper must be legal, not a back-pass violation")
		}
		if headBackState.Ball.Owner == hk && headBackState.Players[hk].KeeperHold > 0 {
			caughtLegalHeader = true
			break
		}
	}
	if !caughtLegalHeader {
		t.Fatalf("expected keeper to legally catch & hold teammate header back-pass, owner=%d hold=%d phase=%s ball=%+v", headBackState.Ball.Owner, headBackState.Players[hk].KeeperHold, headBackState.Phase, headBackState.Ball)
	}
}

func TestFootballFineKeeperReachParryAndShotScoring(t *testing.T) {
	closeGoals := 0
	for i := range 6 {
		st, err := engine.New(engine.DefaultOptions(), uint64(240+i))
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, st)
		shooter := st.Controlled[0]
		rk := findRoleIndex(st, 1, "keeper")
		for p := range st.Players {
			if p == shooter {
				st.Players[p].X = 39500
				st.Players[p].Y = -3200 + (i%2)*6400
				st.Players[p].FacingX = 1000
				st.Players[p].FacingY = 0
			} else if p == rk {
				st.Players[p].X = 50200
				st.Players[p].Y = 0
			} else {
				st.Players[p].X = -45000
				st.Players[p].Y = -28000
			}
		}
		st.Ball.Owner = shooter
		st.Ball.X = st.Players[shooter].X + engine.DribbleOffset
		st.Ball.Y = st.Players[shooter].Y
		aimY := 1000
		if st.Players[shooter].Y > 0 {
			aimY = -1000
		}
		seq := st.Inputs[0].ReceivedSeq + 1
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: engine.BtnShoot})
		for range 26 {
			engine.Advance(st, st.Frame+1)
		}
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq + 1, MoveX: 1000, MoveY: aimY, Buttons: 0})
		for range 60 {
			engine.Advance(st, st.Frame+1)
			if st.Score[0] > 0 || st.Stats[1].Saves > 0 || st.Phase != "play" {
				break
			}
		}
		if st.Score[0] > 0 {
			closeGoals++
		} else {
			t.Logf("close shot %d missed: phase=%s saves=%d ball=%+v shooter=(%d,%d) keeper=(%d,%d,act=%s)", i, st.Phase, st.Stats[1].Saves, st.Ball, st.Players[shooter].X, st.Players[shooter].Y, st.Players[rk].X, st.Players[rk].Y, st.Players[rk].Action)
		}
	}
	if closeGoals < 4 {
		t.Fatalf("close-range far-corner finishes should score reliably against normal keeper, got %d/6", closeGoals)
	}

	edgeLongGoals := 0
	for i := range 6 {
		st, err := engine.New(engine.DefaultOptions(), uint64(250+i))
		if err != nil {
			t.Fatal(err)
		}
		stepToPlay(t, st)
		shooter := st.Controlled[0]
		rk := findRoleIndex(st, 1, "keeper")
		for p := range st.Players {
			if p == shooter {
				st.Players[p].X = 31000
				st.Players[p].Y = -4500 + (i%2)*9000
				st.Players[p].FacingX = 1000
				st.Players[p].FacingY = 0
			} else if p == rk {
				st.Players[p].X = 50200
				st.Players[p].Y = 0
			} else {
				st.Players[p].X = -45000
				st.Players[p].Y = -28000
			}
		}
		st.Ball.Owner = shooter
		st.Ball.X = st.Players[shooter].X + engine.DribbleOffset
		st.Ball.Y = st.Players[shooter].Y
		aimY := 1000
		if st.Players[shooter].Y > 0 {
			aimY = -1000
		}
		seq := st.Inputs[0].ReceivedSeq + 1
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: aimY, Buttons: engine.BtnShoot})
		for range 36 {
			engine.Advance(st, st.Frame+1)
		}
		_ = engine.QueueInput(st, 0, engine.Input{Seq: seq + 1, MoveX: 1000, MoveY: aimY, Buttons: 0})
		for range 75 {
			engine.Advance(st, st.Frame+1)
			if st.Score[0] > 0 || st.Stats[1].Saves > 0 || st.Phase != "play" {
				break
			}
		}
		if st.Score[0] > 0 {
			edgeLongGoals++
		}
	}
	if edgeLongGoals < 2 {
		t.Fatalf("edge-of-box corner long shots should beat normal keeper meaningfully, got %d/6", edgeLongGoals)
	}

	parryState, err := engine.New(engine.DefaultOptions(), 260)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, parryState)
	pk := findRoleIndex(parryState, 1, "keeper")
	for p := range parryState.Players {
		if p == pk {
			parryState.Players[p].X = 50200
			parryState.Players[p].Y = 0
		} else {
			parryState.Players[p].X = -45000
			parryState.Players[p].Y = -28000
		}
	}
	parryState.Ball.Owner = -1
	parryState.Ball.LastTouchSide = 0
	parryState.Ball.X = 32000
	parryState.Ball.Y = 2150
	parryState.Ball.Z = 800
	parryState.Ball.VX = 920
	parryState.Ball.VY = 0
	parryState.Ball.VZ = 30
	for range 32 {
		engine.Advance(parryState, parryState.Frame+1)
		if parryState.Stats[1].Saves > 0 {
			if parryState.Ball.Owner == pk || parryState.Players[pk].KeeperHold > 0 {
				t.Fatalf("diving far-corner save must PARRY/deflect ball, NOT cleanly catch & hug it, owner=%d hold=%d", parryState.Ball.Owner, parryState.Players[pk].KeeperHold)
			}
			break
		}
	}
	if parryState.Stats[1].Saves == 0 {
		t.Fatalf("expected keeper diving parry save on reachable 21.5m corner shot, score=%v ball=%+v", parryState.Score, parryState.Ball)
	}
}

func TestFootballOffsideRuleAndHighDefensiveLine(t *testing.T) {
	lineState, err := engine.New(engine.DefaultOptions(), 270)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, lineState)
	carrier := lineState.Controlled[0]
	lineState.Players[carrier].X = -12000
	lineState.Players[carrier].Y = 0
	lineState.Ball.Owner = carrier
	lineState.Ball.X = -11520
	lineState.Ball.Y = 0
	engine.Advance(lineState, lineState.Frame+90)
	redDefSumX := 0
	redDefCount := 0
	for _, p := range lineState.Players {
		if p.Side == 1 && p.Role == "defender" {
			redDefSumX += p.X
			redDefCount++
		}
	}
	avgDefX := redDefSumX / max(redDefCount, 1)
	if avgDefX > 25000 {
		t.Fatalf("defensive line should push up toward midfield when ball is in opponent half instead of retreating to box, avgDefX=%d", avgDefX)
	}

	offState, err := engine.New(engine.DefaultOptions(), 271)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, offState)
	passer := 4
	offsideStriker := 0
	offState.Controlled[0] = passer
	for i := range offState.Players {
		p := &offState.Players[i]
		if i == passer {
			p.X = 12000
			p.Y = 0
			p.FacingX = 1000
			p.FacingY = 0
		} else if i == offsideStriker {
			p.X = 33000
			p.Y = 0
			p.VX = 0
			p.VY = 0
		} else if p.Side == 1 && p.Role != "keeper" {
			p.X = 25000
			p.Y = 12000
		} else if p.Role != "keeper" {
			p.X = -25000
			p.Y = -20000
		}
	}
	offState.Ball.Owner = passer
	offState.Ball.X = 12480
	offState.Ball.Y = 0
	seq := offState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(offState, 0, engine.Input{Seq: seq, MoveX: 1000, MoveY: 0, Buttons: engine.BtnPass})
	engine.Advance(offState, offState.Frame+1)
	_ = engine.QueueInput(offState, 0, engine.Input{Seq: seq + 1})
	calledOffside := false
	for range 65 {
		engine.Advance(offState, offState.Frame+1)
		if offState.Phase == "offside" {
			calledOffside = true
			break
		}
	}
	if !calledOffside {
		t.Fatalf("expected offside phase when offside striker receives pass behind last defender, phase=%s ball=%+v", offState.Phase, offState.Ball)
	}
	if offState.Stats[0].Fouls != 0 || offState.Stats[0].YellowCards != 0 {
		t.Fatalf("offside must not record foul or card, stats=%+v", offState.Stats[0])
	}
	engine.Advance(offState, offState.PhaseUntil+1)
	if offState.Phase != "free_kick" || offState.SetPieceSide != 1 {
		t.Fatalf("expected defending free_kick after offside, phase=%s side=%d", offState.Phase, offState.SetPieceSide)
	}

	onState, err := engine.New(engine.DefaultOptions(), 272)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, onState)
	onPasser := 4
	onStriker := 0
	onState.Controlled[0] = onPasser
	for i := range onState.Players {
		p := &onState.Players[i]
		if i == onPasser {
			p.X = 12000
			p.Y = 0
			p.FacingX = 1000
			p.FacingY = 0
		} else if i == onStriker {
			p.X = 23000
			p.Y = 0
			p.VX = 0
			p.VY = 0
		} else if p.Side == 1 && p.Role != "keeper" {
			p.X = 25000
			p.Y = 12000
		} else if p.Role != "keeper" {
			p.X = -25000
			p.Y = -20000
		}
	}
	onState.Ball.Owner = onPasser
	onState.Ball.X = 12480
	onState.Ball.Y = 0
	oSeq := onState.Inputs[0].ReceivedSeq + 1
	_ = engine.QueueInput(onState, 0, engine.Input{Seq: oSeq, MoveX: 1000, MoveY: 0, Buttons: engine.BtnThrough})
	engine.Advance(onState, onState.Frame+1)
	_ = engine.QueueInput(onState, 0, engine.Input{Seq: oSeq + 1})
	receivedOnside := false
	for range 80 {
		engine.Advance(onState, onState.Frame+1)
		if onState.Phase == "offside" {
			t.Fatal("well-timed onside through ball must NOT be called offside even when runner overtakes defenders after kick")
		}
		if onState.Ball.Owner == onStriker {
			receivedOnside = true
			break
		}
	}
	if !receivedOnside {
		t.Fatalf("expected onside striker to receive through ball cleanly, ball=%+v", onState.Ball)
	}
}

func TestFootballFiveRedCardsForfeitThreeNil(t *testing.T) {
	st, err := engine.New(engine.DefaultOptions(), 280)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, st)
	st.Score = [2]int{1, 2}
	victim := st.Controlled[0]
	offender := st.Controlled[1]
	sentCount := 0
	for i := range st.Players {
		if st.Players[i].Side == 1 && st.Players[i].Role != "keeper" && i != offender && sentCount < 4 {
			st.Players[i].SentOff = true
			sentCount++
		}
	}
	st.Stats[1].RedCards = 4
	st.Players[offender].YellowCards = 1
	st.Players[victim].X = 12000
	st.Players[victim].Y = 0
	st.Players[victim].FacingX = 1000
	st.Players[victim].FacingY = 0
	st.Ball.Owner = victim
	st.Ball.X = 12480
	st.Ball.Y = 0
	st.Players[offender].X = 11100
	st.Players[offender].Y = 0
	st.Players[offender].FacingX = 1000
	st.Players[offender].FacingY = 0
	seq1 := st.Inputs[1].ReceivedSeq + 1
	_ = engine.QueueInput(st, 1, engine.Input{Seq: seq1, MoveX: 1000, Buttons: engine.BtnLoft})
	engine.Advance(st, st.Frame+10)
	if st.Phase != "foul" || !st.Players[offender].SentOff {
		t.Fatalf("expected 5th red card foul phase, phase=%s sentOff=%v", st.Phase, st.Players[offender].SentOff)
	}
	engine.Advance(st, st.PhaseUntil+1)
	if !st.Finished || st.Phase != "finished" {
		t.Fatalf("5 red cards must immediately end match after card call, finished=%v phase=%s", st.Finished, st.Phase)
	}
	if st.Score[0] != 3 || st.Score[1] != 0 {
		t.Fatalf("5 red cards forfeit must award 3-0 win to opponent, got score=%v", st.Score)
	}
}
