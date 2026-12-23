package dune2

import "slices"

var steps = []Point{{0, -1}, {1, 0}, {0, 1}, {-1, 0}, {1, -1}, {1, 1}, {-1, 1}, {-1, -1}}

func sign(v int) int { return max(-1, min(1, v)) }
func (s *State) walk(u *Unit, to Point) {
	if u.Move > 0 || u.pos() == to {
		return
	}
	dx, dy := sign(to.X-u.X), sign(to.Y-u.Y)
	can := func(x, y int) bool {
		if !s.inside(x, y) {
			return false
		}
		n := s.cell(x, y)
		return u.air() || s.occupied[n] == nil && s.ground[n] != 'm'
	}
	next := Point{u.X + dx, u.Y + dy}
	if !can(next.X, next.Y) {
		var queue [cells]Point
		var route [cells]int
		start := u.pos()
		queue[0] = start
		route[s.cell(start.X, start.Y)] = -1
		best := dist(start, to)
		end := 1
		next = start
		for head := 0; head < end && best > 0; head++ {
			at := queue[head]
			for i, d := range steps {
				a, b := at.X+d.X, at.Y+d.Y
				if !can(a, b) {
					continue
				}
				n := s.cell(a, b)
				if route[n] != 0 {
					continue
				}
				route[n] = i + 1
				if head > 0 {
					route[n] = route[s.cell(at.X, at.Y)]
				}
				queue[end] = Point{a, b}
				end++
				delta := dist(Point{a, b}, to)
				if delta < best {
					best = delta
					first := steps[route[n]-1]
					next = Point{start.X + first.X, start.Y + first.Y}
					if best <= 1 {
						break
					}
				}
			}
			if best <= 1 {
				break
			}
		}
		if next == start {
			return
		}
	}
	for i, d := range steps {
		if d.X == next.X-u.X && d.Y == next.Y-u.Y {
			u.Face = i
			break
		}
	}
	s.occupy(u, false)
	u.X = next.X
	u.Y = next.Y
	s.occupy(u, true)
	u.Move = specs[u.Kind].Speed
	if !u.air() && s.ground[s.cell(u.X, u.Y)] == 'd' {
		u.Move++
	}
}
func (s *State) harvest(u *Unit) {
	p := &s.Players[u.Owner]
	if u.Mode == "return" || u.Cargo >= 350 {
		var base *Unit
		for _, v := range s.Units {
			if v.Owner == u.Owner && v.HP > 0 && v.Kind == "refinery" && v.Build == 0 && (base == nil || v.distance(u.pos()) < base.distance(u.pos())) {
				base = v
			}
		}
		if base == nil {
			return
		}
		u.Mode = "return"
		if base.distance(u.pos()) > 1 {
			s.walk(u, base.aim())
			return
		}
		unload := min(35, u.Cargo, max(0, p.Capacity-p.Credits))
		u.Cargo -= unload
		p.Credits += unload
		p.Harvest += unload
		if u.Cargo == 0 {
			u.Mode = "harvest"
			s.effect("unload", base.aim(), base.aim(), u.Owner)
		}
		return
	}
	if u.Goal != nil && dist(*u.Goal, u.pos()) > 1 {
		s.walk(u, *u.Goal)
		return
	}
	if u.Goal != nil && s.Spice[s.cell(u.Goal.X, u.Goal.Y)] == 0 {
		u.Goal = nil
	}
	best := s.cols() + 1
	target := Point{}
	for n, quantity := range s.Spice {
		if quantity == 0 || s.Known[u.Owner][n/8]&(1<<uint(n%8)) == 0 {
			continue
		}
		t := Point{n % s.cols(), n / s.cols()}
		d := dist(u.pos(), t)
		if d < best || d == best && n < s.cell(target.X, target.Y) {
			best = d
			target = t
		}
	}
	if best > s.cols() {
		if u.Cargo > 0 {
			u.Mode = "return"
		}
		return
	}
	if best > 1 {
		s.walk(u, target)
		return
	}
	n := s.cell(target.X, target.Y)
	amount := min(s.Spice[n], 350-u.Cargo, 12)
	u.Cargo += amount
	s.Spice[n] -= amount
	if s.Spice[n] == 0 {
		delete(s.Spice, n)
		u.Goal = nil
	}
}
func (s *State) damage(p int, u *Unit, n int) {
	if u.HP <= 0 {
		return
	}
	u.HP -= n
	if u.HP <= 0 && p >= 0 && p != u.Owner {
		s.Players[p].Kills++
	}
}
func (s *State) blast(p int, a Point, r, d int, friendly bool) {
	s.effect("explosion", a, a, p)
	for _, u := range s.Units {
		if !friendly && p == u.Owner || u.air() {
			continue
		}
		if x := u.distance(a); x <= r {
			s.damage(p, u, d*(r+1-x)/(r+1))
		}
	}
}

type Shot struct {
	Kind   string `json:"kind"`
	Owner  int    `json:"owner"`
	Target int    `json:"target"`
	From   Point  `json:"from"`
	To     Point  `json:"to"`
	At     int    `json:"at"`
}

func (s *State) hit(u, t *Unit) {
	k := u.Kind
	v := specs[k]
	p := u.Owner
	if k == "saboteur" {
		u.HP = 0
		s.blast(p, t.aim(), 1, 850, false)
		return
	}
	a, b := u.aim(), t.aim()
	if u.mobile() {
		for i, d := range steps {
			if d.X == sign(b.X-a.X) && d.Y == sign(b.Y-a.Y) {
				u.Face = i
				break
			}
		}
	}
	u.Fire = v.Reload
	if u.HP*2 > v.HP && listed("infantry,troopers,trike,raider,quad,launcher,siege,devastator,thopter", k) && !u.Volley {
		u.Volley = true
		u.Fire = 3 + ((u.ID + s.Tick) & 1)
	} else {
		u.Volley = false
	}
	flight := max(1, dist(a, b))
	if listed("soldier,infantry,troopers,trooper,trike,raider,quad,thopter", k) {
		flight = max(1, (flight+1)/2)
	}
	s.Shots = append(s.Shots, Shot{k, p, t.ID, a, b, s.Tick + flight})
	s.Effects = append(s.Effects, Effect{Flight: flight, Kind: k, X: a.X, Y: a.Y, To: b, Owner: p})
}

func (s *State) advanceShots() {
	pending := s.Shots[:0]
	for _, shot := range s.Shots {
		if shot.At > s.Tick {
			pending = append(pending, shot)
			continue
		}
		s.impact(shot)
	}
	s.Shots = pending
}

func (s *State) impact(shot Shot) {
	t := s.index[shot.Target]
	k, p := shot.Kind, shot.Owner
	v := specs[k]
	a, b := shot.From, shot.To
	if listed("launcher,siege,rocket,devastator", k) && (t == nil || !t.air()) {
		s.blast(p, b, 1, v.Damage, false)
		return
	}
	if k == "sonic" {
		dx, dy := b.X-a.X, b.Y-a.Y
		for _, e := range s.Units {
			if e.air() || e.Kind == "sonic" || e.Owner == p || e.distance(a) > v.Reach {
				continue
			}
			ex, ey := e.aim().X-a.X, e.aim().Y-a.Y
			if ex*dx+ey*dy > 0 && abs(ex*dy-ey*dx) <= max(abs(dx), abs(dy)) {
				s.damage(p, e, v.Damage)
			}
		}
		return
	}
	if t == nil || t.HP <= 0 || t.Owner == p || t.distance(b) > 1 {
		return
	}
	if k == "deviator" {
		if t.Until == 0 {
			t.Loyal = t.Owner
		}
		t.Until = 100
		t.Owner = p
		t.order("guard", nil, 0)
		s.effect("gas", b, b, p)
		return
	}
	s.damage(p, t, v.Damage)
	s.effect("impact", b, b, p)
}

func (s *State) target(u *Unit) *Unit {
	v := specs[u.Kind]
	if v.Reach == 0 || u.Mode == "stop" || u.Mode == "move" || !u.mobile() && s.low(u.Owner) {
		return nil
	}
	var found *Unit
	best := 1000
	for _, e := range s.Units {
		if e.Owner == u.Owner || e.HP <= 0 || !s.visible(u.Owner, e) {
			continue
		}
		if e.air() && !listed("rocket,launcher,trooper,troopers,thopter", u.Kind) {
			continue
		}
		if u.Kind == "deviator" && (!e.mobile() || e.air() || listed("infantry,soldier,trooper,troopers,saboteur", e.Kind)) {
			continue
		}
		if u.Kind == "saboteur" && e.mobile() {
			continue
		}
		d := e.distance(u.aim())
		if d > v.Reach && (u.Mode != "attack" && u.Mode != "hunt" && u.Mode != "patrol" || d > v.Sight+3 && u.Target != e.ID) {
			continue
		}
		score := d * 5
		if e.ID == u.Target {
			score -= 200
		}
		if e.Kind == "yard" {
			score -= 10
		}
		if specs[e.Kind].Reach > 0 {
			score -= 5
		}
		if score < best {
			best = score
			found = e
		}
	}
	return found
}
func (s *State) update(u *Unit) {
	if u.Until > 0 && s.Tick >= u.Until {
		s.effect("release", u.pos(), u.pos(), u.Owner)
		u.Owner = u.Loyal
		u.Until = 0
		if s.Players[u.Owner].Out {
			u.HP = 0
			return
		}
		u.order("guard", nil, 0)
	}
	if u.Fire > 0 {
		u.Fire--
	}
	if u.Move > 0 {
		u.Move--
	}
	if !u.mobile() {
		s.build(u)
		if u.Build > 0 {
			return
		}
	}
	if u.Kind == "harvester" && (u.Mode == "harvest" || u.Mode == "return") {
		s.harvest(u)
		return
	}
	if u.Kind == "carryall" && u.Goal == nil && u.Mode != "stop" {
		for _, h := range s.Units {
			if h.Owner == u.Owner && h.Kind == "harvester" && h.Mode == "return" && h.Cargo > 0 {
				if dist(u.pos(), h.pos()) > 1 {
					s.walk(u, h.pos())
					return
				}
				if b := s.unit(u.Owner, "refinery"); b != nil && b.distance(h.pos()) > 2 {
					for _, d := range steps {
						x, y := b.X+d.X, b.Y+d.Y
						if s.inside(x, y) && s.occupied[s.cell(x, y)] == nil {
							s.occupy(h, false)
							from := h.pos()
							h.X = x
							h.Y = y
							s.occupy(h, true)
							u.X = x
							u.Y = y
							s.effect("lift", from, h.pos(), u.Owner)
							return
						}
					}
				}
			}
		}
		return
	}
	if target := s.target(u); target != nil {
		if target.distance(u.aim()) <= specs[u.Kind].Reach {
			if u.Fire == 0 {
				s.hit(u, target)
			}
		} else if u.mobile() {
			s.walk(u, target.aim())
		}
		return
	}
	if !u.mobile() {
		return
	}
	if u.Goal != nil {
		to := *u.Goal
		if u.pos() == to || dist(u.pos(), to) == 1 && s.occupied[s.cell(to.X, to.Y)] != nil {
			if u.Mode == "patrol" {
				old := u.Origin
				u.Origin = to
				u.Goal = &old
			} else {
				u.order("guard", nil, 0)
			}
		} else {
			s.walk(u, to)
		}
	}
}
func (s *State) sandworm() {
	if s.WormWait > 0 {
		s.WormWait--
		return
	}
	if s.Tick%6 != 0 {
		return
	}
	var prey *Unit
	for _, u := range s.Units {
		if u.air() || !u.mobile() || s.ground[s.cell(u.X, u.Y)] == 'r' || u.HP < 1 {
			continue
		}
		if dist(u.pos(), s.Worm) < 7 && (prey == nil || dist(u.pos(), s.Worm) < dist(prey.pos(), s.Worm)) {
			prey = u
		}
	}
	if prey != nil {
		s.Worm.X += sign(prey.X - s.Worm.X)
		s.Worm.Y += sign(prey.Y - s.Worm.Y)
		if s.Worm == prey.pos() {
			s.effect("worm", prey.pos(), prey.pos(), prey.Owner)
			s.damage(-1, prey, 500)
			s.WormWait = 245
			s.Worm = Point{20, 14}
		}
	}
}
func (s *State) step() {
	s.Tick++
	s.Effects = nil
	s.advanceShots()
	for _, u := range s.Units {
		if u.HP > 0 {
			s.update(u)
		}
	}
	s.sandworm()
	s.cleanup()
}
func (s *State) cleanup() {
	alive := 0
	for _, p := range s.Players {
		if !p.Out {
			alive++
		}
	}
	ranks := make([]int, len(s.Players))
	active := []int{}
	knocked := alive
	for i, p := range s.Players {
		if p.Out {
			ranks[i] = p.Rank
			continue
		}
		if s.unit(i, "yard") == nil && s.unit(i, "mcv") == nil {
			s.Players[i].Out = true
			knocked--
			for _, u := range s.Units {
				if u.Owner == i {
					u.HP = 0
				}
			}
		} else {
			active = append(active, i)
		}
	}
	for i, p := range s.Players {
		if p.Out && p.Rank == 0 {
			s.Players[i].Rank = knocked + 1
		}
		ranks[i] = max(1, s.Players[i].Rank)
	}
	for _, u := range s.Units {
		if u.HP <= 0 {
			s.effect("destroy", u.aim(), u.aim(), u.Owner)
			s.occupy(u, false)
			delete(s.index, u.ID)
		}
	}
	s.Units = slices.DeleteFunc(s.Units, func(u *Unit) bool { return u.HP <= 0 })
	if len(active) <= 1 {
		if len(active) == 0 {
			for i := range ranks {
				ranks[i] = 1
			}
		}
		s.Result = &Outcome{Winners: active, Ranks: ranks, Draw: len(active) == 0}
	}
	s.refresh()
}
