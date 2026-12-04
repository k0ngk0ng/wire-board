package football

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
)

const maxStreamCursorBytes = 32 * 1024

var phaseCodes = map[string]int{
	"countdown":      0,
	"kickoff":        1,
	"play":           2,
	"goal":           3,
	"halftime":       4,
	"throw_in":       5,
	"corner":         6,
	"goal_kick":      7,
	"foul":           8,
	"free_kick":      9,
	"penalty":        10,
	"shootout_aim":   11,
	"shootout_live":  12,
	"shootout_pause": 13,
	"finished":       14,
	"offside":        15,
	"backpass":       16,
}

var playerActionCodes = map[string]int{
	"idle":     0,
	"run":      1,
	"pass":     2,
	"through":  3,
	"loft":     4,
	"shot":     5,
	"tackle":   6,
	"fallen":   7,
	"dive":     8,
	"throw_in": 9,
	"header":   10,
}

var refActionCodes = map[string]int{
	"idle":    0,
	"run":     1,
	"whistle": 2,
	"card":    3,
}

var cardCodes = map[string]int{
	"":              0,
	"yellow":        1,
	"red":           2,
	"second_yellow": 3,
}

var passKindCodes = map[string]int{
	"":        0,
	"pass":    1,
	"through": 2,
	"loft":    3,
}

var eventKindCodes = map[string]int{
	"pass":        0,
	"through":     1,
	"loft":        2,
	"shot":        3,
	"tackle":      4,
	"save":        5,
	"post":        6,
	"goal":        7,
	"corner":      8,
	"goal_kick":   9,
	"throw_in":    10,
	"foul":        11,
	"yellow_card": 12,
	"red_card":    13,
	"free_kick":   14,
	"penalty":     15,
	"shootout":    16,
	"halftime":    17,
	"overtime":    18,
	"fulltime":    19,
	"whistle":     20,
	"bounce":      21,
	"header":      22,
	"offside":     23,
	"backpass":    24,
}

type ShootoutPatch struct {
	Clear bool                  `json:"c,omitempty"`
	State *engine.ShootoutState `json:"v,omitempty"`
}

type DeltaView struct {
	Schema     int            `json:"schema"`
	Epoch      string         `json:"epoch"`
	BaseFrame  int64          `json:"bf"`
	BaseEvent  int64          `json:"be"`
	Frame      int64          `json:"f"`
	ServerAt   int64          `json:"sa"`
	EventID    int64          `json:"ei,omitempty"`
	Clock      *int64         `json:"mc,omitempty"`
	Half       *int           `json:"h,omitempty"`
	Overtime   *int64         `json:"oe,omitempty"`
	Phase      *int           `json:"ph,omitempty"`
	PhaseUntil *int64         `json:"pu,omitempty"`
	Kickoff    *int           `json:"ks,omitempty"`
	SetPiece   []int          `json:"sp,omitempty"`
	Foul       []int          `json:"fl,omitempty"`
	Shootout   *ShootoutPatch `json:"so,omitempty"`
	AttackDir  *[2]int        `json:"ad,omitempty"`
	Controlled *[2]int        `json:"ct,omitempty"`
	Score      *[2]int        `json:"sc,omitempty"`
	Stats      [][]int        `json:"st,omitempty"`
	RecSeq     *[2]int64      `json:"rs,omitempty"`
	AppSeq     *[2]int64      `json:"as,omitempty"`
	LastScorer *int           `json:"ls,omitempty"`
	Flags      *int           `json:"fg,omitempty"`
	Ball       []int64        `json:"b,omitempty"`
	Referee    []int          `json:"r,omitempty"`
	Players    [][]int        `json:"p,omitempty"`
	Events     [][]int64      `json:"ev,omitempty"`
}

func boolBit(v bool) int {
	if v {
		return 1
	}
	return 0
}

func playerFlags(p PlayerView) int {
	return boolBit(p.Exhausted) | (boolBit(p.SentOff) << 1)
}

func viewFlags(v View) int {
	return boolBit(v.Finished) | (boolBit(v.CanAct) << 1)
}

func shootoutEqual(a, b *engine.ShootoutState) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Round == b.Round &&
		a.Turn == b.Turn &&
		a.KickerSide == b.KickerSide &&
		a.KickerID == b.KickerID &&
		a.KeeperID == b.KeeperID &&
		a.Goals == b.Goals &&
		a.KicksTaken == b.KicksTaken &&
		a.LastOutcome == b.LastOutcome &&
		a.NextIndex == b.NextIndex &&
		a.ShotLaunched == b.ShotLaunched &&
		slices.Equal(a.History[0], b.History[0]) &&
		slices.Equal(a.History[1], b.History[1])
}

func makeStreamCursor(view View) (string, error) {
	view.Events = []engine.Event{}
	view.Recover = false
	body, err := json.Marshal(view)
	if err != nil {
		return "", err
	}
	encoded := base64.RawStdEncoding.EncodeToString(body)
	cursor := fmt.Sprintf("%s:%d:%d:%d:%s:%x", view.Epoch, view.You, view.Frame, view.EventID, encoded, sha256.Sum256(body))
	if len(cursor) > maxStreamCursorBytes {
		return "recover", nil
	}
	return cursor, nil
}

func readStreamCursor(raw string, seat int) (View, bool) {
	if raw == "" || len(raw) > maxStreamCursorBytes {
		return View{}, false
	}
	parts := strings.Split(raw, ":")
	if len(parts) != 6 || len(parts[0]) != 24 || len(parts[5]) != 64 {
		return View{}, false
	}
	cursorSeat, seatErr := strconv.Atoi(parts[1])
	frame, frameErr := strconv.ParseInt(parts[2], 10, 64)
	eventID, eventErr := strconv.ParseInt(parts[3], 10, 64)
	if seatErr != nil || frameErr != nil || eventErr != nil || cursorSeat != seat || frame < 0 || eventID < 0 {
		return View{}, false
	}
	body, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(body)) != parts[5] {
		return View{}, false
	}
	var baseline View
	if json.Unmarshal(body, &baseline) != nil {
		return View{}, false
	}
	if baseline.Schema != 1 || baseline.Epoch != parts[0] || baseline.You != seat || baseline.Frame != frame || baseline.EventID != eventID || len(baseline.Players) != 22 {
		return View{}, false
	}
	return baseline, true
}

func diffStats(prev, cur [2]engine.TeamStats) [][]int {
	var out [][]int
	for side := range 2 {
		a, b := prev[side], cur[side]
		mask := 0
		vals := make([]int, 0, 11)
		vals = append(vals, side, 0)
		if b.Shots != a.Shots {
			mask |= 1
			vals = append(vals, b.Shots)
		}
		if b.ShotsOnTarget != a.ShotsOnTarget {
			mask |= 2
			vals = append(vals, b.ShotsOnTarget)
		}
		if b.Passes != a.Passes {
			mask |= 4
			vals = append(vals, b.Passes)
		}
		if b.Tackles != a.Tackles {
			mask |= 8
			vals = append(vals, b.Tackles)
		}
		if b.Saves != a.Saves {
			mask |= 16
			vals = append(vals, b.Saves)
		}
		if b.PossessionTicks != a.PossessionTicks {
			mask |= 32
			vals = append(vals, b.PossessionTicks)
		}
		if b.Fouls != a.Fouls {
			mask |= 64
			vals = append(vals, b.Fouls)
		}
		if b.YellowCards != a.YellowCards {
			mask |= 128
			vals = append(vals, b.YellowCards)
		}
		if b.RedCards != a.RedCards {
			mask |= 256
			vals = append(vals, b.RedCards)
		}
		if mask != 0 {
			vals[1] = mask
			out = append(out, vals)
		}
	}
	return out
}

func diffBall(a, b engine.Ball) ([]int64, bool) {
	mask := int64(0)
	vals := make([]int64, 1, 17)
	if b.X != a.X {
		mask |= 1
		vals = append(vals, int64(b.X-a.X))
	}
	if b.Y != a.Y {
		mask |= 2
		vals = append(vals, int64(b.Y-a.Y))
	}
	if b.Z != a.Z {
		mask |= 4
		vals = append(vals, int64(b.Z-a.Z))
	}
	if b.VX != a.VX {
		mask |= 8
		vals = append(vals, int64(b.VX))
	}
	if b.VY != a.VY {
		mask |= 16
		vals = append(vals, int64(b.VY))
	}
	if b.VZ != a.VZ {
		mask |= 32
		vals = append(vals, int64(b.VZ))
	}
	if b.Owner != a.Owner {
		mask |= 64
		vals = append(vals, int64(b.Owner))
	}
	if b.LastTouch != a.LastTouch {
		mask |= 128
		vals = append(vals, int64(b.LastTouch))
	}
	if b.LastTouchSide != a.LastTouchSide {
		mask |= 256
		vals = append(vals, int64(b.LastTouchSide))
	}
	if b.ControlLockPlayer != a.ControlLockPlayer {
		mask |= 512
		vals = append(vals, int64(b.ControlLockPlayer))
	}
	if b.ControlLockUntil != a.ControlLockUntil {
		mask |= 1024
		vals = append(vals, b.ControlLockUntil)
	}
	if b.PassTarget != a.PassTarget {
		mask |= 2048
		vals = append(vals, int64(b.PassTarget))
	}
	if b.PassTargetX != a.PassTargetX {
		mask |= 4096
		vals = append(vals, int64(b.PassTargetX))
	}
	if b.PassTargetY != a.PassTargetY {
		mask |= 8192
		vals = append(vals, int64(b.PassTargetY))
	}
	if b.PassKind != a.PassKind {
		code, ok := passKindCodes[b.PassKind]
		if !ok {
			return nil, false
		}
		mask |= 16384
		vals = append(vals, int64(code))
	}
	if b.PassFrom != a.PassFrom {
		mask |= 32768
		vals = append(vals, int64(b.PassFrom))
	}
	if mask == 0 {
		return nil, true
	}
	vals[0] = mask
	return vals, true
}

func diffReferee(a, b engine.Referee) ([]int, bool) {
	mask := 0
	vals := make([]int, 1, 9)
	if b.X != a.X {
		mask |= 1
		vals = append(vals, b.X-a.X)
	}
	if b.Y != a.Y {
		mask |= 2
		vals = append(vals, b.Y-a.Y)
	}
	if b.VX != a.VX {
		mask |= 4
		vals = append(vals, b.VX)
	}
	if b.VY != a.VY {
		mask |= 8
		vals = append(vals, b.VY)
	}
	if b.FacingX != a.FacingX {
		mask |= 16
		vals = append(vals, b.FacingX)
	}
	if b.FacingY != a.FacingY {
		mask |= 32
		vals = append(vals, b.FacingY)
	}
	if b.Action != a.Action {
		code, ok := refActionCodes[b.Action]
		if !ok {
			return nil, false
		}
		mask |= 64
		vals = append(vals, code)
	}
	if b.Card != a.Card {
		code, ok := cardCodes[b.Card]
		if !ok {
			return nil, false
		}
		mask |= 128
		vals = append(vals, code)
	}
	if mask == 0 {
		return nil, true
	}
	vals[0] = mask
	return vals, true
}

func diffPlayers(prev, cur []PlayerView) ([][]int, bool) {
	if len(prev) != len(cur) {
		return nil, false
	}
	var out [][]int
	for i := range cur {
		a, b := prev[i], cur[i]
		if a.ID != b.ID || a.Side != b.Side || a.Role != b.Role {
			return nil, false
		}
		mask := 0
		vals := make([]int, 2, 16)
		vals[0] = b.ID
		if b.X != a.X {
			mask |= 1
			vals = append(vals, b.X-a.X)
		}
		if b.Y != a.Y {
			mask |= 2
			vals = append(vals, b.Y-a.Y)
		}
		if b.VX != a.VX {
			mask |= 4
			vals = append(vals, b.VX)
		}
		if b.VY != a.VY {
			mask |= 8
			vals = append(vals, b.VY)
		}
		if b.FacingX != a.FacingX {
			mask |= 16
			vals = append(vals, b.FacingX)
		}
		if b.FacingY != a.FacingY {
			mask |= 32
			vals = append(vals, b.FacingY)
		}
		if b.Action != a.Action {
			code, ok := playerActionCodes[b.Action]
			if !ok {
				return nil, false
			}
			mask |= 64
			vals = append(vals, code)
		}
		if b.ActionTick != a.ActionTick {
			mask |= 128
			vals = append(vals, b.ActionTick)
		}
		if b.Charge != a.Charge {
			mask |= 256
			vals = append(vals, b.Charge)
		}
		if b.Stamina != a.Stamina {
			mask |= 512
			vals = append(vals, b.Stamina)
		}
		if playerFlags(b) != playerFlags(a) {
			mask |= 1024
			vals = append(vals, playerFlags(b))
		}
		if b.DiveDir != a.DiveDir {
			mask |= 2048
			vals = append(vals, b.DiveDir)
		}
		if b.YellowCards != a.YellowCards {
			mask |= 4096
			vals = append(vals, b.YellowCards)
		}
		if b.KeeperHold != a.KeeperHold {
			mask |= 8192
			vals = append(vals, b.KeeperHold)
		}
		if mask != 0 {
			vals[1] = mask
			out = append(out, vals)
		}
	}
	return out, true
}

func buildDelta(baseline, cur View, fresh []engine.Event) (DeltaView, bool, bool) {
	if baseline.Options != cur.Options || baseline.StartAt != cur.StartAt || baseline.HalfFrames != cur.HalfFrames || baseline.You != cur.You {
		return DeltaView{}, false, false
	}
	delta := DeltaView{
		Schema:    2,
		Epoch:     cur.Epoch,
		BaseFrame: baseline.Frame,
		BaseEvent: baseline.EventID,
		Frame:     cur.Frame,
		ServerAt:  cur.ServerAt,
	}
	changed := false
	if cur.EventID != baseline.EventID {
		delta.EventID = cur.EventID
		changed = true
	}
	if cur.MatchClockFrame != baseline.MatchClockFrame {
		v := cur.MatchClockFrame
		delta.Clock = &v
		changed = true
	}
	if cur.Half != baseline.Half {
		v := cur.Half
		delta.Half = &v
		changed = true
	}
	if cur.OvertimeEndFrame != baseline.OvertimeEndFrame {
		v := cur.OvertimeEndFrame
		delta.Overtime = &v
		changed = true
	}
	if cur.Phase != baseline.Phase {
		code, ok := phaseCodes[cur.Phase]
		if !ok {
			return DeltaView{}, false, false
		}
		delta.Phase = &code
		changed = true
	}
	if cur.PhaseUntil != baseline.PhaseUntil {
		v := cur.PhaseUntil
		delta.PhaseUntil = &v
		changed = true
	}
	if cur.KickoffSide != baseline.KickoffSide {
		v := cur.KickoffSide
		delta.Kickoff = &v
		changed = true
	}
	if cur.SetPieceSide != baseline.SetPieceSide || cur.SetPieceX != baseline.SetPieceX || cur.SetPieceY != baseline.SetPieceY || cur.SetPieceTaker != baseline.SetPieceTaker || cur.SetPieceReady != baseline.SetPieceReady {
		delta.SetPiece = []int{cur.SetPieceSide, cur.SetPieceX, cur.SetPieceY, cur.SetPieceTaker, boolBit(cur.SetPieceReady)}
		changed = true
	}
	if cur.FoulActor != baseline.FoulActor || cur.FoulCard != baseline.FoulCard || cur.FoulIsPenalty != baseline.FoulIsPenalty {
		code, ok := cardCodes[cur.FoulCard]
		if !ok {
			return DeltaView{}, false, false
		}
		delta.Foul = []int{cur.FoulActor, code, boolBit(cur.FoulIsPenalty)}
		changed = true
	}
	if !shootoutEqual(baseline.Shootout, cur.Shootout) {
		if cur.Shootout == nil {
			delta.Shootout = &ShootoutPatch{Clear: true}
		} else {
			delta.Shootout = &ShootoutPatch{State: cur.Shootout}
		}
		changed = true
	}
	if cur.AttackDir != baseline.AttackDir {
		v := cur.AttackDir
		delta.AttackDir = &v
		changed = true
	}
	if cur.Controlled != baseline.Controlled {
		v := cur.Controlled
		delta.Controlled = &v
		changed = true
	}
	if cur.Score != baseline.Score {
		v := cur.Score
		delta.Score = &v
		changed = true
	}
	if st := diffStats(baseline.Stats, cur.Stats); len(st) > 0 {
		delta.Stats = st
		changed = true
	}
	if cur.ReceivedSeq != baseline.ReceivedSeq {
		v := cur.ReceivedSeq
		delta.RecSeq = &v
		changed = true
	}
	if cur.AppliedSeq != baseline.AppliedSeq {
		v := cur.AppliedSeq
		delta.AppSeq = &v
		changed = true
	}
	if cur.LastScorer != baseline.LastScorer {
		v := cur.LastScorer
		delta.LastScorer = &v
		changed = true
	}
	if viewFlags(cur) != viewFlags(baseline) {
		v := viewFlags(cur)
		delta.Flags = &v
		changed = true
	}
	ballDiff, ok := diffBall(baseline.Ball, cur.Ball)
	if !ok {
		return DeltaView{}, false, false
	}
	if len(ballDiff) > 0 {
		delta.Ball = ballDiff
		changed = true
	}
	refDiff, ok := diffReferee(baseline.Referee, cur.Referee)
	if !ok {
		return DeltaView{}, false, false
	}
	if len(refDiff) > 0 {
		delta.Referee = refDiff
		changed = true
	}
	playerDiff, ok := diffPlayers(baseline.Players, cur.Players)
	if !ok {
		return DeltaView{}, false, false
	}
	if len(playerDiff) > 0 {
		delta.Players = playerDiff
		changed = true
	}
	if len(fresh) > 0 {
		evList := make([][]int64, 0, len(fresh))
		for _, ev := range fresh {
			code, ok := eventKindCodes[ev.Kind]
			if !ok {
				return DeltaView{}, false, false
			}
			evList = append(evList, []int64{ev.ID, ev.Frame, int64(code), int64(ev.Actor), int64(ev.Side), int64(ev.X), int64(ev.Y)})
		}
		delta.Events = evList
		changed = true
	}
	return delta, !changed, true
}
