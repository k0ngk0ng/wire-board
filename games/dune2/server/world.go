package dune2

import (
	"slices"
	"strings"
)

type landscape struct {
	surface string
	ground  string
	homes   [3]Point
}

func validMap(id string) bool { _, ok := campaigns[id]; return ok || id == "skirmish" }
func (s *State) cols() int {
	switch s.Map {
	case "rift":
		return riftSize
	case "skirmish":
		return 42
	}
	return 64
}
func (s *State) rows() int {
	if s.Map == "skirmish" {
		return 32
	}
	return s.cols()
}
func (s *State) size() int { return s.cols() * s.rows() }

const period = 160
const limit = 36

type Spec struct {
	Kind, Name                                  string
	HP, Cost, Ticks, W, H, Power, Storage, Mask int
	From, Needs                                 string
	Speed, Reload, Reach, Damage, Sight         int
}

var specs = func() map[string]Spec {
	m := make(map[string]Spec)
	for _, v := range catalog {
		m[v.Kind] = v
	}
	return m
}()
var houses = []string{"atreides", "harkonnen", "ordos"}
var masks = map[string]int{"harkonnen": 1, "atreides": 2, "ordos": 4}

type Point struct {
	X int `json:"x"`
	Y int `json:"y"`
}
type Player struct {
	AttackAt int    `json:"attackAt,omitempty"`
	House    string `json:"house"`
	Color    int    `json:"color"`
	Home     Point  `json:"home"`
	Credits  int    `json:"credits"`
	Capacity int    `json:"capacity"`
	Power    int    `json:"power"`
	Used     int    `json:"used"`
	Out      bool   `json:"out"`
	Rank     int    `json:"rank,omitempty"`
	Harvest  int    `json:"harvest,omitempty"`
	Kills    int    `json:"kills,omitempty"`
}
type Unit struct {
	DeliveryDue bool     `json:"awaitingHarvester,omitempty"`
	Lock        int      `json:"lock,omitempty"`
	Transit     *transit `json:"transit,omitempty"`
	Route       []int    `json:"route,omitempty"`
	Destination int      `json:"destination,omitempty"`
	Guiding     bool     `json:"guiding,omitempty"`
	Work        int      `json:"work,omitempty"`
	SpiceSeed   uint32   `json:"spiceSeed,omitempty"`
	Dock        int      `json:"dock,omitempty"`
	BayTicks    int      `json:"bayTicks,omitempty"`
	Volley      bool     `json:"volley,omitempty"`
	ID          int      `json:"id"`
	Owner       int      `json:"owner"`
	Kind        string   `json:"kind"`
	X           int      `json:"x"`
	Y           int      `json:"y"`
	HP          int      `json:"hp"`
	Build       int      `json:"build,omitempty"`
	Queue       []string `json:"queue,omitempty"`
	Time        int      `json:"time,omitempty"`
	Ready       int      `json:"ready,omitempty"`
	Mode        string   `json:"mode,omitempty"`
	Goal        *Point   `json:"goal,omitempty"`
	Origin      Point    `json:"origin,omitzero"`
	Target      int      `json:"target,omitempty"`
	Move        int      `json:"move,omitempty"`
	Fire        int      `json:"fire,omitempty"`
	Face        int      `json:"face,omitempty"`
	Turret      int      `json:"turret,omitempty"`
	Cargo       int      `json:"cargo,omitempty"`
	Repair      bool     `json:"repair,omitempty"`
	Loyal       int      `json:"loyal,omitempty"`
	Until       int      `json:"until,omitempty"`
}
type Effect struct {
	Homing  bool   `json:"homing,omitempty"`
	Track   []int  `json:"track,omitempty"`
	Ammo    int    `json:"ammo,omitempty"`
	Line    []int  `json:"line,omitempty"`
	Missile bool   `json:"missile,omitempty"`
	ID      int    `json:"id"`
	Tick    int    `json:"tick"`
	Seen    int    `json:"seen,omitempty"`
	Flight  int    `json:"flight,omitempty"`
	Kind    string `json:"kind"`
	X       int    `json:"x"`
	Y       int    `json:"y"`
	To      Point  `json:"to"`
	Owner   int    `json:"owner"`
}
type State struct {
	Music           musicCue `json:"music"`
	MusicFrames     int      `json:"musicFrames"`
	Random          uint32   `json:"random"`
	surface         []byte
	Ruins           map[int]int `json:"ruins,omitempty"`
	OriginalEconomy bool        `json:"originalEconomy,omitempty"`
	EventID         int         `json:"eventID,omitempty"`
	Map             string      `json:"map"`
	Shots           []Shot      `json:"shots,omitempty"`
	OtherWorm       *Point      `json:"otherWorm,omitempty"`
	OtherWait       int         `json:"otherWait,omitempty"`
	WormWait        int         `json:"wormWait,omitempty"`
	Tick            int         `json:"tick"`
	Serial          int         `json:"serial"`
	Players         []Player    `json:"players"`
	Units           []*Unit     `json:"units"`
	Spice           map[int]int `json:"spice"`
	Base            map[int]int `json:"base"`
	Slabs           map[int]int `json:"slabs,omitempty"`
	Effects         []Effect    `json:"effects,omitempty"`
	Worm            Point       `json:"worm"`
	Next            int64       `json:"next"`
	Result          *Outcome    `json:"result,omitempty"`
	Known           [][]byte    `json:"known"`
	ground          []byte
	occupied        []*Unit
	visibility      [3][]bool
	index           map[int]*Unit
}
type Outcome struct {
	Winners []int `json:"winners"`
	Ranks   []int `json:"ranks"`
	Draw    bool  `json:"draw"`
}

func (s *State) cell(x, y int) int    { return y*s.cols() + x }
func (s *State) inside(x, y int) bool { return x >= 0 && y >= 0 && x < s.cols() && y < s.rows() }
func abs(x int) int                   { return max(x, -x) }
func dist(a, b Point) int             { return max(abs(a.X-b.X), abs(a.Y-b.Y)) }
func (u *Unit) pos() Point            { return Point{u.X, u.Y} }
func (u *Unit) aim() Point            { v := specs[u.Kind]; return Point{u.X + v.W/2, u.Y + v.H/2} }
func (u *Unit) distance(p Point) int {
	v := specs[u.Kind]
	return max(u.X-p.X, p.X-u.X-v.W+1, u.Y-p.Y, p.Y-u.Y-v.H+1, 0)
}
func (u *Unit) air() bool    { return u.Kind == "carryall" || u.Kind == "thopter" }
func (u *Unit) mobile() bool { return specs[u.Kind].Speed > 0 }
func (u *Unit) order(mode string, to *Point, id int) {
	if to == nil || u.Goal == nil || *to != *u.Goal || id != u.Target {
		u.Route = nil
		u.Destination = 0
	}
	u.Mode = mode
	u.Goal = to
	u.Target = id
}
func (s *State) unit(p int, k string) *Unit {
	for _, u := range s.Units {
		if u.Owner == p && u.Kind == k && u.HP > 0 && u.Build == 0 {
			return u
		}
	}
	return nil
}
func (s *State) count(p int, k string) int {
	n := 0
	for _, u := range s.Units {
		if u.Owner == p && u.HP > 0 && (k == "" || u.Kind == k) {
			n++
		}
	}
	return n
}
func (s *State) mapGround() {
	s.ground = make([]byte, s.size())
	s.surface = make([]byte, s.size())
	s.occupied = make([]*Unit, s.size())
	if m, ok := campaigns[s.Map]; ok {
		for i := range m.ground {
			t := m.ground[i]
			s.surface[i] = m.surface[i] - 48
			if t == 'l' || t == 'h' {
				t = 's'
			}
			s.ground[i] = t
		}
		return
	}
	for y := 0; y < s.rows(); y++ {
		for x := 0; x < s.cols(); x++ {
			a, b := min(x, s.cols()-1-x), min(y, s.rows()-1-y)
			t := byte('s')
			if (a*13+b*5)%11 < 3 {
				t = 'd'
			}
			if (a == 14 || a == 15) && b >= 6 && b <= 9 || a == 19 && b >= 12 && b <= 14 {
				t = 'm'
			}
			if b < 4 && a > 16 || a >= 8 && a <= 10 && b >= 13 {
				t = 'r'
			}
			for _, p := range s.Players {
				dx, dy := abs(p.Home.X-x), abs(p.Home.Y-y)
				if max(dx, dy) <= 6 && dx+dy <= 10 {
					t = 'r'
				}
			}
			s.ground[s.cell(x, y)] = t
			s.surface[s.cell(x, y)] = map[byte]byte{'m': 6, 'r': 5, 'd': 3}[t]
		}
	}
}
func (s *State) occupy(u *Unit, add bool) {
	if u.air() || u.sheltered() {
		return
	}
	v := specs[u.Kind]
	for j := 0; j < v.H; j++ {
		for i := 0; i < v.W; i++ {
			n := s.cell(u.X+i, u.Y+j)
			if add {
				s.occupied[n] = u
			} else if s.occupied[n] == u {
				s.occupied[n] = nil
			}
		}
	}
}
func (s *State) rebuild() {
	s.mapGround()
	s.index = make(map[int]*Unit, len(s.Units))
	for _, u := range s.Units {
		s.index[u.ID] = u
		s.occupy(u, true)
	}
	s.scan()
}
func (s *State) scan() {
	for p := range s.Players {
		if len(s.visibility[p]) != s.size() {
			s.visibility[p] = make([]bool, s.size())
		} else {
			clear(s.visibility[p])
		}
	}
	for _, u := range s.Units {
		if u.HP <= 0 || u.Mode == "delivery" {
			continue
		}
		p := u.Owner
		v := specs[u.Kind]
		r := v.Sight
		if u.Build > 0 || u.Kind == "outpost" && s.low(p) {
			r = 2
		}
		for y := max(0, u.Y-r); y < min(s.rows(), u.Y+v.H+r); y++ {
			for x := max(0, u.X-r); x < min(s.cols(), u.X+v.W+r); x++ {
				dx, dy := max(0, u.X-x, x-u.X-v.W+1), max(0, u.Y-y, y-u.Y-v.H+1)
				if dx*dx+dy*dy > r*r {
					continue
				}
				n := s.cell(x, y)
				s.visibility[p][n] = true
				s.Known[p][n/8] |= 1 << uint(n%8)
			}
		}
	}
}
func (s *State) visible(p int, u *Unit) bool {
	return p < 0 || p == u.Owner || s.visibility[p][s.cell(u.X, u.Y)] || s.visibility[p][s.cell(u.aim().X, u.aim().Y)]
}
func (s *State) low(p int) bool { return s.Players[p].Power < s.Players[p].Used }
func (s *State) refresh() {
	for i := range s.Players {
		p := &s.Players[i]
		p.Capacity = 5000
		p.Power = 0
		p.Used = 0
	}
	for _, u := range s.Units {
		if u.HP <= 0 || u.Build > 0 {
			continue
		}
		p := &s.Players[u.Owner]
		v := specs[u.Kind]
		p.Capacity += v.Storage
		p.Power += max(0, v.Power) * u.HP / v.HP
		p.Used += max(0, -v.Power)
	}
	for i := range s.Players {
		s.Players[i].Credits = min(s.Players[i].Credits, s.Players[i].Capacity)
	}
	s.scan()
}
func (s *State) add(p int, k string, x, y int) *Unit {
	if spec := specs[k]; spec.Speed == 0 {
		for i := 0; i < spec.W*spec.H; i++ {
			delete(s.Ruins, s.cell(x+i%spec.W, y+i/spec.W))
		}
	}
	u := s.register(p, k, x, y)
	s.occupy(u, true)
	return u
}
func (s *State) register(p int, k string, x, y int) *Unit {
	s.Serial++
	u := &Unit{ID: s.Serial, Owner: p, Kind: k, X: x, Y: y, HP: specs[k].HP}
	if k == "harvester" {
		u.Mode = "harvest"
	}
	s.Units = append(s.Units, u)
	s.index[u.ID] = u
	return u
}
func (s *State) spawn(p int, k string, at Point) *Unit {
	for r := 0; r <= 7; r++ {
		for j := -r; j <= r; j++ {
			for i := -r; i <= r; i++ {
				x, y := at.X+i, at.Y+j
				if !s.inside(x, y) || max(abs(i), abs(j)) != r {
					continue
				}
				n := s.cell(x, y)
				if k == "thopter" || k == "carryall" || s.occupied[n] == nil && s.ground[n] != 'm' {
					return s.add(p, k, x, y)
				}
			}
		}
	}
	return nil
}
func (s *State) available(p int, v Spec) bool {
	if v.Mask&masks[s.Players[p].House] == 0 || v.From == "" {
		return false
	}
	if v.Needs != "" {
		for _, k := range strings.Split(v.Needs, ",") {
			if s.unit(p, k) == nil && !(k == "light" && s.unit(p, "heavy") != nil) {
				return false
			}
		}
	}
	return true
}
func listed(list, k string) bool { return slices.Contains(strings.Split(list, ","), k) }
func (s *State) legal(p int, k string, x, y int, ignore *Unit) bool {
	return s.placement(p, k, x, y, ignore) != 0
}
func (s *State) placement(p int, k string, x, y int, ignore *Unit) int {
	v := specs[k]
	if v.W == 0 || !s.inside(x, y) {
		return 0
	}
	close := ignore != nil
	mask := 0
	for j := y; j < y+v.H; j++ {
		for i := x; i < x+v.W; i++ {
			n := s.cell(i, j)
			if !s.inside(i, j) || s.ground[n] != 'r' || s.occupied[n] != nil && s.occupied[n] != ignore || !s.visibility[p][n] || s.Base[n] != 0 && (k == "tile" || k == "slab") {
				if k == "slab" {
					continue
				}
				return 0
			}
			mask |= 1 << ((j-y)*v.W + i - x)
			for _, d := range steps {
				if !s.inside(i+d.X, j+d.Y) {
					continue
				}
				c := s.cell(i+d.X, j+d.Y)
				if a := s.occupied[c]; a != nil && a.Owner == p && a.Build == 0 && !a.mobile() {
					close = true
				}
				if s.Base[c] == p+1 {
					close = true
				}
			}
		}
	}
	if !close {
		return 0
	}
	return mask
}
func (s *State) site(p int, k string) (Action, bool) {
	a := Action{Type: "build", Kind: k}
	if !s.available(p, specs[k]) || s.unit(p, "yard") == nil {
		return a, false
	}
	h := s.Players[p].Home
	for r := 1; r < s.cols(); r++ {
		for y := max(0, h.Y-r); y <= min(s.rows()-1, h.Y+r); y++ {
			for x := max(0, h.X-r); x <= min(s.cols()-1, h.X+r); x++ {
				if y < h.Y-2 && x <= h.X+2 && x+specs[k].W > h.X {
					continue
				}
				if dist(Point{x, y}, h) == r && s.legal(p, k, x, y, nil) {
					a.X = x
					a.Y = y
					return a, true
				}
			}
		}
	}
	return a, false
}
func initial(h []string, now int64, key string) *State {
	homes := []Point{{6, 15}, {35, 15}}
	if len(h) == 3 {
		homes = []Point{{6, 7}, {35, 7}, {20, 25}}
	}
	m, native := campaigns[key]
	if native {
		homes = m.homes[:len(h)]
	}
	s := &State{Random: 0x0ec9cc, Map: key, Next: now + period, Spice: map[int]int{}, Base: map[int]int{}, Worm: Point{20, 14}, index: map[int]*Unit{}}
	if native {
		pair := wormSites[key]
		s.Worm = pair[0]
		s.OtherWorm = &pair[1]
	}
	s.beginMusic()
	used := [3]bool{}
	for i, k := range h {
		color := slices.Index(houses, k)
		for used[color] {
			color = (color + 1) % 3
		}
		used[color] = true
		s.Players = append(s.Players, Player{House: k, Color: color, Home: homes[i], Credits: 2000})
		s.Known = append(s.Known, make([]byte, s.size()/8))
	}
	s.mapGround()
	for i, p := range s.Players {
		x, y := p.Home.X, p.Home.Y
		s.add(i, "yard", x, y)
		for dy := -10; dy <= 10; dy++ {
			for dx := -10; dx <= 10; dx++ {
				if dx*dx+dy*dy <= 100 && s.inside(x+dx, y+dy) {
					n := s.cell(x+dx, y+dy)
					s.Known[i][n/8] |= 1 << uint(n%8)
				}
			}
		}
		if native {
			continue
		}
		cx, cy := x, y-7
		if len(h) == 3 && i != 2 {
			cx = x + 7
			cy = y + 1
			if i == 1 {
				cx = x - 7
			}
		}
		for a := -2; a <= 2; a++ {
			for b := -2; b <= 2; b++ {
				tx, ty := cx+a, cy+b
				if s.inside(tx, ty) && s.ground[s.cell(tx, ty)] != 'r' && s.ground[s.cell(tx, ty)] != 'm' && abs(a)+abs(b) <= 3 {
					s.Spice[s.cell(tx, ty)] = 1300
				}
			}
		}
	}
	if native {
		for n := range m.ground {
			switch m.ground[n] {
			case 'l':
				s.Spice[n] = 300
			case 'h':
				s.Spice[n] = 600
			}
		}
		s.refresh()
		return s
	}
	for _, n := range []int{s.cell(20, 10), s.cell(21, 21), s.cell(14, 16), s.cell(27, 16)} {
		for d := -1; d <= 1; d++ {
			for j := -1; j <= 1; j++ {
				if s.ground[n+d+j*s.cols()] == 's' || s.ground[n+d+j*s.cols()] == 'd' {
					s.Spice[n+d+j*s.cols()] = 1600
				}
			}
		}
	}
	s.refresh()
	return s
}
