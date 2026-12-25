package dune2

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type fixturePath struct {
	Map         int
	Start, Goal [2]int
	Kind        string
	Score       int
	Steps       []int
}
type fixtureShot struct {
	Kind                                       string
	DX, DY, HP, Delay, Damage, Munition, Angle int
	Seed, State                                uint32
	Origin, Impact                             [2]int
	Second, Fired                              bool
}
type referenceCases struct {
	ROM      string
	Geometry [][5]int
	RNG      []struct {
		Seed   uint32
		Values [][2]uint32
	}
	Paths       []fixturePath
	Shots       []fixtureShot
	Towers      []fixtureShot
	Foundations [][3]int
	Unloading   [][4]int
	Mining      [][6]int
	Deviation   [][6]int
	Travel      []struct {
		Kind                   string
		Surface, Direction, HP int
		Trace                  [][2]int
	}
	Moving []struct {
		Kind          string
		DX, Direction int
		Seed          uint32
		Trace         [][3]int
	}
	Demolition []struct {
		Kind           string
		DX, DY, Damage int
		Seed           uint32
		Impacts        [][2]int
	}
	Craters []struct {
		Surface int
		Seed    uint32
		Steps   [][3]int
	}
	Pairs []struct {
		Kind    string
		DX, DY  int
		Seed    uint32
		Ticks   []int
		Impacts [][3]int
		Delays  [2]int
	}
	Damage  [][5]int
	Speed   [][5]int
	Targets []struct {
		Kind             string
		DX, DY, Distance int
	}
	Duels []struct {
		Kind   string
		DX, DY int
		Seed   uint32
		Steps  []int
		Trace  [][4]int
	}
}

func TestFixedGridOrders(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	s.WormWait = 1000
	tank := s.add(0, "tank", 22, 22)
	enemy := s.add(1, "tank", 26, 24)
	enemy.Mode = "stop"
	tank.Turret = 5
	s.refresh()
	x, _ = s.envelope()
	hold := battleState(t, advance(t, m, c, x, 6))
	if len(hold.Shots) > 0 || hold.index[enemy.ID].HP != 200 {
		t.Fatal("shot crossed diagonal range")
	}
	x, err := m.Apply(c, x, raw(Action{Type: "order", Mode: "attack", IDs: []int{tank.ID}, X: 26, Y: 24, Target: enemy.ID}))
	if err != nil {
		t.Fatal(err)
	}
	first := advance(t, m, c, x, 1)
	state := battleState(t, first)
	if state.index[tank.ID].pos() != (Point{23, 23}) || len(state.Shots) != 0 {
		t.Fatal("wrong approach", state.index[tank.ID])
	}
	var restored gameapi.Match
	if json.Unmarshal(raw(first), &restored) != nil {
		t.Fatal("checkpoint")
	}
	after := advance(t, m, c, first, 25)
	if !slices.Equal(after.Data, advance(t, m, c, restored, 25).Data) {
		t.Fatal("lost path or firing state")
	}
	result := battleState(t, after)
	if result.index[enemy.ID].HP >= 200 {
		t.Fatal("target did not take damage")
	}
}

func TestControlExpiry(t *testing.T) {
	m, c, x := startBattle(t, "harkonnen", "ordos")
	s := battleState(t, x)
	s.Tick = 1000
	s.WormWait = 5000
	s.Random = 1
	tank := s.add(0, "tank", 10, 17)
	immune := s.add(0, "saboteur", 11, 17)
	limit := s.add(0, "trike", 12, 17)
	s.gas(1, tank.center())
	if tank.Owner != 1 || tank.Until != 1906 || immune.Owner != 0 || limit.Owner != 0 {
		t.Fatal("gas boundary", tank, immune, limit)
	}
	s.gas(0, tank.center())
	if tank.Owner != 1 || tank.Loyal != 0 {
		t.Fatal("control overwritten")
	}
	tank.Until = s.Tick + 2
	s.refresh()
	x, _ = s.envelope()
	if _, err := m.Apply(c, x, raw(Action{Type: "order", IDs: []int{tank.ID}, Mode: "guard"})); err == nil {
		t.Fatal("original controller still in command")
	}
	x = advance(t, m, c, x, 2)
	if got := battleState(t, x).index[tank.ID]; got.Owner != 0 || got.Until != 0 {
		t.Fatal("ownership lost", got)
	}
}

func TestOriginalFunctions(t *testing.T) {
	if os.Getenv("DUNE2_ORACLE") != "1" {
		t.Skip("reference captures disabled")
	}
	dir := "../../../.local/dune2/parity/evidence/rules/"
	result := map[string][2]int{}
	input, err := os.ReadFile(dir + "original.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases referenceCases
	if err = json.Unmarshal(input, &cases); err != nil {
		t.Fatal(err)
	}
	if cases.ROM != "31979d1d9a5d6fe5c9ae95f3cfc1dd6f9f51e9e075268bb8a9f9ca57da847547" {
		t.Fatal("wrong source")
	}
	check := func(key string, ok bool, detail ...any) {
		row := result[key]
		row[1]++
		if ok {
			row[0]++
		} else if row[1]-row[0] <= 2 {
			t.Log(key, detail)
		}
		result[key] = row
	}
	for _, s := range cases.RNG {
		seed := s.Seed
		for i, want := range s.Values {
			v := randomByte(&seed)
			check("random", uint32(v) == want[0] && seed == want[1], s.Seed, i, v, seed, want)
		}
	}
	for _, g := range cases.Geometry {
		a, b := Point{}, Point{g[0], g[1]}
		check("range", fixedDistance(centerPoint(a), centerPoint(b)) == g[2], g)
		check("bearing", bearing(centerPoint(a), centerPoint(b)) == g[3], g, bearing(centerPoint(a), centerPoint(b)))
		check("direction", course(a, b)*32 == g[4], g, course(a, b))
	}
	for _, ref := range cases.Targets {
		base := Unit{Kind: ref.Kind, X: 32, Y: 32}
		d := base.rangeFrom(Point{32 + ref.DX, 32 + ref.DY})
		check("footprints", d == ref.Distance, ref, d)
	}
	for _, e := range cases.Damage {
		actual := pressure(e[0], Point{}, Point{e[1], e[2]}, e[3])
		check("blast", actual == e[4], e, actual)
	}
	for _, v := range cases.Speed {
		k := motorOrder[v[0]]
		speed := travelFactor(k, v[1], false)
		fraction, stride := motionRate(k, speed)
		check("movement", v[2] == speed && v[3] == fraction && v[4] == stride, v, k, speed, fraction, stride)
	}
	for _, v := range cases.Paths {
		id := fmt.Sprintf("arrakis%d", v.Map)
		if v.Map == 0 {
			id = "arrakis8"
		}
		s := initial([]string{"atreides", "ordos"}, 0, id)
		clear(s.occupied)
		if v.Map == 0 {
			clear(s.Spice)
			for n := range s.surface {
				s.surface[n] = 5
			}
		}
		u := &Unit{X: v.Start[0], Y: v.Start[1], Kind: v.Kind, HP: specs[v.Kind].HP}
		got := s.findRoute(u, Point{v.Goal[0], v.Goal[1]})
		check("path", slices.Equal(got.steps, v.Steps), v.Map, v.Kind, v.Start, v.Goal, got.steps, v.Steps)
		check("routeCost", got.cost == v.Score, v.Map, v.Kind, v.Start, v.Goal, got.cost, v.Score)
	}
	if len(cases.Foundations) != 24 || len(cases.Unloading) != 936 || len(cases.Mining) != 144 || len(cases.Deviation) != 432 {
		t.Fatal("missing production or control cases")
	}
	for _, v := range cases.Foundations {
		s := initial([]string{"harkonnen", "ordos"}, 0, "arrakis8")
		u := s.add(0, map[int]string{2: "palace", 9: "wind", 12: "refinery", 15: "turret"}[v[0]], 10, 17)
		w := specs[u.Kind].W
		for n := 0; n < v[1]; n++ {
			s.Base[s.cell(u.X+n%w, u.Y+n/w)] = 1
		}
		u.Build = 1
		s.build(u)
		check("foundations", u.HP == v[2], v, u.HP)
	}
	work := initial([]string{"harkonnen", "ordos"}, 0, "arrakis8")
	work.OriginalEconomy = true
	ref := work.add(0, "refinery", 10, 17)
	truck := work.add(0, "harvester", 12, 18)
	work.refresh()
	for _, v := range cases.Unloading {
		ref.HP = v[0]
		truck.Cargo, truck.Mode, truck.Work, truck.Dock, truck.BayTicks = v[1], "unload", 1, ref.ID, 0
		work.Players[0].Credits = 0
		work.service(truck)
		check("unloading", truck.Cargo == v[2] && work.Players[0].Credits == v[3], v, truck.Cargo, work.Players[0].Credits)
	}
	for _, v := range cases.Mining {
		s := initial([]string{"harkonnen", "ordos"}, 0, "arrakis8")
		s.OriginalEconomy = true
		u := s.add(0, "harvester", 10, 17)
		n := s.cell(u.X, u.Y)
		s.surface[n] = byte(v[0])
		clear(s.Spice)
		if v[0] >= 8 {
			s.Spice[n] = (v[0] - 7) * 300
		}
		goal := u.pos()
		u.Mode, u.Goal, u.Cargo, u.SpiceSeed, u.Work = "mining", &goal, v[1], uint32(v[2]), 1
		s.harvest(u)
		check("mining", u.Cargo == v[3] && s.surfaceAt(n) == v[4] && int(u.SpiceSeed) == v[5], v, u.Cargo, s.surfaceAt(n), u.SpiceSeed)
	}
	for _, v := range cases.Deviation {
		s := initial([]string{"harkonnen", "atreides", "ordos"}, 0, "arrakis8")
		u := s.add(v[0], motorOrder[v[1]], 10, 17)
		s.Random = uint32(v[2])
		s.gas((v[0]+1)%3, u.center())
		check("deviation", u.Owner == v[3] && u.Until == (v[4]*60000+clockPerStep-1)/clockPerStep && int(s.Random) == v[5], v, u.Owner, u.Until, s.Random)
	}
	if len(cases.Travel) != 512 {
		t.Fatal("missing in-motion samples")
	}
	for _, v := range cases.Travel {
		s := initial([]string{"harkonnen", "ordos"}, 0, "arrakis8")
		s.OriginalEconomy = true
		u := s.add(0, v.Kind, 32, 32)
		u.HP = v.HP
		goal := stepTo(u.pos(), v.Direction)
		n := s.cell(goal.X, goal.Y)
		s.surface[n] = byte(v.Surface)
		s.Spice[n] = max(0, (v.Surface-7)*300)
		s.walk(u, goal)
		check("crossing", u.pos() == goal && u.Move == (len(v.Trace)+1)/2 && u.center() == (Point{8320, 8320}), v.Kind, v.Direction, v.Surface, u.Move, len(v.Trace), u.center())
		for j, want := range v.Trace {
			u.advanceMotion()
			where := u.center()
			check("travel", where == (Point{8320 + want[0], 8320 + want[1]}), v.Kind, v.Direction, v.HP, v.Surface, j, where, want)
		}
	}
	if len(cases.Moving) != 40 {
		t.Fatal("missing moving targets")
	}
	for _, v := range cases.Moving {
		m, c, x := startBattle(t, "atreides", "ordos")
		s := battleState(t, x)
		s.WormWait = 500
		s.Random = v.Seed
		a := s.add(0, v.Kind, 9, 18)
		b := s.add(1, "tank", 9+v.DX, 18)
		a.HP = specs[a.Kind].HP / 2
		a.Turret = 1
		b.Mode = "stop"
		origin := a.center()
		goal := stepTo(b.pos(), v.Direction)
		if s.surfaceAt(s.cell(goal.X, goal.Y)) != 5 {
			t.Fatal("moving target needs rock", v.DX, v.Direction)
		}
		s.refresh()
		x, _ = s.envelope()
		c.Actor = 1
		x, err = m.Apply(c, x, raw(Action{Type: "order", Mode: "move", IDs: []int{b.ID}, X: goal.X, Y: goal.Y}))
		if err != nil {
			t.Fatal(err)
		}
		x = advance(t, m, c, x, 1)
		for i, want := range v.Trace {
			if i%2 == 0 && i+1 != len(v.Trace) {
				continue
			}
			x = advance(t, m, c, x, 1)
			s = battleState(t, x)
			target := s.index[b.ID]
			if i%2 == 1 {
				got := target.center()
				check("movingPosition", got == (Point{origin.X + want[0], origin.Y + want[1]}), v.Kind, v.DX, v.Direction, i, got, want)
			}
			check("movingHP", target.HP == want[2], v.Kind, v.DX, v.Direction, i, target.HP, want)
		}
	}
	if len(cases.Demolition) != 56 {
		t.Fatal("missing explosive samples")
	}
	for _, v := range cases.Demolition {
		s := initial([]string{"harkonnen", "ordos"}, 0, "arrakis8")
		u := s.add(0, v.Kind, 10, 18)
		tank := s.add(1, "tank", 10+v.DX, 18+v.DY)
		tank.HP = 5000
		center := u.center()
		s.Random = v.Seed
		s.demolish(u, center)
		var impacts [][2]int
		for _, e := range s.Effects {
			if e.Kind == "explosion" && len(e.Line) == 2 {
				impacts = append(impacts, [2]int{e.Line[0] - center.X, e.Line[1] - center.Y})
			}
		}
		check("demolition", slices.Equal(impacts, v.Impacts) && 5000-tank.HP == v.Damage && u.HP == 0, v.Kind, v.Seed, impacts, v.Impacts, v.Damage, 5000-tank.HP)
	}
	if len(cases.Craters) != 12 {
		t.Fatal("crater cases")
	}
	for _, v := range cases.Craters {
		s := initial([]string{"atreides", "ordos"}, 0, "arrakis8")
		n := s.cell(32, 32)
		s.surface[n] = byte(v.Surface)
		s.Spice[n] = max(0, 300*(v.Surface-7))
		s.Random = v.Seed
		for i, want := range v.Steps {
			s.crater(Point{32, 32})
			got := [3]int{s.surfaceAt(n), max(0, s.Ruins[n]-20), int(s.Random)}
			check("craters", got == want, v.Surface, i, got, want)
		}
	}
	for _, v := range cases.Towers {
		a := Unit{Kind: v.Kind, X: 32, Y: 32, HP: specs[v.Kind].HP}
		b := Unit{Kind: "tank", X: 32 + v.DX, Y: 32 + v.DY, HP: 200}
		seed := uint32(0xec9cc)
		z := work.launch(&a, &b, &seed)
		check("towers", z.ammo == v.Munition && z.power == v.Damage && z.angle == v.Angle && z.delay == v.Delay && seed == v.State && z.origin == (Point{8320 + v.Origin[0], 8320 + v.Origin[1]}) && z.goal == (Point{8320 + v.Impact[0], 8320 + v.Impact[1]}), v, z)
	}
	for _, v := range cases.Pairs {
		m, c, x := startBattle(t, "atreides", "ordos")
		s := battleState(t, x)
		s.WormWait = 300
		s.Random = v.Seed
		a := s.add(0, v.Kind, 9, 18)
		b := s.add(1, "tank", 9+v.DX, 18+v.DY)
		origin := a.center()
		if s.surfaceAt(s.cell(b.X, b.Y)) != 5 {
			t.Fatal("pair needs bare rock")
		}
		b.Mode = "stop"
		a.Turret = heading(a.pos(), b.pos())
		a.Face = a.Turret
		s.refresh()
		x, _ = s.envelope()
		for j, hp := range v.Ticks {
			x = advance(t, m, c, x, 1)
			s = battleState(t, x)
			fire := (v.Delays[0] + 1) / 2
			if j >= fire {
				fire += (v.Delays[1] + 1) / 2
			}
			check("pair", s.index[b.ID].HP == hp && s.index[a.ID].Fire == fire-j, v.Kind, j, hp, s.index[b.ID].HP, fire-j, s.index[a.ID].Fire)
		}
		var got [][3]int
		for _, e := range s.Effects {
			if e.Kind == "explosion" && len(e.Line) == 2 {
				got = append(got, [3]int{e.Tick - 1, e.Line[0] - origin.X, e.Line[1] - origin.Y})
			}
		}
		check("pairedImpacts", slices.Equal(got, v.Impacts), v.Kind, got, v.Impacts)
	}
	for _, v := range cases.Shots {
		a := Unit{Kind: v.Kind, X: 32, Y: 32, HP: v.HP, Volley: v.Second}
		b := Unit{Kind: "siege", X: 32 + v.DX, Y: 32 + v.DY, HP: 300}
		shoot := b.rangeFrom(a.pos()) <= motors[v.Kind].reach*256
		check("inRange", shoot == v.Fired, v.Kind, v.DX, v.DY, v.Fired, shoot)
		if !shoot || !v.Fired {
			continue
		}
		seed := v.Seed
		z := work.launch(&a, &b, &seed)
		origin := [2]int{z.origin.X - 8320, z.origin.Y - 8320}
		end := [2]int{z.goal.X - 8320, z.goal.Y - 8320}
		check("weapon", z.power == v.Damage && z.ammo == v.Munition && z.angle == v.Angle, v.Kind, z, v)
		check("reload", z.delay == v.Delay && seed == v.State, v.Kind, v.HP, v.Delay, z.delay, v.State, seed)
		check("muzzle", origin == v.Origin, v.Kind, v.Angle, origin, v.Origin)
		check("destination", end == v.Impact, v.Kind, z.angle, end, v.Impact)
	}
	samples := []Effect{}
	if len(cases.Duels) > 0 {
		for _, v := range cases.Duels {
			m, c, x := startBattle(t, "atreides", "ordos")
			s := battleState(t, x)
			s.WormWait = 300
			s.Random = v.Seed
			a := s.add(0, v.Kind, 32, 32)
			a.HP = specs[v.Kind].HP / 2
			b := s.add(1, "siege", 32+v.DX, 32+v.DY)
			b.Mode = "stop"
			a.Turret = heading(a.pos(), b.pos())
			a.Face = a.Turret
			s.refresh()
			x, _ = s.envelope()
			x = advance(t, m, c, x, 1)
			first := battleState(t, x)
			if len(first.Shots) != 1 || first.Shots[0].Trajectory == nil {
				t.Fatal("missing projectile", v.Kind)
			}
			missile := *first.Shots[0].Trajectory
			seen, err := m.View(x, 0)
			if err != nil {
				t.Fatal(err)
			}
			launch := seen.(Projection).Effects[0]
			samples = append(samples, launch)
			for i, want := range v.Trace {
				at, done := missile.next()
				if i == len(v.Trace)-1 {
					check("expiry", done, v.Kind, v.DX, v.DY, i, at)
				} else {
					check("trajectory", !done && at == (Point{8320 + want[0], 8320 + want[1]}) && missile.Angle == want[2], v.Kind, v.DX, v.DY, i, at, missile.Angle, want)
					n := 3 * i
					check("streamedPosition", n+3 <= len(launch.Track) && slices.Equal(launch.Track[n:n+3], []int{want[0] + 8320, want[1] + 8320, want[2]}), v.Kind, v.DX, v.DY, i, launch, want)
				}
			}
			for i, want := range v.Steps {
				x = advance(t, m, c, x, 1)
				state := battleState(t, x)
				got := state.index[b.ID].HP
				check("duel", got == want, v.Kind, v.DX, v.DY, i, got, want)
			}
		}
	}
	for name, count := range result {
		t.Log(name, count[0], count[1])
		if count[0] != count[1] {
			t.Errorf("%s disagreed on %d of %d", name, count[1]-count[0], count[1])
		}
	}
	if len(cases.Geometry) != 625 || len(cases.Paths) < 540 || len(cases.Shots) < 300 || len(cases.Damage) < 340 || len(cases.Speed) != 180 || len(cases.RNG) != 8 || len(cases.Targets) != 40 || len(cases.Duels) < 32 || len(cases.Pairs) < 2 || len(cases.Towers) < 144 {
		t.Error("missing reference cases")
	}
	if err = os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(dir+"comparison.json", raw(result), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(dir+"events.json", raw(samples), 0600); err != nil {
		t.Fatal(err)
	}
}
