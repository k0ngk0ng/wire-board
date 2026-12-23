package dune2

import (
	"encoding/json"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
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
	opts, err := m.Configure(len(houses), raw(map[string]any{"houses": houses}))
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
			coins := battleState(t, x).Players[0].Credits
			wait(180)
			if battleState(t, x).Players[0].Credits <= coins {
				t.Fatal("no spice delivery")
			}
			for _, k := range []string{"light", "wind", "heavy", "wind", "high", "starport", "wind", "palace"} {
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
				wait(80)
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
			}
			kinds := []string{"sonic", "devastator", "deviator"}
			for j, k := range kinds {
				a := Action{Type: "train", ID: get("heavy"), Kind: k}
				if j == h {
					act(a)
				} else if _, e := m.Apply(c, x, raw(a)); e == nil {
					t.Fatal("rival technology", k)
				}
			}
			wait(80)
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
		m, c, x := startBattle(t, lineup...)
		for i := range c.Automated {
			c.Automated[i] = true
		}
		x = advance(t, m, c, x, 2500)
		if x.Result == nil || len(x.Result.Winners) != 1 || x.SystemDeadline != 0 {
			t.Log(string(x.Data))
			t.Errorf("unfinished %v after %d", lineup, battleState(t, x).Tick)
			continue
		}
		t.Log(lineup, "ticks", battleState(t, x).Tick, "winner", x.Result.Winners)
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
	opts, err := m.Configure(3, nil)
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
	ready := advance(t, m, c, restored, 12)
	v = battleState(t, ready)
	a, ok := v.site(0, "wind")
	a.ID = id
	if !ok || v.unit(0, "yard").Time != 0 || v.count(0, "wind") != 1 {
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
	if v.count(0, "wind") != 2 || len(v.unit(0, "yard").Queue) > 0 {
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
			b, e := m.Configure(n, raw(map[string]any{"edition": "classic", "houses": []string{"ordos", "atreides", "harkonnen"}}))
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
			if s.Map != key || len(s.Spice) == 0 || s.cols() != 64 || s.rows() != 64 {
				t.Fatal(key)
			}
			seen := map[Point]bool{}
			for _, u := range s.Units {
				v := specs[u.Kind]
				for y := u.Y; y < u.Y+v.H; y++ {
					for x := u.X; x < u.X+v.W; x++ {
						if seen[Point{x, y}] || !s.inside(x, y) || !u.mobile() && s.ground[s.cell(x, y)] != 'r' {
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
			for i := range c.Automated {
				c.Automated[i] = true
			}
			x = advance(t, m, c, x, 5200)
			if x.Result == nil || len(x.Result.Winners) != 1 {
				t.Log(string(x.Data))
				t.Errorf("unfinished %s seats %d at %d", key, n, battleState(t, x).Tick)
				continue
			}
			t.Log(key, n, "seats", battleState(t, x).Tick, "ticks", x.Result.Winners)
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
	target := s.add(1, "tank", 20, 16)
	target.Mode = "stop"
	s.refresh()
	x, _ = s.envelope()
	next := advance(t, m, c, x, 1)
	a := battleState(t, next)
	if a.index[target.ID].HP != 200 || len(a.Shots) != 1 || a.index[shooter.ID].Fire < 3 || a.index[shooter.ID].Fire > 4 {
		t.Fatal("launch before impact")
	}
	restored := gameapi.Match{}
	if json.Unmarshal(raw(next), &restored) != nil {
		t.Fatal("restore")
	}
	after := advance(t, m, c, restored, 12)
	if !slices.Equal(after.Data, advance(t, m, c, next, 12).Data) {
		t.Fatal("lost in-flight shot")
	}
	v := battleState(t, after)
	if v.index[target.ID].HP != 110 || v.index[shooter.ID].Fire < 40 || len(v.Shots) != 0 {
		t.Fatal("volley or reload")
	}
	if specs["tank"].Reload != 48 || specs["launcher"].Reload != 72 {
		t.Fatal("native clock conversion")
	}
}
