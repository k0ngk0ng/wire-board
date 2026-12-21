package twinbow

import (
	"encoding/json"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func botAction(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
	if m.Result != nil || len(m.Actors) != 1 || c.Actor != m.Actors[0] {
		return nil, nil
	}
	s, err := decode(m)
	if err != nil {
		return nil, err
	}
	return json.Marshal(choose(s.project(c.Actor)))
}

func choose(v View) action {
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
	next := (v.Turn + v.Direction + len(v.Counts)) % len(v.Counts)
	best := action{Type: "draw", Move: v.Move}
	score := -100
	for _, card := range v.Hand {
		for pile, allowed := range card.Targets {
			if !allowed {
				continue
			}
			value := strength[card.Color] - strength[v.Tops[pile].Color]
			color := ""
			if card.Bridge {
				value += 30
			}
			switch card.Rank {
			case skip, plus, reverse:
				if card.Rank != reverse || len(v.Counts) == 2 {
					value += 7
					if v.Counts[next] <= 2 {
						value += 25
					}
					if card.Rank == plus {
						value += 2
					}
				}
			case wild:
				color = favorite
				value -= 20
			}
			if value > score {
				score = value
				best = action{Type: "play", Move: v.Move, Card: card.ID, Pile: &pile, Color: color, Call: len(v.Hand) == 2}
			}
		}
	}
	return best
}
