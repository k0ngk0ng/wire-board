package dune2

import "errors"

type musicCue struct {
	Driver int `json:"driver"`
	Since  int `json:"since"`
}

func (s *State) beginMusic() {
	seed := s.Random
	switch s.Map {
	case "arrakis17":
		s.Random = 0x48a5e0
	case "arrakis27":
		s.Random = 0xa99401
	default:
		s.Random = 0xa452c0
	}
	s.Music.Driver = 10
	s.selectSong()
	s.Random = seed
}

func (s *State) selectSong() {
	drivers := [...]int{1, 2, 3, 4, 10}
	driver := s.Music.Driver
	for driver == s.Music.Driver {
		driver = drivers[s.roll(0, len(drivers)-1)]
	}
	s.Music = musicCue{Driver: driver, Since: s.Tick}
	s.MusicFrames = musicFrames[driver] * 1000
}
func (s *State) advanceMusic() {
	if s.Music.Driver == 0 {
		s.beginMusic()
		return
	}
	s.MusicFrames -= clockPerStep
	if s.MusicFrames < 0 {
		s.selectSong()
	}
}

func (u *Unit) advanceCharge(frames int, low bool) {
	if u.Ready == 0 {
		return
	}
	u.Work += frames
	for u.Work >= 60000 {
		u.Work -= 60000
		if u.Lock > 0 {
			u.Lock--
		} else if !low && u.Ready > 0 {
			u.Ready--
		}
	}
}

func (s *State) usePower(u *Unit, target Point) error {
	house := s.Players[u.Owner].House
	seed := s.Random
	switch house {
	case "harkonnen":
		s.launchDeathHand(u, target)
	case "atreides":
		if s.production(u.Owner) > limit-5 {
			return errors.New("兵力已满")
		}
		if !s.arrive(u.Owner, target) {
			s.Random = seed
			return errors.New("援军无法抵达")
		}
	case "ordos":
		if s.production(u.Owner) >= limit {
			return errors.New("兵力已满")
		}
		if !s.sabotage(u, target) {
			s.Random = seed
			return errors.New("王宫出口被阻挡")
		}
	}
	timer := palaceClocks[house]
	u.Lock, u.Ready, u.Work = timer[0], timer[1], 0
	return nil
}
func (s *State) sabotage(u *Unit, target Point) bool {
	angle := int(randomByte(&s.Random))
	index := int(randomByte(&s.Random) & 15)
	for n := 0; n < 16; n++ {
		off := palaceExits[(index+n)&15]
		dy := (off+65)/64 - 1
		p := Point{u.X + off - dy*64, u.Y + dy}
		if !s.inside(p.X, p.Y) || p.X == 0 || p.Y == 0 || p.X >= s.cols()-1 || p.Y >= s.rows()-1 || s.occupied[s.cell(p.X, p.Y)] != nil {
			continue
		}
		v := s.add(u.Owner, "saboteur", p.X, p.Y)
		v.Face = directions[((angle+16)>>5)&7]
		v.order("attack", &target, 0)
		return true
	}
	return false
}
func (s *State) landing() (Point, bool) {
	for n := 0; n < 128; n++ {
		p := Point{s.roll(1, s.cols()-2), s.roll(1, s.rows()-2)}
		if s.occupied[s.cell(p.X, p.Y)] == nil {
			return p, true
		}
	}
	return Point{}, false
}
func (s *State) arrive(owner int, target Point) bool {
	a, ok := s.landing()
	if !ok {
		return false
	}
	b, ok := s.landing()
	if !ok {
		return false
	}
	center := Point{a.X, b.Y}
	count := 0
	for i := 0; i < 5; i++ {
		angle := int(randomByte(&s.Random))
		p := cellOf(s.offset(centerPoint(center), 30, &s.Random))
		kind := reinforcements[s.roll(0, 3)]
		if !s.inside(p.X, p.Y) || s.occupied[s.cell(p.X, p.Y)] != nil {
			continue
		}
		u := s.add(owner, kind, p.X, p.Y)
		u.Face = directions[((angle+16)>>5)&7]
		u.HP *= 2
		u.order("hunt", &target, 0)
		count++
	}
	if count != 0 {
		s.effect("fremen", center, center, owner)
	}
	return count != 0
}

func (s *State) launchDeathHand(u *Unit, target Point) {
	randomByte(&s.Random)
	to := cellOf(s.offset(centerPoint(target), 160, &s.Random))
	if !s.inside(to.X, to.Y) {
		to = target
	}
	w := weaponShot{origin: u.center(), goal: centerPoint(to), ammo: 18, power: 500}
	w.angle = bearing(w.origin, w.goal)
	s.event("missile", u.aim(), to, u.Owner, 0)
	event := &s.Effects[len(s.Effects)-1]
	event.Seen |= 1 << u.Owner
	event.Ammo = w.ammo
	end, flight := s.flight(u, w, event)
	event.Flight = flight
	event.Line = []int{w.origin.X, w.origin.Y, end.X, end.Y}
	trace := w.trace()
	s.Shots = append(s.Shots, Shot{Kind: "missile", Owner: u.Owner, Source: u.ID, From: u.aim(), To: to, At: s.Tick + flight, Trajectory: &trace})
	hidden := ((1 << len(s.Players)) - 1) &^ event.Seen
	if hidden != 0 {
		s.EventID++
		s.Effects = append(s.Effects, Effect{ID: s.EventID, Tick: s.Tick, Kind: "warning", Owner: u.Owner, Seen: hidden})
	}
}

func (s *State) deathHand(owner int, center Point) {
	for _, d := range strikes {
		at := Point{center.X + d.X, center.Y + d.Y}
		s.detonation(owner, at, 11, 200)
		s.crater(cellOf(at))
	}
}
