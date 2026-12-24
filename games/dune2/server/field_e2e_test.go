package dune2

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestVehicleProduction(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.add(0, "wind", h.X-2, h.Y)
	s.add(0, "wind", h.X+2, h.Y)
	ref := s.add(0, "refinery", h.X, h.Y+2)
	shop := s.add(0, "light", h.X+2, h.Y-2)
	port := s.add(0, "starport", h.X-3, h.Y+2)
	s.add(0, "outpost", h.X-2, h.Y-2)
	s.refresh()
	x, _ = s.envelope()
	if _, err := m.Apply(c, x, raw(Action{Type: "produce", ID: s.unit(0, "yard").ID, Kind: "heavy"})); err == nil {
		t.Error("second vehicle factory accepted")
	}
	for _, factory := range []*Unit{ref, port} {
		if _, err := m.Apply(c, x, raw(Action{Type: "train", ID: factory.ID, Kind: "harvester"})); err == nil {
			t.Error("unexpected harvester order at", factory.Kind)
		}
	}
	for _, tc := range []struct {
		kind  string
		steps int
	}{{"quad", 46}, {"tank", 61}, {"siege", 91}, {"launcher", 68}, {"harvester", 91}} {
		for _, hp := range []int{800, 400} {
			shop.HP = hp
			x, _ = s.envelope()
			queue, err := m.Apply(c, x, raw(Action{Type: "train", ID: shop.ID, Kind: tc.kind}))
			if err != nil {
				t.Error(tc.kind, err)
				continue
			}
			n := tc.steps
			if hp == 400 {
				n = (specs[tc.kind].Ticks*60000 + 7951) / 7952
			}
			mid := advance(t, m, c, queue, n-1)
			before := battleState(t, mid)
			if before.count(0, tc.kind) != 0 || before.index[shop.ID].Time != 1 {
				t.Error("wrong production countdown", tc.kind, hp, n, before.index[shop.ID].Time)
				continue
			}
			after := battleState(t, advance(t, m, c, mid, 1))
			if after.count(0, tc.kind) != 1 || after.Players[0].Credits != 2000-specs[tc.kind].Cost {
				t.Error("production", tc.kind, hp, n)
			}
			t.Log(tc.kind, hp, n*period)
		}
	}
	shop.HP = 400
	shop.Repair = true
	x, _ = s.envelope()
	q, err := m.Apply(c, x, raw(Action{Type: "train", ID: shop.ID, Kind: "tank"}))
	if err != nil {
		t.Fatal(err)
	}
	fixed := battleState(t, advance(t, m, c, q, 110))
	factory := fixed.index[shop.ID]
	if factory.Repair || factory.HP != 800 || factory.Time != 16 || fixed.Players[0].Credits != 1700-3*29 {
		t.Fatal("repair or production overlap", factory, fixed.Players[0])
	}
	state := battleState(t, advance(t, m, c, q, 171))
	if state.count(0, "tank") != 1 {
		t.Fatal("repair did not restore speed")
	}
}

func TestDamageNotification(t *testing.T) {
	m, _, x := startBattle(t, "atreides", "harkonnen", "ordos")
	s := battleState(t, x)
	s.Tick = 25
	target := s.unit(1, "yard")
	s.event("tank", target.pos(), target.pos(), 0, 5)
	check := func(expected int) {
		t.Helper()
		x, _ = s.envelope()
		for seat := 0; seat < 3; seat++ {
			v, err := m.View(x, seat)
			if err != nil {
				t.Fatal(err)
			}
			var info struct{ Players []struct{ AttackAt int } }
			if err = json.Unmarshal(raw(v), &info); err != nil {
				t.Fatal(err)
			}
			for i, pl := range info.Players {
				want := 0
				if seat == 1 && i == 1 {
					want = expected
				}
				if pl.AttackAt != want {
					t.Fatalf("damage to computer, view %d player %d, got %d want %d", seat, i, pl.AttackAt, want)
				}
			}
		}
	}
	check(0)
	s.damage(1, target, 5)
	s.damage(-1, target, 1)
	check(0)
	s.damage(0, target, 12)
	check(25)
	s.Tick++
	s.damage(2, target, 0)
	check(25)
}

func TestDefenceAndRecovery(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.add(0, "wind", h.X-2, h.Y)
	ref := s.add(0, "refinery", h.X, h.Y+2)
	factory := s.add(0, "light", h.X+2, h.Y-2)
	s.refresh()
	s.Tick = 104
	a := s.plan(0)
	if a.Type != "train" || a.ID != factory.ID || a.Kind != "harvester" {
		t.Error("replacement truck", a)
	}
	s.add(0, "harvester", ref.X+3, ref.Y).Mode = "harvest"
	defender := s.add(0, "tank", h.X+2, h.Y)
	s.add(1, "harvester", h.X-3, h.Y)
	enemy := s.add(1, "tank", h.X+4, h.Y)
	enemy.Target = s.unit(0, "yard").ID
	s.refresh()
	a = s.plan(0)
	if a.Type != "order" || a.Mode != "attack" || a.Target != enemy.ID || !slices.Contains(a.IDs, defender.ID) {
		t.Fatal("ignored base attacker", a)
	}
	x, _ = s.envelope()
	if _, e := m.Apply(c, x, raw(a)); e != nil {
		t.Fatal(e)
	}
	enemy.X, enemy.Y = 50, 5
	s.refresh()
	a = s.plan(0)
	if a.Target == enemy.ID {
		t.Fatal("targeted hidden enemy")
	}
}

func TestCampaignSandworms(t *testing.T) {
	m, c, _ := startBattle(t, "harkonnen", "ordos")
	for key, homes := range map[string][]Point{"arrakis8": {{21, 29}, {40, 30}}, "arrakis17": {{34, 22}, {30, 47}}, "arrakis27": {{16, 29}, {41, 32}}} {
		opt, err := m.Configure(2, raw(map[string]string{"map": key}))
		if err != nil {
			t.Fatal(err)
		}
		x, err := m.Start(c, opt)
		if err != nil {
			t.Fatal(err)
		}
		observe := func(p int) []Point {
			v, e := m.View(x, p)
			if e != nil {
				t.Fatal(e)
			}
			var data struct{ Worms []Point }
			if json.Unmarshal(raw(v), &data) != nil {
				t.Fatal("decode")
			}
			return data.Worms
		}
		if actual := observe(-1); !slices.Equal(actual, homes) {
			t.Errorf("%s worm locations %v", key, actual)
			continue
		}
		if len(observe(0)) != 0 {
			t.Fatal("hidden worm visible")
		}
		s := battleState(t, x)
		spawn := homes[0]
		at := spawn
		for _, delta := range steps {
			p := Point{spawn.X + delta.X, spawn.Y + delta.Y}
			if s.ground[s.cell(p.X, p.Y)] != 'r' && s.ground[s.cell(p.X, p.Y)] != 'm' {
				at = p
				break
			}
		}
		truck := s.add(0, "harvester", at.X, at.Y)
		truck.Mode = "stop"
		s.refresh()
		x, _ = s.envelope()
		if len(observe(0)) != 1 {
			t.Fatal("nearby worm missing")
		}
		x = advance(t, m, c, x, 12)
		after := battleState(t, x)
		if after.index[truck.ID] != nil || len(observe(0)) != 0 {
			t.Fatal("strike or cooldown missing")
		}
		var bite int
		for _, e := range after.Effects {
			if e.Kind == "worm" {
				bite++
			}
			if e.Kind == "destroy" && e.To == at {
				t.Fatal("explosion obscured bite")
			}
		}
		if bite != 1 {
			t.Fatal("missing bite", after.Effects)
		}
	}
}
