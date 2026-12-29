package main

import (
	"encoding/json"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestPlayerDataPreview(t *testing.T) {
	e := &engine{}
	start := func(dir, id string, want string) *session {
		t.Helper()
		rt := &studio.Runtime{Meta: studio.Spec{ID: id, Players: []int{2}}, Module: gameapi.Module{
			PlayerSlots: map[string]int{"profile": 1},
			Configure:   func(int, json.RawMessage) (json.RawMessage, error) { return json.RawMessage("{}"), nil },
			Start: func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
				var record int
				_, err := c.PlayerData.Load(0, "profile", &record)
				raw, _ := json.Marshal(record)
				return gameapi.Match{Data: raw, Actors: []int{0}}, err
			},
			Apply: func(c gameapi.Context, m gameapi.Match, _ json.RawMessage) (gameapi.Match, error) {
				err := m.SavePlayerData(0, "profile", 123)
				return m, err
			},
			View: func(m gameapi.Match, seat int) (any, error) {
				if len(m.PlayerWrites) > 0 {
					t.Fatal("view received storage mutations")
				}
				return m.Data, nil
			},
		}}
		g, err := e.startPreview(dir, rt)
		if err != nil || string(g.match.Data) != want {
			t.Fatal(want, err, g)
		}
		return g
	}
	g := start("first", "demo", "0")
	if _, err := g.step(request{Version: 1, Action: json.RawMessage("{}")}); err != nil {
		t.Fatal(err)
	}
	start("first", "demo", "123")
	start("first", "another", "0")
	start("second", "demo", "0")
}
