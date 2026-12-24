package dune2

type motor struct {
	group, speed, turn, reload, reach, damage, ammo int
	volley                                          bool
}

func readLandscape(homes [3]Point, raw string) landscape {
	const names = "srddrrmmlh"
	land := landscape{homes: homes, surface: raw}
	tiles := make([]byte, len(raw))
	for n := range raw {
		tiles[n] = names[raw[n]-'0']
	}
	land.ground = string(tiles)
	return land
}

func centerPoint(p Point) Point { return Point{p.X*256 + 128, p.Y*256 + 128} }
func (u *Unit) center() Point {
	if u.Transit != nil {
		return u.Transit.Position
	}
	v := specs[u.Kind]
	return Point{u.X*256 + v.W*128, u.Y*256 + v.H*128}
}

func fixedDistance(a, b Point) int {
	x, y := abs(a.X-b.X), abs(a.Y-b.Y)
	return max(x, y) + min(x, y)/2
}

func bearing(a, b Point) int {
	dx, dy := b.X-a.X, b.Y-a.Y
	x, y := abs(dx), abs(dy)
	ratio := 32767
	if min(x, y) > 0 {
		ratio = max(x, y) * 256 / min(x, y)
	}
	angle := 0
	for _, limit := range slopes {
		if ratio >= limit {
			break
		}
		angle++
	}
	if x >= y {
		angle = 64 - angle
	}
	if dy > 0 {
		angle = 128 - angle
	}
	if dx < 0 {
		angle = -angle
	}
	return angle & 255
}

func (u *Unit) rangeFrom(cell Point) int {
	return u.rangeAt(centerPoint(cell))
}

func (u *Unit) rangeAt(from Point) int {
	v := specs[u.Kind]
	if v.W*v.H <= 1 {
		return fixedDistance(from, u.center())
	}
	side := ((bearing(from, u.center())+16)/32 + 4) & 7
	off := perimeters[v.W*v.H][side]
	target := centerPoint(Point{u.X + off%64, u.Y + off/64})
	return fixedDistance(from, target)
}

func course(a, b Point) int {
	x, y := b.X-a.X, b.Y-a.Y
	n := 0
	if y <= 0 {
		n += 8
	}
	if x <= 0 {
		n += 4
	}
	if abs(y) > abs(x)*2 {
		n += 2
	}
	if abs(x) > abs(y)*2 {
		n++
	}
	return directionsTable[n] >> 5
}

func stepTo(p Point, idx int) Point {
	d := steps[directions[idx&7]]
	return Point{p.X + d.X, p.Y + d.Y}
}

func travelFactor(k string, kind int, damaged bool) int {
	v := motors[k]
	value := surfaces[kind][v.group]
	if damaged && v.group != 4 {
		value -= value >> 2
	}
	return value
}

func motionRate(k string, factor int) (int, int) {
	if factor <= 0 || factor > 255 {
		return 0, 0
	}
	value := (motors[k].speed*factor + 80) >> 8
	if value < 16 {
		return value << 4, 1
	}
	return 255, value >> 4
}

func (s *State) surfaceAt(n int) int {
	if s.Base[n] > 0 {
		return 10
	}
	if s.Spice[n] > 300 {
		return 9
	}
	if s.Spice[n] > 0 {
		return 8
	}
	if k := int(s.surface[n]); k != 8 && k != 9 {
		return k
	}
	return 0
}

type path struct {
	steps []int
	cost  int
}

type navigator struct {
	s      *State
	unit   *Unit
	target Point
}

func (nav navigator) cost(p Point) int {
	s, u := nav.s, nav.unit
	if !s.inside(p.X, p.Y) {
		return 256
	}
	if p == nav.target {
		return 0
	}
	if u.air() {
		return 0
	}
	n := s.cell(p.X, p.Y)
	if other := s.occupied[n]; other != nil && other != u {
		if !canCrush(u, other) {
			return 256
		}
	}
	speed := travelFactor(u.Kind, s.surfaceAt(n), false)
	if speed == 0 {
		return 256
	}
	return 255 - speed
}

func canCrush(u, t *Unit) bool {
	if t == nil || u.Owner == t.Owner || !t.mobile() || t.air() || t.HP <= 0 || motors[t.Kind].group != 0 {
		return false
	}
	group := motors[u.Kind].group
	return group == 1 || group == 2
}

func (nav navigator) direct(start Point) (Point, bool) {
	p := start
	for i := 0; i < 128 && p != nav.target; i++ {
		d := course(p, nav.target)
		p = stepTo(p, d)
		if nav.cost(p) <= 255 {
			return p, true
		}
		if d&1 != 0 {
			side := stepTo(p, d+3)
			if nav.cost(side) <= 255 && nav.cost(stepTo(p, d+5)) <= 255 {
				return side, true
			}
		}
	}
	return Point{}, false
}

func (nav navigator) simplify(start Point, route []int) path {
	if len(route) < 2 {
		return path{steps: route}
	}
	pos := start
	for i := 1; i < len(route); {
		j := i - 1
		for j >= 0 && route[j] < 0 {
			j--
		}
		if j < 0 {
			i++
			continue
		}
		turn := bends[(route[i]-route[j])&7]
		if turn == 3 {
			route[j], route[i] = -1, -1
			i++
			continue
		}
		if turn == 0 {
			pos = stepTo(pos, route[j])
			i++
			continue
		}
		dir := (route[j] + turn) & 7
		if route[j]&1 != 0 {
			dir = (route[j] + sign(turn)) & 7
			if abs(turn) == 1 {
				if nav.cost(stepTo(pos, dir)) <= 255 {
					route[i], route[j] = dir, dir
				}
				pos = stepTo(pos, route[j])
				i++
				continue
			}
		}
		route[j], route[i] = -1, dir
		for j >= 0 && route[j] < 0 {
			j--
		}
		if j >= 0 {
			pos = stepTo(pos, route[j]+4)
		} else {
			pos = start
		}
	}
	compact := route[:0]
	score := 0
	for _, d := range route {
		if d < 0 {
			continue
		}
		start = stepTo(start, d)
		score += nav.cost(start)
		compact = append(compact, d)
	}
	return path{compact, score}
}

func (nav navigator) skirt(start, end Point, forward, side int) (path, bool) {
	pos := start
	route := make([]int, 0, 12)
	for len(route) < 128 {
		d := forward
		for {
			d = (d + side) & 7
			if d&1 != 0 && stepTo(pos, d+side) == end {
				d = (d + side) & 7
				break
			}
			if d == forward {
				return path{}, false
			}
			if nav.cost(stepTo(pos, d)) < 256 {
				break
			}
		}
		pos = stepTo(pos, d)
		route = append(route, d)
		if pos == end {
			return nav.simplify(start, route), true
		}
		if pos == start {
			return path{}, false
		}
		forward = (d - 3*side) & 7
	}
	return path{}, false
}

func (s *State) findRoute(u *Unit, to Point) path {
	nav := navigator{s, u, to}
	result := path{steps: make([]int, 0, 16)}
	pos := u.pos()
	for len(result.steps) < 39 && pos != to {
		d := course(pos, to)
		next := stepTo(pos, d)
		cost := nav.cost(next)
		if cost < 256 {
			result.steps = append(result.steps, d)
			result.cost += cost
			pos = next
			continue
		}
		end, found := nav.direct(next)
		for found {
			left, lok := nav.skirt(pos, end, d, -1)
			right, rok := nav.skirt(pos, end, d, 1)
			if lok || rok {
				chosen := right
				if !rok || lok && left.cost < right.cost {
					chosen = left
				}
				if len(chosen.steps) == 0 {
					return result
				}
				result.steps = append(result.steps, chosen.steps[:min(39-len(result.steps), len(chosen.steps))]...)
				result.cost += chosen.cost
				pos = end
				break
			}
			for end != to && nav.cost(end) < 256 {
				end = stepTo(end, course(end, to))
			}
			if end == to {
				return result
			}
			end, found = nav.direct(end)
		}
		if !found {
			break
		}
	}
	return result
}

type transit struct {
	Position Point `json:"p"`
	Delta    Point `json:"d"`
	Rate     int   `json:"r"`
	Fraction int   `json:"f"`
}

func (u *Unit) advanceMotion() {
	t := u.Transit
	if t == nil {
		return
	}
	t.Fraction += t.Rate
	if t.Fraction < 256 {
		return
	}
	t.Fraction -= 256
	t.Position.X += t.Delta.X
	t.Position.Y += t.Delta.Y
	if fixedDistance(t.Position, centerPoint(u.pos())) < 13 {
		u.Transit = nil
	}
}

func travelSteps(kind string, factor, direction int) int {
	fraction, stride := motionRate(kind, factor)
	if fraction == 0 {
		return 1
	}
	moves := 8
	if direction&1 != 0 {
		moves = 9
	}
	if motors[kind].group == 4 {
		span := 256
		if direction&1 != 0 {
			span = 384
		}
		moves = (span + stride*16 - 1) / (stride * 16)
	}
	return (moves*256 + 2*fraction - 1) / (2 * fraction)
}
