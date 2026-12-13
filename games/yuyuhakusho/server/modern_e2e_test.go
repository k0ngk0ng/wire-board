package yuyuhakusho

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/engine"
	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/renderstate"
	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/sessiontick"
	"github.com/k0ngk0ng/wire-board/games/yuyuhakusho/syncwire"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestModernRoomEdition(t *testing.T) {
	mod := Module()
	classic, err := mod.Configure(2, json.RawMessage(`{"arena":65535,"teamBattle":false,"characters":[255,255]}`))
	if err != nil || string(classic) != `{"arena":65535,"teamBattle":false,"characters":[255,255]}` {
		t.Fatal(string(classic), err)
	}
	explicit, err := mod.Configure(2, json.RawMessage(`{"edition":"classic"}`))
	if err != nil || !bytes.Equal(explicit, classic) {
		t.Fatal(string(explicit), err)
	}
	if _, err = mod.Configure(2, json.RawMessage(`{"edition":"classic","pace":8}`)); err == nil || err.Error() != "经典版无需设置电脑水平" {
		t.Fatal(err)
	}
	for _, bad := range []string{`{"edition":"fake"}`, `{"edition":null}`, `{"pace":8}`, `{"edition":"modern","pace":3}`, `{"edition":"modern","pace":5}`, `{"edition":"modern","pace":17}`, `{"edition":"modern","pace":0}`, `{"edition":"modern","characters":[11,1]}`, `{"characters":[11,12]}`, `{"edition":"modern","edition":"classic"}`} {
		if _, err = mod.Configure(2, json.RawMessage(bad)); err == nil {
			t.Fatal(bad)
		}
	}
	host := gameapi.PreparationContext{Capacity: 2, Host: true, Actor: 0, Bots: []bool{false, true}}
	guest := host
	guest.Actor = 1
	guest.Host = false
	update := func(raw json.RawMessage, action string) json.RawMessage {
		next, err := mod.Prepare(host, raw, json.RawMessage(action))
		if err != nil {
			t.Fatal(action, err)
		}
		return next
	}
	modern := update(classic, `{"type":"edition","edition":"modern"}`)
	if !bytes.Contains(modern, []byte(`"pace":8`)) {
		t.Fatal(string(modern))
	}
	for _, action := range []string{`{"type":"edition","edition":"classic"}`, `{"type":"pace","pace":4}`} {
		if _, err = mod.Prepare(guest, modern, json.RawMessage(action)); err == nil {
			t.Fatal(action)
		}
	}
	for _, bad := range []string{`{"type":"edition","edition":"modern","seat":0}`, `{"type":"pace","pace":6}`, `{"type":"character","character":5,"edition":"modern"}`} {
		if _, err = mod.Prepare(host, modern, json.RawMessage(bad)); err == nil {
			t.Fatal(bad)
		}
	}
	for _, pace := range []int{4, 8, 12, 16} {
		modern = update(modern, fmt.Sprintf(`{"type":"pace","pace":%d}`, pace))
	}
	modern = update(modern, `{"type":"character","character":0}`)
	modern = update(modern, `{"type":"character","character":9,"seat":1}`)
	modern = update(modern, `{"type":"arena","arena":6}`)
	back := update(modern, `{"type":"edition","edition":"classic"}`)
	if string(back) != `{"arena":6,"teamBattle":false,"characters":[0,9]}` {
		t.Fatal(string(back))
	}
}

func TestModernAutomationReclaim(t *testing.T) {
	mod := Module()
	ctx := moduleContextTest(2, 1000, []bool{false, true})
	m, err := mod.Start(ctx, json.RawMessage(`{"edition":"modern","characters":[9,0],"arena":0}`))
	if err != nil {
		t.Fatal(err)
	}
	ctx.Actor = 0
	start := moduleViewTest(t, mod, m, 0)
	m = moduleActionTest(t, mod, ctx, m, map[string]any{"type": "loaded", "epoch": start.Epoch})
	ctx.Automated[0] = true
	for step := 1; step <= 60; step++ {
		m = moduleTickTest(t, mod, ctx, m, 1000+int64(step*150))
	}
	ctx.Now = time.UnixMilli(10000)
	before := moduleCheckpointTest(t, mod, m, 0)
	if !moduleViewTest(t, mod, m, 0).Players[0].Computer || before.World.Match.Controllers[0] != 1 || before.World.Match.Controllers[3] != 2 {
		t.Fatal("control routing")
	}
	twin, err := mod.Restore(ctx, m)
	if err != nil {
		t.Fatal(err)
	}
	a, b := moduleTickTest(t, mod, ctx, m, 10250), moduleTickTest(t, mod, ctx, twin, 10250)
	if !reflect.DeepEqual(moduleCheckpointTest(t, mod, a, 0), moduleCheckpointTest(t, mod, b, 0)) {
		t.Fatal("brain drift on restore")
	}
	m, err = mod.Reclaim(ctx, m)
	if err != nil {
		t.Fatal(err)
	}
	ctx.Automated[0] = false
	m = moduleTickTest(t, mod, ctx, m, 10100)
	c := moduleCheckpointTest(t, mod, m, 0)
	if c.World.Controllers[0].Current != 0 || moduleViewTest(t, mod, m, 0).Players[0].Computer {
		t.Fatal("bot keys survived reclaim")
	}
	m = moduleActionTest(t, mod, moduleHumanAt(ctx, 10100), m, map[string]any{"type": "input", "buttons": int(engine.ButtonRight), "epoch": start.Epoch, "sequence": 1})
	m = moduleTickTest(t, mod, ctx, m, 10140)
	if moduleCheckpointTest(t, mod, m, 0).World.Controllers[0].Current != engine.ButtonRight {
		t.Fatal("manual control lost")
	}
}

func moduleHumanAt(ctx gameapi.Context, at int64) gameapi.Context {
	ctx.Now = time.UnixMilli(at)
	return ctx
}

func TestModernComplete(t *testing.T) {
	for _, test := range []struct {
		name        string
		ids         []int
		team, solo  bool
		arena, pace int
	}{
		{"duel", []int{0, 9}, false, false, 0, 8},
		{"three", []int{1, 2, 4}, false, false, 2, 12},
		{"four", []int{3, 5, 6, 7}, false, false, 10, 4},
		{"team", []int{8, 9, 10, 0}, true, false, 6, 16},
		{"solo", []int{0, 0, 9, 9}, true, true, 14, 8},
	} {
		t.Run(test.name, func(t *testing.T) {
			mod := Module()
			n := len(test.ids)
			ctx := moduleContextTest(n, 1000, []bool{true, true, true, true}[:n])
			raw, _ := json.Marshal(map[string]any{"edition": "modern", "pace": test.pace, "characters": test.ids, "teamBattle": test.team, "oneVsThree": test.solo, "arena": test.arena})
			record := test.name == "duel" && os.Getenv("YUYU_MODERN_TRACE") == "1"
			if record {
				ctx.Automated[0] = false
			}
			m, err := mod.Start(ctx, raw)
			if err != nil {
				t.Fatal(err)
			}
			snap, err := mod.SyncSnapshot(m, 0)
			if err != nil {
				t.Fatal(err)
			}
			initial := snap.(SyncSnapshot)
			if record {
				ctx.Actor = 0
				m = moduleActionTest(t, mod, ctx, m, map[string]any{"type": "loaded", "epoch": initial.View.Epoch})
				ctx.Automated[0] = true
			}
			trace := []View{}
			presses := [4]int{}
			changes := [4]int{}
			var previous [4]engine.Buttons
			var last uint64
			for step := 1; step <= 1600 && m.Result == nil; step++ {
				m = moduleTickTest(t, mod, ctx, m, 1000+int64(step)*250)
				s, err := decode(m)
				if err != nil {
					t.Fatal(err)
				}
				delta := []syncwire.InputFrame{}
				for _, frame := range s.History {
					if frame.Frame > last {
						if frame.Frame != last+1 || frame.Automated != 0 {
							t.Fatal("missing inputs or original CPU", frame)
						}
						for seat := 0; seat < n; seat++ {
							buttons := frame.Held[seat]
							if buttons != previous[seat] {
								changes[seat]++
							}
							if buttons&(engine.ButtonA|engine.ButtonB) != 0 {
								presses[seat]++
							}
							previous[seat] = buttons
						}
						last = frame.Frame
						delta = append(delta, frame)
					}
				}
				if step == 20 || record {
					value, err := projectState(s, 0, delta)
					if err != nil {
						t.Fatal(err)
					}
					view := value.(View)
					for i, p := range view.Players {
						if int(p.CharacterID) != test.ids[i] || !p.Computer || !view.Inputs[i].Automated {
							t.Fatal("projected slot", p)
						}
					}
					trace = append(trace, view)
				}
			}
			if m.Result == nil || !m.Result.Unrated || !m.Result.Draw && len(m.Result.Winners) == 0 {
				t.Fatal("incomplete match", last, m.Result)
			}
			for i := 0; i < n; i++ {
				if presses[i] == 0 || changes[i] < 4 {
					t.Fatal("inactive AI", i, presses, changes)
				}
			}
			t.Logf("frames=%d attackFrames=%v changes=%v winners=%v draw=%v", last, presses, changes, m.Result.Winners, m.Result.Draw)
			if record {
				dir := "../../../.local/yuyuhakusho/modern"
				if err = os.MkdirAll(dir, 0755); err != nil {
					t.Fatal(err)
				}
				classic, err := mod.Start(ctx, json.RawMessage(`{"characters":[0,9],"arena":0}`))
				if err != nil {
					t.Fatal(err)
				}
				original, err := mod.SyncSnapshot(classic, 0)
				if err != nil {
					t.Fatal(err)
				}
				old := []View{}
				for k := 1; k <= 60; k++ {
					classic = moduleTickTest(t, mod, ctx, classic, 1000+int64(k)*250)
					v, err := mod.View(classic, 0)
					if err != nil {
						t.Fatal(err)
					}
					old = append(old, v.(View))
				}
				body, err := json.Marshal(map[string]any{"initial": initial, "views": trace, "classic": original, "original": old})
				if err != nil {
					t.Fatal(err)
				}
				if err = os.WriteFile(dir+"/trace.json", body, 0600); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestModernExhibition(t *testing.T) {
	stages := []uint16{0}
	if os.Getenv("YUYU_MODERN_SERIES") == "1" {
		stages = []uint16{0, 2, 4, 6, 8, 10, 12, 14}
	}
	for _, stage := range stages {
		wins, draws := 0, 0
		for fighter := uint8(0); fighter < 11; fighter++ {
			for side := 0; side < 2; side++ {
				options := Options{Arena: stage, Edition: "modern", Pace: 4, Characters: []uint8{fighter, fighter}}
				config, err := sessionOptions(options, []bool{false, false}, 0x19ac2000+uint32(fighter)+uint32(stage)*107)
				if err != nil {
					t.Fatal(err)
				}
				config.Players[1-side].Computer = true
				world, events, err := engine.NewChuSession(config, resources.rules)
				if err != nil {
					t.Fatal(err)
				}
				visual, err := renderstate.New(resources.graphics)
				if err != nil {
					t.Fatal(err)
				}
				world, visual, err = renderstate.Advance(world, visual, events, resources.graphics)
				if err != nil {
					t.Fatal(err)
				}
				s := State{World: world, Presentation: visual, Options: options, Epoch: "0123456789abcdef01234567", Brains: make([]modernBrain, 2), Loading: &LoadingState{Ready: []bool{true, true}}}
				if err = s.finishLoading(0); err != nil {
					t.Fatal(err)
				}
				for !s.World.MatchComplete && s.Frame < 24000 {
					var held [4]engine.Buttons
					held[side] = s.think(side, config)
					s.World, s.Presentation, _, _, err = sessiontick.Advance(s.World, s.Presentation, config, held, 1<<(1-side), resources.rules, resources.graphics)
					if err != nil {
						t.Fatal(fighter, side, s.Frame, err)
					}
					s.Frame++
				}
				if !s.World.MatchComplete {
					t.Fatal("duel incomplete", fighter, side)
				}
				won := s.World.Match.WinnerCode == int16(config.Players[side].Slot+1)
				if won {
					wins++
				} else if s.World.Match.WinnerCode == engine.MatchDrawCode {
					draws++
				}
				t.Logf("fighter=%d modernSeat=%d frames=%d winner=%d won=%t", fighter, side, s.Frame, s.World.Match.WinnerCode, won)
			}
		}
		t.Logf("arena=%d modern pace=4 vs classic difficulty=6: wins=%d losses=%d draws=%d", stage, wins, 22-wins-draws, draws)
	}
}

func TestModernFourSeatControls(t *testing.T) {
	mod := Module()
	ctx := moduleContextTest(4, 1000, []bool{false, true, true, true})
	m, err := mod.Start(ctx, json.RawMessage(`{"edition":"modern","characters":[3,4,0,9],"arena":0,"teamBattle":true}`))
	if err != nil {
		t.Fatal(err)
	}
	ctx.Actor = 0
	m = moduleActionTest(t, mod, ctx, m, map[string]any{"type": "loaded", "epoch": moduleViewTest(t, mod, m, 0).Epoch})
	initial, err := mod.SyncSnapshot(m, 0)
	if err != nil {
		t.Fatal(err)
	}
	trace := make([]View, 0, 120)
	for step := 1; step <= 120; step++ {
		m = moduleTickTest(t, mod, ctx, m, 1000+int64(step)*200)
		v, err := mod.View(m, 0)
		if err != nil {
			t.Fatal(err)
		}
		view := v.(View)
		for seat, p := range view.Players {
			if p.Computer != (seat != 0) || p.Computer != view.Inputs[seat].Automated {
				t.Fatal("unexpected control", p)
			}
		}
		trace = append(trace, view)
	}
	if os.Getenv("YUYU_MODERN_TRACE") == "1" {
		dir := "../../../.local/yuyuhakusho/modern"
		if err = os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		body, err := json.Marshal(map[string]any{"initial": initial, "views": trace})
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(dir+"/mixed.json", body, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
