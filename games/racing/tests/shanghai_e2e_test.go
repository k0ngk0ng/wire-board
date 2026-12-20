package racing_test

import (
	"bytes"
	"fmt"
	"math"
	"testing"
	"time"

	game "github.com/k0ngk0ng/wire-board/games/racing/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestShanghaiGridAndDriving(t *testing.T) {
	var track game.Track
	for _, candidate := range game.Tracks() {
		if candidate.ID == "shanghai" {
			track = candidate
		}
	}
	if track.Name != "上海国际赛车场" || int(math.Round(track.Length)) != 54510 || len(track.Points) < 1000 {
		t.Fatal("missing Shanghai road")
	}
	for i, p := range track.Points {
		hit := game.ClassicTerrainAt(track, p.X, p.Y, track.Road[i].Height)
		if !hit.Found || hit.Surface != 1 || int(math.Round(math.Abs(hit.Height-track.Road[i].Height)*100)) > 35 {
			t.Fatalf("road contact %d: %+v", i, hit)
		}
	}
	for seats := 2; seats <= 8; seats++ {
		mod, _, m := begin(t, seats, 10, "shanghai")
		v := view(t, mod, m, -1)
		for i, c := range v.Cars {
			x := int(math.Round(c.X - track.Points[0].X))
			z := int(math.Round(2 * (c.Y - track.Points[0].Y)))
			if x != 1800-i*80 || z != (i%2*2-1)*73 || c.Lap != 0 || c.Offroad || c.Rank != i+1 || v.Track.Geometry != track.Geometry {
				t.Fatalf("incorrect starting box %d: %+v", i, c)
			}
		}
	}
	mod, ctx, m := begin(t, 2, 1, "shanghai")
	steps := []game.Car{}
	for frame := 0; frame < 225; frame++ {
		v := view(t, mod, m, 0)
		car := v.Cars[0]
		ctx.Actor = 0
		if frame >= 31 {
			kind := "drive"
			action := map[string]any{"type": kind, "epoch": v.Epoch, "seq": car.Seq + 1, "throttle": 1, "steer": 0}
			if frame == 115 {
				action = map[string]any{"type": "reset", "epoch": v.Epoch}
			}
			if frame > 115 {
				action = map[string]any{"type": "drive", "epoch": v.Epoch, "seq": car.Seq + 1, "brake": true}
			}
			if frame <= 115 || frame > 136 {
				next, err := mod.Apply(ctx, m, raw(action))
				if err != nil {
					t.Fatal(err)
				}
				m = next
			}
		}
		m = tick(t, mod, &ctx, m, nil)
		if frame%10 == 0 {
			steps = append(steps, car)
		}
		if car.Lap != 0 || car.FinishAt != 0 {
			t.Fatal("unearned lap", car)
		}
	}
	final := view(t, mod, m, 0)
	if final.Cars[0].LastReset == 0 || int(math.Round(steps[11].X-steps[0].X)) <= 200 || int(math.Round(final.Cars[0].VX)) >= 0 {
		t.Fatal("drive/reset/reverse did not operate", final.Cars[0])
	}
	classicTrace(t, map[string]any{"passed": true, "scope": "Shanghai grid, terrain, launch, reset, reverse", "cars": steps})
}

func TestShanghaiNaturalRaces(t *testing.T) {
	for _, mode := range []struct {
		seats, laps int
		period      string
		cars        []string
	}{
		{2, 1, "day", []string{"p911", "fm50"}},
		{8, 1, "night", []string{"evo10", "veyron", "spyderrs", "octavia", "mustang", "tesla", "mclk", "mcf1"}},
		{2, 3, "night", []string{"bmw5", "jxkr"}},
	} {
		t.Run(fmt.Sprintf("shanghai-%d-%d-%s", mode.seats, mode.laps, mode.period), func(t *testing.T) {
			t.Parallel()
			mod := game.Module()
			ctx := gameapi.Context{Players: mode.seats, Now: time.Unix(100000, 0)}
			m, err := mod.Start(ctx, raw(game.Options{Track: "shanghai", TimeOfDay: mode.period, Laps: mode.laps, Vehicles: mode.cars}))
			if err != nil {
				t.Fatal(err)
			}
			initial := view(t, mod, m, -1)
			seats := make([]int, mode.seats)
			for seat := range seats {
				seats[seat] = seat
			}
			samples := []any{}
			for step := 0; m.Result == nil && step < 12040; step++ {
				m = tick(t, mod, &ctx, m, seats)
				if step == 300 {
					before := append([]byte{}, m.Data...)
					m, err = mod.Restore(ctx, m)
					if err != nil || !bytes.Equal(before, m.Data) {
						t.Fatal("restore changed the race", err)
					}
				}
				if step%100 == 0 {
					v := view(t, mod, m, -1)
					samples = append(samples, []any{v.ServerAt, v.Cars[0].Lap, v.Cars[0].RouteIndex, v.Cars[0].Progress})
					for _, c := range v.Cars {
						if step < 600 && c.Lap > 0 {
							t.Fatal("early finish", step, c)
						}
					}
				}
			}
			v := view(t, mod, m, -1)
			defer func() {
				classicTrace(t, map[string]any{"passed": !t.Failed(), "scope": "Shanghai live BotAction, restore and natural finish", "initial": initial, "samples": samples, "final": v, "result": m.Result})
			}()
			if m.Result == nil || v.ServerAt >= v.MaxRaceAt || v.Options.TimeOfDay != mode.period || v.Track.Geometry != initial.Track.Geometry {
				t.Fatal("timeout or incorrect race", samples)
			}
			finished := 0
			for _, car := range v.Cars {
				t.Logf("%s %d laps, route %d, finish %d, resets %d", car.Vehicle, car.Lap, car.RouteIndex, car.FinishAt, car.LastReset)
				if car.LastReset != 0 || car.Lap < mode.laps-1 || int(math.Round(car.Progress)) < 30000 {
					t.Error("did not drive normally", car)
				}
				if car.FinishAt != 0 {
					finished++
				}
			}
			if finished == 0 || mode.seats == 2 && finished != 2 {
				t.Fatal("missing finishers", finished)
			}
		})
	}
}
