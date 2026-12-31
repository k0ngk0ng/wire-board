package server

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioRealtimeBusyClock(t *testing.T) {
	for _, mode := range []string{"input", "replaced", "stopping", "other"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			m := realtimeFixture(true, time.Millisecond, 0, "")
			entered, resume := make(chan struct{}, 1), make(chan struct{})
			called := make(chan int, 4)
			apply, timer := m.Apply, m.OnTimer
			m.Apply = func(c gameapi.Context, last gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
				if c.Actor == 0 {
					entered <- struct{}{}
					select {
					case <-resume:
					case <-time.After(2 * time.Second):
						return last, context.DeadlineExceeded
					}
				}
				return apply(c, last, raw)
			}
			m.OnTimer = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
				var v realtimePosition
				if err := json.Unmarshal(last.Data, &v); err != nil {
					return last, err
				}
				called <- v.Inputs[0]
				return timer(c, last)
			}
			slot := &studio.Slot{}
			slot.Activate(&studio.Runtime{Module: m, Code: studio.Digest([]byte("clock"))})
			f := newRealtimeTable(t, slot.Module(), false)
			s, id := f.s, f.id
			if mode != "other" {
				s.mu.Lock()
				s.workshop.slots[m.ID] = slot
				s.mu.Unlock()
				t.Cleanup(func() { s.mu.Lock(); defer s.mu.Unlock(); delete(s.workshop.slots, m.ID) })
			}
			socket := streamDial(t, f.a, true)
			defer socket.CloseNow()
			streamUntil(t, socket, "state")
			s.mu.Lock()
			room := s.rooms[id]
			room.Module.SystemDeadline = room.gameNow(time.Now()).UnixMilli() - 1
			version := room.Version
			s.mu.Unlock()
			streamSend(t, socket, map[string]any{"type": "input", "roomId": id, "version": version, "action": map[string]int{"drive": 1}, "nonce": "studio-clock-test"})
			select {
			case <-entered:
			case <-time.After(3 * time.Second):
				t.Fatal("input did not acquire room gate")
			}
			s.mu.Lock()
			for range 3 {
				s.scheduleRealtimeFrames(ctx, time.Now(), realtimeDefaultFrames)
			}
			if mode == "replaced" {
				next, e := cloneBotRoom(room)
				if e != nil {
					s.mu.Unlock()
					t.Fatal(e)
				}
				next.MatchID = "new-match"
				next.Version++
				next.SetupVersion = next.Version
				s.rooms[id] = next
			}
			if mode == "stopping" {
				cancel()
			}
			s.mu.Unlock()
			close(resume)
			ack := streamUntil(t, socket, "ack")
			if (ack["status"] == float64(200)) != (mode != "replaced") {
				t.Fatal(ack)
			}
			s.inputWG.Wait()
			s.deadlineWG.Wait()
			if mode != "input" {
				if len(called) != 0 {
					t.Fatal("unexpected timer")
				}
				return
			}
			if len(called) != 1 || <-called != 1 {
				t.Fatal("missed or repeated frame after input")
			}
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.rooms[id].Version != version+2 || s.deadlineFrames[id] {
				t.Fatal("did not commit exactly one deadline")
			}
		})
	}
}
