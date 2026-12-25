package dune2

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestDefenceDirections(t *testing.T) {
	m, c, x := startBattle(t, "atreides", "harkonnen")
	type frame struct {
		Kind  string     `json:"kind"`
		Face  int        `json:"face"`
		Stage string     `json:"stage"`
		Data  Projection `json:"data"`
	}
	var frames []frame
	facings := []int{0, 4, 1, 5, 2, 6, 3, 7}
	for _, kind := range []string{"turret", "rocket"} {
		for i, facing := range facings {
			s := battleState(t, x)
			s.WormWait, s.OtherWait = 500, 500
			s.add(0, "wind", 26, 25)
			tower := s.add(0, kind, 30, 30)
			tower.Turret = facings[(i+4)%8]
			delta := steps[facing]
			enemy := s.add(1, "tank", 30+delta.X*3, 30+delta.Y*3)
			enemy.Mode = "stop"
			s.Players[0].Home = tower.pos()
			s.refresh()
			before, _ := s.envelope()
			shot := false
			for n := 0; n < 9; n++ {
				v, err := m.View(before, 0)
				if err != nil {
					t.Fatal(err)
				}
				row := v.(Projection)
				current := battleState(t, before)
				got := current.index[tower.ID]
				if got.Fire > 0 {
					if got.Turret != facing {
						t.Fatal("fired across the barrel", kind, facing, got.Turret)
					}
					event := row.Effects[len(row.Effects)-1]
					if event.Kind != kind || len(event.Line) != 4 {
						t.Fatal("missing barrel shot", kind, event)
					}
					shot = true
					frames = append(frames, frame{kind, facing, "firing", row})
					break
				}
				if n == 0 {
					frames = append(frames, frame{kind, facing, "before", row})
				}
				before = advance(t, m, c, before, 1)
			}
			if !shot {
				t.Fatal("tower failed to turn and fire", kind, facing)
			}
		}
	}
	if os.Getenv("DUNE2_DEFENCES") == "1" {
		out := "../../../.local/dune2/final-map-study/defences"
		if err := os.MkdirAll(out, 0755); err != nil {
			t.Fatal(err)
		}
		data, err := json.MarshalIndent(frames, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(out, "directions.json"), data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	t.Log("verified", len(frames), "views for rotation and fire")
}
