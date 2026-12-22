package twinbow_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	game "github.com/k0ngk0ng/wire-board/games/twinbow/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/gametest"
)

type snapshot struct {
	Hands                                                         [][]int
	Stock, Discard                                                []int
	Top, Turn, Direction, Drawn, Move, Dealer, Round, Uno, Winner int
	Color, Phase                                                  string
	Scores                                                        []int
	Pending                                                       *struct {
		Offender, Target int
		Illegal          bool
		Cards            []int
	}
}

func card(color, rank int) int {
	if rank == 0 {
		return 1 + color*25
	}
	if rank <= 9 {
		return color*25 + rank + 1
	}
	return color*25 + 20 + (rank-10)*2
}
func rank(id int) int {
	if id > 104 {
		return 14
	}
	if id > 100 {
		return 13
	}
	n := (id - 1) % 25
	if n == 0 {
		return 0
	}
	if n <= 18 {
		return (n-1)%9 + 1
	}
	return 10 + (n-19)/2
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
	all = append(all, s.Top)
	slices.Sort(all)
	if len(all) != 108 {
		t.Fatal("missing cards", len(all))
	}
	for i, id := range all {
		if i+1 != id {
			t.Fatal("duplicate", id)
		}
	}
	if err := m.Validate(len(s.Hands)); err != nil {
		t.Fatal(err)
	}
	return s
}
func evidence(t *testing.T, name string, data any) {
	t.Helper()
	dir := filepath.Join("..", "..", "..", ".local", "twinbow", "classic", "verification", "rules")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.MarshalIndent(map[string]any{"test": t.Name(), "passed": !t.Failed(), "data": data}, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, name+".json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
}

func TestUNOOriginalDeckAndOpening(t *testing.T) {
	m := game.Module()
	if m.Name != "UNO" || m.MinPlayers != 2 || m.MaxPlayers != 10 {
		t.Fatal("original registration", m.Name, m.MinPlayers, m.MaxPlayers)
	}
	for _, n := range []int{1, 11} {
		if _, err := m.Configure(n, nil); err == nil {
			t.Fatal(n)
		}
	}
	if _, err := m.Configure(2, json.RawMessage(`{"bridge":true}`)); err == nil {
		t.Fatal("house rule accepted")
	}
	seen := map[int]bool{}
	for attempt := 0; attempt < 500; attempt++ {
		c := gameapi.Context{Players: 4, Now: time.Unix(1900000000, 0)}
		match, err := m.Start(c, nil)
		if err != nil {
			t.Fatal(err)
		}
		s := inspect(t, match)
		if match.Schema != 2 || s.Round != 1 || s.Move != 1 || !slices.Equal(s.Scores, []int{0, 0, 0, 0}) {
			t.Fatal("initial match", s)
		}
		r := rank(s.Top)
		seen[r] = true
		left := (s.Dealer + 1) % 4
		turn, dir, phase := left, 1, "play"
		if r == 10 {
			turn, dir = s.Dealer, -1
		}
		if r == 11 || r == 12 {
			turn = (left + 1) % 4
		}
		if r == 13 {
			phase = "color"
		}
		if r == 14 {
			t.Fatal("opening +4 must be returned")
		}
		for seat, hand := range s.Hands {
			n := 7
			if r == 12 && seat == left {
				n = 9
			}
			if len(hand) != n {
				t.Fatal("wrong opening deal", r, seat, len(hand))
			}
		}
		if s.Phase != phase || s.Turn != turn || s.Direction != dir || s.Drawn != 0 {
			t.Fatal("opening effect", r, s)
		}
		if r == 13 && s.Color != "" {
			t.Fatal("opening wild preselected")
		}
	}
	for r := 0; r <= 13; r++ {
		if !seen[r] {
			t.Fatal("opening never exercised", r)
		}
	}
	evidence(t, "opening", seen)
}

func fixture(hands [][]int, top int, extra map[string]any, stock ...int) gameapi.Module {
	m := game.Module()
	begin := m.Start
	m.Start = func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
		v, err := begin(c, o)
		if err != nil {
			return v, err
		}
		var s map[string]any
		json.Unmarshal(v.Data, &s)
		used := slices.Concat(hands...)
		used = append(used, stock...)
		used = append(used, top)
		discard := []int{}
		for id := 1; id <= 108; id++ {
			if !slices.Contains(used, id) {
				discard = append(discard, id)
			}
		}
		s["hands"], s["top"], s["turn"], s["color"] = hands, top, 0, []string{"red", "yellow", "green", "blue"}[(top-1)/25]
		s["stock"], s["discard"], s["phase"], s["dealer"], s["direction"] = stock, discard, "play", len(hands)-1, 1
		s["uno"], s["winner"], s["pending"], s["drawn"], s["move"] = -1, -1, nil, 0, 1
		for k, value := range extra {
			s[k] = value
		}
		v.Data, _ = json.Marshal(s)
		v.Actors = []int{0}
		v.Attention = []int{0}
		v.TimeoutActors = []int{0}
		return v, nil
	}
	return m
}
func view(t *testing.T, c *gametest.Client) game.View {
	t.Helper()
	data := gametest.Data(c.Room())
	for _, key := range []string{"hands", "stock", "discard", "pending"} {
		if _, ok := data[key]; ok {
			t.Fatal("private state leaked", key)
		}
	}
	var v game.View
	raw, _ := json.Marshal(data)
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}
func action(t *testing.T, h *gametest.HTTP, seat int, kind string, fields map[string]any, status int) game.View {
	t.Helper()
	before := view(t, h.People[seat])
	req := map[string]any{"type": kind, "move": before.Move}
	for key, val := range fields {
		req[key] = val
	}
	h.People[seat].Action(req, status)
	return view(t, h.People[seat])
}

func TestUNOOnePileAndVoluntaryDrawHTTP(t *testing.T) {
	h := gametest.NewHTTP(t, 3, fixture([][]int{{card(0, 7), card(1, 7), 101}, {card(2, 2), card(2, 8)}, {card(3, 3), card(3, 8)}}, card(0, 2), nil, card(0, 6)), "twinbow")
	h.AssertPublished()
	h.Start(nil)
	before := view(t, h.People[0])
	action(t, h, 1, "play", map[string]any{"card": card(1, 7)}, 400)
	h.Spectator.Action(map[string]any{"type": "draw", "move": 1}, 400)
	for _, bad := range []map[string]any{
		{"type": "play", "move": 1, "card": card(0, 7), "pile": 1},
		{"type": "play", "move": 1, "cards": []int{card(0, 7), card(1, 7)}},
		{"type": "play", "move": 1, "card": 101},
		{"type": "play", "move": 1, "card": 0},
		{"type": "play", "move": 1, "card": 109},
		{"type": "play", "move": 1, "card": card(0, 7), "color": "blue"},
		{"type": "play", "move": 1, "card": card(2, 2)},
		{"type": "play", "move": 1, "card": card(0, 7), "call": true},
		{"type": "pass", "move": 1}, {"type": "draw", "move": 0},
	} {
		h.People[0].Action(bad, 400)
	}
	if !reflect.DeepEqual(before, view(t, h.People[0])) {
		t.Fatal("rejection mutated match")
	}
	drawn := action(t, h, 0, "draw", nil, 200)
	if drawn.Drawn != card(0, 6) || drawn.Turn != 0 || len(drawn.Hand) != 4 {
		t.Fatal("must allow voluntary one-card draw", drawn)
	}
	if view(t, h.People[1]).Drawn != 0 || view(t, h.Spectator).Drawn != 0 {
		t.Fatal("private draw leaked")
	}
	action(t, h, 0, "play", map[string]any{"card": card(0, 7)}, 400)
	action(t, h, 0, "draw", nil, 400)
	req := h.People[0].ActionRequest(map[string]any{"type": "play", "move": drawn.Move, "card": drawn.Drawn})
	id := h.People[0].Room()["id"].(string)
	for range 2 {
		h.People[0].Request("POST", "/api/rooms/"+id, req, 200)
	}
	after := view(t, h.People[0])
	if after.Turn != 1 || after.Top.ID != drawn.Drawn || after.Move != 3 {
		t.Fatal("one play and replay", after)
	}
	h.People[0].Action(map[string]any{"type": "play", "move": after.Move, "card": card(0, 7)}, 400)
	h.Record("one pile, voluntary draw, one new card, no extra turn")
	h.Restart()
	if !reflect.DeepEqual(after, view(t, h.People[0])) {
		t.Fatal("restore changed state")
	}
}
func TestUNODrawThenPassHTTP(t *testing.T) {
	for _, newCard := range []int{card(0, 6), card(3, 8)} {
		h := gametest.NewHTTP(t, 2, fixture([][]int{{card(1, 2), card(2, 3)}, {card(0, 8), card(0, 9)}}, card(0, 4), nil, newCard), "twinbow")
		h.Start(nil)
		v := action(t, h, 0, "draw", nil, 200)
		if newCard == card(3, 8) {
			if v.Turn != 1 || v.Drawn != 0 {
				t.Fatal("unplayable draw did not pass")
			}
		} else {
			if v.Turn != 0 || v.Drawn != newCard {
				t.Fatal(v)
			}
			deadline := h.People[0].Room()["turnDeadline"]
			h.People[0].Command("autoplay", map[string]any{"enabled": true}, 200)
			h.People[0].Command("autoplay", map[string]any{"enabled": false}, 200)
			if !reflect.DeepEqual(v, view(t, h.People[0])) || deadline != h.People[0].Room()["turnDeadline"] {
				t.Fatal("takeover changed pending draw")
			}
			v = action(t, h, 0, "pass", nil, 200)
			if v.Turn != 1 || v.Drawn != 0 || len(v.Hand) != 3 {
				t.Fatal("pass rejected")
			}
		}
		h.Record("one draw and pass")
	}
}

func TestUNOFunctionsAndNoBridgeHTTP(t *testing.T) {
	for _, tc := range []struct {
		name                            string
		players, first, turn, dir, draw int
	}{
		{"same-number", 3, card(1, 2), 1, 1, 0},
		{"reverse", 3, card(0, 10), 2, -1, 0},
		{"reverse-duel", 2, card(0, 10), 0, -1, 0},
		{"skip", 3, card(0, 11), 2, 1, 0},
		{"skip-duel", 2, card(0, 11), 0, 1, 0},
		{"draw-two", 3, card(0, 12), 2, 1, 2},
		{"draw-two-duel", 2, card(0, 12), 0, 1, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			hands := [][]int{{tc.first, card(0, 8), card(3, 9)}, {card(2, 8), card(2, 9)}, {card(3, 4), card(3, 5)}}
			h := gametest.NewHTTP(t, tc.players, fixture(hands[:tc.players], card(0, 2), nil), "twinbow")
			h.Start(nil)
			v := action(t, h, 0, "play", map[string]any{"card": tc.first}, 200)
			if v.Turn != tc.turn || v.Direction != tc.dir || v.Counts[1] != 2+tc.draw || v.Counts[0] != 2 {
				t.Fatal("function", v)
			}
			h.Record(tc.name)
		})
	}
}

func TestUNOCallsAndCatchWindowHTTP(t *testing.T) {
	for _, mode := range []string{"caught", "self", "called", "late", "twice"} {
		t.Run(mode, func(t *testing.T) {
			h := gametest.NewHTTP(t, 3, fixture([][]int{{card(0, 7), card(0, 8)}, {card(1, 7), card(1, 8)}, {card(2, 7), card(2, 8)}}, card(0, 2), nil, card(0, 6), card(0, 5), card(3, 3)), "twinbow")
			h.Start(nil)
			action(t, h, 1, "catch", nil, 400)
			v := action(t, h, 0, "play", map[string]any{"card": card(0, 7), "call": mode == "called"}, 200)
			if v.Counts[0] != 1 {
				t.Fatal("missed UNO must not auto-penalize")
			}
			deadline := h.People[0].Room()["turnDeadline"]
			if mode == "self" {
				action(t, h, 0, "uno", nil, 200)
			}
			if mode == "late" {
				action(t, h, 1, "draw", nil, 200)
			}
			status := 200
			if mode == "called" || mode == "self" || mode == "late" {
				status = 400
			}
			v = action(t, h, 2, "catch", nil, status)
			if status == 200 {
				if v.Counts[0] != 3 || v.Turn != 1 {
					t.Fatal("missed UNO catch", v)
				}
				action(t, h, 1, "catch", nil, 400)
				if h.People[0].Room()["turnDeadline"] != deadline {
					t.Fatal("catch changed player's clock")
				}
			}
			h.Record(mode)
		})
	}
}

func TestUNOWildDrawFourChallengeHTTP(t *testing.T) {
	for _, tc := range []struct {
		name             string
		other            int
		challenge        bool
		turn             int
		offender, target int
	}{
		{"guilty", card(0, 8), true, 1, 6, 2},
		{"innocent-same-number", card(2, 2), true, 2, 2, 8},
		{"accepted", card(0, 8), false, 2, 2, 6},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := gametest.NewHTTP(t, 3, fixture([][]int{{105, tc.other, card(3, 7)}, {card(2, 8), card(2, 9)}, {card(3, 4), card(3, 5)}}, card(0, 2), nil), "twinbow")
			h.Start(nil)
			v := action(t, h, 0, "play", map[string]any{"card": 105, "color": "yellow"}, 200)
			if v.Phase != "draw4" || v.Turn != 1 || v.Top.Rank != 14 {
				t.Fatal("no challenge", v)
			}
			h.Restart()
			if !reflect.DeepEqual(v, view(t, h.People[0])) {
				t.Fatal("pending challenge not restored")
			}
			for _, c := range []*gametest.Client{h.People[0], h.People[1], h.People[2], h.Spectator} {
				if view(t, c).Proof != nil {
					t.Fatal("pre-challenge hand leaked")
				}
			}
			action(t, h, 1, "play", map[string]any{"card": card(2, 8)}, 400)
			action(t, h, 1, "draw", nil, 400)
			kind := "accept"
			if tc.challenge {
				kind = "challenge"
			}
			v = action(t, h, 1, kind, nil, 200)
			if v.Turn != tc.turn || v.Counts[0] != tc.offender || v.Counts[1] != tc.target || v.Phase != "play" || v.Top.Color != "yellow" {
				t.Fatal("draw4 resolved incorrectly", v)
			}
			for seat, c := range []*gametest.Client{h.People[0], h.People[1], h.People[2], h.Spectator} {
				proof := view(t, c).Proof
				if tc.challenge && seat == 1 {
					if proof == nil || len(proof.Cards) != 2 || proof.Illegal != (tc.name == "guilty") {
						t.Fatal("challenger missing evidence", proof)
					}
				} else if proof != nil {
					t.Fatal("private evidence exposed")
				}
			}
			action(t, h, 1, kind, nil, 400)
			h.Record(tc.name)
		})
	}
}

func TestUNOEndRoundAndFiveHundredHTTP(t *testing.T) {
	for _, tc := range []struct {
		name   string
		last   int
		scores []int
		ending string
	}{
		{"number-499", card(0, 2), []int{488, 0, 0}, "round"},
		{"number-500", card(0, 2), []int{489, 0, 0}, "finished"},
		{"plus-two", card(0, 12), []int{0, 0, 0}, "round"},
		{"plus-four", 105, []int{0, 0, 0}, "round"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := gametest.NewHTTP(t, 3, fixture([][]int{{tc.last}, {card(1, 3)}, {card(2, 8)}}, card(0, 5), map[string]any{"scores": tc.scores}, card(3, 1), card(3, 2), card(3, 3), card(3, 4)), "twinbow")
			h.Start(nil)
			fields := map[string]any{"card": tc.last}
			if tc.last == 105 {
				fields["color"] = "blue"
			}
			action(t, h, 0, "play", fields, 200)
			if tc.last == 105 {
				if view(t, h.People[0]).Phase != "draw4" {
					t.Fatal("last +4 skipped challenge")
				}
				action(t, h, 1, "accept", nil, 200)
			}
			v := view(t, h.People[0])
			if v.Phase != tc.ending || v.RoundResult == nil || v.RoundResult.Winner != 0 {
				t.Fatal("round result", v)
			}
			points := 11
			if tc.last == card(0, 12) {
				points += 7
			}
			if tc.last == 105 {
				points += 10
			}
			if v.Scores[0] != tc.scores[0]+points || v.RoundResult.Points != points {
				t.Fatal("score before penalties", v)
			}
			if tc.ending == "finished" {
				if h.People[0].Room()["status"] != "finished" {
					t.Fatal("500 not finished")
				}
				action(t, h, 0, "next", nil, 400)
			} else {
				before := v
				action(t, h, before.Dealer, "next", nil, 200)
				v = view(t, h.People[0])
				if v.Round != 2 || !slices.Equal(v.Scores, before.Scores) || v.Dealer != 0 {
					t.Fatal("next round lost scores")
				}
				for _, count := range v.Counts {
					if count != 7 && count != 9 {
						t.Fatal("deal", v)
					}
				}
			}
			h.Record(tc.name)
		})
	}
}

func TestUNOOriginalFullMatches(t *testing.T) {
	m := game.Module()
	totals := map[int]int{}
	for players := 2; players <= 10; players++ {
		t.Run(fmt.Sprint(players), func(t *testing.T) {
			for run := 0; run < 4; run++ {
				c := gameapi.Context{Players: players, Now: time.Unix(1900000000, 0)}
				v, err := m.Start(c, nil)
				if err != nil {
					t.Fatal(err)
				}
				beforeRound := 1
				for step := 0; step < 16000 && v.Result == nil; step++ {
					s := inspect(t, v)
					if s.Round < beforeRound {
						t.Fatal("round regressed")
					}
					beforeRound = s.Round
					c.Actor = v.TimeoutActors[0]
					c.Now = c.Now.Add(time.Second)
					raw, err := m.BotAction(c, v)
					if err != nil || len(raw) == 0 {
						t.Fatal("bot unable to continue", err, s)
					}
					prev := s
					v, err = m.Apply(c, v, raw)
					if err != nil {
						t.Fatal("bot invalid", err, string(raw))
					}
					after := inspect(t, v)
					if prev.Round == after.Round && prev.Phase == "play" && prev.Drawn == 0 {
						var request map[string]any
						json.Unmarshal(raw, &request)
						if request["type"] == "play" && rank(prev.Top) <= 9 && rank(int(request["card"].(float64))) <= 9 && v.Result == nil && after.Phase == "play" {
							if after.Turn == (prev.Turn) {
								t.Fatal("number card caused another turn")
							}
						}
					}
					if _, err = m.Apply(c, v, raw); err == nil {
						t.Fatal("replay accepted")
					}
					totals[players]++
				}
				s := inspect(t, v)
				if v.Result == nil || len(v.Result.Winners) != 1 || s.Scores[v.Result.Winners[0]] < 500 {
					t.Fatal("full original match did not finish", s)
				}
				for seat, score := range s.Scores {
					want := 1
					for _, other := range s.Scores {
						if other > score {
							want++
						}
					}
					if v.Result.Ranks[seat] != want {
						t.Fatal("ranks not score-based")
					}
				}
			}
		})
	}
	evidence(t, "full-matches", totals)
}

func TestUNOLegacyRoomRemainsReadable(t *testing.T) {
	m := game.Module()
	raw := map[string]any{"hands": [][]int{{1, 2}, {3, 4}}, "stock": []int{}, "discard": []int{}, "tops": []int{5, 6}, "colors": []string{"red", "red"}, "turn": 0, "direction": 1, "move": 1, "drawn": 0}
	stock := []int{}
	for i := 7; i <= 102; i++ {
		stock = append(stock, i)
	}
	raw["stock"] = stock
	data, _ := json.Marshal(raw)
	match := gameapi.Match{Schema: 1, Data: data, Actors: []int{0}, TimeoutActors: []int{0}, Deadline: time.Now().Add(time.Minute).UnixMilli()}
	dataView, err := m.View(match, 0)
	if err != nil {
		t.Fatal("old rooms cannot be read", err)
	}
	encoded, _ := json.Marshal(dataView)
	var fields map[string]any
	json.Unmarshal(encoded, &fields)
	if fields["ruleset"] != "legacy" {
		t.Fatal("old match presented as classic")
	}
	next, err := m.Apply(gameapi.Context{Actor: 0, Players: 2, Now: time.Now()}, match, json.RawMessage(`{"type":"play","move":1,"card":1,"pile":0}`))
	if err != nil || next.Schema != 1 {
		t.Fatal("old room cannot finish", err)
	}
}

func TestUNOFullHTTPMatchAndRestore(t *testing.T) {
	for _, players := range []int{2, 10} {
		t.Run(fmt.Sprint(players), func(t *testing.T) {
			m := game.Module()
			var current gameapi.Match
			start, apply := m.Start, m.Apply
			m.Start = func(c gameapi.Context, o json.RawMessage) (gameapi.Match, error) {
				v, e := start(c, o)
				current = v
				return v, e
			}
			m.Apply = func(c gameapi.Context, v gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
				next, e := apply(c, v, a)
				if e == nil {
					current = next
				}
				return next, e
			}
			h := gametest.NewHTTP(t, players, m, "twinbow")
			h.Start(nil)
			actions := []any{}
			for step := 0; step < 8000 && current.Result == nil; step++ {
				actor := current.TimeoutActors[0]
				raw, err := m.BotAction(gameapi.Context{Actor: actor, Players: players, Now: time.Now()}, current)
				if err != nil {
					t.Fatal(err)
				}
				var req map[string]any
				json.Unmarshal(raw, &req)
				h.People[actor].Action(req, 200)
				actions = append(actions, req)
				if step == 20 {
					prev := view(t, h.People[0])
					h.Restart()
					if !reflect.DeepEqual(prev, view(t, h.People[0])) {
						t.Fatal("restarted match reset")
					}
				}
			}
			if current.Result == nil {
				t.Fatal("HTTP strategies did not finish")
			}
			final := view(t, h.People[0])
			if h.People[0].Room()["status"] != "finished" || final.Phase != "finished" || slices.Max(final.Scores) < 500 {
				t.Fatal("incomplete original match", final)
			}
			h.Record("full classic 500-point match")
			evidence(t, fmt.Sprintf("http-%d", players), map[string]any{"actions": actions, "final": final})
		})
	}
}

func TestUNOBotIgnoresHiddenCards(t *testing.T) {
	m := game.Module()
	for attempt := 0; attempt < 40; attempt++ {
		c := gameapi.Context{Players: 4, Now: time.Now()}
		v, err := m.Start(c, nil)
		if err != nil {
			t.Fatal(err)
		}
		s := inspect(t, v)
		c.Actor = s.Turn
		expected, err := m.BotAction(c, v)
		if err != nil {
			t.Fatal(err)
		}
		detached := v
		var raw map[string]any
		json.Unmarshal(v.Data, &raw)
		slices.Reverse(raw["stock"].([]any))
		for seat, hand := range raw["hands"].([]any) {
			if seat != c.Actor {
				slices.Reverse(hand.([]any))
			}
		}
		detached.Data, _ = json.Marshal(raw)
		actual, err := m.BotAction(c, detached)
		if err != nil || string(actual) != string(expected) {
			t.Fatal("hidden order altered bot decision")
		}
	}
}

func TestUNOPrivatePlayabilityHTTP(t *testing.T) {
	h := gametest.NewHTTP(t, 2, fixture([][]int{{card(0, 7), card(0, 8)}, {105, card(3, 2)}}, card(0, 2), nil), "twinbow")
	h.Start(nil)
	v := view(t, h.People[1])
	if !v.Hand[0].Legal {
		t.Fatal("off-turn +4 legality uses another player's private hand")
	}
	if len(view(t, h.Spectator).Hand) != 0 {
		t.Fatal("spectator received cards")
	}
	h.Record("legality depends only on the viewer's hand")
}
