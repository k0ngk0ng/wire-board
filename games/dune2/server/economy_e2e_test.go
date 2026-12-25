package dune2

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRoomEconomy(t *testing.T) {
	m, c, _ := startBattle(t, "atreides", "ordos")
	opts, err := m.Configure(2, nil)
	var o Options
	if err != nil || json.Unmarshal(opts, &o) != nil || o.Economy != "md" {
		t.Fatal("wrong default cadence", err, o)
	}
	guest := gameapi.PreparationContext{Capacity: 2, Actor: 1, Bots: []bool{false, false}}
	fast := raw(map[string]string{"type": "economy", "economy": "fast"})
	if _, err = m.Prepare(guest, opts, fast); err == nil {
		t.Fatal("guest changed speed")
	}
	guest.Actor = 0
	guest.Host = true
	if _, err = m.Prepare(guest, opts, raw(map[string]string{"type": "economy", "economy": "other"})); err == nil {
		t.Fatal("invalid rate")
	}
	if _, err = m.Prepare(guest, opts, raw(map[string]string{"type": "map", "map": "arrakis27", "economy": "fast"})); err == nil {
		t.Fatal("mixed configuration")
	}
	quick, err := m.Prepare(guest, opts, fast)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []struct {
		options  json.RawMessage
		original bool
	}{{opts, true}, {quick, false}} {
		x, e := m.Start(c, v.options)
		if e != nil || battleState(t, x).OriginalEconomy != v.original {
			t.Fatal("rate not retained", e)
		}
		if _, e = m.Apply(c, x, fast); e == nil {
			t.Fatal("rate changed in game")
		}
	}
}

func TestCartridgeEconomy(t *testing.T) {
	m, c, _ := startBattle(t, "atreides", "harkonnen")
	for _, key := range []string{"arrakis8", "arrakis17", "arrakis27"} {
		t.Run(key, func(t *testing.T) {
			opts, err := m.Configure(2, raw(map[string]string{"map": key, "economy": "md"}))
			if err != nil {
				t.Fatal(err)
			}
			x, err := m.Start(c, opts)
			if err != nil {
				t.Fatal(err)
			}
			s := battleState(t, x)
			s.WormWait, s.OtherWait = 8000, 8000
			home := s.Players[0].Home
			s.add(0, "wind", home.X-2, home.Y)
			factory := s.add(0, "refinery", home.X, home.Y+2)
			factory.HP = 450
			shop := s.add(0, "light", home.X+2, home.Y-2)
			s.refresh()
			x, _ = s.envelope()
			x, err = m.Apply(c, x, raw(Action{Type: "train", ID: shop.ID, Kind: "harvester"}))
			if err != nil {
				t.Fatal(err)
			}
			phases := map[string]int{}
			last, previous, mine, paid, first := 0, 0, 0, 0, 0
			for step := 0; step < 2650; step++ {
				x = advance(t, m, c, x, 1)
				state := battleState(t, x)
				u := state.unit(0, "harvester")
				if u == nil {
					continue
				}
				if _, ok := phases[u.Mode]; !ok {
					phases[u.Mode] = state.Tick
				}
				if u.Cargo > last {
					if u.Mode != "mining" && u.Mode != "harvest" || u.Cargo != last+1 {
						t.Fatal("instant fill", last, u)
					}
					if first == 0 {
						first = state.Tick
					}
					mine++
				}
				earned := state.Players[0].Harvest
				if earned != previous {
					if earned != previous+7 || last-u.Cargo != 1 || u.Mode != "unload" && u.Mode != "exit" {
						t.Fatal("incorrect unloading", earned, previous, u)
					}
					if paid == 0 {
						phases["paid"] = state.Tick
					}
					paid++
				}
				if mine == 28 && last == 27 || paid == 54 && previous == 53*7 {
					var restored gameapi.Match
					if json.Unmarshal(raw(x), &restored) != nil || !slices.Equal(advance(t, m, c, restored, 18).Data, advance(t, m, c, x, 18).Data) {
						t.Fatal("lost work across reconnect")
					}
				}
				if earned == 700 && previous < 700 {
					gap := state.Tick - phases["paid"]
					if mine != 100 || paid != 100 || phases["return"]-first < 500 || phases["paid"]-phases["unload"] < 7 || gap < 541 || gap > 543 {
						t.Fatal("wrong pace", phases, first, mine, paid, gap)
					}
					t.Logf("first=%d return=%d entered=%d paid=%d empty=%d gatherMs=%d unloadingMs=%d credits=%d", first, phases["return"], phases["unload"], phases["paid"], state.Tick, (phases["return"]-first)*period, (state.Tick-phases["unload"])*period, earned)
					return
				}
				last = u.Cargo
				previous = earned
			}
			t.Fatal("no first delivery", phases, mine, paid)
		})
	}
}

func TestSupplyAtEveryBase(t *testing.T) {
	for _, key := range []string{"arrakis8", "arrakis17", "arrakis27", "rift"} {
		t.Run(key, func(t *testing.T) {
			t.Parallel()
			m, c, _ := startBattle(t, "atreides", "harkonnen", "ordos")
			opt, err := m.Configure(3, raw(map[string]string{"map": key, "economy": "fast"}))
			if err != nil {
				t.Fatal(err)
			}
			x, err := m.Start(c, opt)
			if err != nil {
				t.Fatal(err)
			}
			for i := range c.Automated {
				c.Automated[i] = true
			}
			var delivery, first, second [3]int
			for n := 0; n < 500 && x.Result == nil; n++ {
				x = advance(t, m, c, x, 1)
				s := battleState(t, x)
				for i, p := range s.Players {
					if u := s.unit(i, "harvester"); u != nil && delivery[i] == 0 {
						if u.Mode != "delivery" || u.Dock == 0 || s.count(i, "harvester") != 1 || len(s.index[u.Dock].Queue) != 0 {
							t.Fatal("missing included harvester", i, u)
						}
						delivery[i] = s.Tick
					}
					if p.Harvest >= 707 && first[i] == 0 {
						first[i] = s.Tick
					}
					if p.Harvest >= 1407 && second[i] == 0 {
						second[i] = s.Tick
					}
				}
				if !slices.Contains(second[:], 0) {
					t.Log(key, "two full deliveries", first, second, "included harvesters", delivery)
					return
				}
			}
			t.Fatal(key, "blocked refinery", first, second)
		})
	}
}

func TestOriginalComputerMatch(t *testing.T) {
	for _, key := range []string{"arrakis8", "arrakis17", "arrakis27", "rift"} {
		for _, n := range []int{2, 3} {
			t.Run(fmt.Sprintf("%s/%d", key, n), func(t *testing.T) {
				t.Parallel()
				lineup := []string{"atreides", "harkonnen", "ordos"}[:n]
				m, c, _ := startBattle(t, lineup...)
				opts, err := m.Configure(n, raw(map[string]string{"economy": "md", "map": key}))
				if err != nil {
					t.Fatal(err)
				}
				x, err := m.Start(c, opts)
				if err != nil {
					t.Fatal(err)
				}
				for i := range c.Automated {
					c.Automated[i] = true
				}
				x = advance(t, m, c, x, 30000)
				state := battleState(t, x)
				if x.Result == nil || len(x.Result.Winners) != 1 {
					t.Fatal("stalled original match", state.Players)
				}
				t.Log("original match", state.Tick, x.Result.Winners, state.Players)
			})
		}
	}
}

func TestApproachSignals(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen")
	s := battleState(t, x)
	s.OriginalEconomy = true
	h := s.Players[0].Home
	s.add(0, "refinery", h.X, h.Y+2)
	truck := s.add(0, "harvester", h.X+6, h.Y+3)
	truck.Mode = "return"
	truck.Cargo = 50
	s.refresh()
	x, _ = s.envelope()
	x = advance(t, m, c, x, 1)
	v, err := m.View(x, 0)
	if err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, u := range v.(Projection).Units {
		if u.Kind == "refinery" && u.Guiding {
			found = true
		}
	}
	if !found || battleState(t, x).index[truck.ID].Move < 5 {
		t.Fatal("no approach lights or accelerated movement")
	}
	x = advance(t, m, c, x, 65)
	v, err = m.View(x, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range v.(Projection).Units {
		if u.Kind == "refinery" && u.Guiding {
			t.Fatal("stale lights")
		}
	}
	if a := battleState(t, x).index[truck.ID]; a.Mode != "unload" || a.Cargo == 0 {
		t.Fatal("expected partial unloading", a)
	}
}

func TestLongRangeTrooperRocket(t *testing.T) {
	for _, distance := range []int{1, 2, 3} {
		m, c, x := startBattle(t, "atreides", "ordos")
		s := battleState(t, x)
		s.WormWait = 100
		s.add(0, "troopers", 16, 16)
		s.add(1, "quad", 16+distance, 16).Mode = "stop"
		s.refresh()
		x, _ = s.envelope()
		x = advance(t, m, c, x, 1)
		a := battleState(t, x)
		if len(a.Shots) != 1 || len(a.Effects) == 0 || a.Effects[0].Missile != (distance > 2) {
			t.Fatal("projectile type", distance, a.Effects)
		}
	}
}

func TestDestroyedSiteAndRebuilding(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos", "harkonnen")
	s := battleState(t, x)
	h := s.Players[0].Home
	b := s.add(0, "wind", h.X-2, h.Y)
	b.HP = 1
	loc := s.cell(b.X, b.Y)
	s.Base[loc] = 1
	s.Shots = []Shot{{Kind: "tank", Owner: 1, Target: b.ID, From: Point{b.X - 3, b.Y}, To: b.aim(), At: 1}}
	s.refresh()
	x, _ = s.envelope()
	original, err := m.StreamView(x, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	x = advance(t, m, c, x, 1)
	next, err := m.StreamView(x, 0, original.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	patch := next.Data.(map[string]any)
	if patch["ruins"] == nil {
		t.Fatal("missing debris delta")
	}
	var restored gameapi.Match
	if json.Unmarshal(raw(x), &restored) != nil {
		t.Fatal("restore")
	}
	x = advance(t, m, c, restored, 22)
	for _, p := range []int{0, 1, 2} {
		full, e := m.View(x, p)
		if e != nil {
			t.Fatal(e)
		}
		q := full.(Projection)
		if p == 0 && len(q.Ruins) != 4 || p != 0 && len(q.Ruins) != 0 || q.Base[loc] != 0 {
			t.Fatal("rubble visibility", p, q.Ruins)
		}
	}
	saved := battleState(t, x)
	yard := saved.unit(0, "yard")
	x, err = m.Apply(c, x, raw(Action{Type: "produce", Kind: "slab", ID: yard.ID}))
	if err != nil {
		t.Fatal(err)
	}
	x = advance(t, m, c, x, 16)
	x, err = m.Apply(c, x, raw(Action{Type: "build", Kind: "slab", ID: yard.ID, X: b.X, Y: b.Y}))
	if err != nil {
		t.Fatal(err)
	}
	fresh := battleState(t, x)
	if len(fresh.Ruins) > 0 || len(fresh.Base) != 4 {
		t.Fatal("rubble was not cleared", fresh.Ruins)
	}
}
