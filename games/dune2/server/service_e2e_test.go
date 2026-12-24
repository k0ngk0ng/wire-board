package dune2

import (
	"encoding/json"
	"slices"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRefineryDelivery(t *testing.T) {
	m, c, initial := startBattle(t, "atreides", "ordos")
	s := battleState(t, initial)
	s.WormWait = 500
	home := s.Players[0].Home
	s.add(0, "wind", home.X-2, home.Y)
	ref := s.add(0, "refinery", home.X, home.Y+2)
	ref.Build = 2
	s.refresh()
	start, _ := s.envelope()
	frame := func(x gameapi.Match, n int) State {
		t.Helper()
		return battleState(t, advance(t, m, c, x, n))
	}
	if early := frame(start, 1); early.count(0, "harvester") != 0 {
		t.Fatal("early arrival")
	}
	built := advance(t, m, c, start, 2)
	for _, test := range []struct {
		step, remaining, income int
		mode                    string
	}{
		{0, 23, 0, "delivery"},
		{22, 1, 0, "delivery"},
		{23, 15, 0, "landing"},
		{28, 10, 0, "landing"},
		{29, 9, 7, "landing"},
		{37, 1, 7, "landing"},
		{38, 4, 7, "exit"},
		{42, 0, 7, "harvest"},
	} {
		state := frame(built, test.step)
		u := state.unit(0, "harvester")
		if u == nil || u.Mode != test.mode || u.BayTicks != test.remaining || state.count(0, "harvester") != 1 || state.count(0, "carryall") != 0 || state.Players[0].Credits != 2000+test.income || state.Players[0].Harvest != test.income {
			t.Fatal("delivery", test, u, state.Players[0])
		}
		if test.step < 38 && (u.Dock != ref.ID || state.occupied[state.cell(u.X, u.Y)] != state.index[ref.ID] || !u.sheltered()) {
			t.Fatal("bay overwritten", u)
		}
		if a := state.plan(0); a.Kind == "harvester" {
			t.Fatal("automatic repeat order", a)
		}
	}
	mid := advance(t, m, c, built, 16)
	var restored gameapi.Match
	if json.Unmarshal(raw(mid), &restored) != nil || !slices.Equal(advance(t, m, c, restored, 32).Data, advance(t, m, c, mid, 32).Data) {
		t.Fatal("delivery lost on restore")
	}
	airborne := battleState(t, mid)
	if _, err := m.Apply(c, mid, raw(Action{Type: "order", Mode: "move", IDs: []int{airborne.unit(0, "harvester").ID}, X: 8, Y: 8})); err == nil {
		t.Fatal("controlled airborne cargo")
	}
	sell := func(x gameapi.Match, id int) gameapi.Match {
		t.Helper()
		sold, err := m.Apply(c, x, raw(Action{Type: "sell", ID: id}))
		if err != nil {
			t.Fatal(err)
		}
		return sold
	}
	if after := frame(sell(mid, ref.ID), 50); after.count(0, "harvester") != 0 || after.Players[0].Harvest != 0 {
		t.Fatal("ghost delivery")
	}
	if after := frame(sell(advance(t, m, c, built, 25), ref.ID), 1); after.count(0, "harvester") != 1 || after.unit(0, "harvester").Dock != 0 {
		t.Fatal("lost landed vehicle")
	}
	extra := battleState(t, built)
	shop := extra.add(0, "light", home.X+2, home.Y-2)
	extra.refresh()
	ready, _ := extra.envelope()
	train := Action{Type: "train", ID: shop.ID, Kind: "harvester"}
	more, err := m.Apply(c, ready, raw(train))
	if err != nil {
		t.Fatal(err)
	}
	pending := frame(more, 30)
	if pending.count(0, "harvester") != 1 || pending.Players[0].Credits != 1707 || len(pending.index[shop.ID].Queue) != 1 {
		t.Fatal("queue collision")
	}
	after := frame(more, 94)
	if after.count(0, "harvester") != 2 || after.Players[0].Credits != 1707 || len(after.index[shop.ID].Queue) != 0 {
		t.Fatal("second vehicle missing")
	}
	cancelled, err := m.Apply(c, more, raw(Action{Type: "cancel", ID: shop.ID}))
	if err != nil {
		t.Fatal(err)
	}
	if after := frame(cancelled, 55); after.count(0, "harvester") != 1 || after.Players[0].Credits != 2007 {
		t.Fatal("cancelled included vehicle")
	}
	blocked := battleState(t, built)
	var gate int
	for y := ref.Y - 1; y <= ref.Y+2; y++ {
		for x := ref.X - 1; x <= ref.X+3; x++ {
			if blocked.emptyTile(Point{x, y}, nil) {
				gate = blocked.add(0, "wall", x, y).ID
			}
		}
	}
	closed, _ := blocked.envelope()
	closed = advance(t, m, c, closed, 50)
	if after := battleState(t, closed); after.docked(ref.ID) == nil || after.Players[0].Harvest != 7 {
		t.Fatal("closed bay")
	}
	if after := frame(sell(closed, gate), 8); after.docked(ref.ID) != nil || after.count(0, "harvester") != 1 || after.Players[0].Harvest != 7 {
		t.Fatal("release failed")
	}
}

func TestRefineryCapacity(t *testing.T) {
	m, c, x := startBattle(t, "ordos", "harkonnen")
	s := battleState(t, x)
	h := s.Players[0].Home
	s.add(0, "wind", h.X-2, h.Y)
	for _, offset := range []int{-2, 2} {
		s.add(0, "refinery", h.X, h.Y+offset).Build = 1
	}
	s.refresh()
	pair, _ := s.envelope()
	both := battleState(t, advance(t, m, c, pair, 52))
	if both.count(0, "harvester") != 2 || both.Players[0].Harvest != 14 {
		t.Fatal("simultaneous deliveries", both.Players[0])
	}
	for i := 0; i < limit; i++ {
		s.add(0, "thopter", h.X, h.Y).Mode = "stop"
	}
	full, _ := s.envelope()
	frozen := battleState(t, advance(t, m, c, full, 6))
	if frozen.production(0) != limit || frozen.count(0, "harvester") != 0 {
		t.Fatal("over limit")
	}
	frozen.unit(0, "thopter").HP = 0
	frozen.cleanup()
	vacancy, _ := frozen.envelope()
	after := battleState(t, advance(t, m, c, vacancy, 50))
	if after.count(0, "harvester") != 1 || after.production(0) != limit || after.Players[0].Harvest != 7 {
		t.Fatal("waiting order lost")
	}
}
