package engine

import (
	"errors"
	"slices"
)

const (
	FPS              = 60
	PitchHalfX       = 52500
	PitchHalfY       = 34000
	GoalHalfY        = 3660
	GoalHeight       = 2440
	GoalDepth        = 2200
	GoalPostRadius   = 120
	BallRadius       = 110
	DribbleOffset    = 480
	CenterRadius     = 9150
	PenaltyBoxDepth  = 16500
	PenaltyBoxHalfY  = 20160
	PenaltySpotDist  = 11000
	MaxCharge        = 60
	MaxStamina       = 1000
	MaxInputSeq      = 1 << 30
	AccelStep        = 18
	DribbleSpeed     = 105
	DribbleSprint    = 155
	OffBallSpeed     = 114
	OffBallSprint    = 166
	KeeperHoldSpeed  = 88
	ChargeSpeed      = 45
	Gravity          = 18
	CountdownFrames  = 120
	GoalPauseFrames  = 132
	HalftimeFrames   = 150
	FoulPauseFrames  = 96
	KickoffAutoFrame = 180
	SetPieceAuto     = 240
	KeeperHoldLimit  = 360
	FallenTicks      = 50
	DiveTicks        = 32
	OvertimeSeconds  = 60
	ControlLockTicks = 26
	PassLockTicks    = 10
	MaxEvents        = 64
	MaxPendingInputs = 32
)

const (
	BtnPass    = 1
	BtnThrough = 2
	BtnLoft    = 4
	BtnShoot   = 8
	BtnSprint  = 16
	BtnSwitch  = 32
	BtnMask    = 63
)

type Options struct {
	Format       string `json:"format"`
	MatchSeconds int    `json:"matchSeconds"`
	Stadium      string `json:"stadium"`
	Difficulty   string `json:"difficulty"`
	Overtime     string `json:"overtime"`
}

type Input struct {
	Seq     int64 `json:"seq"`
	MoveX   int   `json:"moveX"`
	MoveY   int   `json:"moveY"`
	Buttons int   `json:"buttons"`
	Cancel  bool  `json:"cancel,omitempty"`
}

type Player struct {
	ID          int    `json:"id"`
	Side        int    `json:"side"`
	Role        string `json:"role"`
	HomeX       int    `json:"homeX"`
	HomeY       int    `json:"homeY"`
	X           int    `json:"x"`
	Y           int    `json:"y"`
	VX          int    `json:"vx"`
	VY          int    `json:"vy"`
	FacingX     int    `json:"facingX"`
	FacingY     int    `json:"facingY"`
	Action      string `json:"action"`
	ActionTick  int    `json:"actionTick"`
	Charge      int    `json:"charge"`
	Stamina     int    `json:"stamina"`
	DiveDir     int    `json:"diveDir"`
	DiveTargetY int    `json:"diveTargetY,omitempty"`
	AimX        int    `json:"aimX,omitempty"`
	AimY        int    `json:"aimY,omitempty"`
	KeeperHold  int    `json:"keeperHold,omitempty"`
	YellowCards int    `json:"yellowCards,omitempty"`
	SentOff     bool   `json:"sentOff,omitempty"`
}

type Referee struct {
	X       int    `json:"x"`
	Y       int    `json:"y"`
	VX      int    `json:"vx"`
	VY      int    `json:"vy"`
	FacingX int    `json:"facingX"`
	FacingY int    `json:"facingY"`
	Action  string `json:"action"`
	Card    string `json:"card"`
}

type Ball struct {
	X                 int    `json:"x"`
	Y                 int    `json:"y"`
	Z                 int    `json:"z"`
	VX                int    `json:"vx"`
	VY                int    `json:"vy"`
	VZ                int    `json:"vz"`
	Owner             int    `json:"owner"`
	LastTouch         int    `json:"lastTouch"`
	LastTouchSide     int    `json:"lastTouchSide"`
	ControlLockPlayer int    `json:"controlLockPlayer"`
	ControlLockUntil  int64  `json:"controlLockUntil"`
	PassTarget        int    `json:"passTarget"`
	PassTargetX       int    `json:"passTargetX,omitempty"`
	PassTargetY       int    `json:"passTargetY,omitempty"`
	PassKind          string `json:"passKind,omitempty"`
	PassFrom          int    `json:"passFrom"`
}

type Event struct {
	ID    int64  `json:"id"`
	Frame int64  `json:"frame"`
	Kind  string `json:"kind"`
	Actor int    `json:"actor"`
	Side  int    `json:"side"`
	X     int    `json:"x"`
	Y     int    `json:"y"`
}

type TeamStats struct {
	Shots           int `json:"shots"`
	ShotsOnTarget   int `json:"shotsOnTarget"`
	Passes          int `json:"passes"`
	Tackles         int `json:"tackles"`
	Saves           int `json:"saves"`
	PossessionTicks int `json:"possessionTicks"`
	Fouls           int `json:"fouls"`
	YellowCards     int `json:"yellowCards"`
	RedCards        int `json:"redCards"`
}

type SeatInput struct {
	ReceivedSeq int64   `json:"receivedSeq"`
	AppliedSeq  int64   `json:"appliedSeq"`
	Current     Input   `json:"current"`
	Pending     []Input `json:"pending,omitempty"`
	PrevButtons int     `json:"prevButtons"`
}

type State struct {
	Frame            int64        `json:"frame"`
	MatchClockFrame  int64        `json:"matchClockFrame"`
	Half             int          `json:"half"`
	HalfFrames       int64        `json:"halfFrames"`
	OvertimeEndFrame int64        `json:"overtimeEndFrame"`
	Phase            string       `json:"phase"`
	PhaseUntil       int64        `json:"phaseUntil"`
	KickoffSide      int          `json:"kickoffSide"`
	SetPieceSide     int          `json:"setPieceSide"`
	SetPieceX        int          `json:"setPieceX"`
	SetPieceY        int          `json:"setPieceY"`
	FoulSpotX        int          `json:"foulSpotX,omitempty"`
	FoulSpotY        int          `json:"foulSpotY,omitempty"`
	FoulSide         int          `json:"foulSide,omitempty"`
	FoulActor        int          `json:"foulActor,omitempty"`
	FoulCard         string       `json:"foulCard,omitempty"`
	FoulIsPenalty    bool         `json:"foulIsPenalty,omitempty"`
	AttackDir        [2]int       `json:"attackDir"`
	Options          Options      `json:"options"`
	Players          []Player     `json:"players"`
	Referee          Referee      `json:"referee"`
	Ball             Ball         `json:"ball"`
	Controlled       [2]int       `json:"controlled"`
	Score            [2]int       `json:"score"`
	Stats            [2]TeamStats `json:"stats"`
	Inputs           [2]SeatInput `json:"inputs"`
	Events           []Event      `json:"events"`
	EventID          int64        `json:"eventId"`
	LastScorer       int          `json:"lastScorer"`
	Finished         bool         `json:"finished"`
	Seed             uint64       `json:"seed"`
}

type slotTemplate struct {
	Role  string
	HomeX int
	HomeY int
}

func DefaultOptions() Options {
	return Options{
		Format:       "11v11",
		MatchSeconds: 180,
		Stadium:      "day",
		Difficulty:   "normal",
		Overtime:     "draw",
	}
}

func ValidateOptions(o Options) error {
	if o.Format != "11v11" {
		return errors.New("赛制固定为 11v11 标准全场")
	}
	if !slices.Contains([]int{120, 180, 300}, o.MatchSeconds) {
		return errors.New("比赛时长可选 2 分钟、3 分钟或 5 分钟")
	}
	if !slices.Contains([]string{"day", "sunset", "night"}, o.Stadium) {
		return errors.New("球场光照可选白天、黄昏或夜场")
	}
	if !slices.Contains([]string{"easy", "normal", "hard"}, o.Difficulty) {
		return errors.New("电脑难度可选轻松、标准或进阶")
	}
	if !slices.Contains([]string{"draw", "golden"}, o.Overtime) {
		return errors.New("平局规则可选常规平局或金球加时")
	}
	return nil
}

func formation11v11() []slotTemplate {
	return []slotTemplate{
		{Role: "forward", HomeX: -5200, HomeY: 0},
		{Role: "winger", HomeX: -9500, HomeY: -17500},
		{Role: "winger", HomeX: -9500, HomeY: 17500},
		{Role: "midfielder", HomeX: -18500, HomeY: -9500},
		{Role: "midfielder", HomeX: -22500, HomeY: 0},
		{Role: "midfielder", HomeX: -18500, HomeY: 9500},
		{Role: "defender", HomeX: -34500, HomeY: -20500},
		{Role: "defender", HomeX: -37500, HomeY: -7500},
		{Role: "defender", HomeX: -37500, HomeY: 7500},
		{Role: "defender", HomeX: -34500, HomeY: 20500},
		{Role: "keeper", HomeX: -49800, HomeY: 0},
	}
}

func New(o Options, seed uint64) (*State, error) {
	if err := ValidateOptions(o); err != nil {
		return nil, err
	}
	slots := formation11v11()
	players := make([]Player, 0, len(slots)*2)
	id := 0
	for side := range 2 {
		for _, slot := range slots {
			players = append(players, Player{
				ID:      id,
				Side:    side,
				Role:    slot.Role,
				HomeX:   slot.HomeX,
				HomeY:   slot.HomeY,
				Stamina: MaxStamina,
				Action:  "idle",
			})
			id++
		}
	}
	state := &State{
		Half:        1,
		HalfFrames:  int64(o.MatchSeconds) * FPS / 2,
		Phase:       "countdown",
		PhaseUntil:  CountdownFrames,
		KickoffSide: 0,
		AttackDir:   [2]int{1, -1},
		Options:     o,
		Players:     players,
		Events:      []Event{},
		LastScorer:  -1,
		Seed:        seed,
	}
	state.setupKickoff(0, "countdown", CountdownFrames)
	return state, nil
}

func clearBallPass(b *Ball) {
	b.PassTarget = -1
	b.PassTargetX = 0
	b.PassTargetY = 0
	b.PassKind = ""
	b.PassFrom = -1
}

func findKeeperID(s *State, side int) int {
	for i := range s.Players {
		if s.Players[i].Side == side && s.Players[i].Role == "keeper" {
			return i
		}
	}
	return -1
}

func activeOutfieldCount(s *State, side int) int {
	count := 0
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side == side && p.Role != "keeper" && !p.SentOff {
			count++
		}
	}
	return count
}

func (s *State) setupKickoff(kickoffSide int, phase string, until int64) {
	s.Phase = phase
	s.PhaseUntil = until
	s.KickoffSide = kickoffSide
	s.SetPieceSide = kickoffSide
	s.SetPieceX = 0
	s.SetPieceY = 0
	s.FoulCard = ""
	s.FoulIsPenalty = false
	firstOutfield := [2]int{-1, -1}
	for i := range s.Players {
		p := &s.Players[i]
		dir := s.AttackDir[p.Side]
		p.VX = 0
		p.VY = 0
		p.FacingX = dir * 1000
		p.FacingY = 0
		p.Action = "idle"
		p.ActionTick = 0
		p.Charge = 0
		p.DiveDir = 0
		p.DiveTargetY = 0
		p.AimX = 0
		p.AimY = 0
		p.KeeperHold = 0
		if p.SentOff {
			p.X = 0
			p.Y = -PitchHalfY - 3200
			continue
		}
		p.X = p.HomeX * dir
		p.Y = p.HomeY * dir
		if p.Role != "keeper" && firstOutfield[p.Side] == -1 {
			firstOutfield[p.Side] = p.ID
		}
	}
	s.Controlled = firstOutfield
	takerID := firstOutfield[kickoffSide]
	if takerID >= 0 {
		taker := &s.Players[takerID]
		dir := s.AttackDir[kickoffSide]
		taker.X = -dir * DribbleOffset
		taker.Y = 0
		taker.FacingX = dir * 1000
		taker.FacingY = 0
	}
	for i := range s.Players {
		p := &s.Players[i]
		if p.SentOff || p.Side == kickoffSide || p.Role == "keeper" {
			continue
		}
		if distSq(p.X, p.Y, 0, 0) < int64(CenterRadius+1500)*int64(CenterRadius+1500) {
			p.X = -s.AttackDir[p.Side] * (CenterRadius + 1800)
		}
	}
	s.Referee = Referee{
		X:       0,
		Y:       -9800,
		FacingX: 0,
		FacingY: 1000,
		Action:  "whistle",
		Card:    "",
	}
	s.Ball = Ball{
		X:                 0,
		Y:                 0,
		Z:                 BallRadius,
		Owner:             takerID,
		LastTouch:         takerID,
		LastTouchSide:     kickoffSide,
		ControlLockPlayer: -1,
		ControlLockUntil:  0,
		PassTarget:        -1,
		PassFrom:          -1,
	}
}

func (s *State) setupSetPiece(phase string, side, spotX, spotY int) {
	s.Phase = phase
	s.PhaseUntil = s.Frame + SetPieceAuto
	s.SetPieceSide = side
	s.SetPieceX = spotX
	s.SetPieceY = spotY
	s.FoulCard = ""
	s.FoulIsPenalty = phase == "penalty"
	takerID := -1
	if phase == "goal_kick" {
		takerID = findKeeperID(s, side)
	} else if phase == "penalty" {
		for i := range s.Players {
			p := &s.Players[i]
			if p.Side == side && p.Role != "keeper" && !p.SentOff {
				takerID = i
				break
			}
		}
	} else {
		bestDist := int64(1 << 62)
		for i := range s.Players {
			p := &s.Players[i]
			if p.Side != side || p.Role == "keeper" || p.SentOff {
				continue
			}
			d := distSq(p.X, p.Y, spotX, spotY)
			if d < bestDist {
				bestDist = d
				takerID = i
			}
		}
	}
	if takerID < 0 {
		takerID = s.Controlled[side]
	}

	wallCount := 0
	goalX := s.AttackDir[side] * PitchHalfX
	needWall := phase == "free_kick" && distSq(spotX, spotY, goalX, 0) < int64(34000)*int64(34000)
	wallDirX, wallDirY := scaledVector(goalX-spotX, -spotY, 1000)

	for i := range s.Players {
		p := &s.Players[i]
		p.VX = 0
		p.VY = 0
		p.Action = "idle"
		p.ActionTick = 0
		p.Charge = 0
		p.DiveDir = 0
		p.DiveTargetY = 0
		p.KeeperHold = 0
		if p.SentOff {
			p.X = 0
			p.Y = -PitchHalfY - 3200
			continue
		}
		if i == takerID {
			continue
		}
		if p.Role == "keeper" {
			dir := s.AttackDir[p.Side]
			if phase == "penalty" && p.Side != side {
				p.X = -dir * (PitchHalfX - 450)
				p.Y = 0
				p.FacingX = dir * 1000
				p.FacingY = 0
			} else {
				p.X = -dir * 49800
				p.Y = 0
				p.FacingX = dir * 1000
				p.FacingY = 0
			}
			continue
		}
		if phase == "penalty" {
			edgeX := s.AttackDir[side] * (PitchHalfX - PenaltyBoxDepth - 2400)
			if p.Side == side {
				p.X = edgeX - s.AttackDir[side]*1500
			} else {
				p.X = edgeX
			}
			p.Y = clampInt(p.HomeY*s.AttackDir[p.Side], -22000, 22000)
			if absInt(p.Y) < 4200 {
				if p.ID%2 == 0 {
					p.Y = -7200 - (p.ID%3)*2200
				} else {
					p.Y = 7200 + (p.ID%3)*2200
				}
			}
			p.FacingX = s.AttackDir[side] * 1000
			p.FacingY = 0
		} else if phase == "corner" {
			if p.Side == side {
				if p.Role == "defender" {
					p.X = clampInt(p.HomeX*s.AttackDir[side]+s.AttackDir[side]*18000, -20000, 20000)
					p.Y = p.HomeY * s.AttackDir[side] / 2
				} else {
					p.X = goalX - s.AttackDir[side]*(8500+(p.ID%3)*2600)
					p.Y = clampInt(p.HomeY*s.AttackDir[side]/2, -10500, 10500)
				}
			} else {
				p.X = goalX - s.AttackDir[side]*(6500+(p.ID%4)*2400)
				p.Y = clampInt(p.HomeY*s.AttackDir[p.Side]/2, -11000, 11000)
			}
		} else if phase == "goal_kick" {
			dir := s.AttackDir[p.Side]
			p.X = p.HomeX * dir
			p.Y = p.HomeY * dir
			if p.Side != side {
				ownBoxEdge := -s.AttackDir[side] * (PitchHalfX - PenaltyBoxDepth - 1800)
				if s.AttackDir[side] > 0 && p.X < ownBoxEdge {
					p.X = ownBoxEdge
				} else if s.AttackDir[side] < 0 && p.X > ownBoxEdge {
					p.X = ownBoxEdge
				}
			}
		} else if phase == "free_kick" {
			if needWall && p.Side != side && wallCount < 3 {
				perpX := -wallDirY
				perpY := wallDirX
				offset := (wallCount - 1) * 900
				p.X = clampInt(spotX+wallDirX*9400/1000+perpX*offset/1000, -PitchHalfX+2000, PitchHalfX-2000)
				p.Y = clampInt(spotY+wallDirY*9400/1000+perpY*offset/1000, -PitchHalfY+2000, PitchHalfY-2000)
				p.FacingX = -wallDirX
				p.FacingY = -wallDirY
				wallCount++
				continue
			}
			dx := p.X - spotX
			dy := p.Y - spotY
			d2 := distSq(p.X, p.Y, spotX, spotY)
			minDist := 9400
			if p.Side == side {
				minDist = 4200
			}
			if d2 < int64(minDist)*int64(minDist) {
				nx, ny := scaledVector(dx, dy, 1000)
				if nx == 0 && ny == 0 {
					nx = s.AttackDir[side] * 1000
				}
				p.X = clampInt(spotX+nx*minDist/1000, -PitchHalfX+1500, PitchHalfX-1500)
				p.Y = clampInt(spotY+ny*minDist/1000, -PitchHalfY+1500, PitchHalfY-1500)
			}
		} else {
			dx := p.X - spotX
			dy := p.Y - spotY
			d2 := distSq(p.X, p.Y, spotX, spotY)
			minDist := 5500
			if p.Side == side {
				minDist = 4000
			}
			if d2 < int64(minDist)*int64(minDist) {
				nx, ny := scaledVector(dx, dy, 1000)
				if nx == 0 && ny == 0 {
					nx = s.AttackDir[side] * 1000
				}
				p.X = clampInt(spotX+nx*minDist/1000, -PitchHalfX+1500, PitchHalfX-1500)
				p.Y = clampInt(spotY+ny*minDist/1000, -PitchHalfY+1500, PitchHalfY-1500)
			}
		}
	}

	taker := &s.Players[takerID]
	fx, fy := scaledVector(-spotX, -spotY, 1000)
	if phase == "goal_kick" {
		fx, fy = s.AttackDir[side]*1000, 0
	} else if phase == "penalty" {
		fx, fy = s.AttackDir[side]*1000, 0
	} else if phase == "free_kick" {
		fx, fy = scaledVector(goalX-spotX, -spotY, 1000)
	} else if phase == "throw_in" {
		if spotY > 0 {
			fx, fy = s.AttackDir[side]*500, -866
		} else {
			fx, fy = s.AttackDir[side]*500, 866
		}
	} else if phase == "corner" {
		targetX := s.AttackDir[side] * (PitchHalfX - 10500)
		fx, fy = scaledVector(targetX-spotX, -spotY, 1000)
	}
	if fx == 0 && fy == 0 {
		fx = s.AttackDir[side] * 1000
	}
	taker.X = clampInt(spotX-fx*DribbleOffset/1000, -PitchHalfX, PitchHalfX)
	taker.Y = clampInt(spotY-fy*DribbleOffset/1000, -PitchHalfY, PitchHalfY)
	taker.FacingX = fx
	taker.FacingY = fy
	s.Controlled[side] = takerID
	if phase == "penalty" {
		if defKeeper := findKeeperID(s, 1-side); defKeeper >= 0 {
			s.Controlled[1-side] = defKeeper
		}
	} else {
		switchPlayer(s, 1-side, true)
	}
	s.Referee.X = clampInt(spotX-s.AttackDir[side]*5000, -PitchHalfX+5000, PitchHalfX-5000)
	s.Referee.Y = clampInt(spotY-10500, -PitchHalfY+4000, PitchHalfY-4000)
	rfx, rfy := scaledVector(spotX-s.Referee.X, spotY-s.Referee.Y, 1000)
	if rfx != 0 || rfy != 0 {
		s.Referee.FacingX = rfx
		s.Referee.FacingY = rfy
	}
	s.Referee.Action = "whistle"
	s.Referee.Card = ""
	s.Ball = Ball{
		X:                 spotX,
		Y:                 spotY,
		Z:                 BallRadius,
		Owner:             takerID,
		LastTouch:         takerID,
		LastTouchSide:     side,
		ControlLockPlayer: -1,
		ControlLockUntil:  0,
		PassTarget:        -1,
		PassFrom:          -1,
	}
}

func clampKeeperBox(s *State, p *Player) {
	ownGoalX := -s.AttackDir[p.Side] * PitchHalfX
	if ownGoalX < 0 {
		p.X = clampInt(p.X, -PitchHalfX+400, -PitchHalfX+PenaltyBoxDepth)
	} else {
		p.X = clampInt(p.X, PitchHalfX-PenaltyBoxDepth, PitchHalfX-400)
	}
	p.Y = clampInt(p.Y, -PenaltyBoxHalfY+400, PenaltyBoxHalfY-400)
}

func IsGoal(x, y, z int) int {
	if absInt(y) >= GoalHalfY-60 || z >= GoalHeight-60 {
		return 0
	}
	if x > PitchHalfX+BallRadius {
		return 1
	}
	if x < -PitchHalfX-BallRadius {
		return -1
	}
	return 0
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

func clampInt(v, low, high int) int {
	if v < low {
		return low
	}
	if v > high {
		return high
	}
	return v
}

func approachInt(v, target, step int) int {
	if v < target {
		if target-v <= step {
			return target
		}
		return v + step
	}
	if v > target {
		if v-target <= step {
			return target
		}
		return v - step
	}
	return v
}

func isqrt(n int64) int64 {
	if n <= 0 {
		return 0
	}
	x := n
	y := (x + 1) / 2
	for y < x {
		x = y
		y = (x + n/x) / 2
	}
	return x
}

func distSq(x1, y1, x2, y2 int) int64 {
	dx := int64(x1 - x2)
	dy := int64(y1 - y2)
	return dx*dx + dy*dy
}

func scaledVector(dx, dy, scale int) (int, int) {
	mag := isqrt(int64(dx)*int64(dx) + int64(dy)*int64(dy))
	if mag == 0 {
		return 0, 0
	}
	return int(int64(dx) * int64(scale) / mag), int(int64(dy) * int64(scale) / mag)
}

func emitEvent(s *State, kind string, actor, side, x, y int) {
	s.EventID++
	s.Events = append(s.Events, Event{
		ID:    s.EventID,
		Frame: s.Frame,
		Kind:  kind,
		Actor: actor,
		Side:  side,
		X:     x,
		Y:     y,
	})
	if len(s.Events) > MaxEvents {
		s.Events = s.Events[len(s.Events)-MaxEvents:]
	}
}
