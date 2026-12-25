package dune2

import (
	"encoding/json"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"os"
	"slices"
	"testing"
	"time"
)

func raw(a any) json.RawMessage {
	b, e := json.Marshal(a)
	if e != nil {
		panic(e)
	}
	return b
}
func startBattle(t *testing.T, houses ...string) (gameapi.Module, gameapi.Context, gameapi.Match) {
	t.Helper()
	m := Module()
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	c := gameapi.Context{Players: len(houses), Now: time.Unix(1000, 0), Automated: make([]bool, len(houses))}
	opts, err := m.Configure(len(houses), raw(map[string]any{"houses": houses, "economy": "fast", "map": "arrakis8"}))
	if err != nil {
		t.Fatal(err)
	}
	x, err := m.Start(c, opts)
	if err != nil {
		t.Fatal(err)
	}
	if err = m.ValidateMatch(x, c.Players); err != nil {
		t.Fatal(err)
	}
	return m, c, x
}
func advance(t *testing.T, m gameapi.Module, c gameapi.Context, x gameapi.Match, n int) gameapi.Match {
	t.Helper()
	for i := 0; i < n && x.Result == nil; i++ {
		c.Now = time.UnixMilli(x.SystemDeadline)
		for _, p := range slices.Clone(x.Actors) {
			if !c.Automated[p] {
				continue
			}
			c.Actor = p
			a, e := m.BotAction(c, x)
			if e != nil {
				t.Fatal(e)
			}
			if a != nil {
				y, e := m.Apply(c, x, a)
				if e != nil {
					t.Fatalf("bot %d %s: %v", p, a, e)
				}
				x = y
			}
		}
		c.Actor = -1
		var err error
		x, err = m.OnTimer(c, x)
		if err != nil {
			t.Fatal(err)
		}
		if err = m.ValidateMatch(x, c.Players); err != nil {
			t.Fatal(err)
		}
	}
	return x
}
func battleState(t *testing.T, x gameapi.Match) State {
	t.Helper()
	var s State
	if err := json.Unmarshal(x.Data, &s); err != nil {
		t.Fatal(err)
	}
	s.rebuild()
	return s
}
func TestPreparationAndFog(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos", "harkonnen")
	o, e := m.Configure(3, nil)
	if e != nil {
		t.Fatal(e)
	}
	p := gameapi.PreparationContext{Capacity: 3, Host: true, Bots: []bool{false, false, true}}
	if _, e = m.Prepare(p, o, raw(map[string]any{"seat": 1, "house": "ordos"})); e == nil {
		t.Fatal("changed another player")
	}
	if _, e = m.Prepare(p, o, raw(map[string]any{"seat": 2, "house": "harkonnen"})); e != nil {
		t.Fatal(e)
	}
	if _, e = m.Configure(2, []byte(`{"houses":["ordos","emperor"]}`)); e == nil {
		t.Fatal("invalid house")
	}
	var enemy int
	for _, u := range battleState(t, x).Units {
		if u.Owner == 1 && u.Kind == "yard" {
			enemy = u.ID
		}
	}
	if enemy == 0 {
		t.Fatal("missing enemy")
	}
	for _, seat := range []int{0, 2, -1} {
		v, e := m.View(x, seat)
		if e != nil {
			t.Fatal(e)
		}
		var public struct{ Units []Unit }
		if e = json.Unmarshal(raw(v), &public); e != nil {
			t.Fatal(e)
		}
		if seat >= 0 {
			for _, u := range public.Units {
				if u.Owner == 1 {
					t.Fatal("hidden enemy leaked")
				}
			}
		}
	}
	for _, a := range []string{fmt.Sprintf(`{"type":"sell","id":%d}`, enemy), `{"type":"surrender","actor":1}`, `{"type":"build","kind":"palace","x":0,"y":0}`, `{"type":"build","kind":"ix","x":6,"y":8}`, `{"type":"order","ids":[999],"x":8,"y":8}`} {
		if _, err := m.Apply(c, x, []byte(a)); err == nil {
			t.Fatalf("accepted %s", a)
		}
	}
	if _, e = m.Reclaim(c, x); e != nil {
		t.Fatal(e)
	}
	c.Actor = 1
	x, e = m.Apply(c, x, []byte(`{"type":"surrender"}`))
	if e != nil || x.Result != nil || slices.Contains(x.Actors, 1) {
		t.Fatal("three seat elimination", e)
	}
	c.Actor = 2
	x, e = m.Apply(c, x, []byte(`{"type":"surrender"}`))
	if e != nil || x.Result == nil || !slices.Equal(x.Result.Winners, []int{0}) || x.SystemDeadline != 0 {
		t.Fatal("finish", e)
	}
}
func TestHouseTechnologyAndEconomy(t *testing.T) {
	for h, house := range []string{"atreides", "harkonnen", "ordos"} {
		t.Run(house, func(t *testing.T) {
			m, c, x := startBattle(t, house, "ordos")
			act := func(a Action) {
				t.Helper()
				z, e := m.Apply(c, x, raw(a))
				if e != nil {
					t.Fatalf("failed %+v %v", a, e)
				}
				x = z
			}
			wait := func(n int) { x = advance(t, m, c, x, n); c.Now = time.UnixMilli(x.SystemDeadline - 1) }
			get := func(k string) int {
				for _, u := range battleState(t, x).Units {
					if u.Owner == 0 && u.Kind == k {
						return u.ID
					}
				}
				return 0
			}
			s0 := battleState(t, x)
			if len(s0.Units) != 2 || get("yard") == 0 || s0.Players[0].Credits != 2000 {
				t.Fatal("expected one yard and 2000 per house")
			}
			if _, err := m.Apply(c, x, raw(Action{ID: get("yard"), Type: "produce", Kind: "refinery"})); err == nil {
				t.Fatal("refinery without power")
			}
			for _, k := range []string{"wind", "refinery", "light", "outpost", "wind", "wind", "high", "starport", "wind", "palace"} {
				for n := 0; n < 500 && battleState(t, x).Players[0].Credits < specs[k].Cost; n += 20 {
					wait(20)
				}
				s := battleState(t, x)
				a, ok := s.site(0, k)
				if !ok {
					t.Fatal("no legal building site", k, s.Players[0])
				}
				a.ID = get("yard")
				act(Action{Type: "produce", ID: a.ID, Kind: k})
				if _, err := m.Apply(c, x, raw(a)); err == nil {
					t.Fatal("placed unfinished building")
				}
				wait((specs[k].Ticks*30000 + 7951) / 7952)
				s = battleState(t, x)
				a, ok = s.site(0, k)
				if !ok {
					t.Fatal("no room", k)
				}
				a.ID = get("yard")
				act(a)
				if _, err := m.Apply(c, x, raw(a)); err == nil {
					t.Fatal("overlap")
				}
				wait(2)
				if get(k) == 0 {
					t.Fatal("building missing", k)
				}
				if k == "wind" {
					for _, station := range battleState(t, x).Units {
						if station.Owner == 0 && station.Kind == "wind" && station.HP < specs["wind"].HP {
							act(Action{Type: "repair", ID: station.ID})
						}
					}
					wait(57)
				}
				if k == "refinery" {
					state := battleState(t, x)
					truck := state.unit(0, "harvester")
					if truck == nil || truck.Mode != "delivery" || truck.Dock != get("refinery") || state.Players[0].Credits != s.Players[0].Credits {
						t.Fatal("refinery did not include one harvester", truck)
					}
					wait(38)
					if battleState(t, x).Players[0].Harvest != 7 {
						t.Fatal("initial cargo not discharged")
					}
					hID := get("harvester")
					stages := []string{}
					initial := battleState(t, x).Players[0].Credits
					for tick := 0; tick < 280; tick++ {
						wait(1)
						s = battleState(t, x)
						truck := s.index[hID]
						if truck == nil {
							t.Fatal("lost harvester", tick)
						}
						if len(stages) == 0 || truck.Mode != stages[len(stages)-1] {
							stages = append(stages, truck.Mode)
						}
						if truck.Mode == "mining" && s.Spice[s.cell(truck.X, truck.Y)] == 0 {
							t.Fatal("mining outside a field")
						}
						if truck.Mode == "unload" {
							ref := s.unit(0, "refinery")
							if truck.Dock != ref.ID || truck.X != ref.X+2 || truck.Y != ref.Y+1 || s.occupied[s.cell(truck.X, truck.Y)] != ref {
								t.Fatal("incorrect bay")
							}
							if s.Players[0].Credits != initial+(100-truck.Cargo)*7 {
								t.Fatal("unload conversion")
							}
							if _, err := m.Apply(c, x, raw(Action{Type: "order", IDs: []int{hID}, Mode: "move", X: 10, Y: 10})); err == nil {
								t.Fatal("pulled out of dock")
							}
							if tick%3 == 0 {
								var restored gameapi.Match
								if json.Unmarshal(raw(x), &restored) != nil || !slices.Equal(advance(t, m, c, restored, 3).Data, advance(t, m, c, x, 3).Data) {
									t.Fatal("dock restore")
								}
							}
						} else if s.Players[0].Credits != initial && s.Players[0].Harvest != 707 {
							t.Fatal("credited while outside")
						}
						if s.Players[0].Harvest == 707 && truck.Mode == "mining" {
							break
						}
					}
					if !slices.Equal(stages, []string{"exit", "harvest", "mining", "return", "enter", "unload", "exit", "harvest", "mining"}) {
						t.Fatal("cycle", stages)
					}
					t.Log("complete cycle", stages)
				}
			}
			kinds := []string{"sonic", "devastator", "deviator"}
			for j, k := range kinds {
				a := Action{Type: "train", ID: get("light"), Kind: k}
				if j == h {
					act(a)
				} else if _, e := m.Apply(c, x, raw(a)); e == nil {
					t.Fatal("rival technology", k)
				}
			}
			wait((specs[kinds[h]].Ticks*60000 + 7951) / 7952)
			id := get(kinds[h])
			if id == 0 {
				t.Fatal("production")
			}
			act(Action{Type: "order", IDs: []int{id}, Mode: "attack", X: 18, Y: 15})
			wait(35)
			act(Action{Type: "power", ID: get("palace"), X: 12, Y: 10})
			if _, err := m.Apply(c, x, raw(Action{Type: "power", ID: get("palace"), X: 12, Y: 10})); err == nil {
				t.Fatal("power cooldown")
			}
			orig := advance(t, m, c, x, 8)
			var restored gameapi.Match
			if json.Unmarshal(raw(x), &restored) != nil {
				t.Fatal("restore")
			}
			if string(advance(t, m, c, restored, 8).Data) != string(orig.Data) {
				t.Fatal("divergent replay")
			}
		})
	}
}
func TestComputerMatches(t *testing.T) {
	var matches [][]string
	for _, left := range houses {
		for _, right := range houses {
			matches = append(matches, []string{left, right})
			for _, third := range houses {
				matches = append(matches, []string{left, right, third})
			}
		}
	}
	for _, lineup := range matches {
		t.Run(fmt.Sprint(lineup), func(t *testing.T) {
			t.Parallel()
			m, c, x := startBattle(t, lineup...)
			for i := range c.Automated {
				c.Automated[i] = true
			}
			x = advance(t, m, c, x, 2500)
			if x.Result == nil || len(x.Result.Winners) != 1 || x.SystemDeadline != 0 {
				t.Log(string(x.Data))
				t.Fatalf("unfinished %v after %d", lineup, battleState(t, x).Tick)
			}
			t.Log(lineup, "ticks", battleState(t, x).Tick, "winner", x.Result.Winners)
		})
	}
}

func TestBattleThroughput(t *testing.T) {
	for _, rooms := range []int{1, 8} {
		m, c, x := startBattle(t, "atreides", "harkonnen", "ordos")
		c.Automated = []bool{true, true, true}
		snapshots := make([]gameapi.Match, rooms)
		cursors := make([]string, rooms)
		for j := range snapshots {
			snapshots[j] = x
		}
		var elapsed, maximum int64
		var first, streamed, largest int
		for frame := 0; frame < 300; frame++ {
			begin := time.Now()
			for r := range snapshots {
				snapshots[r] = advance(t, m, c, snapshots[r], 1)
				packet, err := m.StreamView(snapshots[r], 0, cursors[r])
				if err != nil {
					t.Fatal(err)
				}
				cursors[r] = packet.Cursor
				n := len(raw(packet.Data))
				if frame == 0 {
					first = n
				} else {
					streamed += n
					largest = max(n, largest)
				}
			}
			micro := time.Since(begin).Microseconds()
			elapsed += micro
			maximum = max(maximum, micro)
		}
		t.Logf("rooms=%d averageStepUs=%d maximumStepUs=%d firstBytes=%d averageStreamBytes=%d largestStreamBytes=%d", rooms, elapsed/300, maximum, first, streamed/(299*rooms), largest)
		if elapsed/300 > period*1000 {
			t.Fatal("server clock overloaded")
		}
	}
}

func TestRoomEditionsAndProduction(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen")
	opts, err := m.Configure(3, raw(map[string]string{"economy": "fast", "map": "arrakis8"}))
	if err != nil {
		t.Fatal(err)
	}
	var o Options
	if json.Unmarshal(opts, &o) != nil || o.Edition != "remastered" {
		t.Fatal("new room must start in remastered")
	}
	host := gameapi.PreparationContext{Host: true, Actor: 0, Capacity: 3, Bots: []bool{false, false, true}}
	guest := host
	guest.Actor = 1
	guest.Host = false
	change := json.RawMessage(`{"type":"edition","edition":"classic"}`)
	if _, err = m.Prepare(guest, opts, change); err == nil {
		t.Fatal("guest changed edition")
	}
	if _, err = m.Configure(3, json.RawMessage(`{"edition":"unknown"}`)); err == nil {
		t.Fatal("unsupported edition accepted")
	}
	updated, err := m.Prepare(host, opts, change)
	var r Options
	if err != nil || json.Unmarshal(updated, &r) != nil || !slices.Equal(o.Houses, r.Houses) || r.Edition != "classic" {
		t.Fatal("setup", err)
	}
	classic, err := m.Start(c, updated)
	if err != nil || !slices.Equal(x.Data, classic.Data) {
		t.Fatal("cosmetic toggle changed rules", err)
	}
	s := battleState(t, x)
	id := s.unit(0, "yard").ID
	start := Action{ID: id, Type: "produce", Kind: "wind"}
	started, err := m.Apply(c, x, raw(start))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.Apply(c, started, raw(start)); err == nil {
		t.Fatal("multiple productions")
	}
	before := s.Players[0].Credits
	mid := advance(t, m, c, started, 4)
	v := battleState(t, mid)
	if v.Players[0].Credits >= before || v.Players[0].Credits <= before-300 {
		t.Fatal("spending not progressive")
	}
	cancel := Action{ID: id, Type: "cancel"}
	stopped, err := m.Apply(c, mid, raw(cancel))
	if err != nil || battleState(t, stopped).Players[0].Credits != before {
		t.Fatal("refund")
	}
	if _, err = m.Apply(c, stopped, raw(cancel)); err == nil {
		t.Fatal("double refund")
	}
	restored := gameapi.Match{}
	if json.Unmarshal(raw(mid), &restored) != nil {
		t.Fatal("restore")
	}
	ready := advance(t, m, c, restored, 42)
	v = battleState(t, ready)
	a, ok := v.site(0, "wind")
	a.ID = id
	if !ok || v.unit(0, "yard").Time != 0 || v.count(0, "wind") != 0 {
		t.Fatal("finished before placement")
	}
	if _, err = m.Apply(c, ready, raw(Action{Type: "build", Kind: "wind", ID: id, X: 0, Y: 0})); err == nil {
		t.Fatal("placed on sand")
	}
	placed, err := m.Apply(c, ready, raw(a))
	if err != nil {
		t.Fatal(err)
	}
	v = battleState(t, placed)
	if v.count(0, "wind") != 1 || len(v.unit(0, "yard").Queue) > 0 {
		t.Fatal("lost placement")
	}
	if _, err = m.Apply(c, placed, raw(a)); err == nil {
		t.Fatal("duplicate placement")
	}
}

func TestCampaignOptionsAndMatches(t *testing.T) {
	m := Module()
	index := map[string]bool{}
	for _, key := range []string{"arrakis8", "arrakis17", "arrakis27"} {
		for _, n := range []int{2, 3} {
			host := gameapi.PreparationContext{Capacity: n, Host: true, Bots: make([]bool, n)}
			guest := host
			guest.Host = false
			guest.Actor = 1
			b, e := m.Configure(n, raw(map[string]any{"edition": "classic", "economy": "fast", "houses": []string{"ordos", "atreides", "harkonnen"}}))
			if e != nil {
				t.Fatal(e)
			}
			choose := raw(map[string]any{"type": "map", "map": key})
			if _, e = m.Prepare(guest, b, choose); e == nil {
				t.Fatal("guest selected map")
			}
			if _, e = m.Prepare(host, b, raw(map[string]any{"type": "map", "map": "other"})); e == nil {
				t.Fatal("unknown map")
			}
			b, e = m.Prepare(host, b, choose)
			if e != nil {
				t.Fatal(e)
			}
			o, e := options(n, b)
			if e != nil || o.Edition != "classic" || o.Map != key || o.Houses[0] != "ordos" {
				t.Fatal("options", o, e)
			}
			c := gameapi.Context{Players: n, Now: time.Unix(1000, 0), Automated: make([]bool, n)}
			x, e := m.Start(c, b)
			if e != nil {
				t.Fatal(e)
			}
			s := battleState(t, x)
			if len(s.Units) != n || s.Map != key || len(s.Spice) == 0 || s.cols() != 64 || s.rows() != 64 {
				t.Fatal(key)
			}
			seen := map[Point]bool{}
			for _, u := range s.Units {
				v := specs[u.Kind]
				for y := u.Y; y < u.Y+v.H; y++ {
					for x := u.X; x < u.X+v.W; x++ {
						if u.Kind != "yard" || s.Players[u.Owner].Credits != 2000 || seen[Point{x, y}] || !s.inside(x, y) || !u.mobile() && s.ground[s.cell(x, y)] != 'r' {
							t.Fatal("invalid spawn", key, u.Kind, x, y)
						}
						seen[Point{x, y}] = true
					}
				}
			}
			if _, err := m.Apply(c, x, choose); err == nil {
				t.Fatal("in-match switch")
			}
			v, e := m.View(x, 0)
			if e != nil {
				t.Fatal(e)
			}
			field := v.(Projection)
			if len(field.Terrain) != 4096 || len(field.Sight) != 512 || field.Map != key {
				t.Fatal("dimensions")
			}
			index[field.Terrain] = true
			t.Run(fmt.Sprintf("%s/%d", key, n), func(t *testing.T) {
				t.Parallel()
				for i := range c.Automated {
					c.Automated[i] = true
				}
				x = advance(t, m, c, x, 5200)
				if x.Result == nil || len(x.Result.Winners) != 1 {
					t.Log(string(x.Data))
					t.Fatalf("unfinished %s seats %d at %d", key, n, battleState(t, x).Tick)
				}
				t.Log(key, n, "seats", battleState(t, x).Tick, "ticks", x.Result.Winners)
			})
		}
	}
	if len(index) != 3 {
		t.Fatal("duplicate terrain")
	}
}

func TestNativeWeaponClock(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen")
	s := battleState(t, x)
	s.WormWait = 100
	shooter := s.add(0, "siege", 16, 16)
	shooter.Turret = 1
	target := s.add(1, "tank", 20, 16)
	target.Mode = "stop"
	s.refresh()
	x, _ = s.envelope()
	next := advance(t, m, c, x, 1)
	a := battleState(t, next)
	delayed := advance(t, m, c, next, 2)
	snapshot, e := m.View(delayed, 0)
	if e != nil {
		t.Fatal(e)
	}
	v0 := snapshot.(Projection)
	if len(v0.Effects) == 0 || v0.Effects[0].Kind != "siege" || v0.Effects[0].Tick != 1 || v0.Effects[0].ID == 0 {
		t.Fatal("fire vanished between samples")
	}
	if a.index[target.ID].HP != 200 || len(a.Shots) != 1 || a.index[shooter.ID].Fire < 3 || a.index[shooter.ID].Fire > 4 {
		t.Fatal("launch before impact")
	}
	restored := gameapi.Match{}
	if json.Unmarshal(raw(next), &restored) != nil {
		t.Fatal("restore")
	}
	const elapsedTicks = 12
	after := advance(t, m, c, restored, elapsedTicks)
	if !slices.Equal(after.Data, advance(t, m, c, next, elapsedTicks).Data) {
		t.Fatal("lost in-flight shot")
	}
	v := battleState(t, after)
	if v.index[target.ID].HP != 156 || v.index[shooter.ID].Fire != 37 || len(v.Shots) != 0 {
		t.Fatal("volley or reload", v.index[target.ID], v.index[shooter.ID], v.Shots, v.Effects)
	}
	fired, hit := 0, 0
	ids := map[int]bool{}
	for _, e := range v.Effects {
		if e.Kind == "siege" {
			fired++
		}
		if e.Kind == "explosion" {
			hit++
		}
		if ids[e.ID] {
			t.Fatal("duplicate event")
		}
		ids[e.ID] = true
	}
	if fired != 2 || hit != 2 {
		t.Fatal("missing shots or impacts", fired, hit)
	}
	if specs["tank"].Reload != 40 || specs["launcher"].Reload != 60 {
		t.Fatal("native clock conversion")
	}
}

func TestRefineryTrafficAndDestruction(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	ref := s.add(0, "refinery", h.X, h.Y-2)
	first := s.add(0, "harvester", h.X, h.Y-3)
	second := s.add(0, "harvester", h.X+1, h.Y-3)
	for _, u := range []*Unit{first, second} {
		u.Cargo = 100
		u.Mode = "return"
	}
	s.WormWait = 200
	s.refresh()
	x, _ = s.envelope()
	x = advance(t, m, c, x, 7)
	busy := battleState(t, x)
	if busy.index[first.ID].Dock != ref.ID || busy.index[second.ID].Dock != 0 {
		t.Fatal("shared bay")
	}
	sold, e := m.Apply(c, x, raw(Action{ID: ref.ID, Type: "sell"}))
	if e != nil {
		t.Fatal(e)
	}
	after := battleState(t, advance(t, m, c, sold, 2))
	if u := after.index[first.ID]; u == nil || u.Dock != 0 || u.Cargo == 0 || after.occupied[after.cell(u.X, u.Y)] != u {
		t.Fatal("lost loaded cart on destruction")
	}
	finished := battleState(t, advance(t, m, c, x, 120))
	if finished.Players[0].Harvest < 1400 {
		t.Fatal("second truck starved", finished.Players[0])
	}
}

func TestDenseCombatDelivery(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos", "harkonnen")
	s := battleState(t, x)
	s.WormWait = 5000
	for p := range s.Players {
		for j := 0; j < limit; j++ {
			unit := s.add(p, []string{"tank", "siege", "launcher", "quad"}[j%4], 20+j%12, 24+3*(j/12)+p)
			unit.Mode = "guard"
		}
	}
	s.refresh()
	seed, e := s.envelope()
	if e != nil {
		t.Fatal(e)
	}
	for _, total := range []int{1, 8} {
		frames := make([]gameapi.Match, total)
		cursors := make([][3]string, total)
		for i := range frames {
			frames[i] = seed
		}
		var spans []int
		bytes, count, largest := 0, 0, 0
		for step := 0; step < 72; step++ {
			now := time.Now()
			for i := range frames {
				if step%24 == 0 {
					frames[i] = seed
					cursors[i] = [3]string{}
				}
				frames[i] = advance(t, m, c, frames[i], 1)
				for p := range 3 {
					packet, err := m.StreamView(frames[i], p, cursors[i][p])
					if err != nil {
						t.Fatal(err)
					}
					size := len(raw(packet.Data))
					if step%24 != 0 {
						count++
						bytes += size
						largest = max(largest, size)
					}
					cursors[i][p] = packet.Cursor
				}
			}
			spans = append(spans, int(time.Since(now).Microseconds()))
		}
		slices.Sort(spans)
		p95 := spans[len(spans)*95/100]
		t.Logf("dense rooms=%d mobile=108 viewers=3 p50Us=%d p95Us=%d maxUs=%d avgBytes=%d maxBytes=%d", total, spans[len(spans)/2], p95, spans[len(spans)-1], bytes/count, largest)
		if total == 1 && p95 >= period*1000 {
			t.Fatal("dense game fell behind")
		}
	}
}

func TestStreamReplay(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.WormWait = 500
	s.add(0, "refinery", h.X, h.Y+2)
	s.add(0, "harvester", h.X+3, h.Y+2)
	s.add(0, "siege", 16, 16)
	s.add(1, "tank", 20, 16).Mode = "stop"
	s.refresh()
	x, _ = s.envelope()
	var samples []map[string]any
	var cursor string
	for n := 0; n < 105; n++ {
		if n > 0 {
			x = advance(t, m, c, x, []int{1, 1, 2, 1, 3}[n%5])
		}
		if n == 56 {
			cursor = ""
		}
		update, err := m.StreamView(x, 0, cursor)
		if err != nil {
			t.Fatal(err)
		}
		truth, err := m.View(x, 0)
		if err != nil {
			t.Fatal(err)
		}
		samples = append(samples, map[string]any{"packet": update.Data, "truth": truth})
		cursor = update.Cursor
	}
	if os.Getenv("DUNE2_REPLAY") == "1" {
		dir := "../../../.local/dune2/parity/tmp"
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(dir+"/stream.json", raw(samples), 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestRefineryDispatchAndBlockedExit(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.WormWait = 200
	s.add(0, "wind", h.X-2, h.Y)
	ref := s.add(0, "refinery", h.X, h.Y+2)
	ref.Build = 1
	s.refresh()
	x, _ = s.envelope()
	x = advance(t, m, c, x, 39)
	s = battleState(t, x)
	truck := s.unit(0, "harvester")
	if truck == nil || truck.Mode != "exit" || truck.Dock != ref.ID || truck.Move <= 0 || s.Players[0].Credits != 2007 {
		t.Fatal("cart did not leave bay", truck)
	}
	s = battleState(t, advance(t, m, c, x, 6))
	if u := s.index[truck.ID]; u.Dock != 0 || u.Mode != "harvest" {
		t.Fatal("dispatch stuck", u)
	}
	s = battleState(t, x)
	truck = s.index[truck.ID]
	entry := truck.pos()
	s.occupy(truck, false)
	truck.X, truck.Y = ref.X+2, ref.Y+1
	truck.Origin = entry
	truck.BayTicks = 0
	truck.Mode = "unload"
	truck.Cargo = 5
	var wall *Unit
	for y := ref.Y - 1; y <= ref.Y+2; y++ {
		for x := ref.X - 1; x <= ref.X+3; x++ {
			at := Point{x, y}
			if s.emptyTile(at, nil) {
				block := s.add(0, "wall", x, y)
				if at == entry {
					wall = block
				}
			}
		}
	}
	if wall == nil {
		t.Fatal("exit not adjacent")
	}
	x, _ = s.envelope()
	x = advance(t, m, c, x, 10)
	locked := battleState(t, x)
	if !locked.index[truck.ID].insideBay() || locked.Players[0].Harvest != 42 {
		t.Fatal("teleported or billed twice")
	}
	x, err := m.Apply(c, x, raw(Action{Type: "sell", ID: wall.ID}))
	if err != nil {
		t.Fatal(err)
	}
	s = battleState(t, advance(t, m, c, x, 1))
	if u := s.index[truck.ID]; u.pos() != entry || u.Mode != "exit" || s.Players[0].Harvest != 42 {
		t.Fatal("did not exit after clearing bay", u)
	}
}

func TestHarvestExhaustion(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.add(0, "refinery", h.X, h.Y+2)
	truck := s.add(0, "harvester", h.X+3, h.Y+2)
	s.Spice = map[int]int{s.cell(truck.X, truck.Y): 4}
	s.refresh()
	x, _ = s.envelope()
	after := battleState(t, advance(t, m, c, x, 80))
	if len(after.Spice) > 0 || after.Players[0].Harvest != 28 || after.index[truck.ID].Mode == "mining" || after.index[truck.ID].Cargo != 0 {
		t.Fatal("last partial load", after.index[truck.ID])
	}
}

func TestHiddenAttackerImpact(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	s.WormWait = 200
	s.add(0, "launcher", 15, 16)
	s.add(1, "tank", 23, 16).Mode = "stop"
	s.refresh()
	x, _ = s.envelope()
	x = advance(t, m, c, x, 11)
	data, err := m.View(x, 1)
	if err != nil {
		t.Fatal(err)
	}
	events := data.(Projection).Effects
	if len(events) != 2 {
		t.Fatal("visible impacts", events)
	}
	for i, want := range []Point{{24, 16}, {24, 15}} {
		ev := events[i]
		if ev.Kind != "explosion" || ev.To != want || ev.X != want.X || ev.Y != want.Y || ev.Tick != 8+3*i || len(ev.Track) > 0 || len(ev.Line) != 2 || cellOf(Point{ev.Line[0], ev.Line[1]}) != want {
			t.Fatal("wrong impact or hidden source disclosed", ev)
		}
	}
}

func TestCarryallFlight(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.WormWait = 400
	ref := s.add(0, "refinery", h.X, h.Y+2)
	truck := s.add(0, "harvester", h.X+10, h.Y+3)
	truck.Cargo = 100
	truck.Mode = "return"
	plane := s.add(0, "carryall", truck.X, truck.Y)
	s.add(0, "carryall", truck.X, truck.Y)
	s.refresh()
	x, _ = s.envelope()
	old := truck.pos()
	flying := 0
	for n := 0; n < 60; n++ {
		x = advance(t, m, c, x, 1)
		s = battleState(t, x)
		u := s.index[truck.ID]
		if u == nil || u.Dock != ref.ID && dist(old, u.pos()) > 1 {
			t.Fatal("teleport", n, old, u)
		}
		if u.Mode == "airlift" {
			if u.Dock != plane.ID || s.index[plane.ID].pos() != u.pos() || s.occupied[s.cell(u.X, u.Y)] == u || u.Cargo != 100 || s.Players[0].Harvest != 0 {
				t.Fatal("bad airlift", u)
			}
			flying++
			if flying == 3 {
				for _, lost := range []int{ref.ID, plane.ID} {
					copy := battleState(t, x)
					copy.index[lost].HP = 0
					killed, _ := copy.envelope()
					landed := battleState(t, advance(t, m, c, killed, 3))
					v := landed.index[truck.ID]
					if v == nil || v.Cargo != 100 || v.Dock != 0 || landed.occupied[landed.cell(v.X, v.Y)] != v {
						t.Fatal("stranded", lost, v)
					}
				}
			}
		}
		if s.Players[0].Harvest == 700 {
			break
		}
		old = u.pos()
	}
	if flying < 4 || s.Players[0].Harvest != 700 {
		t.Fatal("missing flight or delivery", flying)
	}
}

func TestIndependentTurretTraverse(t *testing.T) {
	for _, k := range []string{"tank", "siege", "turret", "rocket"} {
		t.Run(k, func(t *testing.T) {
			m, c, x := startBattle(t, "atreides", "ordos")
			s := battleState(t, x)
			s.WormWait = 200
			s.add(0, "wind", 6, 6)
			sh := s.add(0, k, 15, 16)
			target := s.add(1, "quad", 18, 17)
			target.Mode = "stop"
			s.refresh()
			x, _ = s.envelope()
			x = advance(t, m, c, x, 1)
			turning := battleState(t, x)
			if len(turning.Shots) != 0 || turning.index[sh.ID].Turret != 4 {
				t.Fatal("fired before rotation", turning.index[sh.ID])
			}
			restored := gameapi.Match{}
			if json.Unmarshal(raw(x), &restored) != nil {
				t.Fatal("bad checkpoint")
			}
			for i := 0; i < 6; i++ {
				x = advance(t, m, c, x, 1)
				restored = advance(t, m, c, restored, 1)
				if !slices.Equal(x.Data, restored.Data) {
					t.Fatal("lost traverse")
				}
				state := battleState(t, x)
				if len(state.Shots) == 0 {
					continue
				}
				a := state.index[sh.ID]
				if a.Face != 0 || a.Turret != 1 || state.index[target.ID].HP != target.HP {
					t.Fatal("hull moved or shot applied at launch", a)
				}
				return
			}
			t.Fatal("turret never acquired target")
		})
	}
}
