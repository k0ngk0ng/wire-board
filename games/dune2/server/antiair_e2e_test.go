package dune2

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestAirTrackingClock(t *testing.T) {
	data, err := os.ReadFile("../tests/air-reference.json")
	if err != nil {
		t.Fatal(err)
	}
	var source struct {
		ROM     string `json:"rom"`
		Samples []struct {
			Air   bool `json:"air"`
			Trace []struct {
				Step     int    `json:"step"`
				Target   [2]int `json:"target"`
				Position [2]int `json:"position"`
				Desired  int    `json:"desired"`
			} `json:"trace"`
		} `json:"samples"`
	}
	if err = json.Unmarshal(data, &source); err != nil {
		t.Fatal(err)
	}
	if source.ROM != "31979d1d9a5d6fe5c9ae95f3cfc1dd6f9f51e9e075268bb8a9f9ca57da847547" || len(source.Samples) != 2 {
		t.Fatal("wrong reference")
	}
	_, _, x := startBattle(t, "atreides", "harkonnen")
	for _, sample := range source.Samples {
		s := battleState(t, x)
		kind := "tank"
		if sample.Air {
			kind = "thopter"
		}
		target := s.add(1, kind, 37, 32)
		var shot Shot
		if err = json.Unmarshal(raw(map[string]any{"target": target.ID, "homing": sample.Air, "owner": 0, "kind": "rocket", "event": 1}), &shot); err != nil {
			t.Fatal(err)
		}
		trace := weaponShot{origin: Point{8320, 8320}, goal: Point{9600, 8320}, ammo: 20, angle: 64, power: 30}.trace()
		shot.Trajectory = &trace
		for _, row := range sample.Trace {
			target.X, target.Y = (row.Target[0]-128)/256, (row.Target[1]-128)/256
			if s.advanceProjectile(&shot) {
				t.Fatal("premature expiry", sample.Air, row.Step)
			}
			if trace.Position != (Point{row.Position[0], row.Position[1]}) || trace.Angle != row.Desired {
				t.Fatal("cartridge tracking mismatch", sample.Air, row.Step, trace.Position, trace.Angle, row.Position, row.Desired)
			}
		}
	}
}

func TestAirTrackingStream(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen", "ordos")
	s := battleState(t, x)
	s.add(0, "wind", 27, 27)
	s.add(0, "rocket", 30, 30)
	plane := s.add(1, "thopter", 34, 30)
	plane.Mode = "stop"
	s.refresh()
	x, _ = s.envelope()
	previous, err := m.StreamView(x, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	x = advance(t, m, c, x, 2)
	result, err := m.StreamView(x, 0, previous.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	var packet struct {
		Projectiles []struct {
			ID    int   `json:"id"`
			Track []int `json:"track"`
		} `json:"projectiles"`
	}
	if err = json.Unmarshal(raw(result.Data), &packet); err != nil {
		t.Fatal(err)
	}
	if len(packet.Projectiles) != 1 || len(packet.Projectiles[0].Track) < 3 {
		t.Fatal("missing actual flight", string(raw(result.Data)))
	}
	hidden, err := m.View(x, 2)
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(raw(hidden), &packet); err != nil {
		t.Fatal(err)
	}
	if len(packet.Projectiles) != 0 {
		t.Fatal("flight leaked through fog")
	}
	frames := []map[string]any{{"packet": previous.Data, "truth": previous.Data}}
	changed := false
	actor := c
	actor.Actor = 1
	x, err = m.Apply(actor, x, raw(Action{Type: "order", IDs: []int{plane.ID}, Mode: "move", X: 34, Y: 26}))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 12; i++ {
		out, err := m.StreamView(x, 0, previous.Cursor)
		if err != nil {
			t.Fatal(err)
		}
		truth, err := m.View(x, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, projectile := range truth.(Projection).Projectiles {
			for n := 2; n < len(projectile.Track); n += 3 {
				changed = changed || projectile.Track[n] != 64
			}
		}
		frames = append(frames, map[string]any{"packet": out.Data, "truth": truth})
		previous = out
		x = advance(t, m, c, x, 1)
	}
	if !changed {
		t.Fatal("missile failed to turn after the plane")
	}
	if os.Getenv("DUNE2_DEFENCES") == "1" {
		out := "../../../.local/dune2/final-map-study/antiair"
		if err := os.MkdirAll(out, 0755); err != nil {
			t.Fatal(err)
		}
		data, err := json.MarshalIndent(frames, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(out, "frames.json"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
