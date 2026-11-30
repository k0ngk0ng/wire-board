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
	if defaults.Format != "11v11" || defaults.MatchSeconds != 180 || defaults.Stadium != "day" || defaults.Difficulty != "normal" || defaults.Overtime != "draw" {
		t.Fatalf("unexpected defaults: %+v", defaults)
	}
	invalidCases := []map[string]any{
		{"format": "3v3"},
		{"format": "5v5"},
		{"format": "7v7"},
		{"format": "9v9"},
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
		{name: "midfieldCenterLongBanger", startX: -2000, startY: 0, moveX: 1000, moveY: 0, charge: 54, wantMinY: -700, wantMaxY: 700, mustGoal: true},
		{name: "ownHalf60mScreamer", startX: -8500, startY: 8000, moveX: 1000, moveY: -1000, charge: 58, wantMinY: -3400, wantMaxY: -1700, mustGoal: true},
		{name: "40mDiagonalBottomCorner", startX: 12000, startY: -11000, moveX: 1000, moveY: 1000, charge: 46, wantMinY: 1700, wantMaxY: 3400, mustGoal: true},
		{name: "28mOnlyUpTopCorner", startX: 24500, startY: 4000, moveX: 0, moveY: -1000, charge: 32, wantMinY: -3400, wantMaxY: -1700, mustGoal: true},
		{name: "25mFacingBackStillTargetsGoal", startX: 27500, startY: 0, moveX: -1000, moveY: 0, charge: 30, wantMinY: -700, wantMaxY: 700, mustGoal: true},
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
	pressState.Ball.Owner = pb
	pressState.Players[pr].X = 720
	pressState.Players[pr].Y = 0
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

func TestFootballBotBylineShootingAndFull11v11Match(t *testing.T) {
	bylineState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 180, Stadium: "day", Difficulty: "hard", Overtime: "draw"}, 51)
	if err != nil {
		t.Fatal(err)
	}
	stepToPlay(t, bylineState)
	carrier := bylineState.Controlled[0]
	bylineState.Players[carrier].X = 50400
	bylineState.Players[carrier].Y = 3800
	bylineState.Players[carrier].FacingX = 1000
	bylineState.Players[carrier].FacingY = 0
	bylineState.Ball.Owner = carrier
	bylineState.Ball.X = 50880
	bylineState.Ball.Y = 3800
	for i := range bylineState.Players {
		if bylineState.Players[i].Side == 1 && bylineState.Players[i].Role != "keeper" {
			bylineState.Players[i].X = 10000
			bylineState.Players[i].Y = 20000
		}
	}
	shotTaken := false
	for range 60 {
		inp := engine.BotInput(bylineState, 0)
		_ = engine.QueueInput(bylineState, 0, inp)
		engine.Advance(bylineState, bylineState.Frame+1)
		if bylineState.Stats[0].Shots > 0 {
			shotTaken = true
			break
		}
	}
	if !shotTaken {
		t.Fatalf("expected bot near opponent goal line to shoot promptly instead of wiggling, pos=(%d,%d) stats=%+v", bylineState.Players[carrier].X, bylineState.Players[carrier].Y, bylineState.Stats[0])
	}

	module := game.Module()
	base := time.Unix(1700001000, 0)
	match, err := module.Start(gameapi.Context{Players: 2, Now: base, Automated: []bool{true, true}}, encodeJSON(t, map[string]any{"format": "11v11", "matchSeconds": 120, "difficulty": "hard"}))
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

	goldenState, err := engine.New(engine.Options{Format: "11v11", MatchSeconds: 120, Stadium: "day", Difficulty: "normal", Overtime: "golden"}, 31)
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
