package yuyuhakusho

import (
	"bytes"
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"os"
	"reflect"
	"strconv"
	"testing"
)

func TestRemasterDefaultRoom(t *testing.T) {
	mod := Module()
	for _, n := range []int{2, 3, 4} {
		for _, raw := range []json.RawMessage{nil, json.RawMessage(`{}`), json.RawMessage(`{ }`)} {
			initial, err := mod.Configure(n, raw)
			var opts Options
			if err != nil || json.Unmarshal(initial, &opts) != nil || opts.Edition != "remastered" || opts.Arena != 65535 || !bytes.Equal(opts.Characters, bytes.Repeat([]byte{255}, n)) {
				t.Fatal(n, string(initial), err)
			}
			host := gameapi.PreparationContext{Capacity: n, Host: true, Actor: 0, Bots: []bool{false, true}}
			classic, err := mod.Prepare(host, initial, json.RawMessage(`{"type":"edition","edition":"classic"}`))
			if err != nil || bytes.Contains(classic, []byte("edition")) {
				t.Fatal(string(classic), err)
			}
			next, err := mod.Prepare(host, classic, json.RawMessage(`{"type":"character","seat":1,"character":10}`))
			if err != nil || bytes.Contains(next, []byte("edition")) {
				t.Fatal("classic room changed edition", string(next), err)
			}
		}
	}
}

func TestRemasterRoom(t *testing.T) {
	mod := Module()
	host := gameapi.PreparationContext{Capacity: 2, Host: true, Actor: 0, Bots: []bool{false, true}}
	guest := host
	guest.Host = false
	edit := json.RawMessage(`{"type":"edition","edition":"remastered"}`)
	raw := json.RawMessage(`{"characters":[3,5],"arena":2,"edition":"classic"}`)
	if _, err := mod.Prepare(guest, raw, edit); err == nil {
		t.Fatal("guest changed edition")
	}
	result, err := mod.Prepare(host, raw, edit)
	if err != nil {
		t.Fatal(err)
	}
	var choice Options
	if json.Unmarshal(result, &choice) != nil || choice.Edition != "remastered" || choice.Arena != 2 || !bytes.Equal(choice.Characters, []byte{3, 5}) {
		t.Fatal(string(result))
	}
	if _, err = mod.Prepare(host, result, json.RawMessage(`{"type":"pace","pace":4}`)); err == nil {
		t.Fatal("retired setting accepted")
	}
	if _, err = mod.Configure(2, json.RawMessage(`{"edition":"remastered","pace":8}`)); err == nil {
		t.Fatal("pace was accepted")
	}
	if _, err = mod.Configure(2, result); err != nil {
		t.Fatal(err)
	}
	legacy, err := mod.Prepare(host, result, json.RawMessage(`{"type":"edition","edition":"classic"}`))
	if err != nil || string(legacy) != `{"arena":2,"teamBattle":false,"characters":[3,5]}` {
		t.Fatal(string(legacy), err)
	}
	for _, ids := range [][]uint8{{3, 5}, {0, 1, 2}, {1, 1, 10, 4}} {
		for _, teams := range []bool{false, true} {
			if teams && len(ids) != 4 {
				continue
			}
			for arena := uint16(0); arena < 16; arena += 2 {
				options := Options{Characters: ids, Arena: arena, TeamBattle: teams}
				bots := []bool{false, true, false, true}[:len(ids)]
				old, e := sessionOptions(options, bots, 21)
				if e != nil {
					t.Fatal(e)
				}
				options.Edition = "remastered"
				current, e := sessionOptions(options, bots, 21)
				if e != nil || !reflect.DeepEqual(old, current) {
					t.Fatal("rules changed", e)
				}
			}
		}
	}
	ctx := moduleContextTest(2, 1000, []bool{true, true})
	m, err := mod.Start(ctx, result)
	if err != nil {
		t.Fatal(err)
	}
	m = moduleTickTest(t, mod, ctx, m, 1300)
	restored, err := mod.Restore(ctx, m)
	if err != nil {
		t.Fatal(err)
	}
	state, err := decode(restored)
	if err != nil || state.Options.Edition != "remastered" {
		t.Fatal(err)
	}
	v, err := mod.View(restored, 0)
	if err != nil || v.(View).Options.Edition != "remastered" {
		t.Fatal("lost edition")
	}
}

func TestRemasterSessions(t *testing.T) {
	mod := Module()
	traces := os.Getenv("YUYU_REMASTER_TRACE") == "1"
	for index, characters := range [][]uint8{{3, 5}, {0, 1}, {2, 4, 8}, {1, 1, 6, 9}, {10, 7}, {6, 3}, {8, 10}, {4, 5, 0, 2}, {11, 5}, {11, 11, 5, 3}, {3, 5}, {11, 11}} {
		edition, arena := "remastered", uint16(index%8*2)
		name := "arena-" + strconv.Itoa(int(arena))
		switch index {
		case 8:
			name = "yomi"
		case 9:
			name = "team"
		case 10:
			name, edition = "classic", ""
		case 11:
			name = "duel"
		}
		n := len(characters)
		ctx := moduleContextTest(n, 1000, []bool{false, true, true, true}[:n])
		raw, err := json.Marshal(Options{Characters: characters, Edition: edition, Arena: arena, TeamBattle: n == 4, OneVsThree: index == 7})
		if err != nil {
			t.Fatal(err)
		}
		m, err := mod.Start(ctx, raw)
		if err != nil {
			t.Fatal(err)
		}
		ctx.Actor = 0
		m = moduleActionTest(t, mod, ctx, m, map[string]any{"type": "loaded", "epoch": moduleViewTest(t, mod, m, 0).Epoch})
		initial, err := mod.SyncSnapshot(m, 0)
		if err != nil {
			t.Fatal(err)
		}
		views := []View{}
		if name == "duel" {
			ctx.Automated[0] = true
		}
		for k := 1; k <= 47 || traces && k <= 90 || name == "duel" && k <= 2400; k++ {
			m = moduleTickTest(t, mod, ctx, m, 1000+int64(k*200))
			record, e := mod.View(m, 0)
			if e != nil {
				t.Fatal(e)
			}
			view := record.(View)
			if view.Options.Edition != edition || !view.Players[1].Computer || view.Players[0].Computer != ctx.Automated[0] {
				t.Fatal("wrong controllers", index)
			}
			for seat, player := range view.Players {
				if player.CharacterID != characters[seat] {
					t.Fatal("lost fighter", seat, player)
				}
			}
			views = append(views, view)
			if m.Result != nil {
				break
			}
		}
		if name == "duel" {
			if m.Result == nil || !m.Result.Unrated || len(m.Result.Winners) == 0 && !m.Result.Draw {
				t.Fatal("incomplete Yomi match")
			}
			t.Log("Yomi vs Yomi finished", views[len(views)-1].Frame, m.Result.Winners)
		}
		if traces {
			folder := "../../../.local/yuyuhakusho/editions/probes"
			if err = os.MkdirAll(folder, 0755); err != nil {
				t.Fatal(err)
			}
			b, e := json.Marshal(map[string]any{"initial": initial, "views": views})
			if e != nil {
				t.Fatal(e)
			}
			if err = os.WriteFile(folder+"/"+name+".json", b, 0600); err != nil {
				t.Fatal(err)
			}
		}
	}
}
