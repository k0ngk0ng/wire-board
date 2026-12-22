package twinbow

import (
	"encoding/json"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func botAction(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
	if m.Schema == 1 {
		return legacyBotAction(c, m)
	}
	if m.Result != nil {
		return nil, nil
	}
	s, err := decode(m)
	if err != nil {
		return nil, err
	}
	v := s.project(c.Actor)
	if v.CanUno {
		return json.Marshal(action{Type: "uno", Move: v.Move})
	}
	if c.Actor != v.Turn {
		return nil, nil
	}
	return json.Marshal(choose(v))
}
func choose(v View) action {
	a := action{Move: v.Move, Type: "draw"}
	switch v.Phase {
	case "round":
		a.Type = "next"
		return a
	case "draw4":
		a.Type = "accept"
		return a
	}
	if v.CanCatch {
		a.Type = "catch"
		return a
	}
	strength := map[string]int{}
	for _, card := range v.Hand {
		strength[card.Color]++
	}
	favorite := colors[0]
	for _, color := range colors[1:] {
		if strength[color] > strength[favorite] {
			favorite = color
		}
	}
	if v.Phase == "color" {
		a.Type, a.Color = "color", favorite
		return a
	}
	if v.Drawn != 0 {
		a.Type = "pass"
	}
	best := -1000
	for _, card := range v.Hand {
		if !card.Playable || !card.Legal {
			continue
		}
		score := points(card) + strength[card.Color]*3
		if card.Rank >= wild {
			score -= 55
		}
		if card.Rank == plus || card.Rank == skip || card.Rank == reverse && len(v.Counts) == 2 {
			score += 12
		}
		if score > best {
			best = score
			a.Type, a.Card, a.Call = "play", card.ID, len(v.Hand) == 2
			if card.Rank >= wild {
				a.Color = favorite
			} else {
				a.Color = ""
			}
		}
	}
	return a
}
