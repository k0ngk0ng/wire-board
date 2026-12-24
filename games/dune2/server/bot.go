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
	if a.Type == "power" && s.command(c.Actor, a) != nil {
		if u := s.index[a.ID]; u != nil {
			u.Ready = 1
		}
		a = s.plan(c.Actor)
	}
	if a.Type == "" {
		return nil, nil
	}
	return json.Marshal(a)
}
func (s *State) defend(p int, army []int) Action {
	if len(army) == 0 {
		return Action{}
	}
	var focus *Unit
	best := 1 << 20
	for _, enemy := range s.Units {
		if enemy.Owner == p || enemy.HP <= 0 || enemy.sheltered() || specs[enemy.Kind].Reach == 0 || !s.visible(p, enemy) {
			continue
		}
		proximity := 10
		for _, site := range s.Units {
			if site.Owner != p || site.HP <= 0 || site.mobile() && site.Kind != "harvester" {
				continue
			}
			proximity = min(proximity, site.distance(enemy.pos()))
		}
		if proximity > 7 {
			continue
		}
		score := proximity*20 + enemy.HP*20/specs[enemy.Kind].HP
		if enemy.Fire > 0 {
			score -= 32
		}
		if score < best {
			focus = enemy
			best = score
		}
	}
	if focus == nil {
		return Action{}
	}
	var guard []int
	for _, id := range army {
		u := s.index[id]
		if u.Target == focus.ID || dist(u.pos(), focus.pos()) > 12 || focus.air() && !listed("launcher,trooper,troopers,thopter", u.Kind) {
			continue
		}
		if u.Kind == "deviator" && (!focus.mobile() || focus.Until != 0) || u.Kind == "saboteur" && focus.mobile() {
			continue
		}
		guard = append(guard, id)
	}
	if len(guard) == 0 {
		return Action{}
	}
	return Action{Type: "order", Mode: "attack", IDs: guard, Target: focus.ID, X: focus.X, Y: focus.Y}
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
	budget := pl.Credits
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
			build := specs[u.Queue[0]]
			budget -= build.Cost - paid(build, u.Time)
			busy = true
		}
		if u.Build > 0 {
			busy = true
			continue
		}
		if u.Kind == "harvester" && u.Dock == 0 && !listed("harvest,mining,return", u.Mode) {
			return Action{Type: "order", Mode: "return", IDs: []int{u.ID}}
		}
		if u.Kind == "yard" && u.HP < 500 && pl.Credits > 400 && !u.Repair {
			return Action{Type: "repair", ID: u.ID}
		}
		if u.mobile() && specs[u.Kind].Reach > 0 && len(army) < limit {
			army = append(army, u.ID)
		}
	}
	if defence := s.defend(p, army); defence.Type != "" && (s.Tick+p)%16 != 0 {
		return defence
	}
	if best == 999 {
		for i, other := range s.Players {
			if i == p || other.Out {
				continue
			}
			d := dist(pl.Home, other.Home)
			if d < best {
				goal = other.Home
				best = d
			}
		}
	}
	if u := s.unit(p, "palace"); u != nil && u.Ready == 0 && !s.low(p) && (mobile <= limit-5 || pl.House == "harkonnen" || pl.House == "ordos" && mobile < limit) {
		return Action{Type: "power", ID: u.ID, X: goal.X, Y: goal.Y}
	}
	if len(army) > 0 && s.Tick >= 100 && (s.Tick+p)%24 == 0 {
		army = slices.DeleteFunc(army, func(id int) bool {
			u := s.index[id]
			target := s.index[u.Target]
			return target != nil && target.Owner != p && target.Kind != "yard" && s.visible(p, target) && dist(u.pos(), target.pos()) <= specs[u.Kind].Sight && dist(u.pos(), pl.Home) <= 8
		})
		if len(army) == 0 {
			return Action{}
		}
		for _, enemy := range s.Units {
			if enemy.Owner != p && enemy.Kind == "yard" && enemy.pos() == goal && s.visible(p, enemy) {
				return Action{Type: "order", IDs: army, Mode: "attack", X: goal.X, Y: goal.Y, Target: enemy.ID}
			}
		}
		mode := "move"
		for _, id := range army {
			if s.index[id].distance(goal) < 7 {
				mode = "attack"
				break
			}
		}
		return Action{Type: "order", IDs: army, Mode: mode, X: goal.X, Y: goal.Y}
	}
	factory := s.unit(p, "light")
	if factory == nil {
		factory = s.unit(p, "heavy")
	}
	refinery := s.unit(p, "refinery")
	harvesters := s.count(p, "harvester")
	if harvesters == 0 {
		for _, b := range s.Units {
			if b.Owner == p && (b.DeliveryDue || slices.Contains(b.Queue, "harvester") || b.Kind == "refinery" && b.Build > 0) {
				return Action{}
			}
		}
		if refinery != nil && factory != nil && pl.Credits >= specs["harvester"].Cost && mobile < limit {
			if len(factory.Queue) > 0 {
				return Action{Type: "cancel", ID: factory.ID}
			}
			return Action{Type: "train", Kind: "harvester", ID: factory.ID}
		}
		if refinery != nil && factory == nil && !busy && pl.Credits >= specs["light"].Cost {
			if _, ok := s.site(p, "light"); ok {
				return Action{Type: "produce", Kind: "light", ID: s.unit(p, "yard").ID}
			}
		}
		reserve := specs["refinery"].Cost
		if refinery != nil && factory != nil {
			reserve = specs["harvester"].Cost
		}
		if !busy && pl.Credits < reserve {
			for _, k := range []string{"silo", "rocket", "repair", "high", "turret", "outpost", "starport", "palace"} {
				if u := s.unit(p, k); u != nil {
					return Action{Type: "sell", ID: u.ID}
				}
			}
		}
	}
	for _, b := range s.Units {
		if b.Owner != p || b.Build > 0 || b.Repair || b.HP >= specs[b.Kind].HP || pl.Credits < 100 {
			continue
		}
		if b.Kind == "wind" && pl.Power < pl.Used+35 || harvesters > 0 && (b.Kind == "light" || b.Kind == "heavy" || b.Kind == "refinery" && s.OriginalEconomy) && pl.Credits >= 300 {
			return Action{Type: "repair", ID: b.ID}
		}
	}
	if !busy {
		choices := []string{"wind", "refinery", "light", "outpost", "starport", "high", "palace", "turret", "rocket", "silo"}
		for _, k := range choices {
			if s.count(p, k) != 0 || k == "light" && factory != nil {
				continue
			}
			if pl.Used-specs[k].Power > pl.Power && s.count(p, "wind") < 6 {
				k = "wind"
			}
			if pl.Credits >= specs[k].Cost {
				if _, ok := s.site(p, k); ok {
					return Action{Type: "produce", ID: s.unit(p, "yard").ID, Kind: k}
				}
			}
			break
		}
	}
	if harvesters > 0 && mobile < limit {
		if port := s.unit(p, "starport"); port != nil && len(port.Queue) == 0 && budget >= specs["launcher"].Cost && (len(army) < 4 || s.count(p, "launcher")*2 < len(army)) {
			return Action{Type: "train", ID: port.ID, Kind: "launcher"}
		}
		if factory != nil && len(factory.Queue) == 0 {
			special := map[string]string{"atreides": "sonic", "harkonnen": "devastator", "ordos": "deviator"}[pl.House]
			options := []string{}
			if harvesters == 1 && len(army) >= 2 && budget >= 900 {
				options = append(options, "harvester")
			}
			if s.count(p, "launcher")*4 < len(army) {
				options = append(options, "launcher")
			}
			if s.count(p, "tank") >= 2 && s.count(p, special) < 2 {
				options = append(options, special)
			}
			if len(army)%4 == 0 {
				options = append(options, "siege")
			}
			options = append(options, "tank")
			if s.count(p, "quad") < 2 {
				options = append(options, "quad")
			}
			for _, k := range options {
				if budget >= specs[k].Cost && s.available(p, specs[k]) {
					return Action{Type: "train", ID: factory.ID, Kind: k}
				}
			}
		}
		if factory := s.unit(p, "high"); factory != nil && len(factory.Queue) == 0 && budget >= 1200 && s.available(p, specs["thopter"]) {
			return Action{Type: "train", ID: factory.ID, Kind: "thopter"}
		}
	}
	return Action{}
}
