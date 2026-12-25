package dune2

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestOriginalMapsForNewGames(t *testing.T) {
	m := Module()
	for _, players := range []int{2, 3} {
		for _, input := range []json.RawMessage{nil, raw(map[string]any{}), raw(map[string]string{"map": "rift"})} {
			options, err := m.Configure(players, input)
			if err != nil {
				t.Fatal(err)
			}
			var o Options
			if json.Unmarshal(options, &o) != nil || o.Map != "arrakis8" {
				t.Fatal("retired map remained a new game default", string(options))
			}
			c := gameapi.Context{Players: players, Now: time.Unix(1000, 0), Automated: make([]bool, players)}
			x, err := m.Start(c, options)
			if err != nil {
				t.Fatal(err)
			}
			state := battleState(t, x)
			if state.Map != "arrakis8" || state.cols() != 64 || state.rows() != 64 || len(state.Units) != players {
				t.Fatal("new match did not use the complete MD map")
			}
			p := gameapi.PreparationContext{Capacity: players, Host: true, Bots: make([]bool, players)}
			if _, err := m.Prepare(p, options, raw(map[string]string{"type": "map", "map": "rift"})); err == nil {
				t.Fatal("retired map was selectable")
			}
		}
	}
}

func TestLegacyRiftMapAndExploration(t *testing.T) {
	m := Module()
	for _, n := range []int{2, 3} {
		c := gameapi.Context{Players: n, Now: time.Unix(1000, 0), Automated: make([]bool, n)}
		x, err := initial(houses[:n], c.Now.UnixMilli(), "rift").envelope()
		if err != nil {
			t.Fatal(err)
		}
		s := battleState(t, x)
		if s.Map != "rift" || s.cols() != 128 || s.rows() != 128 || len(s.Units) != n || len(s.Spice) < 150 {
			t.Fatal("large default battlefield", s.Map, s.cols(), s.rows(), len(s.Spice))
		}
		for seat, player := range s.Players {
			for j, other := range s.Players {
				if seat != j && dist(player.Home, other.Home) < 75 {
					t.Fatal("bases too close", player.Home, other.Home)
				}
			}
			v, err := m.View(x, seat)
			if err != nil {
				t.Fatal(err)
			}
			field := v.(Projection)
			if len(field.Known) != 2048 || len(field.Sight) != 2048 || len(field.Terrain) != 16384 || len(field.Units) != 1 {
				t.Fatal("map dimensions or fog", seat)
			}
			if _, ok := s.site(seat, "wind"); !ok {
				t.Fatal("no build space", seat)
			}
			near := false
			for cell := range s.Spice {
				if dist(player.Home, Point{cell % 128, cell / 128}) <= 9 {
					near = true
				}
			}
			if !near {
				t.Fatal("no starting spice", seat)
			}
		}
		u := s.add(0, "quad", 8, 112)
		x, err = s.envelope()
		if err != nil {
			t.Fatal(err)
		}
		x, err = m.Apply(c, x, raw(Action{Type: "order", Mode: "move", IDs: []int{u.ID}, X: 124, Y: 112}))
		if err != nil {
			t.Fatal(err)
		}
		x = advance(t, m, c, x, 1100)
		state := battleState(t, x)
		far := state.cell(124, 112)
		if state.index[u.ID] == nil || state.index[u.ID].pos() != (Point{124, 112}) || state.Known[0][far/8]&(1<<uint(far%8)) == 0 {
			t.Fatal("failed to explore across the old map boundary", state.index[u.ID])
		}
		if _, err := m.Apply(c, x, raw(Action{Type: "order", Mode: "move", IDs: []int{u.ID}, X: 128, Y: 112})); err == nil {
			t.Fatal("accepted outside map")
		}
	}
}

func TestSlabPartialPlacementAndStream(t *testing.T) {
	m := Module()
	c := gameapi.Context{Players: 2, Actor: 0, Now: time.Unix(1000, 0), Automated: make([]bool, 2)}
	x, err := initial(houses[:2], c.Now.UnixMilli(), "rift").envelope()
	if err != nil {
		t.Fatal(err)
	}
	initial := battleState(t, x)
	yard := initial.unit(0, "yard")
	x, err = m.Apply(c, x, raw(Action{Type: "produce", Kind: "slab", ID: yard.ID}))
	if err != nil {
		t.Fatal(err)
	}
	x = advance(t, m, c, x, 16)
	action := Action{Type: "build", Kind: "slab", ID: yard.ID, X: yard.X + 2, Y: yard.Y}
	for mask := 0; mask < 16; mask++ {
		s := battleState(t, x)
		anchor := s.cell(action.X-1, action.Y-1)
		s.Base[anchor] = 1
		s.Base[anchor+1] = 1
		s.Base[anchor+1+s.cols()*3] = 1
		blocked := 0
		for i := 0; i < 4; i++ {
			cell := s.cell(action.X+i%2, action.Y+i/2)
			if mask&(1<<i) == 0 {
				s.Base[cell] = 2
				blocked++
			}
		}
		start, err := s.envelope()
		if err != nil {
			t.Fatal(err)
		}
		before, err := m.StreamView(start, 0, "")
		if err != nil {
			t.Fatal(err)
		}
		next, err := m.Apply(c, start, raw(action))
		if mask == 0 {
			if err == nil || string(start.Data) != string(next.Data) {
				t.Fatal("all blocked consumed slab")
			}
			continue
		}
		if err != nil {
			t.Fatal(mask, err)
		}
		after := battleState(t, next)
		if len(after.Base) != 7 || len(after.Slabs) != 4-blocked || len(after.unit(0, "yard").Queue) != 0 || after.Players[0].Credits != s.Players[0].Credits {
			t.Fatal("placement", mask, after.Base, after.Slabs)
		}
		for i := 0; i < 4; i++ {
			cell := s.cell(action.X+i%2, action.Y+i/2)
			if mask&(1<<i) != 0 {
				if after.Slabs[cell] != i+1 || after.Base[cell] != 1 {
					t.Fatal("lost quadrant", mask, i)
				}
			} else if after.Slabs[cell] != 0 || after.Base[cell] != 2 {
				t.Fatal("overwrote blocked cell", mask, i)
			}
		}
		packet, err := m.StreamView(next, 0, before.Cursor)
		if err != nil {
			t.Fatal(err)
		}
		var fields struct{ Slabs map[int]int }
		if json.Unmarshal(raw(packet.Data), &fields) != nil || len(fields.Slabs) != 4-blocked {
			t.Fatal("stream missing coverage")
		}
		enemy, err := m.View(next, 1)
		if err != nil || len(enemy.(Projection).Slabs) != 0 {
			t.Fatal("fog leak")
		}
	}
	s := battleState(t, x)
	if s.legal(0, "slab", 0, 0, nil) || s.legal(0, "wind", yard.X+1, yard.Y, nil) {
		t.Fatal("invalid site")
	}
	for _, test := range []struct{ x, y, mask int }{{127, 127, 1}, {126, 127, 3}, {127, 126, 5}, {128, 126, 0}, {-1, 0, 0}} {
		for y := 125; y < 128; y++ {
			for x := 125; x < 128; x++ {
				i := s.cell(x, y)
				s.ground[i] = 'r'
				s.visibility[0][i] = true
			}
		}
		s.Base[s.cell(126, 126)] = 1
		s.Base[s.cell(125, 125)] = 1
		if got := s.placement(0, "slab", test.x, test.y, nil); got != test.mask {
			t.Fatal("edge mask", test, got)
		}
	}
}
