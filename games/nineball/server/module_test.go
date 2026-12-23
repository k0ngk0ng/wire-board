package nineball

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRegistrationValid(t *testing.T) {
	if err := Module().Validate(); err != nil {
		t.Fatal(err)
	}
}

func testContext(actor int, automated bool) gameapi.Context {
	return gameapi.Context{
		Actor:     actor,
		Players:   2,
		Now:       time.Now(),
		Automated: []bool{automated, automated},
		Version:   1,
	}
}

func decodeSnapshot(t *testing.T, match gameapi.Match) snapshot {
	t.Helper()
	var snap snapshot
	if err := json.Unmarshal(match.Data, &snap); err != nil {
		t.Fatal(err)
	}
	return snap
}

func TestConfigureRejectsWrongCapacity(t *testing.T) {
	m := Module()
	for _, capacity := range []int{1, 3, 4} {
		if _, err := m.Configure(capacity, nil); err == nil {
			t.Fatalf("capacity %d accepted", capacity)
		}
	}
	cfg, err := m.Configure(2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if string(cfg) == "null" {
		t.Fatal("normalized options must not be null")
	}
}

func TestStartActorsAndViews(t *testing.T) {
	m := Module()
	cfg, _ := m.Configure(2, nil)
	match, err := m.Start(testContext(0, false), cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err := m.ValidateMatch(match, 2); err != nil {
		t.Fatal(err)
	}
	snap := decodeSnapshot(t, match)
	if snap.Turn != 0 || snap.Phase != phaseAim || snap.Target != 1 {
		t.Fatalf("unexpected start snapshot: %+v", snap)
	}
	if len(match.Actors) != 1 || match.Actors[0] != 0 {
		t.Fatalf("actors must be seat 0: %v", match.Actors)
	}
	if match.Deadline <= 0 || len(match.TimeoutActors) != 1 {
		t.Fatal("start deadline missing")
	}

	for _, viewer := range []int{0, 1, -1} {
		view, err := m.View(match, viewer)
		if err != nil {
			t.Fatal(err)
		}
		data := view.(map[string]any)
		want := viewer == 0
		if data["canAct"].(bool) != want {
			t.Fatalf("viewer %d canAct=%v want %v", viewer, data["canAct"], want)
		}
	}
}

func TestIllegalActionsRejected(t *testing.T) {
	m := Module()
	cfg, _ := m.Configure(2, nil)
	match, err := m.Start(testContext(0, false), cfg)
	if err != nil {
		t.Fatal(err)
	}
	original := string(match.Data)

	cases := []struct {
		name   string
		actor  int
		action string
	}{
		{"wrong seat", 1, `{"type":"shoot","angle":900,"power":50,"ply":0}`},
		{"stale ply", 0, `{"type":"shoot","angle":900,"power":50,"ply":7}`},
		{"angle too high", 0, `{"type":"shoot","angle":3600,"power":50,"ply":0}`},
		{"angle negative", 0, `{"type":"shoot","angle":-1,"power":50,"ply":0}`},
		{"power zero", 0, `{"type":"shoot","angle":900,"power":0,"ply":0}`},
		{"power too high", 0, `{"type":"shoot","angle":900,"power":101,"ply":0}`},
		{"wrong action type", 0, `{"type":"place","x":45000,"y":45000,"ply":0}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := m.Apply(testContext(tc.actor, false), match, json.RawMessage(tc.action))
			if err == nil {
				t.Fatal("illegal action accepted")
			}
		})
	}
	if string(match.Data) != original {
		t.Fatal("rejected action mutated snapshot")
	}
}

func TestBotCompletesFullMatch(t *testing.T) {
	m := Module()
	cfg, _ := m.Configure(2, nil)
	match, err := m.Start(testContext(0, true), cfg)
	if err != nil {
		t.Fatal(err)
	}
	for turn := 0; turn < 400; turn++ {
		if match.Result != nil {
			break
		}
		if match.SystemDeadline > 0 {
			ctx := testContext(-1, true)
			ctx.Now = time.UnixMilli(match.SystemDeadline)
			match, err = m.OnTimer(ctx, match)
			if err != nil {
				t.Fatal(err)
			}
			continue
		}
		actor := match.Actors[0]
		ctx := testContext(actor, true)
		ctx.Now = time.UnixMilli(match.Deadline - 59000)
		act, err := m.BotAction(ctx, match)
		if err != nil {
			t.Fatal(err)
		}
		next, err := m.Apply(ctx, match, act)
		if err != nil {
			t.Fatalf("bot turn %d rejected: %v", turn, err)
		}
		if err := m.ValidateMatch(next, 2); err != nil {
			t.Fatalf("turn %d invalid: %v", turn, err)
		}
		match = next
	}
	if match.Result == nil {
		t.Fatal("bot match did not finish within turn cap")
	}
	if len(match.Result.Winners) != 1 || match.Result.Winners[0] < 0 || match.Result.Winners[0] > 1 {
		t.Fatalf("invalid winners: %+v", match.Result.Winners)
	}
	if len(match.Result.Ranks) != 2 {
		t.Fatalf("invalid ranks: %+v", match.Result.Ranks)
	}
	if len(match.Actors) != 0 || match.Deadline != 0 {
		t.Fatal("finished match must clear actors and deadline")
	}
}

func TestPlaceHelpers(t *testing.T) {
	balls := []ballState{
		{Num: 0, X: cueStartX, Y: cueStartY, Alive: true},
		{Num: 1, X: 115000, Y: 45000, Alive: true},
	}
	if !insidePlayable(cueStartX, cueStartY) {
		t.Fatal("head spot should be playable")
	}
	if insidePlayable(tableL-1, cueStartY) {
		t.Fatal("outside left bound accepted")
	}
	if !freeOfBalls(cueStartX, cueStartY, balls, 0) {
		t.Fatal("cue spot should be free excluding cue")
	}
	if freeOfBalls(115000, 45000, balls, 0) {
		t.Fatal("spot overlapping object ball accepted")
	}
}

func TestDecisionWindow(t *testing.T) {
	m := Module()
	c := testContext(0, false)
	c.Now = time.UnixMilli(1_800_000_000_000)
	s, err := m.Start(c, nil)
	if err != nil || s.Deadline-c.Now.UnixMilli() != 60000 || len(s.Log) == 0 {
		t.Fatalf("initial budget=%d log=%v err=%v", s.Deadline-c.Now.UnixMilli(), s.Log, err)
	}
	for _, delta := range []int64{-1, 0, 1} {
		for actor := 0; actor < 2; actor++ {
			c.Actor, c.Now = actor, time.UnixMilli(s.Deadline+delta)
			next, err := m.Reclaim(c, s)
			want := s.Deadline
			if actor == 0 && delta >= 0 {
				want = c.Now.UnixMilli() + 60000
			}
			if err != nil || next.Deadline != want || string(next.Data) != string(s.Data) {
				t.Fatal("reclaim changed position or wrong clock", actor, delta, err)
			}
		}
	}
}

func TestEnvelopeValidation(t *testing.T) {
	m := Module()
	c := testContext(0, false)
	s, _ := m.Start(c, nil)
	for _, v := range []string{"null", "[]", `{"players":2}`, `{}{}`} {
		if _, err := m.Configure(2, json.RawMessage(v)); err == nil {
			t.Error("accepted options", v)
		}
	}
	for _, v := range []string{
		`{"type":"shoot","angle":0,"power":80}`,
		`{"type":"shoot","power":80,"ply":0}`,
		`{"type":"shoot","angle":null,"power":80,"ply":0}`,
		`{"type":"shoot","angle":0,"power":80,"ply":0,"seat":0}`,
		`{"type":"shoot","angle":0,"power":80,"ply":0,"winner":0}`,
	} {
		if _, err := m.Apply(c, s, json.RawMessage(v)); err == nil {
			t.Error("accepted malformed action", v)
		}
	}
	c.Now = time.UnixMilli(s.Deadline)
	raw := json.RawMessage(`{"type":"shoot","angle":0,"power":80,"ply":0}`)
	if _, err := m.Apply(c, s, raw); err == nil {
		t.Error("late manual submission")
	}
	c.Automated[0] = true
	if _, err := m.Apply(c, s, raw); err != nil {
		t.Error("timeout handoff failed", err)
	}
	s.Schema++
	if _, err := m.View(s, 0); err == nil {
		t.Error("unknown schema accepted")
	}
	if _, err := m.Apply(c, s, raw); err == nil {
		t.Error("unknown schema applied")
	}
}

func TestRackAndPockets(t *testing.T) {
	counts := map[int]int{}
	for _, point := range rackPositions() {
		counts[point[0]]++
	}
	if len(counts) != 5 || counts[footSpotX] != 1 || counts[rackPositions()[9][0]] != 3 {
		t.Errorf("invalid rack %v", counts)
	}
	for _, x := range []int{79900, 80000, 80100} {
		if pocketIndex(x, tableT+ballR) < 0 || pocketIndex(x, tableB-ballR) < 0 {
			t.Error("missed side pocket", x)
		}
	}
	for _, delta := range []int{-1, 0, 1} {
		if (pocketIndex(tableL+3400+delta, tableT) >= 0) != (delta <= 0) {
			t.Error("corner capture", delta)
		}
	}
	if insidePlayable(tableL+ballR, tableT+ballR) {
		t.Error("ball in hand inside pocket")
	}
}

func TestRollingAndFoul(t *testing.T) {
	m := Module()
	c := testContext(0, false)
	s, _ := m.Start(c, nil)
	raw := json.RawMessage(`{"type":"shoot","angle":0,"power":1,"ply":0}`)
	moving, err := m.Apply(c, s, raw)
	if err != nil || moving.SystemDeadline <= c.Now.UnixMilli() || len(moving.Actors) != 0 || moving.Deadline != 0 || m.OnTimer == nil {
		t.Fatal("missing shot playback", err)
	}
	if err = m.ValidateMatch(moving, 2); err != nil {
		t.Fatal(err)
	}
	if _, err = m.Apply(c, moving, raw); err == nil {
		t.Fatal("second shot during playback")
	}
	if _, err = m.OnTimer(c, moving); err == nil {
		t.Fatal("early resolution")
	}
	c.Now = time.UnixMilli(moving.SystemDeadline)
	c.Actor = -1
	next, err := m.OnTimer(c, moving)
	if err != nil {
		t.Fatal(err)
	}
	d := decodeSnapshot(t, next)
	if d.Phase != "place" || d.Turn != 1 || d.Ply != 1 || d.Balls[0].Alive || next.Deadline-c.Now.UnixMilli() != 60000 || len(next.Log) < 2 {
		t.Fatal(d)
	}
	c.Actor = 1
	for _, v := range []string{
		`{"type":"place","x":11600,"y":11600,"ply":1}`,
		`{"type":"place","x":115000,"y":45000,"ply":1}`,
		`{"type":"place","x":45000,"y":45000,"ply":0}`,
	} {
		if _, err = m.Apply(c, next, json.RawMessage(v)); err == nil {
			t.Error("bad placement", v)
		}
	}
	aim, err := m.Apply(c, next, json.RawMessage(`{"type":"place","x":45000,"y":45000,"ply":1}`))
	if err != nil || decodeSnapshot(t, aim).Phase != "aim" || aim.Actors[0] != 1 || aim.Deadline != c.Now.UnixMilli()+60000 {
		t.Fatal("failed to place cue", err)
	}
}

func TestNineBallOutcome(t *testing.T) {
	for _, foul := range []bool{false, true} {
		m := Module()
		c := testContext(0, false)
		s, _ := m.Start(c, nil)
		d := decodeSnapshot(t, s)
		for i := range d.Balls {
			d.Balls[i].Alive = false
		}
		d.Balls[0] = ballState{Num: 0, X: 80000, Y: 38000, Alive: true}
		d.Balls[9] = ballState{Num: 9, X: 80000, Y: 21500, Alive: true}
		d.Balls[1].Alive = foul
		d.Target = lowestAlive(d.Balls)
		s.Data, _ = json.Marshal(d)
		next, err := m.Apply(c, s, json.RawMessage(`{"type":"shoot","angle":2700,"power":70,"ply":0}`))
		if err != nil {
			t.Fatal(err)
		}
		if next.SystemDeadline != 0 {
			c.Actor, c.Now = -1, time.UnixMilli(next.SystemDeadline)
			next, err = m.OnTimer(c, next)
		}
		winner := 0
		if foul {
			winner = 1
		}
		if err != nil || next.Result == nil || len(next.Result.Winners) != 1 || next.Result.Winners[0] != winner || m.ValidateMatch(next, 2) != nil || len(next.Log) == 0 {
			t.Fatal("nine-ball outcome", foul, next.Result, err)
		}
	}
}
