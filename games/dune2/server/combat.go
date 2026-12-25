package dune2

import "slices"

var steps = []Point{{0, -1}, {1, 0}, {0, 1}, {-1, 0}, {1, -1}, {1, 1}, {-1, 1}, {-1, -1}}

func sign(v int) int { return max(-1, min(1, v)) }
func direction(a, b Point) int {
	for i, d := range steps {
		if d.X == sign(b.X-a.X) && d.Y == sign(b.Y-a.Y) {
			return i
		}
	}
	return 0
}

var octants = [8]int{0, 2, 4, 6, 1, 3, 5, 7}
var directions = [8]int{0, 4, 1, 5, 2, 6, 3, 7}

func heading(a, b Point) int {
	return directions[((bearing(a, b)+16)>>5)&7]
}

func (u *Unit) align(target Point) bool {
	goal := heading(u.aim(), target)
	switch u.Kind {
	case "siege", "tank", "turret", "rocket":
		delta := (octants[goal] - octants[u.Turret] + 8) % 8
		if delta == 0 {
			return true
		}
		turn := 1
		if delta > 4 {
			turn = -1
		}
		u.Turret = directions[(octants[u.Turret]+turn+8)%8]
		return u.Turret == goal
	default:
		u.Face = goal
		return true
	}
}

func (s *State) walk(u *Unit, to Point) {
	if u.Move > 0 || u.pos() == to || !s.inside(to.X, to.Y) {
		return
	}
	nav := navigator{s, u, to}
	goal := s.cell(to.X, to.Y) + 1
	if u.Destination != goal || len(u.Route) == 0 || nav.cost(stepTo(u.pos(), u.Route[0])) >= 256 {
		u.Route = nil
		u.Destination = goal
		dir := course(u.pos(), to)
		if nav.cost(stepTo(u.pos(), dir)) < 256 {
			u.Route = []int{dir}
		} else {
			found := s.findRoute(u, to)
			u.Route = found.steps[:min(16, len(found.steps))]
		}
	}
	if len(u.Route) == 0 {
		return
	}
	d := u.Route[0]
	u.Route = u.Route[1:]
	next := stepTo(u.pos(), d)
	if !s.inside(next.X, next.Y) {
		u.Route = nil
		return
	}
	n := s.cell(next.X, next.Y)
	factor := travelFactor(u.Kind, s.surfaceAt(n), u.HP < specs[u.Kind].HP/2)
	if factor == 0 {
		u.Route = nil
		return
	}
	if enemy := s.occupied[n]; !u.air() && enemy != nil && enemy != u {
		if !canCrush(u, enemy) {
			u.Route = nil
			return
		}
		s.damage(u.Owner, enemy, enemy.HP)
	}
	u.Face = directions[d]
	if u.Kind == "tank" || u.Kind == "siege" {
		u.align(to)
	}
	s.occupy(u, false)
	u.X, u.Y = next.X, next.Y
	s.occupy(u, true)
	u.Move = travelSteps(u.Kind, factor, d)
	if !s.OriginalEconomy && u.Kind == "harvester" {
		u.Move = specs[u.Kind].Speed
	} else if !u.air() {
		fraction, _ := motionRate(u.Kind, factor)
		u.Transit = &transit{Position: centerPoint(stepTo(next, d+4)), Delta: project(Point{}, 32*d, 32+(d&1)*8), Rate: fraction}
	}
	s.weakenControl(u, 10)
}

func (s *State) damage(p int, u *Unit, n int) {
	if u.HP <= 0 {
		return
	}
	if n > 0 && p >= 0 && p != u.Owner {
		s.Players[u.Owner].AttackAt = s.Tick
	}
	u.HP -= n
	if u.HP > 0 && u.Until > 0 {
		s.weakenControl(u, susceptibility[s.Players[u.Owner].House])
	}
	if u.HP <= 0 && !u.mobile() {
		if s.Ruins == nil {
			s.Ruins = map[int]int{}
		}
		v := specs[u.Kind]
		base := map[int]int{1: 20, 4: 16, 6: 10, 9: 1}[v.W*v.H]
		for i := 0; i < v.W*v.H; i++ {
			cell := s.cell(u.X+i%v.W, u.Y+i/v.W)
			delete(s.Base, cell)
			delete(s.Slabs, cell)
			s.Ruins[cell] = base + i
		}
	}
	if u.HP <= 0 && p >= 0 && p != u.Owner {
		s.Players[p].Kills++
	}
}
func (s *State) blast(p int, a Point, r, d int, friendly bool) {
	s.effect("explosion", a, a, p)
	for _, u := range s.Units {
		if !friendly && p == u.Owner || u.air() || u.Mode == "airlift" || u.Mode == "delivery" {
			continue
		}
		if x := u.distance(a); x <= r {
			s.damage(p, u, d*(r+1-x)/(r+1))
		}
	}
}

type Shot struct {
	Event      int         `json:"event,omitempty"`
	Homing     bool        `json:"homing,omitempty"`
	Track      []int       `json:"track,omitempty"`
	Source     int         `json:"source,omitempty"`
	Trajectory *trajectory `json:"trajectory,omitempty"`
	Kind       string      `json:"kind"`
	Owner      int         `json:"owner"`
	Target     int         `json:"target"`
	From       Point       `json:"from"`
	To         Point       `json:"to"`
	At         int         `json:"at"`
}

func (s *State) hit(u, t *Unit) {
	k := u.Kind
	p := u.Owner
	if k == "saboteur" {
		if u.Move > 0 {
			return
		}
		if t.distance(u.pos()) > 1 {
			s.walk(u, t.aim())
			return
		}
		v := specs[t.Kind]
		entry := Point{min(t.X+v.W-1, max(t.X, u.X)), min(t.Y+v.H-1, max(t.Y, u.Y))}
		s.demolish(u, centerPoint(entry))
		return
	}
	a, b := u.aim(), t.aim()
	w := s.launch(u, t, &s.Random)
	u.Fire = reloadSteps(w)
	s.event(k, a, b, p, 0)
	event := &s.Effects[len(s.Effects)-1]
	event.Seen |= 1 << p
	end, flight := s.flight(u, w, event)
	trace := w.trace()
	homing := t.air() && w.ammo >= 19 && w.ammo <= 22
	shot := Shot{Kind: k, Owner: p, Target: t.ID, From: a, To: b, At: s.Tick + flight, Source: u.ID, Trajectory: &trace, Event: event.ID, Homing: homing}
	if homing {
		shot.Track = []int{w.origin.X, w.origin.Y, w.angle}
		event.Track = nil
	}
	s.Shots = append(s.Shots, shot)
	event.Homing = homing
	event.Flight = flight
	event.Ammo = w.ammo
	event.Missile = w.ammo == 22
	event.Line = []int{w.origin.X, w.origin.Y, end.X, end.Y}
	s.weakenControl(u, 20)
}

func (s *State) advanceShots() {
	pending := s.Shots[:0]
	for _, shot := range s.Shots {
		if shot.Trajectory != nil {
			if !s.advanceProjectile(&shot) {
				pending = append(pending, shot)
			}
			continue
		}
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
	if k == "missile" {
		s.deathHand(p, centerPoint(b))
		return
	}
	if listed("launcher,siege,rocket,devastator", k) && (t == nil || !t.air()) {
		s.blast(p, b, 1, v.Damage, false)
		return
	}
	if k == "sonic" {
		s.effect("wave", b, b, p)
		dx, dy := b.X-a.X, b.Y-a.Y
		for _, e := range s.Units {
			if e.air() || e.Mode == "airlift" || e.Mode == "delivery" || e.Kind == "sonic" || e.Owner == p || e.distance(a) > v.Reach {
				continue
			}
			ex, ey := e.aim().X-a.X, e.aim().Y-a.Y
			if ex*dx+ey*dy > 0 && abs(ex*dy-ey*dx) <= max(abs(dx), abs(dy)) {
				s.damage(p, e, v.Damage)
			}
		}
		return
	}
	if t == nil || t.HP <= 0 || t.Owner == p || t.distance(b) > 1 || t.sheltered() {
		s.effect("miss", b, b, p)
		return
	}
	if k == "deviator" {
		if t.Until == 0 {
			t.Loyal = t.Owner
		}
		t.Until = s.Tick + controlTime(120)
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
		if e.Owner == u.Owner || e.HP <= 0 || e.sheltered() || !s.visible(u.Owner, e) {
			continue
		}
		if e.air() && !listed("rocket,launcher,trooper,troopers,thopter", u.Kind) {
			continue
		}
		if u.Kind == "deviator" && (!e.mobile() || e.Until > 0 || listed("carryall,saboteur", e.Kind)) {
			continue
		}
		if u.Kind == "saboteur" && e.mobile() {
			continue
		}
		d := e.rangeAt(u.center())
		if d > v.Reach*256 && (u.Mode != "attack" && u.Mode != "hunt" && u.Mode != "patrol" || d > (v.Sight+3)*256 && u.Target != e.ID) {
			continue
		}
		score := d * 5 / 256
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
		s.weakenControl(u, 0)
		if u.HP <= 0 {
			return
		}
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
	if u.Dock != 0 {
		s.service(u)
		return
	}
	if u.Kind == "harvester" && (u.Mode == "harvest" || u.Mode == "mining" || u.Mode == "return") {
		s.harvest(u)
		return
	}
	if u.Kind == "carryall" && s.transport(u) {
		return
	}
	if target := s.target(u); target != nil {
		if target.rangeAt(u.center()) <= specs[u.Kind].Reach*256 {
			if u.align(target.aim()) && u.Fire == 0 {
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
	if u.Kind == "thopter" && u.Mode == "hunt" {
		s.autopilot(u, s.Players[u.Owner].Home, true)
		return
	}
	if u.Goal != nil {
		to := *u.Goal
		if u.pos() == to || dist(u.pos(), to) == 1 && s.occupied[s.cell(to.X, to.Y)] != nil {
			if u.Mode == "patrol" {
				old := u.Origin
				u.Origin = to
				u.Goal = &old
			} else if u.air() {
				u.order("hunt", nil, 0)
			} else {
				u.order("guard", nil, 0)
			}
		} else {
			s.walk(u, to)
		}
	}
}

var wormSites = map[string][2]Point{
	"rift":      {{35, 60}, {92, 60}},
	"arrakis8":  {{21, 29}, {40, 30}},
	"arrakis17": {{34, 22}, {30, 47}},
	"arrakis27": {{16, 29}, {41, 32}},
	"skirmish":  {{20, 14}, {}},
}

func (s *State) looseSand(p Point) bool {
	if !s.inside(p.X, p.Y) {
		return false
	}
	cell := s.cell(p.X, p.Y)
	return s.ground[cell] != 'r' && s.ground[cell] != 'm' && s.Base[cell] == 0
}

func (s *State) huntWorm(worm *Point, wait *int, home Point) {
	if *wait > 0 {
		*wait--
		return
	}
	if s.Tick%6 != 0 {
		return
	}
	var prey *Unit
	nearest := 5
	for _, u := range s.Units {
		if u.HP <= 0 || u.air() || !u.mobile() || u.sheltered() || !s.looseSand(u.pos()) {
			continue
		}
		if d := dist(u.pos(), *worm); d < nearest {
			prey, nearest = u, d
		}
	}
	if prey == nil {
		return
	}
	if nearest > 0 {
		dir := course(*worm, prey.pos())
		for _, offset := range [...]int{0, -1, 1, -2, 2} {
			next := stepTo(*worm, dir+offset)
			if s.looseSand(next) && dist(next, prey.pos()) <= nearest {
				*worm = next
				break
			}
		}
	}
	if *worm == prey.pos() {
		s.effect("worm", prey.pos(), prey.pos(), prey.Owner)
		s.damage(-1, prey, 500)
		if prey.HP <= 0 {
			prey.Mode = "swallowed"
		}
		*wait = 245
		*worm = home
	}
}
func (s *State) sandworm() {
	sites := wormSites[s.Map]
	s.huntWorm(&s.Worm, &s.WormWait, sites[0])
	if s.OtherWorm != nil {
		s.huntWorm(s.OtherWorm, &s.OtherWait, sites[1])
	}
}
func (s *State) step() {
	s.Tick++
	s.advanceMusic()
	s.Effects = slices.DeleteFunc(s.Effects, func(e Effect) bool { return s.Tick-e.Tick >= 16 })
	for n := 0; n < 2; n++ {
		for _, u := range s.Units {
			u.advanceMotion()
		}
		s.advanceShots()
	}
	for _, u := range s.Units {
		if u.HP > 0 {
			s.update(u)
		}
	}
	s.sandworm()
	s.cleanup()
}
func (s *State) cleanup() {
	for _, u := range s.Units {
		if u.Dock != 0 && u.HP > 0 {
			ref := s.index[u.Dock]
			if ref == nil || ref.HP <= 0 {
				s.service(u)
			}
		}
	}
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
			if u.Mode != "delivery" && u.Mode != "swallowed" {
				s.effect("destroy", u.aim(), u.aim(), u.Owner)
			}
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
