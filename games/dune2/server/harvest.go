package dune2

import "slices"

const clockPerStep = 7952
const samplePeriod = 25000
const emptyPeriod = 43515
const settlePeriod = 58000

func unloadRate(ref *Unit) int {
	numerator, denominator := ref.HP*256, specs[ref.Kind].HP
	for numerator > 65535 {
		numerator = (numerator + 1) >> 1
		denominator = (denominator + 1) >> 1
	}
	return max(1, (3*(numerator/denominator)+80)>>8)
}

func (s *State) deliverHarvester(ref *Unit) {
	if s.production(ref.Owner) >= limit || s.docked(ref.ID) != nil {
		ref.DeliveryDue = true
		return
	}
	ref.DeliveryDue = false
	truck := s.register(ref.Owner, "harvester", ref.X+2, ref.Y+1)
	truck.Dock = ref.ID
	truck.Mode = "delivery"
	truck.Cargo = 1
	truck.BayTicks = 23
	truck.Face = 2
	truck.Origin = Point{ref.X + 2, ref.Y + 2}
}

func (u *Unit) insideBay() bool {
	return u.Dock != 0 && (u.Mode == "delivery" || u.Mode == "landing" || u.Mode == "enter" || u.Mode == "unload")
}

func (u *Unit) sheltered() bool { return u.insideBay() || u.Mode == "airlift" }

func (s *State) docked(ref int) *Unit {
	for _, u := range s.Units {
		if u.Dock == ref && u.HP > 0 {
			return u
		}
	}
	return nil
}

func (s *State) emptyTile(at Point, skip *Unit) bool {
	if !s.inside(at.X, at.Y) {
		return false
	}
	n := s.cell(at.X, at.Y)
	return s.ground[n] != 'm' && (s.occupied[n] == nil || s.occupied[n] == skip)
}

func (s *State) bayExit(ref *Unit, preferred Point) (Point, bool) {
	if ref.distance(preferred) == 1 && s.emptyTile(preferred, nil) {
		return preferred, true
	}
	best := 10
	var spot Point
	for y := ref.Y - 1; y <= ref.Y+2; y++ {
		for x := ref.X - 1; x <= ref.X+3; x++ {
			c := Point{x, y}
			if ref.distance(c) != 1 || !s.emptyTile(c, nil) {
				continue
			}
			score := abs(x-ref.X-2) + abs(y-ref.Y-1)
			if score < best {
				spot = c
				best = score
			}
		}
	}
	return spot, best < 10
}

func (u *Unit) depart(ref *Unit, to Point) {
	u.Dock = ref.ID
	u.X, u.Y = to.X, to.Y
	u.Face = direction(Point{ref.X + 2, ref.Y + 1}, to)
	u.Move = 4
	u.Mode = "exit"
	u.BayTicks = 4
}

func (s *State) exitBay(u *Unit, ref *Unit, broken bool) {
	to, ok := s.bayExit(ref, u.Origin)
	if !ok {
		if !broken {
			return
		}
		to = u.pos()
	}
	u.depart(ref, to)
	if broken {
		u.Dock = 0
		u.Mode = "harvest"
		u.BayTicks = 0
	}
	s.occupy(u, true)
}

func (u *Unit) unload(p *Player, limit int) {
	amount := min(limit, u.Cargo, max(0, p.Capacity-p.Credits)/7)
	u.Cargo -= amount
	p.Credits += amount * 7
	p.Harvest += amount * 7
}

func (s *State) service(u *Unit) {
	ref := s.index[u.Dock]
	if u.Mode == "airlift" {
		if ref == nil || ref.HP <= 0 || ref.Owner != u.Owner {
			s.setDown(u, u.pos())
		}
		return
	}
	if ref == nil || ref.HP <= 0 || ref.Owner != u.Owner {
		if u.Mode == "delivery" {
			u.HP = 0
			return
		}
		if ref == nil {
			ref = &Unit{Kind: "refinery", X: u.X - 2, Y: u.Y - 1}
		}
		if u.insideBay() {
			s.exitBay(u, ref, true)
		} else {
			u.Mode = "harvest"
			u.Dock = 0
			u.BayTicks = 0
		}
		return
	}
	if u.BayTicks > 0 {
		u.BayTicks--
		if u.BayTicks > 0 && u.Mode != "landing" {
			return
		}
	}
	switch u.Mode {
	case "delivery":
		u.Mode = "landing"
		u.BayTicks = 15
		s.effect("dispatch", ref.aim(), u.pos(), u.Owner)
	case "enter":
		u.Mode = "unload"
		u.Work = settlePeriod
		u.Face = 2
		s.effect("unload", ref.aim(), u.pos(), u.Owner)
	case "landing":
		if u.BayTicks <= 9 && u.Cargo > 0 {
			u.unload(&s.Players[u.Owner], 1)
		}
		if u.BayTicks == 0 && u.Cargo == 0 {
			s.exitBay(u, ref, false)
		}
	case "unload":
		p := &s.Players[u.Owner]
		if u.Cargo == 0 {
			s.exitBay(u, ref, false)
			return
		}
		limit := 5
		if s.OriginalEconomy {
			if p.Capacity-p.Credits < 7 {
				return
			}
			u.Work -= clockPerStep
			if u.Work > 0 {
				return
			}
			u.Work += emptyPeriod
			limit = unloadRate(ref)
		}
		u.unload(p, limit)
		if u.Cargo == 0 {
			if s.OriginalEconomy {
				u.BayTicks = 9
				return
			}
			s.exitBay(u, ref, false)
		}
	case "exit":
		u.Dock = 0
		u.Mode = "harvest"
		u.Goal = nil
	}
}

func (s *State) destination(u *Unit) *Unit {
	var ref *Unit
	best := 1 << 20
	for _, v := range s.Units {
		if v.Owner != u.Owner || v.HP <= 0 || v.Kind != "refinery" || v.Build > 0 {
			continue
		}
		score := v.distance(u.pos())
		if s.docked(v.ID) != nil {
			score += 32
		}
		if u.Goal != nil && v.distance(*u.Goal) == 0 {
			score -= 128
		}
		if score < best {
			best = score
			ref = v
		}
	}
	return ref
}

func (s *State) bayRoute(u, ref *Unit) []int {
	if _, ok := s.bayExit(ref, u.pos()); !ok {
		return nil
	}
	nav := navigator{s, u, ref.aim()}
	entered := make([]byte, s.size())
	queue := make([]uint16, s.size())
	root := s.cell(u.X, u.Y)
	entered[root] = 9
	queue[0] = uint16(root)
	tail := 1
	for head := 0; head < tail; head++ {
		n := int(queue[head])
		pos := Point{n % s.cols(), n / s.cols()}
		toward := course(pos, ref.aim())
		for _, turn := range [...]int{0, 1, -1, 2, -2, 3, -3, 4} {
			dir := (toward + turn) & 7
			to := stepTo(pos, dir)
			if !s.inside(to.X, to.Y) {
				continue
			}
			next := s.cell(to.X, to.Y)
			if entered[next] != 0 || ref.distance(to) == 0 || nav.cost(to) >= 256 {
				continue
			}
			entered[next] = byte(dir + 1)
			if ref.distance(to) == 1 {
				var route []int
				for to != u.pos() {
					d := int(entered[s.cell(to.X, to.Y)]) - 1
					route = append(route, d)
					to = stepTo(to, d+4)
				}
				slices.Reverse(route)
				return route[:min(16, len(route))]
			}
			queue[tail] = uint16(next)
			tail++
		}
	}
	return nil
}

func (s *State) returnSpice(u *Unit) {
	u.Mode = "return"
	if u.Move > 0 {
		return
	}
	ref := s.destination(u)
	if ref == nil {
		return
	}
	if ref.distance(u.pos()) > 1 {
		s.walk(u, ref.aim())
		if u.Move == 0 {
			u.Route = s.bayRoute(u, ref)
			if len(u.Route) > 0 {
				s.walk(u, ref.aim())
			}
		}
		return
	}
	if s.docked(ref.ID) != nil {
		return
	}
	if u.Cargo == 0 {
		u.Mode = "harvest"
		u.Goal = nil
		return
	}
	s.occupy(u, false)
	u.Origin = u.pos()
	u.Dock = ref.ID
	u.Mode = "enter"
	u.Goal = nil
	u.X = ref.X + 2
	u.Y = ref.Y + 1
	u.Face = direction(u.Origin, u.pos())
	u.Move = 5
	u.BayTicks = 5
}

func (s *State) harvest(u *Unit) {
	if u.Mode == "return" || u.Cargo >= 100 {
		if u.Cargo >= 100 && u.Mode != "return" {
			u.Goal = nil
		}
		s.returnSpice(u)
		return
	}
	if u.Move > 0 {
		return
	}
	if u.Goal != nil && (!s.emptyTile(*u.Goal, u) || s.Spice[s.cell(u.Goal.X, u.Goal.Y)] == 0) {
		u.Goal = nil
	}
	if u.Goal == nil {
		best := 1 << 20
		tile := 0
		for n, qty := range s.Spice {
			if qty <= 0 || s.Known[u.Owner][n/8]&(1<<uint(n%8)) == 0 {
				continue
			}
			p := Point{n % s.cols(), n / s.cols()}
			if !s.emptyTile(p, u) {
				continue
			}
			d := dist(u.pos(), p)
			if d < best || d == best && n < tile {
				best = d
				tile = n
			}
		}
		if best == 1<<20 {
			if u.Cargo > 0 {
				s.returnSpice(u)
			}
			return
		}
		u.Goal = &Point{tile % s.cols(), tile / s.cols()}
	}
	if *u.Goal != u.pos() {
		u.Mode = "harvest"
		s.walk(u, *u.Goal)
		if u.Move == 0 {
			u.Goal = nil
		}
		return
	}
	n := s.cell(u.X, u.Y)
	if u.Mode != "mining" {
		u.Work = samplePeriod
	}
	u.Mode = "mining"
	if s.OriginalEconomy {
		u.Work -= clockPerStep
		if u.Work > 0 {
			return
		}
		u.Work += samplePeriod
		if u.SpiceSeed == 0 {
			u.SpiceSeed = 0x11f2ab
		}
		u.Cargo += int(randomByte(&u.SpiceSeed) & 1)
		if randomByte(&u.SpiceSeed)&31 == 0 {
			s.Spice[n] = max(0, s.Spice[n]-300)
			u.Goal = nil
			u.Mode = "harvest"
		}
	} else {
		amount := min(3, 100-u.Cargo, s.Spice[n])
		u.Cargo += amount
		s.Spice[n] -= amount
	}
	if s.Spice[n] == 0 {
		delete(s.Spice, n)
		u.Goal = nil
		u.Mode = "harvest"
	}
}

func (s *State) setDown(h *Unit, at Point) {
	for r := 0; r < max(s.cols(), s.rows()); r++ {
		for y := at.Y - r; y <= at.Y+r; y++ {
			for x := at.X - r; x <= at.X+r; x++ {
				c := Point{x, y}
				if dist(at, c) != r || !s.emptyTile(c, nil) {
					continue
				}
				h.X, h.Y = x, y
				h.Move = 2
				h.Dock = 0
				h.Mode = "return"
				s.occupy(h, true)
				return
			}
		}
	}
}

func (s *State) transport(plane *Unit) bool {
	if h := s.docked(plane.ID); h != nil {
		ref := s.unit(h.Owner, "refinery")
		if ref == nil || plane.Goal != nil && plane.Mode != "hunt" || plane.Mode == "stop" {
			s.setDown(h, plane.pos())
			return true
		}
		landing, ok := s.bayExit(ref, Point{ref.X + 2, ref.Y + 2})
		if !ok {
			landing = ref.aim()
		}
		if plane.pos() == landing {
			if ok {
				s.setDown(h, landing)
			}
			return true
		}
		s.walk(plane, landing)
		h.X, h.Y, h.Face, h.Move = plane.X, plane.Y, plane.Face, plane.Move
		return true
	}
	if plane.Goal != nil && plane.Mode != "hunt" || plane.Mode == "stop" {
		return false
	}
	ref := s.unit(plane.Owner, "refinery")
	if ref == nil {
		if plane.Mode == "hunt" {
			s.autopilot(plane, s.Players[plane.Owner].Home, false)
		}
		return true
	}
	for _, h := range s.Units {
		if h.Owner != plane.Owner || h.Kind != "harvester" || h.Mode != "return" || h.Cargo == 0 || h.HP <= 0 || ref.distance(h.pos()) <= 2 {
			continue
		}
		plane.Goal = nil
		if plane.pos() != h.pos() {
			s.walk(plane, h.pos())
		}
		if plane.pos() == h.pos() {
			s.occupy(h, false)
			h.Transit = nil
			h.Dock = plane.ID
			h.Mode = "airlift"
			h.Move = plane.Move
			s.effect("lift", plane.pos(), h.pos(), plane.Owner)
		}
		return true
	}
	if plane.Mode == "hunt" {
		s.autopilot(plane, ref.aim(), false)
	}
	return true
}
