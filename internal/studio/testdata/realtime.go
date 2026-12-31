package server

import (
	"encoding/json"
	"errors"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func Module() gameapi.Module {
	var returned []byte
	noop := func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { return m, nil }
	isInput := func(c gameapi.Context, m gameapi.Match, a json.RawMessage) bool {
		if c.Actor == 1 {
			if string(a) == "{}" {
				panic("classified rejected input")
			}
			if returned != nil {
				returned[0] = '!'
			}
			return string(m.Data) == `{"before":true}` && string(a) == `{"type":"step"}` && !c.Automated[1] && m.Actors[0] == 0
		}
		return c.Actor == 0 && string(a) == `{"type":"step"}` && m.Data[0] == '{'
	}
	return gameapi.Module{ID: "realtime", Name: "实时测试", MinPlayers: 4, MaxPlayers: 4, Realtime: true,
		Configure: func(_ int, o json.RawMessage) (json.RawMessage, error) { return o, nil },
		Prepare: func(c gameapi.PreparationContext, o, a json.RawMessage) (json.RawMessage, error) {
			if c.Capacity != 4 || !c.Host || c.Actor != 0 || !c.Bots[3] || string(o) != "{}" {
				return nil, errors.New("permission")
			}
			return a, nil
		},
		ReconcileSeats: func(c gameapi.SeatChange, prior, next json.RawMessage) (json.RawMessage, error) {
			if c.Capacity != 4 || c.Previous[1] != 2 || !c.Bots[3] || string(next) != "{}" {
				return nil, errors.New("seats")
			}
			return prior, nil
		},
		Start: func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
			return gameapi.Match{Data: o, Actors: []int{0, 1, 2, 3}, Attention: []int{}, SystemDeadline: c.Now.UnixMilli() + 50}, nil
		},
		Apply: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
			if c.Actor == 1 && string(a) == "{}" {
				return m, errors.New("input")
			}
			if c.Actor == 1 && (string(a) == `{"type":"step"}` || string(a) == `{"type":"idle"}`) {
				m.Data[0] = '!'
				m.Actors[0] = 2
				c.Automated[1] = true
				a[0] = '?'
				m.Data = json.RawMessage(`{"done":true}`)
				m.Actors = []int{0, 1, 2, 3}
				returned = m.Data
				return m, nil
			}
			if !isInput(c, m, a) {
				return m, errors.New("input")
			}
			m.Data = a
			return m, nil
		},
		View: func(m gameapi.Match, seat int) (any, error) { return m.Data, nil },
		OnTimer: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			if c.Actor != -1 || c.Now.UnixMilli() < m.SystemDeadline || !c.Automated[3] {
				return m, errors.New("time")
			}
			turns := 5
			if string(m.Data) == `{"long":true}` {
				turns = 1500
			}
			if m.Schema+1 == turns {
				m.Result = &gameapi.Result{Winners: []int{0}, Ranks: []int{1, 2, 3, 4}}
				m.SystemDeadline = 0
				m.Actors = nil
			} else {
				m.Schema++
				m.SystemDeadline = c.Now.UnixMilli() + 50
			}
			return m, nil
		},
		BotAction: func(c gameapi.Context, _ gameapi.Match) (json.RawMessage, error) {
			if c.Automated[c.Actor] {
				return nil, nil
			}
			return json.RawMessage(`{"type":"step"}`), nil
		},
		OnAutomationChange: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			if !c.Automated[c.Actor] || string(m.Data) != `{"type":"step"}` {
				return m, errors.New("wrong state")
			}
			return m, nil
		},
		Reclaim: noop, Restore: noop, IsPlayerInput: isInput, AcceptStale: isInput,
	}
}
