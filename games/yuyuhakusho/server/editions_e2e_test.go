package yuyuhakusho

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRoomEditions(t *testing.T) {
	mod := Module()
	ctx := moduleContextTest(2, 1000, []bool{false, true})
	host := gameapi.PreparationContext{Capacity: 2, Host: true, Actor: 0, Bots: ctx.Automated}
	for _, raw := range []string{
		`{"edition":"modern"}`, `{"edition":"modern","pace":8}`, `{"edition":"classic","pace":8}`,
		`{"edition":"remastered","pace":4}`, `{"pace":0}`, `{"edition":"unknown"}`,
		`{"edition":null}`, `{"edition":""}`, `{"edition":"classic","edition":"remastered"}`,
	} {
		if _, err := mod.Configure(2, json.RawMessage(raw)); err == nil {
			t.Errorf("accepted invalid room %s", raw)
		}
		if _, err := mod.Start(ctx, json.RawMessage(raw)); err == nil {
			t.Errorf("started invalid room %s", raw)
		}
	}
	for _, edition := range []string{"classic", "remastered"} {
		raw := json.RawMessage(`{"edition":"` + edition + `","characters":[0,9],"arena":6}`)
		for _, action := range []string{
			`{"type":"edition","edition":"modern"}`, `{"type":"pace","pace":4}`,
			`{"type":"edition","edition":"classic","pace":12}`, `{"type":"character","character":5,"edition":"remastered"}`,
		} {
			if _, err := mod.Prepare(host, raw, json.RawMessage(action)); err == nil {
				t.Errorf("accepted invalid preparation %s", action)
			}
		}
		match, err := mod.Start(ctx, raw)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(match.Data, []byte(`"brains"`)) || bytes.Contains(match.Data, []byte(`"pace"`)) {
			t.Fatal("retired fields in saved game")
		}
		for _, data := range [][]byte{
			append([]byte(`{"brains":[],`), match.Data[1:]...),
			bytes.Replace(match.Data, []byte(`"arena":6`), []byte(`"pace":8,"arena":6`), 1),
			bytes.Replace(bytes.Replace(match.Data, []byte(`"edition":"remastered",`), nil, 1), []byte(`"options":{`), []byte(`"options":{"edition":"modern",`), 1),
		} {
			invalid := match
			invalid.Data = data
			if _, err := mod.Restore(ctx, invalid); err == nil {
				t.Error("restored retired edition or settings")
			}
		}
	}
}

func TestRemasterYomiRoom(t *testing.T) {
	mod := Module()
	host := gameapi.PreparationContext{Capacity: 4, Host: true, Actor: 0, Bots: []bool{false, true, false, true}}
	start := json.RawMessage(`{"edition":"remastered","arena":10,"teamBattle":true,"oneVsThree":true,"characters":[3,5,10,5]}`)
	var err error
	for _, seat := range []string{"0", "1"} {
		start, err = mod.Prepare(host, start, json.RawMessage(`{"type":"character","seat":`+seat+`,"character":11}`))
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := mod.Prepare(host, start, json.RawMessage(`{"type":"character","seat":2,"character":11}`)); err == nil {
		t.Fatal("selected on behalf of another human")
	}
	classic, err := mod.Prepare(host, start, json.RawMessage(`{"type":"edition","edition":"classic"}`))
	var old Options
	if err != nil || json.Unmarshal(classic, &old) != nil || old.Edition != "" || !bytes.Equal(old.Characters, []byte{255, 255, 10, 5}) || old.Arena != 10 || !old.OneVsThree || !old.TeamBattle {
		t.Fatal("classic changed other selections", string(classic), err)
	}
	for _, raw := range []string{`{"edition":"classic","characters":[11,0]}`, `{"characters":[11,0]}`, `{"edition":"remastered","characters":[12,11]}`} {
		if _, err := mod.Configure(2, json.RawMessage(raw)); err == nil {
			t.Fatal(raw)
		}
	}
	if _, err := mod.Prepare(host, classic, json.RawMessage(`{"type":"character","character":11}`)); err == nil {
		t.Fatal("classic accepted Yomi")
	}
	ctx := moduleContextTest(4, 1000, []bool{true, true, true, true})
	m, err := mod.Start(ctx, start)
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 32; i++ {
		m = moduleTickTest(t, mod, ctx, m, 1000+int64(i)*250)
	}
	cp := moduleCheckpointTest(t, mod, m, 0)
	view := moduleViewTest(t, mod, m, 0)
	for seat, id := range []uint8{11, 11, 10, 5} {
		if view.Players[seat].CharacterID != id || !view.Players[seat].Computer || cp.Options.Players[seat].CharacterID != id {
			t.Fatal("wrong fighter in battle", seat, view.Players)
		}
	}
	if _, err = mod.Restore(ctx, m); err != nil {
		t.Fatal(err)
	}
	for run := 0; run < 128; run++ {
		random, err := mod.Start(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		opts := moduleCheckpointTest(t, mod, random, 0).Options
		for _, p := range opts.Players {
			if p.CharacterID == 11 {
				return
			}
		}
	}
	t.Fatal("random roster excluded Yomi")
}
