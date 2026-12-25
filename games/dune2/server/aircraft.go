package dune2

func (s *State) autopilot(u *Unit, anchor Point, explore bool) {
	if u.Move > 0 {
		return
	}
	if u.Goal == nil || u.pos() == *u.Goal {
		goal := u.pos()
		best := 1 << 30
		if explore {
			for n := 0; n < s.size(); n++ {
				if s.Known[u.Owner][n/8]&(1<<uint(n%8)) != 0 {
					continue
				}
				point := Point{n % s.cols(), n / s.cols()}
				score := dist(u.pos(), point)*16 + (n+u.ID*997)%11
				if score < best {
					best, goal = score, point
				}
			}
		}
		if goal == u.pos() {
			points := [4]Point{{anchor.X, anchor.Y - 4}, {anchor.X + 4, anchor.Y}, {anchor.X, anchor.Y + 4}, {anchor.X - 4, anchor.Y}}
			for i := 0; i < len(points); i++ {
				point := points[(i+u.ID+s.Tick/16)%len(points)]
				point.X = max(0, min(s.cols()-1, point.X))
				point.Y = max(0, min(s.rows()-1, point.Y))
				if point != u.pos() {
					goal = point
					break
				}
			}
		}
		u.Goal = &goal
	}
	s.walk(u, *u.Goal)
}
