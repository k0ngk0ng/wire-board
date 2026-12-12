package server

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRealtimeYieldToPendingSocketInput(t *testing.T) {
	module := realtimeFixture(true, time.Hour, 0, "idle")
	module.AcceptStale = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
	started := make(chan bool, 1)
	apply, timer := module.Apply, module.OnTimer
	module.Apply = func(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
		if ctx.YieldRequested != nil {
			return match, errors.New("unexpected scheduler signal in input callback")
		}
		next, err := apply(ctx, match, raw)
		var state realtimePosition
		if err != nil || json.Unmarshal(next.Data, &state) != nil || state.Frames != state.Inputs[0]-1 {
			return match, errors.New("input observed an incomplete frame")
		}
		if state.Inputs[0] == 1 {
			next.SystemDeadline = ctx.Now.Add(30 * time.Millisecond).UnixMilli()
		}
		return next, nil
	}
	module.OnTimer = func(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
		if ctx.YieldRequested == nil {
			return match, errors.New("missing deadline worker signal")
		}
		started <- ctx.YieldRequested()
		limit := time.Now().Add(2 * time.Second)
		for !ctx.YieldRequested() {
			if time.Now().After(limit) {
				return match, errors.New("pending input not visible during a long timer")
			}
			time.Sleep(time.Millisecond)
		}
		next, err := timer(ctx, match)
		next.SystemDeadline = ctx.Now.Add(time.Hour).UnixMilli()
		return next, err
	}
	f := newRealtimeTable(t, module, true)
	conn := streamDial(t, f.a, true)
	streamUntil(t, conn, "state")
	packets, stats := unchangedReader(t, conn), &unchangedStats{}
	send := func(nonce string) {
		streamSend(t, conn, map[string]any{
			"type": "input", "nonce": nonce, "roomId": f.id, "version": current(f.a)["version"],
			"action": map[string]int{"drive": 1},
		})
	}
	send("yield-start")
	first := unchangedKind(t, packets, stats, "ack")
	if unchangedInteger(t, first["status"]) != 200 {
		t.Fatal(first)
	}
	select {
	case pending := <-started:
		if pending {
			t.Fatal("finished input still reported as pending")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("deadline timer did not start")
	}
	send("yield-next")
	ack := unchangedKind(t, packets, stats, "ack")
	state := realtimeData(t, current(f.a))
	if ack["nonce"] != "yield-next" || unchangedInteger(t, ack["status"]) != 200 || state.Frames != 1 || state.Inputs[0] != 2 {
		t.Fatal("room did not yield after one frame", ack, state)
	}
}
