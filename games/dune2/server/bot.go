package dune2

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"slices"
)

func botAction(c gameapi.Context, m gameapi.Match) (json.RawMessage, error) {
	if m.Result != nil || c.Actor < 0 || c.Actor >= c.Players {
		return nil, nil
	}
	s, e := decode(m)
	if e != nil {
		return nil, e
	}
	if (s.Tick+c.Actor)%4 != 0 || s.Players[c.Actor].Out {
		return nil, nil
	}
	a := s.plan(c.Actor)
	if a.Type == "" {
		return nil, nil
	}
	return json.Marshal(a)
}
func (s *State) plan(p int) Action {
	pl := s.Players[p]
	if s.unit(p, "yard") == nil {
		if truck := s.unit(p, "mcv"); truck != nil && truck.Until == 0 {
			if s.legal(p, "yard", truck.X, truck.Y, truck) {
				return Action{Type: "deploy", ID: truck.ID}
			}
			for dist := 1; dist < s.cols(); dist++ {
				for y := max(0, truck.Y-dist); y <= min(truck.Y+dist, s.rows()-2); y++ {
					for x := max(0, truck.X-dist); x <= min(truck.X+dist, s.cols()-2); x++ {
						if s.legal(p, "yard", x, y, truck) {
							return Action{Type: "order", IDs: []int{truck.ID}, Mode: "move", X: x, Y: y}
						}
					}
				}
			}
			return Action{Type: "order", IDs: []int{truck.ID}, Mode: "move", X: pl.Home.X, Y: pl.Home.Y}
		}
	}
	busy := false
	army := []int{}
	goal := Point{}
	best := 999
	mobile := s.production(p)
	for _, u := range s.Units {
		if u.Owner != p {
			if u.Kind == "yard" && s.visible(p, u) && dist(pl.Home, u.pos()) < best {
				goal = u.pos()
				best = dist(pl.Home, u.pos())
			}
			continue
		}
		if u.Kind == "yard" && len(u.Queue) > 0 {
			if u.Time == 0 {
				if a, ok := s.site(p, u.Queue[0]); ok {
					a.ID = u.ID
					return a
				}
				return Action{Type: "cancel", ID: u.ID}
			}
			busy = true
		}
		if u.Build > 0 {
			busy = true
			continue
		}
		if u.Kind == "harvester" && u.Dock == 0 && !listed("harvest,mining,return", u.Mode) {
			return Action{Type: "order", Mode: "return", IDs: []int{u.ID}}
		}
		if u.Kind == "yard" && u.HP < 550 && pl.Credits > 400 && !u.Repair {
			return Action{Type: "repair", ID: u.ID}
		}
		if u.mobile() && specs[u.Kind].Reach > 0 && len(army) < limit {
			army = append(army, u.ID)
		}
	}
	if best == 999 {
		direction := 1
		if (s.Tick/300+masks[pl.House])%2 == 0 {
			direction = -1
		}
		for i := 1; i < len(s.Players); i++ {
			q := (p + i*direction + len(s.Players)) % len(s.Players)
			if !s.Players[q].Out {
				goal = s.Players[q].Home
				break
			}
		}
	}
	if u := s.unit(p, "palace"); u != nil && u.Ready == 0 && !s.low(p) && (mobile <= limit-5 || pl.House == "harkonnen" || pl.House == "ordos" && mobile < limit) {
		return Action{Type: "power", ID: u.ID, X: goal.X, Y: goal.Y}
	}
	if len(army) > 0 && s.Tick >= 100 && (s.Tick+p)%48 == 0 {
		for _, enemy := range s.Units {
			if enemy.Owner != p && enemy.Kind == "yard" && enemy.pos() == goal && s.visible(p, enemy) {
				return Action{Type: "order", IDs: army, Mode: "attack", X: goal.X, Y: goal.Y, Target: enemy.ID}
			}
		}
		return Action{Type: "order", IDs: army, Mode: "attack", X: goal.X, Y: goal.Y}
	}
	if s.count(p, "harvester") == 0 {
		for _, b := range s.Units {
			if b.Owner == p && (b.DeliveryDue || slices.Contains(b.Queue, "harvester")) {
				return Action{}
			}
		}
		if f := s.unit(p, "refinery"); f != nil && pl.Credits >= specs["harvester"].Cost && mobile < limit {
			return Action{Type: "train", ID: f.ID, Kind: "harvester"}
		}
		if f := s.unit(p, "heavy"); f != nil && pl.Credits >= 300 && len(f.Queue) < 5 && mobile < limit {
			return Action{Type: "train", ID: f.ID, Kind: "harvester"}
		}
		if !busy && pl.Credits < 400 {
			for _, k := range []string{"high", "repair", "silo", "rocket", "light", "turret", "outpost"} {
				if u := s.unit(p, k); u != nil {
					return Action{Type: "sell", ID: u.ID}
				}
			}
		}
		if !busy && pl.Credits >= 400 && s.unit(p, "refinery") == nil {
			if _, ok := s.site(p, "refinery"); ok {
				return Action{Type: "produce", Kind: "refinery", ID: s.unit(p, "yard").ID}
			}
		}
	}
	if !busy {
		choices := []string{"wind", "refinery", "light", "outpost", "heavy", "high", "starport", "palace", "turret", "rocket", "silo"}
		if pl.Used+30 > pl.Power && s.count(p, "wind") < 6 {
			choices = append([]string{"wind"}, choices...)
		}
		for _, k := range choices {
			if k == "wind" && pl.Used+30 > pl.Power && s.count(p, "wind") < 6 || s.count(p, k) == 0 {
				if pl.Credits >= specs[k].Cost {
					if _, ok := s.site(p, k); ok {
						return Action{Type: "produce", ID: s.unit(p, "yard").ID, Kind: k}
					}
				}
				break
			}
		}
	}
	if s.count(p, "harvester") > 0 && mobile < limit && (!busy || pl.Credits > 1800) {
		if port := s.unit(p, "starport"); port != nil && len(port.Queue) == 0 && pl.Credits >= specs["launcher"].Cost && len(army) >= 4 && s.count(p, "launcher")*3 < len(army) {
			return Action{Type: "train", ID: port.ID, Kind: "launcher"}
		}
		special := map[string]string{"atreides": "sonic", "harkonnen": "devastator", "ordos": "deviator"}[pl.House]
		for _, factory := range []string{"heavy", "light", "starport", "high"} {
			f := s.unit(p, factory)
			if f == nil || len(f.Queue) > 0 {
				continue
			}
			k := "tank"
			switch factory {
			case "heavy":
				if s.count(p, "harvester") == 0 {
					k = "harvester"
				} else if s.available(p, specs["launcher"]) && len(army) >= 2 && s.count(p, "launcher") < 2 && pl.Credits >= 450 {
					k = "launcher"
				} else if s.unit(p, "high") != nil && s.count(p, special) < 2 && s.count(p, "tank") >= 2 && pl.Credits >= specs[special].Cost {
					k = special
				} else if len(army)%4 == 0 && pl.Credits >= 600 {
					k = "siege"
				}
			case "light":
				if s.count(p, "quad") >= 2 || pl.Credits < 750 || s.unit(p, "heavy") != nil && len(army) > 1 {
					continue
				}
				k = "quad"
			case "starport":
				if pl.Credits < 1100 && ((pl.House != "ordos" && s.Tick < 1000) || pl.Credits < 450 || s.count(p, "launcher") >= 3) {
					continue
				}
				k = "launcher"
			case "high":
				if pl.Credits < 1500 {
					continue
				}
				k = "thopter"
			}
			if pl.Credits >= specs[k].Cost && (s.available(p, specs[k]) || factory == "starport" && k == "launcher") {
				return Action{Type: "train", ID: f.ID, Kind: k}
			}
		}
	}
	return Action{}
}
