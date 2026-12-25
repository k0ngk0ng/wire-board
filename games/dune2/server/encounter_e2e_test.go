package dune2

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"os"
	"slices"
	"testing"
)

const observations = "../../../.local/dune2/parity/evidence/encounter/"

func loadEncounter(t *testing.T, name string, dst any) {
	t.Helper()
	if os.Getenv("DUNE2_ENCOUNTER") != "1" {
		t.Skip("cartridge capture disabled")
	}
	b, e := os.ReadFile(observations + name + ".json")
	if e != nil {
		t.Fatal(e)
	}
	if e = json.Unmarshal(b, dst); e != nil {
		t.Fatal(e)
	}
}
func saveEncounter(t *testing.T, name string, data any) {
	t.Helper()
	if err := os.MkdirAll(observations, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(observations+name+".json", raw(data), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestScoreTransitions(t *testing.T) {
	var refs struct {
		Openings  map[string]uint32
		Rotations map[string][]struct {
			Driver, Frames int
			State          uint32
		}
	}
	loadEncounter(t, "tracks", &refs)
	if len(refs.Rotations) != 3 {
		t.Fatal("missing maps")
	}
	observed := map[string][]musicCue{}
	for k, sequence := range refs.Rotations {
		s := initial([]string{"atreides", "ordos"}, 0, k)
		if s.Music.Driver != sequence[0].Driver {
			t.Fatal("starting track", k, s.Music)
		}
		s.Random = refs.Openings[k]
		s.Music = musicCue{}
		s.selectSong()
		for i, row := range sequence {
			if s.Music.Driver != row.Driver || s.Random != row.State || s.MusicFrames != row.Frames*1000 || s.Music.Since != s.Tick {
				t.Fatal(k, i, s.Music, s.MusicFrames, s.Random, row)
			}
			observed[k] = append(observed[k], s.Music)
			before := s.Music
			s.Tick += row.Frames * 1000 / clockPerStep
			s.MusicFrames = row.Frames * 1000 % clockPerStep
			x, _ := s.envelope()
			m := Module()
			packet, err := m.StreamView(x, 0, "")
			if err != nil {
				t.Fatal(err)
			}
			s = battleCopy(t, x)
			s.step()
			if s.Music.Driver == before.Driver {
				t.Fatal("track did not advance", k, i)
			}
			after, _ := s.envelope()
			packet, err = m.StreamView(after, 0, packet.Cursor)
			if err != nil {
				t.Fatal(err)
			}
			var d struct {
				Music musicCue
				Delta bool
			}
			if json.Unmarshal(raw(packet.Data), &d) != nil || !d.Delta || d.Music != s.Music {
				t.Fatal("music delta", k, i)
			}
		}
	}
	saveEncounter(t, "score-platform", observed)
}
func battleCopy(t *testing.T, x gameapi.Match) *State {
	s := battleState(t, x)
	return &s
}

func TestPalaceClock(t *testing.T) {
	var refs struct{ Ticks [][5]int }
	loadEncounter(t, "palace", &refs)
	s := initial([]string{"ordos", "harkonnen"}, 0, "arrakis8")
	p := s.add(0, "palace", 25, 31)
	p.Ready = 3
	p.Lock = 2
	var got [][3]int
	for _, r := range refs.Ticks {
		p.advanceCharge(60000, r[4] != 0)
		got = append(got, [3]int{p.Lock, p.Ready, r[4]})
		if p.Lock != r[2] || p.Ready != r[3] {
			t.Fatal("counter order", r, p)
		}
	}
	if len(got) != 7 {
		t.Fatal("missing timer edges")
	}
	saveEncounter(t, "clock-platform", got)
}

func TestPalacePowers(t *testing.T) {
	var refs struct {
		Groups []struct {
			House                       string
			Lock, Charge, Target, Angle int
			Seed, State                 uint32
			Units                       [][6]int
			Origin, Goal                [2]int
			Flight                      [][3]int
			Blasts                      [][2]int
		}
	}
	loadEncounter(t, "palace", &refs)
	if len(refs.Groups) != 48 {
		t.Fatal("missing activations")
	}
	var out []map[string]any
	for _, r := range refs.Groups {
		m, c, x := startBattle(t, r.House, "ordos")
		s := battleState(t, x)
		s.Random = r.Seed
		s.WormWait = 5000
		s.add(0, "wind", 30, 30)
		p := s.add(0, "palace", 25, 31)
		s.refresh()
		x, _ = s.envelope()
		action := raw(Action{Type: "power", ID: p.ID, X: r.Target % 64, Y: r.Target / 64})
		x, err := m.Apply(c, x, action)
		if err != nil {
			t.Error(r.House, r.Seed, err)
			continue
		}
		state := battleState(t, x)
		station := state.index[p.ID]
		if station.Lock != r.Lock || station.Ready != r.Charge || state.Random != r.State {
			t.Error("power state", r.House, r.Seed, r.Target, station.Lock, station.Ready, state.Random, r.State)
		}
		if _, err = m.Apply(c, x, action); err == nil {
			t.Fatal("repeated activation")
		}
		var units [][4]int
		var expected [][4]int
		for _, v := range r.Units {
			expected = append(expected, [4]int{v[0], v[1], v[2], v[3]})
		}
		for _, v := range state.Units {
			if v.Owner == 0 && v.mobile() {
				units = append(units, [4]int{slices.Index(motorOrder, v.Kind), v.X, v.Y, v.HP})
			}
		}
		if !slices.Equal(units, expected) {
			t.Error("dispatched", r.House, r.Seed, units, expected)
		}
		var blasts [][2]int
		if r.House == "harkonnen" {
			if len(state.Shots) != 1 || state.Shots[0].Trajectory == nil {
				t.Fatal("no guided missile")
			}
			flight := state.Shots[0].Trajectory
			if flight.Goal != (Point{r.Goal[0], r.Goal[1]}) || flight.Position != (Point{r.Origin[0], r.Origin[1]}) || flight.Angle != r.Angle {
				t.Error("missile start", r.Seed, r.Target, flight, r.Goal)
			}
			for i, want := range r.Flight {
				if len(state.Shots) == 0 {
					t.Error("early impact", r.Seed, r.Target, i)
					break
				}
				state.advanceShots()
				got := [3]int{flight.Position.X, flight.Position.Y, flight.Angle}
				if got != want {
					t.Error("flight", r.Seed, r.Target, i, got, want)
					break
				}
			}
			state.advanceShots()
			for _, ev := range state.Effects {
				if ev.Kind == "explosion" {
					blasts = append(blasts, [2]int{ev.Line[0], ev.Line[1]})
				}
			}
			var wanted [][2]int
			for _, b := range r.Blasts {
				if b[0] < 16384 && b[1] < 16384 {
					wanted = append(wanted, b)
				}
			}
			if len(state.Shots) != 0 || !slices.Equal(blasts, wanted) {
				t.Error("detonation", r.Seed, r.Target, len(blasts), len(wanted), blasts, wanted)
			}
		}
		out = append(out, map[string]any{"house": r.House, "seed": r.Seed, "target": r.Target, "lock": station.Lock, "charge": station.Ready, "units": units, "blasts": blasts})
	}
	if !t.Failed() {
		saveEncounter(t, "powers-platform", out)
	}
}

func TestContinuousReload(t *testing.T) {
	var refs struct {
		Volleys []struct {
			Slot, Frames, Counter, Spent, Start, Next int
			Kind                                      string
		}
	}
	loadEncounter(t, "battle", &refs)
	var rows [][7]int
	for _, r := range refs.Volleys {
		if r.Counter-r.Spent < 0 || r.Counter-r.Spent > 1 || r.Start+r.Frames != r.Next {
			t.Fatal("source", r)
		}
		m, c, x := startBattle(t, "atreides", "harkonnen")
		s := battleState(t, x)
		s.WormWait = 500
		sh := s.add(0, r.Kind, 10, 18)
		sh.Turret = 1
		sh.Volley = r.Counter > 6 && motors[sh.Kind].volley
		target := s.add(1, "tank", 11, 18)
		target.Mode = "stop"
		for _, candidate := range []uint32{0xec9cc, 0x11f2ab, 0x123456, 0x543210, 0x800001} {
			probe, rng := *sh, candidate
			if s.launch(&probe, target, &rng).delay == r.Counter {
				s.Random = candidate
				break
			}
		}
		s.refresh()
		x, _ = s.envelope()
		x = advance(t, m, c, x, 1)
		launched := battleState(t, x)
		n := (r.Counter + 1) / 2
		if len(launched.Shots) != 1 || launched.index[sh.ID].Fire != n {
			t.Fatal("wrong initial load", r, launched.index[sh.ID])
		}
		x = advance(t, m, c, x, n-1)
		before := battleState(t, x)
		if before.index[sh.ID].Fire != 1 || slices.ContainsFunc(before.Effects, func(e Effect) bool { return e.Kind == sh.Kind && e.Tick > 1 }) {
			t.Fatal("early launch", r)
		}
		x = advance(t, m, c, x, 1)
		after := battleState(t, x)
		if !slices.ContainsFunc(after.Effects, func(e Effect) bool { return e.Kind == sh.Kind && e.Tick == n+1 }) {
			t.Fatal("late launch", r, after.index[sh.ID])
		}
		rows = append(rows, [7]int{r.Slot, r.Start, r.Next, r.Counter, r.Spent, r.Frames * 160000 / clockPerStep, (after.Tick - 1) * period})
	}
	if len(rows) != 22 {
		t.Fatal("missing full intervals")
	}
	saveEncounter(t, "recharge-platform", rows)
}

func TestPalaceLimits(t *testing.T) {
	s := initial([]string{"ordos", "atreides"}, 0, "arrakis8")
	u := s.add(0, "palace", 25, 31)
	s.add(0, "wind", 30, 30)
	for y := 30; y <= 34; y++ {
		for x := 24; x <= 28; x++ {
			if u.distance(Point{x, y}) == 1 {
				s.add(0, "wall", x, y)
			}
		}
	}
	s.refresh()
	seed := s.Random
	if s.command(0, Action{Type: "power", ID: u.ID, X: 6, Y: 7}) == nil || u.Ready != 0 || s.Random != seed {
		t.Fatal("blocked exit consumed power")
	}
}
