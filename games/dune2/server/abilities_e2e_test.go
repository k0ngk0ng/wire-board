package dune2

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestVehicleAbilities(t *testing.T) {
	m, c, start := startBattle(t, "harkonnen", "atreides")
	samples := map[string]any{}
	for _, kind := range []string{"mcv", "devastator"} {
		s := battleState(t, start)
		var pos Point
		found := false
		for y := 1; y < s.rows()-3 && !found; y++ {
			for x := 1; x < s.cols()-3; x++ {
				if s.legal(0, "yard", x, y, &Unit{}) {
					pos, found = Point{x, y}, true
					break
				}
			}
		}
		if !found {
			t.Fatal("missing open rock")
		}
		u := s.add(0, kind, pos.X, pos.Y)
		s.Players[0].Home = pos
		friend := s.add(0, "tank", pos.X+1, pos.Y)
		enemy := s.add(1, "tank", pos.X, pos.Y+1)
		far := s.add(1, "tank", pos.X+8, pos.Y+8)
		if kind == "mcv" {
			friend.X += 5
			enemy.Y += 5
			s.rebuild()
		}
		s.refresh()
		x, err := s.envelope()
		if err != nil {
			t.Fatal(err)
		}
		before, err := m.View(x, 0)
		if err != nil {
			t.Fatal(err)
		}
		typeName := "deploy"
		if kind == "devastator" {
			typeName = "detonate"
		}
		a := raw(Action{Type: typeName, ID: u.ID})
		other := c
		other.Actor = 1
		if _, err = m.Apply(other, x, a); err == nil {
			t.Fatal("enemy activated vehicle")
		}
		result, err := m.Apply(c, x, a)
		if err != nil {
			t.Fatal(kind, err)
		}
		next := battleState(t, result)
		if next.index[u.ID] != nil {
			t.Fatal("vehicle survived activation", kind)
		}
		if kind == "mcv" {
			base := next.occupied[next.cell(pos.X, pos.Y)]
			if base == nil || base.Kind != "yard" || base.Owner != 0 || base.HP != specs["yard"].HP {
				t.Fatal("deployment failed", base)
			}
			blocked := battleState(t, x)
			blocked.add(0, "wall", pos.X+1, pos.Y)
			bad, _ := blocked.envelope()
			if _, err = m.Apply(c, bad, a); err == nil {
				t.Fatal("deployed over wall")
			}
			controlled := battleState(t, x)
			controlled.index[u.ID].Until = 50
			bad, _ = controlled.envelope()
			if _, err = m.Apply(c, bad, a); err == nil {
				t.Fatal("temporary vehicle deployed")
			}
		} else {
			if next.index[friend.ID] != nil && next.index[friend.ID].HP >= friend.HP || next.index[enemy.ID] != nil && next.index[enemy.ID].HP >= enemy.HP || next.index[far.ID].HP != far.HP {
				t.Fatal("blast damage", next.index[friend.ID], next.index[enemy.ID], next.index[far.ID])
			}
			if len(next.Effects) < 8 {
				t.Fatal("missing detonation effects")
			}
		}
		if _, err = m.Apply(c, result, a); err == nil {
			t.Fatal("repeated activation", kind)
		}
		after, err := m.View(result, 0)
		if err != nil {
			t.Fatal(err)
		}
		samples[kind] = map[string]any{"before": before, "after": after, "id": u.ID, "action": typeName}
	}
	if os.Getenv("DUNE2_DEFENCES") == "1" {
		out := "../../../.local/dune2/final-map-study/abilities"
		if err := os.MkdirAll(out, 0755); err != nil {
			t.Fatal(err)
		}
		data, err := json.MarshalIndent(samples, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(out, "frames.json"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
