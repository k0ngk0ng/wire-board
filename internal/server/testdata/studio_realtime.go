package server

import (
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type race struct {
	Arena    int    `json:"arena"`
	Position [4]int `json:"position"`
	Step     int    `json:"step"`
}

func Module() gameapi.Module {
	return gameapi.Module{
		ID: "realtime", Name: "四人计时", MinPlayers: 4, MaxPlayers: 4, Realtime: true,
		Configure: func(n int, options json.RawMessage) (json.RawMessage, error) {
			var r race
			if n != 4 || json.Unmarshal(options, &r) != nil || r.Arena < 0 || r.Arena > 7 {
				return nil, errors.New("invalid arena")
			}
			return json.Marshal(map[string]int{"arena": r.Arena})
		},
		Prepare: func(c gameapi.PreparationContext, o, a json.RawMessage) (json.RawMessage, error) {
			if !c.Host || c.Actor != 0 || len(c.Bots) != 4 || !c.Bots[3] {
				return nil, errors.New("host required")
			}
			return a, nil
		},
		Start: func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
			var r race
			if err := json.Unmarshal(o, &r); err != nil {
				return gameapi.Match{}, err
			}
			b, _ := json.Marshal(r)
			return gameapi.Match{Schema: 1, Data: b, Actors: []int{0, 1, 2, 3}, Attention: []int{}, SystemDeadline: c.Now.UnixMilli() + 500}, nil
		},
		Apply: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
			var r race
			var move struct {
				Type        string
				Count, Step int
			}
			if json.Unmarshal(m.Data, &r) != nil || json.Unmarshal(a, &move) != nil || move.Type != "move" || move.Count != 1 && move.Count != -1 || move.Step != r.Step {
				return m, errors.New("invalid move")
			}
			r.Step++
			r.Position[c.Actor] = max(0, r.Position[c.Actor]+move.Count)
			m.Data, _ = json.Marshal(r)
			return m, nil
		},
		OnTimer: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			var r race
			if json.Unmarshal(m.Data, &r) != nil || c.Actor != -1 || c.Now.UnixMilli() < m.SystemDeadline {
				return m, errors.New("invalid timer")
			}
			m.SystemDeadline = c.Now.UnixMilli() + 500
			for i, bot := range c.Automated {
				if bot {
					r.Position[i]++
				}
			}
			if r.Position[3] >= 8 {
				m.SystemDeadline = 0
				m.Actors = nil
				m.Result = &gameapi.Result{Winners: []int{2, 3}, Ranks: []int{3, 4, 1, 1}, Team: true}
			}
			m.Data, _ = json.Marshal(r)
			return m, nil
		},
		BotAction: func(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
			if c.Automated[c.Actor] {
				return nil, nil
			}
			return json.RawMessage(`{"type":"move","count":1,"step":0}`), nil
		},
		View:    func(m gameapi.Match, seat int) (any, error) { return m.Data, nil },
		Reclaim: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) { return m, nil },
	}
}
