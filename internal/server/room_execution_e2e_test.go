package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func platformExecutionEvidence(t *testing.T, value any) {
	t.Helper()
	dir := filepath.Join("..", "..", ".local", "_common", "platform-rework")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	output := filepath.Join(dir, t.Name()+".json")
	if err = os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(output, append(raw, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
}

func TestRoomExecutionIndependentInputTimerAndProjectionE2E(t *testing.T) {
	for _, mode := range []string{"input", "default-timer", "deadline-timer", "view"} {
		t.Run(mode, func(t *testing.T) {
			type position struct{ Room, Frames, Inputs int }
			var serial atomic.Int32
			var blocking atomic.Bool
			entered, release := make(chan struct{}, 1), make(chan struct{})
			var once sync.Once
			unblock := func() { once.Do(func() { close(release) }) }
			defer unblock()
			var active [3]atomic.Int32
			var parallel atomic.Bool
			observe := func(room int, kind string) func() {
				if kind != "view" && active[room].Add(1) != 1 {
					parallel.Store(true)
				}
				if room == 2 && blocking.Load() && (mode == kind || kind == "timer" && (mode == "default-timer" || mode == "deadline-timer")) {
					select {
					case entered <- struct{}{}:
					default:
					}
					<-release
				}
				return func() {
					if kind != "view" {
						active[room].Add(-1)
					}
				}
			}
			decode := func(m gameapi.Match) (position, error) {
				var p position
				err := json.Unmarshal(m.Data, &p)
				return p, err
			}
			encode := func(m gameapi.Match, p position) (gameapi.Match, error) {
				raw, err := json.Marshal(p)
				m.Data = raw
				return m, err
			}
			module := realtimeFixture(true, 20*time.Millisecond, 0, "")
			module.ID, module.Name, module.MinPlayers, module.MaxPlayers = "execution-fixture", "独立房间执行", 1, 1
			module.BotAction, module.Reclaim = nil, nil
			module.RealtimeDeadlineFrames = mode == "deadline-timer"
			module.Start = func(c gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
				return encode(gameapi.Match{Schema: 1, Actors: []int{0}, Attention: []int{}, SystemDeadline: c.Now.Add(20 * time.Millisecond).UnixMilli()}, position{Room: int(serial.Add(1))})
			}
			module.Apply = func(_ gameapi.Context, m gameapi.Match, _ json.RawMessage) (gameapi.Match, error) {
				p, err := decode(m)
				if err != nil {
					return m, err
				}
				defer observe(p.Room, "input")()
				p.Inputs++
				return encode(m, p)
			}
			module.OnTimer = func(c gameapi.Context, m gameapi.Match) (gameapi.Match, error) {
				p, err := decode(m)
				if err != nil {
					return m, err
				}
				defer observe(p.Room, "timer")()
				p.Frames++
				m.SystemDeadline = c.Now.Add(20 * time.Millisecond).UnixMilli()
				return encode(m, p)
			}
			module.View = func(m gameapi.Match, _ int) (any, error) {
				p, err := decode(m)
				if err == nil {
					defer observe(p.Room, "view")()
				}
				return p, err
			}
			module.SyncSnapshot = module.View
			module.StreamView = func(m gameapi.Match, viewer int, _ string) (gameapi.StreamViewResult, error) {
				p, err := decode(m)
				return gameapi.StreamViewResult{Data: p}, err
			}
			module.AcceptStale = func(gameapi.Context, gameapi.Match, json.RawMessage) bool { return true }
			s, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("room execution E2E")}})
			if err != nil {
				t.Fatal(err)
			}
			ts := httptest.NewServer(s.Handler())
			defer func() { unblock(); ts.Close(); s.Close() }()
			create := func(name string) (*testClient, string) {
				c := newClient(t, ts.URL)
				c.register(name)
				r := c.post("/api/rooms", map[string]any{"kind": module.ID, "capacity": 1}, 201)
				c.command(current(c), "start", nil, 200)
				return c, r["id"].(string)
			}
			fast, fastID := create("独立执行快房")
			slow, slowID := create("独立执行慢房")
			slowVersion := current(slow)["version"]
			fastVersion := current(fast)["version"]
			request := func(c *testClient, method, path string, body any) <-chan int {
				result := make(chan int, 1)
				go func() {
					raw, _ := json.Marshal(body)
					req, _ := http.NewRequest(method, c.base+path, bytes.NewReader(raw))
					req.Header.Set("Content-Type", "application/json")
					response, err := c.client.Do(req)
					if err != nil {
						result <- 0
						return
					}
					defer response.Body.Close()
					result <- response.StatusCode
				}()
				return result
			}
			if mode == "deadline-timer" {
				deadline := time.Now().Add(time.Second)
				for time.Now().Before(deadline) {
					s.mu.Lock()
					idle := !s.deadlineFrames[slowID]
					if idle {
						if s.deadlineRetries == nil {
							s.deadlineRetries = make(map[string]int)
						}
						s.deadlineRetries[slowID] = 2
						blocking.Store(true)
					}
					s.mu.Unlock()
					if idle {
						break
					}
					time.Sleep(time.Millisecond)
				}
			} else {
				blocking.Store(true)
			}
			var slowResult <-chan int
			if mode == "input" {
				slowResult = request(slow, "POST", "/api/rooms/"+slowID, map[string]any{"type": "action", "version": slowVersion, "nonce": "execution-slow-input", "action": map[string]any{"drive": 1}})
			}
			if mode == "view" {
				slowResult = request(slow, "GET", "/api/state", nil)
			}
			select {
			case <-entered:
			case <-time.After(2 * time.Second):
				t.Fatal("slow callback was not entered")
			}
			began := time.Now()
			fastResult := request(fast, "POST", "/api/rooms/"+fastID, map[string]any{"type": "action", "version": fastVersion, "nonce": "execution-fast-input", "action": map[string]any{"drive": 1}})
			select {
			case status := <-fastResult:
				if status != 200 {
					t.Fatal("fast input failed", status)
				}
			case <-time.After(500 * time.Millisecond):
				unblock()
				t.Fatal("one room's callback held the public lock")
			}
			latency := time.Since(began).Milliseconds()
			s.mu.Lock()
			before, _ := decode(*s.rooms[fastID].Module)
			s.mu.Unlock()
			time.Sleep(120 * time.Millisecond)
			s.mu.Lock()
			after, _ := decode(*s.rooms[fastID].Module)
			s.mu.Unlock()
			if after.Frames <= before.Frames {
				t.Fatal("slow callback stopped a different room's clock")
			}
			unblock()
			if slowResult != nil {
				select {
				case <-slowResult:
				case <-time.After(2 * time.Second):
					t.Fatal("slow callback did not finish")
				}
			}
			if parallel.Load() {
				t.Fatal("same-room rules ran concurrently")
			}
			platformExecutionEvidence(t, map[string]any{"passed": true, "mode": mode, "fastInputMS": latency, "fastFramesWhileBlocked": after.Frames - before.Frames, "sameRoomSerial": true})
		})
	}
}
