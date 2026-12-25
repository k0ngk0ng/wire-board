package dune2

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func aircraftFrame(t *testing.T, kind string, id int, data any) {
	t.Helper()
	if os.Getenv("DUNE2_DEFENCES") != "1" {
		return
	}
	out := "../../../.local/dune2/final-map-study/aircraft"
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	frame, err := json.MarshalIndent(map[string]any{"before": data, "id": id}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(out, kind+".json"), frame, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestProducedCarryallService(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	home := s.Players[0].Home
	s.WormWait, s.OtherWait = 1000, 1000
	s.add(0, "wind", home.X-3, home.Y)
	s.add(0, "refinery", home.X, home.Y+2)
	factory := s.add(0, "high", home.X-3, home.Y+3)
	truck := s.add(0, "harvester", home.X+14, home.Y+4)
	truck.Cargo, truck.Mode = 100, "stop"
	s.refresh()
	x, _ = s.envelope()
	var err error
	x, err = m.Apply(c, x, raw(Action{Type: "train", ID: factory.ID, Kind: "carryall"}))
	if err != nil {
		t.Fatal(err)
	}
	var plane *Unit
	for n := 0; n < 500; n++ {
		x = advance(t, m, c, x, 1)
		s = battleState(t, x)
		plane = s.unit(0, "carryall")
		if plane != nil {
			break
		}
	}
	if plane == nil {
		t.Fatal("plane was not produced")
	}
	view, err := m.View(x, 0)
	if err != nil {
		t.Fatal(err)
	}
	aircraftFrame(t, "carryall", plane.ID, view)
	x, err = m.Apply(c, x, raw(Action{Type: "order", IDs: []int{truck.ID}, Mode: "return"}))
	if err != nil {
		t.Fatal(err)
	}
	lifted, delivered := false, false
	for n := 0; n < 160; n++ {
		x = advance(t, m, c, x, 1)
		s = battleState(t, x)
		h := s.index[truck.ID]
		if h == nil {
			t.Fatal("truck lost")
		}
		if h.Mode == "airlift" && h.Dock == plane.ID {
			lifted = true
		}
		if s.Players[0].Harvest == 700 {
			delivered = true
			break
		}
	}
	if !lifted || !delivered {
		t.Fatal("produced carryall did not take over", lifted, delivered)
	}
}

func TestProducedThopterAutopilot(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "ordos")
	s := battleState(t, x)
	home := s.Players[0].Home
	s.WormWait, s.OtherWait = 1000, 1000
	s.add(0, "wind", home.X-3, home.Y)
	factory := s.add(0, "high", home.X-3, home.Y+3)
	s.refresh()
	x, _ = s.envelope()
	var err error
	x, err = m.Apply(c, x, raw(Action{Type: "train", ID: factory.ID, Kind: "thopter"}))
	if err != nil {
		t.Fatal(err)
	}
	var plane *Unit
	for n := 0; n < 500; n++ {
		x = advance(t, m, c, x, 1)
		s = battleState(t, x)
		plane = s.unit(0, "thopter")
		if plane != nil {
			break
		}
	}
	if plane == nil {
		t.Fatal("plane was not produced")
	}
	view, err := m.View(x, 0)
	if err != nil {
		t.Fatal(err)
	}
	aircraftFrame(t, "thopter", plane.ID, view)
	if plane.Mode != "hunt" {
		t.Fatal("produced thopter has no autopilot", plane.Mode)
	}
	start := plane.pos()
	x = advance(t, m, c, x, 40)
	s = battleState(t, x)
	if s.index[plane.ID].pos() == start {
		t.Fatal("autopilot never departed")
	}
	x, err = m.Apply(c, x, raw(Action{Type: "order", Mode: "stop", IDs: []int{plane.ID}}))
	if err != nil {
		t.Fatal(err)
	}
	stopped := battleState(t, x).index[plane.ID].pos()
	x = advance(t, m, c, x, 10)
	s = battleState(t, x)
	if s.index[plane.ID].pos() != stopped || s.index[plane.ID].Mode != "stop" {
		t.Fatal("autopilot overrode stop")
	}
	x, err = m.Apply(c, x, raw(Action{Type: "order", Mode: "hunt", IDs: []int{plane.ID}, X: stopped.X, Y: stopped.Y}))
	if err != nil {
		t.Fatal(err)
	}
	x = advance(t, m, c, x, 20)
	s = battleState(t, x)
	if s.index[plane.ID].pos() == stopped || s.index[plane.ID].Mode != "hunt" {
		t.Fatal("autopilot did not resume")
	}
}
