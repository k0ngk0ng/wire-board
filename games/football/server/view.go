package football

import (
	"github.com/k0ngk0ng/wire-board/games/football/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type PlayerView struct {
	ID          int    `json:"id"`
	Side        int    `json:"side"`
	Role        string `json:"role"`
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
	Exhausted   bool   `json:"exhausted"`
	DiveDir     int    `json:"diveDir"`
	YellowCards int    `json:"yellowCards"`
	SentOff     bool   `json:"sentOff"`
	KeeperHold  int    `json:"keeperHold"`
}

type View struct {
	Schema           int                   `json:"schema"`
	Epoch            string                `json:"epoch"`
	ServerAt         int64                 `json:"serverAt"`
	StartAt          int64                 `json:"startAt"`
	Frame            int64                 `json:"frame"`
	MatchClockFrame  int64                 `json:"matchClockFrame"`
	Half             int                   `json:"half"`
	HalfFrames       int64                 `json:"halfFrames"`
	OvertimeEndFrame int64                 `json:"overtimeEndFrame"`
	Phase            string                `json:"phase"`
	PhaseUntil       int64                 `json:"phaseUntil"`
	KickoffSide      int                   `json:"kickoffSide"`
	SetPieceSide     int                   `json:"setPieceSide"`
	SetPieceX        int                   `json:"setPieceX"`
	SetPieceY        int                   `json:"setPieceY"`
	SetPieceTaker    int                   `json:"setPieceTaker"`
	SetPieceReady    bool                  `json:"setPieceReady"`
	FoulActor        int                   `json:"foulActor"`
	FoulCard         string                `json:"foulCard,omitempty"`
	FoulIsPenalty    bool                  `json:"foulIsPenalty,omitempty"`
	Shootout         *engine.ShootoutState `json:"shootout,omitempty"`
	AttackDir        [2]int                `json:"attackDir"`
	Options          engine.Options        `json:"options"`
	Players          []PlayerView          `json:"players"`
	Referee          engine.Referee        `json:"referee"`
	Ball             engine.Ball           `json:"ball"`
	Controlled       [2]int                `json:"controlled"`
	Score            [2]int                `json:"score"`
	Stats            [2]engine.TeamStats   `json:"stats"`
	ReceivedSeq      [2]int64              `json:"receivedSeq"`
	AppliedSeq       [2]int64              `json:"appliedSeq"`
	Events           []engine.Event        `json:"events"`
	EventID          int64                 `json:"eventId"`
	LastScorer       int                   `json:"lastScorer"`
	Finished         bool                  `json:"finished"`
	You              int                   `json:"you"`
	CanAct           bool                  `json:"canAct"`
	Recover          bool                  `json:"recover,omitempty"`
}

func projection(state *matchState, seat int) View {
	w := &state.World
	effFPS := int64(engine.EffectiveFPS(w.Options))
	players := make([]PlayerView, len(w.Players))
	for i, p := range w.Players {
		players[i] = PlayerView{
			ID:          p.ID,
			Side:        p.Side,
			Role:        p.Role,
			X:           p.X,
			Y:           p.Y,
			VX:          p.VX,
			VY:          p.VY,
			FacingX:     p.FacingX,
			FacingY:     p.FacingY,
			Action:      p.Action,
			ActionTick:  p.ActionTick,
			Charge:      p.Charge,
			Stamina:     p.Stamina,
			Exhausted:   p.Exhausted,
			DiveDir:     p.DiveDir,
			YellowCards: p.YellowCards,
			SentOff:     p.SentOff,
			KeeperHold:  p.KeeperHold,
		}
	}
	events := append([]engine.Event{}, w.Events...)
	if events == nil {
		events = []engine.Event{}
	}
	return View{
		Schema:           1,
		Epoch:            state.Epoch,
		ServerAt:         state.BaseAt + w.Frame*1000/effFPS,
		StartAt:          state.BaseAt,
		Frame:            w.Frame,
		MatchClockFrame:  w.MatchClockFrame,
		Half:             w.Half,
		HalfFrames:       w.HalfFrames,
		OvertimeEndFrame: w.OvertimeEndFrame,
		Phase:            w.Phase,
		PhaseUntil:       w.PhaseUntil,
		KickoffSide:      w.KickoffSide,
		SetPieceSide:     w.SetPieceSide,
		SetPieceX:        w.SetPieceX,
		SetPieceY:        w.SetPieceY,
		SetPieceTaker:    w.SetPieceTaker,
		SetPieceReady:    w.SetPieceReady,
		FoulActor:        w.FoulActor,
		FoulCard:         w.FoulCard,
		FoulIsPenalty:    w.FoulIsPenalty,
		Shootout:         w.Shootout,
		AttackDir:        w.AttackDir,
		Options:          w.Options,
		Players:          players,
		Referee:          w.Referee,
		Ball:             w.Ball,
		Controlled:       w.Controlled,
		Score:            w.Score,
		Stats:            w.Stats,
		ReceivedSeq:      [2]int64{w.Inputs[0].ReceivedSeq, w.Inputs[1].ReceivedSeq},
		AppliedSeq:       [2]int64{w.Inputs[0].AppliedSeq, w.Inputs[1].AppliedSeq},
		Events:           events,
		EventID:          w.EventID,
		LastScorer:       w.LastScorer,
		Finished:         w.Finished,
		You:              seat,
		CanAct:           seat >= 0 && seat < 2 && !w.Finished,
	}
}

func project(match gameapi.Match, seat int) (any, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	view := projection(state, seat)
	if len(view.Events) > 16 {
		view.Events = view.Events[len(view.Events)-16:]
	}
	return view, nil
}

func syncSnapshot(match gameapi.Match, seat int) (any, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	view := projection(state, seat)
	view.Recover = true
	return view, nil
}

func streamView(match gameapi.Match, seat int, cursor string) (gameapi.StreamViewResult, error) {
	state, err := decode(match)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	view := projection(state, seat)
	baseline, valid := readStreamCursor(cursor, seat)
	recover := cursor != "" && !valid
	if valid {
		if baseline.Epoch != state.Epoch || baseline.Frame > view.Frame || baseline.EventID > view.EventID {
			recover = true
		}
		if len(view.Events) > 0 && baseline.EventID < view.Events[0].ID-1 {
			recover = true
		}
	}
	lastEvent := int64(0)
	if recover {
		lastEvent = view.EventID
	} else if valid {
		lastEvent = baseline.EventID
	}
	fresh := make([]engine.Event, 0, len(view.Events))
	for _, ev := range view.Events {
		if ev.ID > lastEvent {
			fresh = append(fresh, ev)
		}
	}
	if !valid && !recover && len(fresh) > 16 {
		fresh = fresh[len(fresh)-16:]
	}
	nextCursor, err := makeStreamCursor(view)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	if valid && !recover {
		delta, empty, ok := buildDelta(baseline, view, fresh)
		if ok {
			if empty && view.Frame == baseline.Frame && view.ServerAt == baseline.ServerAt && view.EventID == baseline.EventID && len(fresh) == 0 {
				return gameapi.StreamViewResult{Cursor: cursor, Unchanged: true}, nil
			}
			return gameapi.StreamViewResult{Data: delta, Cursor: nextCursor}, nil
		}
		recover = true
		fresh = []engine.Event{}
	}
	view.Recover = recover
	view.Events = fresh
	return gameapi.StreamViewResult{Data: view, Cursor: nextCursor}, nil
}
