package engine

import (
	"errors"
	"slices"
)

const (
	FPS                 = 60
	PitchHalfX          = 52500
	PitchHalfY          = 34000
	GoalHalfY           = 3660
	GoalHeight          = 2440
	GoalDepth           = 2200
	GoalPostRadius      = 120
	BallRadius          = 110
	DribbleOffset       = 480
	CenterRadius        = 9150
	PenaltyBoxDepth     = 16500
	PenaltyBoxHalfY     = 20160
	PenaltySpotDist     = 11000
	MaxCharge           = 60
	MaxStamina          = 1000
	MaxInputSeq         = 1 << 30
	AccelStep           = 18
	DribbleSpeed        = 105
	DribbleSprint       = 155
	OffBallSpeed        = 114
	OffBallSprint       = 166
	KeeperHoldSpeed     = 88
	ChargeSpeed         = 45
	Gravity             = 18
	CountdownFrames     = 120
	GoalPauseFrames     = 132
	HalftimeFrames      = 150
	FoulPauseFrames     = 96
	FoulCardPauseFrames = 138
	KickoffAutoFrame    = 180
	SetPieceAuto        = 240
	SetPieceApproachMax = 360
	ShootoutPauseFrames = 84
	ShootoutLiveLimit   = 150
	KeeperHoldLimit     = 360
	FallenTicks         = 50
	DiveTicks           = 32
	HeaderTicks         = 24
	OvertimeSeconds     = 60
	ControlLockTicks    = 26
	PassLockTicks       = 10
	MaxEvents           = 64
	MaxPendingInputs    = 32
	StaminaRecoverClear = 200
	StaminaDrainSprint  = 2
	StaminaRecoverJog   = 2
	StaminaRecoverIdle  = 5
	SwitchBallRadius    = 24000
	SwitchCycleFrames   = 75
	FiveRedCardsLimit   = 5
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
	GameSpeed    int    `json:"gameSpeed"`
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
	Exhausted   bool   `json:"exhausted,omitempty"`
	DiveDir     int    `json:"diveDir"`
	DiveTargetY int    `json:"diveTargetY,omitempty"`
	AimX        int    `json:"aimX,omitempty"`
	AimY        int    `json:"aimY,omitempty"`
	KeeperHold  int    `json:"keeperHold,omitempty"`
	YellowCards int    `json:"yellowCards,omitempty"`
	SentOff     bool   `json:"sentOff,omitempty"`
}

type ShootoutState struct {
	Round        int         `json:"round"`
	Turn         int         `json:"turn"`
	KickerSide   int         `json:"kickerSide"`
	KickerID     int         `json:"kickerId"`
	KeeperID     int         `json:"keeperId"`
	Goals        [2]int      `json:"goals"`
	KicksTaken   [2]int      `json:"kicksTaken"`
	History      [2][]string `json:"history"`
	LastOutcome  string      `json:"lastOutcome,omitempty"`
	NextIndex    [2]int      `json:"nextIndex"`
	ShotLaunched bool        `json:"shotLaunched"`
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
	Frame            int64          `json:"frame"`
	MatchClockFrame  int64          `json:"matchClockFrame"`
	Half             int            `json:"half"`
	HalfFrames       int64          `json:"halfFrames"`
	OvertimeEndFrame int64          `json:"overtimeEndFrame"`
	Phase            string         `json:"phase"`
	PhaseUntil       int64          `json:"phaseUntil"`
	KickoffSide      int            `json:"kickoffSide"`
	KickoffPartner   int            `json:"kickoffPartner,omitempty"`
	SetPieceSide     int            `json:"setPieceSide"`
	SetPieceX        int            `json:"setPieceX"`
	SetPieceY        int            `json:"setPieceY"`
	SetPieceTaker    int            `json:"setPieceTaker"`
	SetPieceReady    bool           `json:"setPieceReady"`
	WallPlayers      []int          `json:"wallPlayers,omitempty"`
	SwitchCycleUntil [2]int64       `json:"switchCycleUntil,omitempty"`
	LastTouchKind    string         `json:"lastTouchKind,omitempty"`
	LastShotFrame    int64          `json:"lastShotFrame,omitempty"`
	OffsideMask      uint32         `json:"offsideMask,omitempty"`
	OffsideSide      int            `json:"offsideSide,omitempty"`
	ForfeitSide      int            `json:"forfeitSide,omitempty"`
	NoOffsideKick    bool           `json:"noOffsideKick,omitempty"`
	KickoffLaunch    bool           `json:"kickoffLaunch,omitempty"`
	FreeKickShot     bool           `json:"freeKickShot,omitempty"`
	FoulSpotX        int            `json:"foulSpotX,omitempty"`
	FoulSpotY        int            `json:"foulSpotY,omitempty"`
	FoulSide         int            `json:"foulSide,omitempty"`
	FoulActor        int            `json:"foulActor,omitempty"`
	FoulCard         string         `json:"foulCard,omitempty"`
	FoulIsPenalty    bool           `json:"foulIsPenalty,omitempty"`
	Shootout         *ShootoutState `json:"shootout,omitempty"`
	AttackDir        [2]int         `json:"attackDir"`
	Options          Options        `json:"options"`
	Players          []Player       `json:"players"`
	Referee          Referee        `json:"referee"`
	Ball             Ball           `json:"ball"`
	Controlled       [2]int         `json:"controlled"`
	Score            [2]int         `json:"score"`
	Stats            [2]TeamStats   `json:"stats"`
	Inputs           [2]SeatInput   `json:"inputs"`
	Events           []Event        `json:"events"`
	EventID          int64          `json:"eventId"`
	LastScorer       int            `json:"lastScorer"`
	Finished         bool           `json:"finished"`
	Seed             uint64         `json:"seed"`
}

type slotTemplate struct {
	Role  string
	HomeX int
	HomeY int
}

func EffectiveFPS(o Options) int {
	speed := o.GameSpeed
	if speed != 50 && speed != 75 && speed != 100 {
		speed = 50
	}
	return FPS * speed / 100
}

func scaledFrames(base, speed int) int64 {
	if speed != 50 && speed != 75 && speed != 100 {
		speed = 50
	}
	v := base * speed / 100
	if v < 1 {
		v = 1
	}
	return int64(v)
}

func DefaultOptions() Options {
	return Options{
		Format:       "11v11",
		MatchSeconds: 180,
		GameSpeed:    50,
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
	if !slices.Contains([]int{50, 75, 100}, o.GameSpeed) {
		return errors.New("游戏速度可选 0.5x、0.75x 或 1.0x")
	}
	if !slices.Contains([]string{"day", "sunset", "night"}, o.Stadium) {
		return errors.New("球场光照可选白天、黄昏或夜场")
	}
	if !slices.Contains([]string{"easy", "normal", "hard"}, o.Difficulty) {
		return errors.New("电脑难度可选简单、普通或困难")
	}
	if !slices.Contains([]string{"draw", "penalties", "golden"}, o.Overtime) {
		return errors.New("平局规则可选不踢（平局）、点球大战或金球加时")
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
	effFPS := EffectiveFPS(o)
	countdown := scaledFrames(CountdownFrames, o.GameSpeed)
	state := &State{
		Half:           1,
		HalfFrames:     int64(o.MatchSeconds) * int64(effFPS) / 2,
		Phase:          "countdown",
		PhaseUntil:     countdown,
		KickoffSide:    0,
		KickoffPartner: -1,
		SetPieceTaker:  -1,
		SetPieceReady:  true,
		AttackDir:      [2]int{1, -1},
		Options:        o,
		Players:        players,
		Events:         []Event{},
		LastScorer:     -1,
		Seed:           seed,
	}
	state.setupKickoff(0, "countdown", countdown)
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

func sentOffCount(s *State, side int) int {
	count := 0
	for i := range s.Players {
		if s.Players[i].Side == side && s.Players[i].SentOff {
			count++
		}
	}
	return count
}

func isWallPlayer(s *State, id int) bool {
	return slices.Contains(s.WallPlayers, id)
}

func offsideThresholdForSide(s *State, attSide int) int {
	dir := s.AttackDir[attSide]
	top1 := -PitchHalfX - 10000
	top2 := -PitchHalfX - 10000
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side == attSide || p.SentOff {
			continue
		}
		v := p.X * dir
		if v >= top1 {
			top2 = top1
			top1 = v
		} else if v > top2 {
			top2 = v
		}
	}
	thresh := 0
	if top2 > thresh {
		thresh = top2
	}
	ballAlong := s.Ball.X * dir
	if ballAlong > thresh {
		thresh = ballAlong
	}
	return thresh
}

func isPlayerOffsidePos(s *State, p *Player, attSide int) bool {
	if p.Side != attSide || p.Role == "keeper" || p.SentOff {
		return false
	}
	return p.X*s.AttackDir[attSide] > offsideThresholdForSide(s, attSide)+250
}

func isProhibitedBackpass(kind string) bool {
	return kind == "pass" || kind == "through" || kind == "loft" || kind == "shot" || kind == "tackle" || kind == "throw_in"
}

func (s *State) setupKickoff(kickoffSide int, phase string, until int64) {
	s.Phase = phase
	s.PhaseUntil = until
	s.KickoffSide = kickoffSide
	s.SetPieceSide = kickoffSide
	s.SetPieceX = 0
	s.SetPieceY = 0
	s.WallPlayers = nil
	s.OffsideMask = 0
	s.LastTouchKind = ""
	s.FoulActor = -1
	s.FoulCard = ""
	s.FoulIsPenalty = false
	firstOutfield := [2]int{-1, -1}
	partnerID := -1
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
		} else if p.Side == kickoffSide && p.Role != "keeper" && p.ID != firstOutfield[kickoffSide] {
			if partnerID == -1 || (p.Role == "midfielder" && s.Players[partnerID].Role != "midfielder") {
				partnerID = p.ID
			}
		}
	}
	s.Controlled = firstOutfield
	takerID := firstOutfield[kickoffSide]
	s.SetPieceTaker = takerID
	s.KickoffPartner = partnerID
	s.SetPieceReady = true
	dir := s.AttackDir[kickoffSide]
	if takerID >= 0 {
		taker := &s.Players[takerID]
		taker.X = -dir * DribbleOffset
		taker.Y = -320
		taker.FacingX = -dir * 707
		taker.FacingY = 707
	}
	if partnerID >= 0 {
		partner := &s.Players[partnerID]
		partner.X = -dir * 2600
		partner.Y = 1800
		if takerID >= 0 {
			fx, fy := scaledVector(partner.X-s.Players[takerID].X, partner.Y-s.Players[takerID].Y, 1000)
			if fx != 0 || fy != 0 {
				s.Players[takerID].FacingX = fx
				s.Players[takerID].FacingY = fy
			}
			pfx, pfy := scaledVector(s.Players[takerID].X-partner.X, s.Players[takerID].Y-partner.Y, 1000)
			if pfx != 0 || pfy != 0 {
				partner.FacingX = pfx
				partner.FacingY = pfy
			}
		}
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

func (s *State) setPieceFacing(phase string, side, spotX, spotY int) (int, int) {
	goalX := s.AttackDir[side] * PitchHalfX
	fx, fy := scaledVector(-spotX, -spotY, 1000)
	if phase == "goal_kick" || phase == "penalty" {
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
	return fx, fy
}

func (s *State) completeSetPieceArrival() {
	takerID := s.SetPieceTaker
	if takerID < 0 || takerID >= len(s.Players) {
		return
	}
	taker := &s.Players[takerID]
	fx, fy := s.setPieceFacing(s.Phase, s.SetPieceSide, s.SetPieceX, s.SetPieceY)
	taker.VX = 0
	taker.VY = 0
	taker.Action = "idle"
	taker.ActionTick = 0
	taker.FacingX = fx
	taker.FacingY = fy
	if s.Phase == "throw_in" {
		taker.X = clampInt(s.SetPieceX, -PitchHalfX+600, PitchHalfX-600)
		if s.SetPieceY > 0 {
			taker.Y = PitchHalfY
		} else {
			taker.Y = -PitchHalfY
		}
	} else {
		taker.X = clampInt(s.SetPieceX-fx*DribbleOffset/1000, -PitchHalfX, PitchHalfX)
		taker.Y = clampInt(s.SetPieceY-fy*DribbleOffset/1000, -PitchHalfY, PitchHalfY)
	}
	s.SetPieceReady = true
	s.PhaseUntil = s.Frame + scaledFrames(SetPieceAuto, s.Options.GameSpeed)
	s.Controlled[s.SetPieceSide] = takerID
	s.Ball.Owner = takerID
	s.Ball.LastTouch = takerID
	s.Ball.LastTouchSide = s.SetPieceSide
	s.Ball.X = s.SetPieceX
	s.Ball.Y = s.SetPieceY
	s.Ball.VX = 0
	s.Ball.VY = 0
	s.Ball.VZ = 0
	if s.Phase == "throw_in" {
		s.Ball.Z = 1950
	} else {
		s.Ball.Z = BallRadius
	}
}

func (s *State) setupSetPiece(phase string, side, spotX, spotY int) {
	s.Phase = phase
	s.SetPieceSide = side
	s.SetPieceX = spotX
	s.SetPieceY = spotY
	s.WallPlayers = nil
	s.OffsideMask = 0
	s.LastTouchKind = ""
	s.FoulActor = -1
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
	s.SetPieceTaker = takerID

	if phase == "throw_in" || phase == "corner" {
		s.SetPieceReady = false
		s.PhaseUntil = s.Frame + SetPieceApproachMax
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
			}
		}
		taker := &s.Players[takerID]
		if fx, fy := scaledVector(spotX-taker.X, spotY-taker.Y, 1000); fx != 0 || fy != 0 {
			taker.FacingX = fx
			taker.FacingY = fy
		}
		s.Controlled[side] = takerID
		switchPlayer(s, 1-side, true, 0, 0)
		s.Referee.Action = "whistle"
		s.Referee.Card = ""
		s.Ball = Ball{
			X:                 spotX,
			Y:                 spotY,
			Z:                 BallRadius,
			Owner:             -1,
			LastTouch:         takerID,
			LastTouchSide:     side,
			ControlLockPlayer: -1,
			ControlLockUntil:  0,
			PassTarget:        -1,
			PassFrom:          -1,
		}
		if distSq(taker.X, taker.Y, spotX, spotY) <= int64(750)*int64(750) {
			s.completeSetPieceArrival()
		}
		return
	}

	s.SetPieceReady = true
	s.PhaseUntil = s.Frame + scaledFrames(SetPieceAuto, s.Options.GameSpeed)
	attDir := s.AttackDir[side]
	goalX := attDir * PitchHalfX
	distToGoal := int(isqrt(distSq(spotX, spotY, goalX, 0)))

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
			} else if phase == "free_kick" && p.Side != side && distToGoal <= 36000 {
				p.X = -dir * (PitchHalfX - 1800)
				shiftY := -1200
				if spotY < 0 {
					shiftY = 1200
				}
				if absInt(spotY) < 4000 {
					shiftY = 0
				}
				p.Y = clampInt(shiftY, -GoalHalfY+700, GoalHalfY-700)
			} else {
				p.X = -dir * 49800
				p.Y = 0
			}
			p.FacingX = dir * 1000
			p.FacingY = 0
			continue
		}
		if phase == "penalty" {
			edgeX := attDir * (PitchHalfX - PenaltyBoxDepth - 2400)
			if p.Side == side {
				p.X = edgeX - attDir*1500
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
			p.FacingX = attDir * 1000
			p.FacingY = 0
		} else if phase == "goal_kick" {
			dir := s.AttackDir[p.Side]
			if p.Side == side {
				switch p.Role {
				case "defender":
					p.X = -dir * 33500
					p.Y = clampInt(p.HomeY*dir, -22000, 22000)
				case "midfielder":
					p.X = -dir * 12000
					p.Y = clampInt(p.HomeY*dir*12/10, -18000, 18000)
				case "winger":
					p.X = dir * 4500
					p.Y = clampInt(p.HomeY*dir, -20000, 20000)
				default:
					p.X = dir * 9500
					p.Y = 0
				}
			} else {
				switch p.Role {
				case "forward":
					p.X = -attDir * 29000
					p.Y = 0
				case "winger":
					p.X = -attDir * 24000
					p.Y = clampInt(p.HomeY*dir, -19000, 19000)
				case "midfielder":
					p.X = attDir * 4000
					p.Y = clampInt(p.HomeY*dir*12/10, -17000, 17000)
				default:
					p.X = attDir * 17500
					p.Y = clampInt(p.HomeY*dir, -20000, 20000)
				}
				ownBoxEdge := -attDir * (PitchHalfX - PenaltyBoxDepth - 2200)
				if attDir > 0 && p.X < ownBoxEdge {
					p.X = ownBoxEdge
				} else if attDir < 0 && p.X > ownBoxEdge {
					p.X = ownBoxEdge
				}
			}
			p.FacingX = dir * 1000
			p.FacingY = 0
		}
	}

	if phase == "free_kick" {
		wallSize := 0
		if distToGoal <= 21000 && absInt(spotY) <= 8500 {
			wallSize = 5
		} else if distToGoal <= 26000 && absInt(spotY) <= 16000 {
			wallSize = 4
		} else if distToGoal <= 35000 {
			wallSize = 3
		} else if distToGoal <= 42000 {
			wallSize = 2
		}
		wallDirX, wallDirY := scaledVector(goalX-spotX, -spotY, 1000)
		if wallDirX == 0 && wallDirY == 0 {
			wallDirX = attDir * 1000
		}
		perpX := -wallDirY
		perpY := wallDirX

		type cand struct {
			id   int
			prio int
			d2   int64
		}
		defCands := make([]cand, 0, 10)
		for i := range s.Players {
			p := &s.Players[i]
			if p.Side == side || p.Role == "keeper" || p.SentOff {
				continue
			}
			prio := 2
			if p.Role == "defender" {
				prio = 0
			} else if p.Role == "midfielder" {
				prio = 1
			}
			defCands = append(defCands, cand{id: i, prio: prio, d2: distSq(p.X, p.Y, spotX, spotY)})
		}
		for i := 0; i < len(defCands); i++ {
			for j := i + 1; j < len(defCands); j++ {
				if defCands[j].prio < defCands[i].prio || (defCands[j].prio == defCands[i].prio && defCands[j].d2 < defCands[i].d2) {
					defCands[i], defCands[j] = defCands[j], defCands[i]
				}
			}
		}
		if wallSize > len(defCands) {
			wallSize = len(defCands)
		}
		wallDist := 9250
		if distToGoal < 10500 {
			wallDist = max(2200, distToGoal-1100)
		}
		wallIDs := make([]int, 0, wallSize)
		for idx := 0; idx < wallSize; idx++ {
			id := defCands[idx].id
			wallIDs = append(wallIDs, id)
			p := &s.Players[id]
			offset := (idx*2 - (wallSize - 1)) * 370
			p.X = clampInt(spotX+wallDirX*wallDist/1000+perpX*offset/1000, -PitchHalfX+1100, PitchHalfX-1100)
			p.Y = clampInt(spotY+wallDirY*wallDist/1000+perpY*offset/1000, -PitchHalfY+1500, PitchHalfY-1500)
			p.FacingX = -wallDirX
			p.FacingY = -wallDirY
		}
		s.WallPlayers = wallIDs

		defLineX := goalX - attDir*13500
		if distToGoal > 44000 {
			defLineX = clampInt(spotX+attDir*15500, -PitchHalfX+12000, PitchHalfX-12000)
		} else if distToGoal <= 18000 {
			defLineX = goalX - attDir*9000
		}
		defMarkY := []int{-11500, -4200, 4200, 11500, -17000, 17000, 0}
		defIdx := 0
		for _, c := range defCands[wallSize:] {
			p := &s.Players[c.id]
			my := defMarkY[defIdx%len(defMarkY)]
			mx := defLineX
			if p.Role == "forward" || p.Role == "winger" {
				mx = clampInt(defLineX-attDir*13000, -PitchHalfX+9000, PitchHalfX-9000)
			}
			p.X = clampInt(mx, -PitchHalfX+2500, PitchHalfX-2500)
			p.Y = clampInt(my, -PitchHalfY+2500, PitchHalfY-2500)
			if distSq(p.X, p.Y, spotX, spotY) < int64(9400)*int64(9400) {
				nx, ny := scaledVector(p.X-spotX, p.Y-spotY, 1000)
				if nx == 0 && ny == 0 {
					nx = attDir * 1000
				}
				p.X = clampInt(spotX+nx*9500/1000, -PitchHalfX+1800, PitchHalfX-1800)
				p.Y = clampInt(spotY+ny*9500/1000, -PitchHalfY+1800, PitchHalfY-1800)
			}
			fx, fy := scaledVector(spotX-p.X, spotY-p.Y, 1000)
			if fx != 0 || fy != 0 {
				p.FacingX = fx
				p.FacingY = fy
			}
			defIdx++
		}

		attSlotY := []int{-11000, -3600, 3600, 11000, 0}
		attBoxX := defLineX - attDir*1200
		shortPlaced := false
		attPushCount := 0
		backCount := 0
		for i := range s.Players {
			p := &s.Players[i]
			if p.Side != side || i == takerID || p.Role == "keeper" || p.SentOff {
				continue
			}
			if distToGoal <= 44000 {
				if !shortPlaced && p.Role == "midfielder" {
					sideSign := -1
					if spotY < 0 {
						sideSign = 1
					}
					p.X = clampInt(spotX-attDir*2400, -PitchHalfX+4000, PitchHalfX-4000)
					p.Y = clampInt(spotY+sideSign*7200, -PitchHalfY+3500, PitchHalfY-3500)
					shortPlaced = true
				} else if p.Role == "forward" || p.Role == "winger" || (p.Role == "midfielder" && attPushCount < 5) {
					slotY := attSlotY[attPushCount%len(attSlotY)]
					depthJitter := (attPushCount % 2) * 2400
					p.X = clampInt(attBoxX-attDir*depthJitter, -PitchHalfX+4500, PitchHalfX-4500)
					p.Y = clampInt(slotY, -PitchHalfY+4000, PitchHalfY-4000)
					attPushCount++
				} else {
					backY := -14000 + backCount*9500
					p.X = clampInt(spotX-attDir*13500, -PitchHalfX+8500, PitchHalfX-8500)
					p.Y = clampInt(backY, -PitchHalfY+4500, PitchHalfY-4500)
					backCount++
				}
			} else {
				if (p.Role == "midfielder" || p.Role == "winger") && attPushCount < 2 {
					sideSign := -1
					if attPushCount == 1 {
						sideSign = 1
					}
					p.X = clampInt(spotX+attDir*10500, -PitchHalfX+6000, PitchHalfX-6000)
					p.Y = clampInt(spotY+sideSign*7800, -PitchHalfY+4000, PitchHalfY-4000)
					attPushCount++
				} else if p.Role == "forward" || p.Role == "winger" {
					p.X = clampInt(attDir*6000, -PitchHalfX+8000, PitchHalfX-8000)
					p.Y = clampInt(p.HomeY*attDir, -20000, 20000)
				} else {
					p.X = clampInt(spotX-attDir*8500, -PitchHalfX+8500, PitchHalfX-8500)
					p.Y = clampInt(p.HomeY*attDir, -20000, 20000)
				}
			}
			if distSq(p.X, p.Y, spotX, spotY) < int64(4400)*int64(4400) {
				nx, ny := scaledVector(p.X-spotX, p.Y-spotY, 1000)
				if nx == 0 && ny == 0 {
					nx = attDir * 1000
				}
				p.X = clampInt(spotX+nx*4600/1000, -PitchHalfX+2500, PitchHalfX-2500)
				p.Y = clampInt(spotY+ny*4600/1000, -PitchHalfY+2500, PitchHalfY-2500)
			}
			fx, fy := scaledVector(goalX-p.X, -p.Y, 1000)
			if fx != 0 || fy != 0 {
				p.FacingX = fx
				p.FacingY = fy
			}
		}
	}

	taker := &s.Players[takerID]
	fx, fy := s.setPieceFacing(phase, side, spotX, spotY)
	taker.X = clampInt(spotX-fx*DribbleOffset/1000, -PitchHalfX, PitchHalfX)
	taker.Y = clampInt(spotY-fy*DribbleOffset/1000, -PitchHalfY, PitchHalfY)
	taker.FacingX = fx
	taker.FacingY = fy
	s.Controlled[side] = takerID
	if phase == "penalty" {
		if defKeeper := findKeeperID(s, 1-side); defKeeper >= 0 {
			s.Controlled[1-side] = defKeeper
		}
	} else if phase == "free_kick" {
		bestNonWall := -1
		bestDist := int64(1 << 62)
		for i := range s.Players {
			p := &s.Players[i]
			if p.Side != 1-side || p.Role == "keeper" || p.SentOff || isWallPlayer(s, i) {
				continue
			}
			d := distSq(p.X, p.Y, spotX, spotY)
			if d < bestDist {
				bestDist = d
				bestNonWall = i
			}
		}
		if bestNonWall >= 0 {
			s.Controlled[1-side] = bestNonWall
		} else {
			switchPlayer(s, 1-side, true, 0, 0)
		}
	} else {
		switchPlayer(s, 1-side, true, 0, 0)
	}
	s.Referee.X = clampInt(spotX-attDir*5000, -PitchHalfX+5000, PitchHalfX-5000)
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

func (s *State) pickShootoutKicker(side int) int {
	candidates := make([]int, 0, 11)
	for i := range s.Players {
		p := &s.Players[i]
		if p.Side == side && p.Role != "keeper" && !p.SentOff {
			candidates = append(candidates, i)
		}
	}
	if len(candidates) == 0 {
		return findKeeperID(s, side)
	}
	idx := s.Shootout.NextIndex[side] % len(candidates)
	s.Shootout.NextIndex[side]++
	return candidates[idx]
}

func (s *State) setupShootout() {
	s.Half = 4
	s.Shootout = &ShootoutState{
		Round:      1,
		Turn:       0,
		KickerSide: 0,
		History:    [2][]string{{}, {}},
	}
	s.setupShootoutKick()
	emitEvent(s, "shootout", -1, 0, PitchHalfX-PenaltySpotDist, 0)
}

func (s *State) setupShootoutKick() {
	so := s.Shootout
	kickerSide := so.KickerSide
	defSide := 1 - kickerSide
	s.AttackDir[kickerSide] = 1
	s.AttackDir[defSide] = -1
	kickerID := s.pickShootoutKicker(kickerSide)
	keeperID := findKeeperID(s, defSide)
	so.KickerID = kickerID
	so.KeeperID = keeperID
	so.ShotLaunched = false
	so.LastOutcome = ""

	spotX := PitchHalfX - PenaltySpotDist
	s.Phase = "shootout_aim"
	s.PhaseUntil = s.Frame + scaledFrames(SetPieceAuto, s.Options.GameSpeed)
	s.SetPieceSide = kickerSide
	s.SetPieceX = spotX
	s.SetPieceY = 0
	s.SetPieceTaker = kickerID
	s.SetPieceReady = true
	s.FoulActor = -1
	s.FoulCard = ""
	s.FoulIsPenalty = true

	blueSlot := 0
	redSlot := 0
	for i := range s.Players {
		p := &s.Players[i]
		p.VX = 0
		p.VY = 0
		p.Action = "idle"
		p.ActionTick = 0
		p.Charge = 0
		p.DiveDir = 0
		p.DiveTargetY = 0
		p.AimX = 0
		p.AimY = 0
		p.KeeperHold = 0
		p.Stamina = MaxStamina
		p.Exhausted = false
		if p.SentOff {
			p.X = 0
			p.Y = -PitchHalfY - 3200
			continue
		}
		if i == kickerID {
			p.X = spotX - DribbleOffset
			p.Y = 0
			p.FacingX = 1000
			p.FacingY = 0
			continue
		}
		if i == keeperID {
			p.X = PitchHalfX - 450
			p.Y = 0
			p.FacingX = -1000
			p.FacingY = 0
			continue
		}
		if p.Side == 0 {
			p.X = -2600 - (blueSlot/5)*1800
			p.Y = -7000 + (blueSlot%5)*3500
			blueSlot++
		} else {
			p.X = -2600 - (redSlot/5)*1800
			p.Y = -7000 + (redSlot%5)*3500
			redSlot++
		}
		p.FacingX = 1000
		p.FacingY = 0
	}
	s.Controlled[kickerSide] = kickerID
	s.Controlled[defSide] = keeperID
	s.Referee = Referee{
		X:       spotX - 3500,
		Y:       -9500,
		FacingX: 400,
		FacingY: 916,
		Action:  "whistle",
		Card:    "",
	}
	s.Ball = Ball{
		X:                 spotX,
		Y:                 0,
		Z:                 BallRadius,
		Owner:             kickerID,
		LastTouch:         kickerID,
		LastTouchSide:     kickerSide,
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
