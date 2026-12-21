package twinbow_test

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	game "github.com/k0ngk0ng/wire-board/games/twinbow/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/gametest"
)

type snapshot struct {
	Hands                        [][]int
	Stock, Discard               []int
	Tops                         [2]int
	Colors                       [2]string
	Turn, Direction, Drawn, Move int
}

func inspect(t *testing.T, m gameapi.Match) snapshot {
	t.Helper()
	var s snapshot
	if err := json.Unmarshal(m.Data, &s); err != nil {
		t.Fatal(err)
	}
	all := slices.Concat(s.Hands...)
	all = append(all, s.Stock...)
	all = append(all, s.Discard...)
	all = append(all, s.Tops[:]...)
	slices.Sort(all)
	if len(all) != 102 {
		t.Fatal("missing cards", s)
	}
	for i, id := range all {
		if i+1 != id {
			t.Fatal("duplicate card", id)
		}
	}
	if err := m.Validate(len(s.Hands)); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestTwinbowCompleteMatches(t *testing.T) {
	mod := game.Module()
	for _, n := range []int{1, 7} {
		if _, err := mod.Configure(n, nil); err == nil {
			t.Fatal(n)
		}
	}
	if _, err := mod.Configure(2, json.RawMessage(`{"cards":1}`)); err == nil {
		t.Fatal("unsupported options")
	}
	for n := 2; n <= 6; n++ {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			ctx := gameapi.Context{Players: n, Now: time.Unix(1900000000, 0)}
			for round := 0; round < 12; round++ {
				opts, err := mod.Configure(n, nil)
				if err != nil {
					t.Fatal(err)
				}
				m, err := mod.Start(ctx, opts)
				if err != nil {
					t.Fatal(err)
				}
				s := inspect(t, m)
				for _, cards := range s.Hands {
					if len(cards) != 7 {
						t.Fatal(cards)
					}
				}
				for _, id := range s.Tops {
					if id > 96 || (id-1)%12 >= 9 {
						t.Fatal("starting effect", id)
					}
				}
				for step := 1; step <= 400; step++ {
					if m.Result != nil {
						break
					}
					if !slices.Equal(m.Actors, []int{s.Turn}) || !slices.Equal(m.TimeoutActors, m.Actors) || m.Deadline != ctx.Now.Add(45*time.Second).UnixMilli() {
						t.Fatal("turn or clock")
					}
					ctx.Actor = s.Turn
					move, err := mod.BotAction(ctx, m)
					if err != nil || len(move) == 0 {
						t.Fatal(err)
					}
					if step == 1 {
						var hidden map[string]any
						json.Unmarshal(m.Data, &hidden)
						slices.Reverse(hidden["stock"].([]any))
						other := m
						other.Data, _ = json.Marshal(hidden)
						again, err := mod.BotAction(ctx, other)
						if err != nil || string(again) != string(move) {
							t.Fatal("hidden order changed bot decision")
						}
						ctx.Actor = (s.Turn + 1) % n
						if wrong, _ := mod.BotAction(ctx, m); len(wrong) > 0 {
							t.Fatal("off-turn play")
						}
						ctx.Actor = s.Turn
					}
					ctx.Now = ctx.Now.Add(time.Second)
					next, err := mod.Apply(ctx, m, move)
					if err != nil {
						t.Fatal(err, string(move))
					}
					if _, err := mod.Apply(ctx, next, move); err == nil {
						t.Fatal("stale or postgame action")
					}
					m = next
					s = inspect(t, m)
					if s.Move != step+1 {
						t.Fatal("wrong move number")
					}
				}
				if m.Result == nil || len(m.Result.Winners) != 1 || len(s.Hands[m.Result.Winners[0]]) != 0 {
					t.Fatal("did not finish", s)
				}
				for seat, hand := range s.Hands {
					rank := 1
					for _, opponent := range s.Hands {
						if len(opponent) < len(hand) {
							rank++
						}
					}
					if m.Result.Ranks[seat] != rank {
						t.Fatal("incorrect standings")
					}
				}
			}
		})
	}
}

func deal(hands [][]int, top [2]int, draw ...int) gameapi.Module {
	mod := game.Module()
	start := mod.Start
	mod.Start = func(ctx gameapi.Context, opts json.RawMessage) (gameapi.Match, error) {
		m, err := start(ctx, opts)
		if err != nil {
			return m, err
		}
		var raw map[string]any
		json.Unmarshal(m.Data, &raw)
		used := slices.Concat(hands...)
		used = append(used, top[:]...)
		used = append(used, draw...)
		var discard []int
		for id := 1; id <= 102; id++ {
			if !slices.Contains(used, id) {
				discard = append(discard, id)
			}
		}
		raw["hands"], raw["tops"], raw["colors"] = hands, top, []string{"red", "blue"}
		raw["stock"], raw["discard"], raw["turn"] = draw, discard, 0
		m.Data, _ = json.Marshal(raw)
		m.TimeoutActors = []int{0}
		m.Actors = []int{0}
		return m, nil
	}
	return mod
}

func view(t *testing.T, c *gametest.Client) game.View {
	t.Helper()
	data := gametest.Data(c.Room())
	for _, key := range []string{"hands", "stock", "discard"} {
		if _, leak := data[key]; leak {
			t.Fatal("private cards exposed")
		}
	}
	var v game.View
	raw, _ := json.Marshal(data)
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestTwinbowRoomHTTP(t *testing.T) {
	h := gametest.NewHTTP(t, 3, deal([][]int{{27, 4, 97}, {53, 60}, {79, 80}}, [2]int{3, 29}, 6), "twinbow")
	h.AssertPublished()
	h.AssertUnpublished()
	h.Start(nil)
	a, b := h.People[0], h.People[1]
	first := view(t, a)
	if len(first.Hand) != 3 || len(view(t, b).Hand) != 2 || len(view(t, h.Spectator).Hand) != 0 || !slices.Equal(first.Counts, []int{3, 2, 2}) {
		t.Fatal("projection", first)
	}
	move := map[string]any{"type": "play", "move": 1, "card": 27, "pile": 0}
	b.Action(move, 400)
	h.Spectator.Action(move, 400)
	for _, invalid := range []map[string]any{
		{"type": "draw", "move": 1}, {"type": "pass", "move": 1}, {"type": "play", "move": 1, "card": 4},
		{"type": "play", "move": 1, "card": 4, "pile": 1}, {"type": "play", "move": 1, "card": 97, "pile": 0},
		{"type": "play", "move": 1, "card": 97, "pile": 1, "color": "gray"}, {"type": "play", "move": 1, "card": 4, "pile": 0, "color": "blue"},
		{"type": "play", "move": 1, "card": 4, "pile": 0, "call": true}, {"type": "play", "move": 1, "card": 4, "pile": -1},
		{"type": "play", "move": 1, "card": 4, "pile": 2}, {"type": "play", "move": 1, "card": 53, "pile": 1},
		{"type": "play", "move": 1, "card": 0, "pile": 1}, {"type": "play", "move": 1, "card": 103, "pile": 1},
		{"type": "draw", "move": 1, "seat": 1}, {"type": "end", "move": 1},
	} {
		a.Action(invalid, 400)
	}
	if !reflect.DeepEqual(view(t, a), first) {
		t.Fatal("rejection mutated room")
	}
	req := a.ActionRequest(move)
	for range 2 {
		a.Request("POST", "/api/rooms/"+a.Room()["id"].(string), req, 200)
	}
	bridge := view(t, a)
	if bridge.Turn != 0 || bridge.Move != 2 || bridge.Tops[0].ID != 27 || bridge.Tops[1].ID != 29 || len(bridge.Hand) != 2 {
		t.Fatal("bridge or replay", bridge)
	}
	a.Action(move, 400)
	h.Restart()
	if !reflect.DeepEqual(view(t, a), bridge) {
		t.Fatal("restore lost bonus")
	}
	a.Action(map[string]any{"type": "play", "move": 2, "card": 97, "pile": 1, "color": "gold", "call": true}, 200)
	after := view(t, a)
	if after.Turn != 1 || after.Tops[1].Color != "gold" || len(after.Hand) != 1 {
		t.Fatal(after)
	}
	h.Record("bridge, restart, declared last card and wild")
}

func TestTwinbowDrawHTTP(t *testing.T) {
	h := gametest.NewHTTP(t, 2, deal([][]int{{54, 55}, {19, 21}}, [2]int{3, 29}, 25), "twinbow")
	h.Start(nil)
	a := h.People[0]
	a.Action(map[string]any{"type": "draw", "move": 1}, 200)
	v := view(t, a)
	if v.Drawn != 25 || v.Turn != 0 || view(t, h.People[1]).Drawn != 0 || view(t, h.Spectator).Drawn != 0 {
		t.Fatal(v)
	}
	a.Action(map[string]any{"type": "draw", "move": 2}, 400)
	a.Action(map[string]any{"type": "play", "move": 2, "card": 54, "pile": 0}, 400)
	a.Command("autoplay", map[string]any{"enabled": true}, 200)
	a.Command("autoplay", map[string]any{"enabled": false}, 200)
	if !reflect.DeepEqual(view(t, a), v) {
		t.Fatal("reclaim discarded pending draw")
	}
	a.Action(map[string]any{"type": "pass", "move": 2}, 200)
	if v := view(t, a); v.Turn != 1 || len(v.Hand) != 3 || v.Drawn != 0 {
		t.Fatal(v)
	}
	h.Record("drawn card private, handoff, pass")
}

func TestTwinbowEffectsHTTP(t *testing.T) {
	for _, tc := range []struct {
		name                              string
		card, players, turn, dir, penalty int
	}{
		{"reverse", 10, 3, 2, -1, 0}, {"duel", 10, 2, 0, -1, 0}, {"skip", 11, 3, 2, 1, 0}, {"plus", 12, 3, 2, 1, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			hands := [][]int{{tc.card, 8}, {25, 28}, {50, 51}}
			h := gametest.NewHTTP(t, tc.players, deal(hands[:tc.players], [2]int{3, 29}), "twinbow")
			h.Start(nil)
			a := h.People[0]
			a.Action(map[string]any{"type": "play", "move": 1, "card": tc.card, "pile": 0}, 200)
			v := view(t, a)
			if v.Turn != tc.turn || v.Direction != tc.dir || v.Counts[1] != 2+tc.penalty || len(v.Hand) != 3 {
				t.Fatal("effects or missed call", v)
			}
			h.Record("function and recycled penalties")
		})
	}
}

func TestTwinbowFinishHTTP(t *testing.T) {
	h := gametest.NewHTTP(t, 2, deal([][]int{{12}, {25}}, [2]int{3, 29}), "twinbow")
	h.Start(nil)
	h.People[0].Action(map[string]any{"type": "play", "move": 1, "card": 12, "pile": 0}, 200)
	room := h.People[0].Room()
	if room["status"] != "finished" || !slices.Equal(view(t, h.Spectator).Counts, []int{0, 3}) || !reflect.DeepEqual(room["game"].(map[string]any)["winners"], []any{float64(0)}) {
		t.Fatal("last action", room)
	}
	h.Record("last plus two settled")
}
