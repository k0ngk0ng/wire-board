package server

import (
	"context"
	"encoding/json"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func TestRealtimeStreamHeartbeatDuringInput(t *testing.T) {
	module := baselineFixture()
	module.AcceptStale = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
	entered, resume := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(resume) })
	defer release()
	arrivals := make(chan time.Time, 2)
	apply := module.Apply
	var first sync.Once
	module.Apply = func(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
		arrivals <- ctx.InputReceivedAt
		first.Do(func() {
			close(entered)
			<-resume
		})
		return apply(ctx, match, raw)
	}
	fixture := newRealtimeTable(t, module, false)
	conn := streamDial(t, fixture.a, true)
	packets, stats := unchangedReader(t, conn), &unchangedStats{}
	initial := unchangedKind(t, packets, stats, "state")["state"].(map[string]any)["room"].(map[string]any)
	send := func(nonce string) {
		streamSend(t, conn, map[string]any{
			"type": "input", "roomId": fixture.id, "version": initial["version"], "nonce": nonce,
			"action": map[string]any{"drive": 1, "advance": true},
		})
	}
	send("heartbeat-first")
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("first input never reached the rules")
	}
	send("heartbeat-second")
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if err := conn.Ping(ctx); err != nil {
		t.Fatal("blocked input prevented a control frame", err)
	}
	resumed := time.Now()
	release()
	for _, nonce := range []string{"heartbeat-first", "heartbeat-second"} {
		ack := unchangedKind(t, packets, stats, "ack")
		if ack["nonce"] != nonce || unchangedInteger(t, ack["status"]) != 200 {
			t.Fatal("unexpected input acknowledgement", ack)
		}
	}
	firstAt, secondAt := <-arrivals, <-arrivals
	if firstAt.IsZero() || secondAt.Before(firstAt) || secondAt.After(resumed) {
		t.Fatal("the socket did not retain the original arrival times", firstAt, secondAt, resumed)
	}
}

func TestStreamStateCursorUsesDeliveredRevision(t *testing.T) {
	module := baselineFixture()
	module.StreamViewOnState = true
	missingProjection := module
	missingProjection.StreamView = nil
	missingProjection.RealtimeDeadlineFrames = false
	if missingProjection.Validate() == nil {
		t.Fatal("a state cursor without an initial stream projection was accepted")
	}
	entered, resume := make(chan struct{}), make(chan struct{})
	var once sync.Once
	release := sync.OnceFunc(func() { close(resume) })
	defer release()
	project := module.StreamView
	module.StreamView = func(match gameapi.Match, viewer int, previous string) (gameapi.StreamViewResult, error) {
		result, err := project(match, viewer, previous)
		once.Do(func() {
			close(entered)
			<-resume
		})
		if previous != "" && previous == result.Cursor {
			return gameapi.StreamViewResult{Unchanged: true}, nil
		}
		return result, err
	}
	fixture := newRealtimeTable(t, module, false)
	player := fixture.a
	before := current(player)
	if before["game"].(map[string]any)["data"].(map[string]any)["source"] != "view" {
		t.Fatal("ordinary HTTP state started using a private stream baseline")
	}
	conn := streamDial(t, player, true)
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("socket never projected the initial state")
	}
	player.command(before, "action", map[string]any{"drive": 1, "advance": true}, 200)
	release()
	packets := unchangedReader(t, conn)
	stats := &unchangedStats{}
	state := unchangedKind(t, packets, stats, "state")["state"].(map[string]any)
	room := state["room"].(map[string]any)
	baselineData(t, room, 0, "", false)
	if _, exists := room["cursor"]; exists {
		t.Fatal("connection cursor entered the room payload")
	}
	baselineData(t, unchangedKind(t, packets, stats, "game"), 1, "0", false)
	player.post("/api/rooms/"+fixture.id, map[string]any{
		"type": "autoplay", "version": current(player)["version"],
		"nonce": "socket-state-revision-0001", "enabled": true,
	}, 200)
	changed := unchangedKind(t, packets, stats, "state")["state"].(map[string]any)
	baselineData(t, changed["room"].(map[string]any), 1, "", false)
	player.post("/api/rooms/"+fixture.id, map[string]any{
		"type": "autoplay", "version": current(player)["version"],
		"nonce": "socket-state-revision-0002", "enabled": false,
	}, 200)
	unchangedKind(t, packets, stats, "state")
	baselineData(t, baselineInput(t, fixture, conn, packets, stats, "after-full-state", 2), 2, "1", false)
	metadata, err := json.Marshal(module)
	if err != nil {
		t.Fatal(err)
	}
	var public map[string]any
	if err = json.Unmarshal(metadata, &public); err != nil || public["StreamViewOnState"] != nil || public["streamViewOnState"] != nil {
		t.Fatal("private stream settings leaked into module metadata")
	}
}

func TestStreamStateCursorIncludesFinishingInput(t *testing.T) {
	for _, enabled := range []bool{false, true} {
		module := baselineFixture()
		module.StreamViewOnState = enabled
		apply := module.Apply
		module.Apply = func(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
			next, err := apply(ctx, match, raw)
			if err != nil {
				return match, err
			}
			next.Actors, next.Attention, next.SystemDeadline = nil, nil, 0
			next.Result = &gameapi.Result{Ranks: []int{1, 2, 3, 4}, Winners: []int{0}}
			return next, nil
		}
		fixture := newRealtimeTable(t, module, false)
		streams := make([]<-chan unchangedPacket, 2)
		for index := range streams {
			streams[index] = unchangedReader(t, streamDial(t, fixture.a, true))
			unchangedKind(t, streams[index], &unchangedStats{}, "state")
		}
		fixture.a.command(current(fixture.a), "action", map[string]any{"drive": 1, "advance": true}, 200)
		for _, packets := range streams {
			room := unchangedKind(t, packets, &unchangedStats{}, "state")["state"].(map[string]any)["room"].(map[string]any)
			if room["status"] != "finished" || room["game"].(map[string]any)["finished"] != true {
				t.Fatal("missing match result")
			}
			previous := ""
			if enabled {
				previous = "0"
			}
			baselineData(t, room, 1, previous, !enabled)
		}
		ordinary := current(fixture.a)["game"].(map[string]any)["data"].(map[string]any)
		frame, err := json.Marshal(ordinary["frame"])
		if err != nil || string(frame) != "1" || ordinary["source"] != "view" || ordinary["previous"] != nil {
			t.Fatal("HTTP settlement included socket history or lost the final frame", ordinary, err)
		}
		late := unchangedReader(t, streamDial(t, fixture.a, true))
		joined := unchangedKind(t, late, &unchangedStats{}, "state")["state"].(map[string]any)["room"].(map[string]any)
		baselineData(t, joined, 1, "", true)
	}
}

func TestStreamStateCursorIncludesPendingInput(t *testing.T) {
	var calls atomic.Int64
	module := deferredInputFixture(&calls)
	module.StreamViewOnState = true
	fixture := newRealtimeTable(t, module, false)
	conn := streamDial(t, fixture.a, true)
	packets, stats := unchangedReader(t, conn), &unchangedStats{}
	initial := unchangedKind(t, packets, stats, "state")["state"].(map[string]any)["room"].(map[string]any)
	streamSend(t, conn, map[string]any{
		"type": "input", "roomId": fixture.id, "version": initial["version"], "nonce": "queue-before-refresh",
		"action": map[string]any{"type": "queued", "drive": 1},
	})
	ack := unchangedKind(t, packets, stats, "ack")
	if unchangedInteger(t, ack["status"]) != 200 || stats.Games != 0 {
		t.Fatal("the input should be pending until the next update", ack, stats)
	}
	fixture.a.post("/api/rooms/"+fixture.id, map[string]any{
		"type": "autoplay", "version": ack["version"], "nonce": "refresh-with-pending", "enabled": true,
	}, 200)
	room := unchangedKind(t, packets, stats, "state")["state"].(map[string]any)["room"].(map[string]any)
	data := room["game"].(map[string]any)["data"].(map[string]any)
	if stats.Games != 0 || data["previous"] != "0:0" || unchangedInteger(t, data["inputs"].([]any)[0]) != 1 {
		t.Fatal("room refresh skipped the pending delta", data, stats)
	}
}
