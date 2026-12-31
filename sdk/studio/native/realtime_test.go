package main

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestRealtimePreview(t *testing.T) {
	e := &engine{}
	flags := []bool{false, true, true, true}
	starts, ticks, inputs := 0, 0, 0
	rt := &studio.Runtime{Meta: studio.Spec{ID: "project", Players: []int{2, 4}, Options: json.RawMessage("{}")}, Module: gameapi.Module{
		Realtime: true,
		Configure: func(n int, raw json.RawMessage) (json.RawMessage, error) {
			if n != 4 || string(raw) == "null" {
				return nil, errors.New("invalid preview options")
			}
			return raw, nil
		},
		Prepare: func(c gameapi.PreparationContext, opts, action json.RawMessage) (json.RawMessage, error) {
			if c.Actor != 0 || !c.Host || c.Capacity != 4 || !slices.Equal(flags, c.Bots) || string(opts) != "{}" {
				t.Fatal(c, string(opts))
			}
			return action, nil
		},
		Start: func(c gameapi.Context, opts json.RawMessage) (gameapi.Match, error) {
			if !slices.Equal(c.Automated, flags) || string(opts) != `{"arena":7}` {
				t.Fatal(c, string(opts))
			}
			starts++
			return gameapi.Match{Actors: []int{2, 0, 3, 1}, Data: opts, SystemDeadline: c.Now.Add(time.Hour).UnixMilli()}, nil
		},
		Apply: func(c gameapi.Context, m gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
			if c.Actor != 0 || !slices.Equal(c.Automated, flags) || c.InputReceivedAt.IsZero() {
				t.Fatal(c)
			}
			inputs++
			m.SystemDeadline = c.Now.UnixMilli()
			return m, nil
		},
		OnTimer: func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
			if c.Actor != -1 || c.Now.UnixMilli() < m.SystemDeadline || !slices.Equal(c.Automated, flags) {
				t.Fatal(c)
			}
			ticks++
			m.SystemDeadline = 0
			m.Result = &gameapi.Result{Winners: []int{2}}
			return m, nil
		},
		View: func(m gameapi.Match, seat int) (any, error) {
			if seat != 0 || starts == 0 {
				t.Fatal(seat, starts)
			}
			return m.Data, nil
		},
	}}
	s, err := e.startPreview("project", rt)
	if err != nil {
		t.Fatal(err)
	}
	e.game = s
	v, err := s.view()
	if err != nil || v["room"].(response)["status"] != "waiting" || v["preparation"] != true || starts != 0 {
		t.Fatal(v, err)
	}
	send := func(op string, version int, action string, ok bool) response {
		t.Helper()
		before := s.version
		res, err := e.handle(request{Op: op, Version: version, Action: json.RawMessage(action)})
		if ok != (err == nil) || (!ok && before != s.version) {
			t.Fatal(op, version, s.version, res, err)
		}
		if !ok {
			return nil
		}
		return res["room"].(response)
	}
	send("timer", 1, "", false)
	send("action", 1, "{}", false)
	send("prepare", 1, "null", false)
	send("prepare", 1, `{"arena":7}`, true)
	send("begin", 1, "", false)
	playing := send("begin", 2, "", true)
	if playing["status"] != "playing" || playing["version"] != 3 || starts != 1 || playing["seats"].([]response)[1]["bot"] != true {
		t.Fatal(playing)
	}
	send("begin", 3, "", false)
	send("prepare", 3, "{}", false)
	send("bot", 3, "", false)
	send("timer", 3, "", true)
	if ticks != 0 || s.version != 3 {
		t.Fatal(ticks, s.version)
	}
	send("action", 3, "{}", true)
	send("action", 3, "{}", false)
	done := send("timer", 4, "", true)
	if done["status"] != "finished" || ticks != 1 || inputs != 1 || starts != 1 {
		t.Fatal(done, ticks, inputs, starts)
	}
	send("timer", 5, "", false)
	send("action", 5, "{}", false)
}
