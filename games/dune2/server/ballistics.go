package dune2

func randomByte(seed *uint32) byte {
	x, y, z := byte(*seed>>16), byte(*seed>>8), byte(*seed)
	x, y, z = x<<1|(z>>1&1), y<<1|x>>7, z>>1|((z>>2^z^1^y>>7)&1)<<7
	*seed = uint32(x)<<16 | uint32(y)<<8 | uint32(z)
	return y ^ z
}

func (s *State) roll(low, high int) int {
	n := int(randomByte(&s.Random))
	for mask := 127; n > high-low; mask >>= 1 {
		n &= mask
	}
	return low + n
}

func (s *State) demolish(u *Unit, at Point) {
	if u.HP <= 0 {
		return
	}
	u.HP = 0
	if u.Kind == "saboteur" {
		s.detonation(u.Owner, at, 4, 500)
		return
	}
	s.detonation(u.Owner, at, 11, s.roll(25, 50))
	power := 0
	for n := 0; n < 7; n++ {
		power += s.roll(10, 25)
		dx := s.roll(3, 10) * 16
		if randomByte(&s.Random)&1 != 0 {
			dx = -dx
		}
		dy := s.roll(3, 10) * 16
		if randomByte(&s.Random)&1 == 0 {
			dy = -dy
		}
		if dx < 0 {
			dy--
		}
		s.detonation(u.Owner, Point{at.X + dx, at.Y + dy}, 6, power)
	}
	s.crater(cellOf(at))
}

func project(at Point, angle, distance int) Point {
	distance = min(255, distance)
	at.X += (vectors[angle&255]*distance + 64) >> 7
	at.Y += (-vectors[(angle+64)&255]*distance + 64) >> 7
	return at
}

func (s *State) scatter(target Point, distance int, seed *uint32) Point {
	radius := distance >> 8
	if randomByte(seed)&15 == 0 {
		radius = int(randomByte(seed))
	}
	radius += 8
	return s.offset(target, radius, seed)
}

func (s *State) offset(target Point, radius int, seed *uint32) Point {
	size := int(randomByte(seed))
	for size >= radius {
		size >>= 1
	}
	angle := int(randomByte(seed))
	x := target.X + (vectors[angle] * size >> 3 &^ 15)
	y := target.Y + (-vectors[(angle+64)&255] * size >> 3 &^ 15)
	if x < 256 || y < 256 || x >= (s.cols()-1)*256 || y >= (s.rows()-1)*256 {
		return target
	}
	return Point{x, y}
}

type weaponShot struct {
	origin, goal              Point
	ammo, angle, delay, power int
}

func reloadSteps(w weaponShot) int { return (w.delay + 1) / 2 }

func (s *State) launch(u, target *Unit, seed *uint32) weaponShot {
	spec := motors[u.Kind]
	a, b := u.center(), target.center()
	shot := weaponShot{origin: a, goal: b, angle: bearing(a, b), ammo: spec.ammo, power: spec.damage, delay: spec.reload * 2}
	tower := u.Kind == "turret" || u.Kind == "rocket"
	if tower {
		shot.ammo, shot.power, shot.delay = 23, 20, motors["tank"].reload
		if u.Kind == "rocket" && fixedDistance(Point{a.X - 128, a.Y - 128}, b) >= 768 {
			shot.ammo, shot.power, shot.delay = 20, 30, motors["launcher"].reload+30
		}
	}
	if (u.Kind == "trooper" || u.Kind == "troopers") && target.rangeAt(a) > 512 {
		shot.ammo = 22
	}
	if shot.ammo == 22 {
		shot.power -= shot.power / 4
	}
	if shot.ammo == 23 || shot.ammo == 24 {
		shot.origin = project(project(a, 0, 32), shot.angle, 128)
	}
	if tower {
		return shot
	}
	if shot.ammo == 19 || shot.ammo == 21 {
		shot.goal = s.scatter(b, fixedDistance(a, b), seed)
	}
	u.Volley = spec.volley && u.HP > specs[u.Kind].HP/2 && !u.Volley
	if u.Volley {
		shot.delay = 5
	}
	shot.delay += int(randomByte(seed) & 1)
	return shot
}

func pressure(kind int, origin, at Point, power int) int {
	radius := 256
	if kind == 11 {
		radius = 512
	}
	d := fixedDistance(origin, at)
	if d >= radius {
		return 0
	}
	return power >> (d >> 6)
}

func turnToward(angle, goal, step int) int {
	delta := goal - angle
	if delta > 128 {
		delta -= 256
	}
	if delta < -128 {
		delta += 256
	}
	if delta == -128 {
		delta = 128
	}
	return (angle + sign(delta)*min(step, abs(delta))) & 255
}

type trajectory struct {
	Position Point `json:"p"`
	Goal     Point `json:"g"`
	Ammo     int   `json:"a"`
	Angle    int   `json:"d"`
	Power    int   `json:"v"`
	Count    int   `json:"n"`
	Prior    int   `json:"r"`
}

func (w weaponShot) trace() trajectory {
	return trajectory{Position: w.origin, Goal: w.goal, Ammo: w.ammo, Angle: w.angle, Power: w.power, Prior: 32767}
}

var ammunition = [...]string{"missile", "rocket", "airRocket", "gasRocket", "smallRocket", "bullet", "wave"}

func (v *trajectory) next(aim ...Point) (Point, bool) {
	key := ammunition[v.Ammo-18]
	ammo := motors[key]
	at := v.Position
	left := ammo.reach - v.Count
	done := false
	if v.Count > 0 {
		_, stride := motionRate(key, 255)
		at = project(at, v.Angle, min(stride*16, fixedDistance(at, v.Goal)+16))
		after := fixedDistance(at, v.Goal)
		done = (after < 13 || after > v.Prior) && (left <= 0 || v.Ammo == 20)
		if v.Ammo == 24 {
			done = left <= 0 || v.Power <= 1
		}
		v.Prior = after
	}
	if left > 0 {
		target := v.Goal
		if len(aim) > 0 {
			target = aim[0]
		}
		v.Angle = turnToward(v.Angle, bearing(at, target), ammo.turn*4*(1+v.Count%2))
	}
	v.Position = at
	v.Count++
	return at, done || v.Count >= max(48, ammo.reach+1) && v.Ammo != 18 || v.Count >= 112
}

func cellOf(p Point) Point { return Point{p.X >> 8, p.Y >> 8} }

func (s *State) obstruction(from int, pos Point) bool {
	tile := cellOf(pos)
	if !s.inside(tile.X, tile.Y) {
		return true
	}
	i := s.cell(tile.X, tile.Y)
	t := s.occupied[i]
	return s.surface[i] == 6 || t != nil && t.ID != from && !t.mobile() && t.HP > 0
}

func (s *State) flight(u *Unit, w weaponShot, e *Effect) (Point, int) {
	v := w.trace()
	for {
		at, end := v.next()
		e.Track = append(e.Track, at.X, at.Y, v.Angle)
		if end {
			return at, (v.Count + 1) / 2
		}
		if v.Ammo == 23 && s.obstruction(u.ID, at) {
			p := cellOf(at)
			if !s.inside(p.X, p.Y) {
				return at, (v.Count + 1) / 2
			}
			known := true
			for i := range s.Players {
				if e.Seen&(1<<i) != 0 && !s.visibility[i][s.cell(p.X, p.Y)] {
					known = false
					break
				}
			}
			if known {
				return at, (v.Count + 1) / 2
			}
		}
	}
}

func (s *State) crater(p Point) {
	if !s.inside(p.X, p.Y) {
		return
	}
	n := s.cell(p.X, p.Y)
	if b := s.occupied[n]; b != nil && !b.mobile() {
		return
	}
	surface := s.surfaceAt(n)
	switch surface {
	case 6, 7, 10, 11, 12:
		return
	case 8, 9:
		s.Spice[n] -= 300
		if s.Spice[n] <= 0 {
			delete(s.Spice, n)
		}
		return
	}
	if s.Ruins == nil {
		s.Ruins = map[int]int{}
	}
	v := s.Ruins[n]
	if v == 0 {
		v = 21 + int(randomByte(&s.Random)&1)
		if surface != 4 && surface != 5 {
			v += 6
		}
	} else if v >= 21 && v <= 32 && (v-21)%6 < 4 {
		v += 2
	}
	s.Ruins[n] = v
}

func (s *State) detonation(owner int, at Point, kind, power int) {
	tile := cellOf(at)
	if !s.inside(tile.X, tile.Y) {
		return
	}
	if kind == 0 {
		s.effect("impact", tile, tile, owner)
	} else {
		s.effect("explosion", tile, tile, owner)
	}
	s.Effects[len(s.Effects)-1].Line = []int{at.X, at.Y}
	for _, u := range s.Units {
		if u.HP <= 0 || u.sheltered() {
			continue
		}
		if u.mobile() {
			n := pressure(kind, at, u.center(), power)
			if n > 0 {
				s.damage(owner, u, n)
			}
		} else if u.distance(tile) == 0 {
			s.damage(owner, u, power)
		}
	}
	if kind >= 1 && kind <= 4 {
		s.crater(tile)
	}
}

func (s *State) advanceProjectile(shot *Shot) bool {
	v := shot.Trajectory
	var aim []Point
	if target := s.index[shot.Target]; shot.Homing && target != nil && target.HP > 0 && target.air() && !target.sheltered() {
		aim = append(aim, target.center())
	}
	at, done := v.next(aim...)
	if shot.Homing {
		shot.Track = append(shot.Track, at.X, at.Y, v.Angle)
		if len(shot.Track) > 9 {
			shot.Track = shot.Track[len(shot.Track)-9:]
		}
	}
	p := cellOf(at)
	if !s.inside(p.X, p.Y) {
		return true
	}
	if v.Ammo == 24 {
		if v.Count == 1 {
			return false
		}
		u := s.occupied[s.cell(p.X, p.Y)]
		if u != nil && u.Kind != "sonic" && u.HP > 0 {
			s.damage(shot.Owner, u, v.Power/4+1)
			s.effect("wave", p, p, shot.Owner)
		}
		v.Power--
		return done
	}
	blocked := v.Ammo == 23 && s.obstruction(shot.Source, at)
	if !done && !blocked {
		return false
	}
	if v.Ammo == 18 {
		s.deathHand(shot.Owner, at)
		return true
	}
	if v.Ammo == 21 {
		s.gas(shot.Owner, at)
		return true
	}
	if v.Ammo == 23 && !blocked {
		j := int(randomByte(&s.Random) & 3)
		at.X += (j & 1) * 16
		at.Y += (j >> 1) * 16
	}
	kind := 1
	if v.Ammo == 23 && !listed("tank,siege,devastator,turret,rocket", shot.Kind) {
		kind = 0
	}
	s.detonation(shot.Owner, at, kind, v.Power)
	return true
}

func (s *State) gas(owner int, at Point) {
	point := cellOf(at)
	if !s.inside(point.X, point.Y) {
		return
	}
	s.effect("gas", point, point, owner)
	s.Effects[len(s.Effects)-1].Line = []int{at.X, at.Y}
	for _, target := range s.Units {
		if !target.mobile() || target.Dock != 0 || target.HP <= 0 || target.Owner == owner || target.Until != 0 || listed("carryall,saboteur", target.Kind) || fixedDistance(target.center(), at) >= 512 {
			continue
		}
		if int(randomByte(&s.Random)) >= susceptibility[s.Players[target.Owner].House] {
			continue
		}
		target.Loyal = target.Owner
		target.Until = s.Tick + controlTime(120)
		target.Owner = owner
		target.order("guard", nil, 0)
	}
}

func controlTime(units int) int { return (units*60000 + clockPerStep - 1) / clockPerStep }

func (s *State) weakenControl(u *Unit, amount int) {
	if u.Until == 0 {
		return
	}
	u.Until -= controlTime(amount)
	if u.Until > s.Tick {
		return
	}
	s.effect("release", u.pos(), u.pos(), u.Owner)
	u.Owner = u.Loyal
	u.Until = 0
	u.Loyal = 0
	if s.Players[u.Owner].Out {
		u.HP = 0
		return
	}
	u.order("guard", nil, 0)
}
