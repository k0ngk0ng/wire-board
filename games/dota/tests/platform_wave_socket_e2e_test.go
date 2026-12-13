package dotatest

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

const waveSocketStart = 600

type waveSocketView struct {
	streamSummary
	Checksum string
	Phase    string
}

type waveSocketDigest struct {
	seat  int
	value string
}

type waveSocketEnvelope struct {
	Type, Nonce, RoomID string
	Version             int
	Status              json.RawMessage
	Game                struct{ Data waveSocketView }
	State               struct {
		Room struct {
			ID           string
			You, Version int
			Game         struct{ Data waveSocketView }
		}
	}
}

type waveSocketMessage struct {
	Type                   string
	AtUs, GapUs            int64
	Bytes, Frame, Revision int
	Checksum               string
	OperationBytes         int
	Operations             string
}

type waveSocketInput struct {
	Nonce, Command              string
	Actor, Sequence, Arg, X, Y  int
	Queue                       bool
	SentUs, AckUs               int64
	Bytes, Status, ExecuteFrame int
	DeliveryUs                  map[string]int64
}

type waveSocketPeer struct {
	Name                                                    string
	Seat, FirstRevision, Revision, Frame, MaxOperationBytes int
	FirstSequences, Sequences                               []int
	Messages                                                []waveSocketMessage
	Bytes                                                   map[string]int
	PingUs                                                  []int64
	phase                                                   string
	version                                                 int
	inflight                                                *waveSocketInput
	socket                                                  *websocket.Conn
	cancel                                                  context.CancelFunc
	done                                                    chan struct{}
	closed                                                  bool
}

type waveSocketRead struct {
	peer *waveSocketPeer
	at   int64
	kind websocket.MessageType
	body []byte
	err  error
}

type waveSocketUnit struct {
	ID, Actor, Team, X, Y int
	Kind, Key, Lane, Role string
	Skills                []int
	Order                 *struct{ Type string }
}

type waveSocketSnapshot struct {
	Label                               string
	Actor, Frame, Revision, Bytes, Wave int
	AtUs, ElapsedUs                     int64
	Sequences                           []int
	Heroes                              map[int]waveSocketUnit
	Creeps                              map[int]waveSocketUnit
}

type waveSocketTick struct {
	AtUs, ProposeUs, ApplyUs, TimerUs, LatenessMs int64
	Proposals, Actions                            int
}

type waveSocketCosts struct {
	mu                          sync.Mutex
	open                        waveSocketTick
	Ticks                       []waveSocketTick
	ManualApplyUs, ProjectionUs int64
	ManualInputs, Projections   int
	FirstWaveEvents             []int
}

func (c *waveSocketCosts) measure(start time.Time) gameapi.Module {
	module := dota.Module()
	bot, apply, timer, stream := module.BotAction, module.Apply, module.OnTimer, module.StreamView
	module.BotAction = func(ctx gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
		at := time.Now()
		proposal, err := bot(ctx, match)
		us := time.Since(at).Microseconds()
		c.mu.Lock()
		c.open.Proposals++
		c.open.ProposeUs += us
		c.mu.Unlock()
		return proposal, err
	}
	module.Apply = func(ctx gameapi.Context, match gameapi.Match, input json.RawMessage) (gameapi.Match, error) {
		at := time.Now()
		next, err := apply(ctx, match, input)
		us := time.Since(at).Microseconds()
		c.mu.Lock()
		if ctx.Automated[ctx.Actor] {
			c.open.Actions++
			c.open.ApplyUs += us
		} else {
			c.ManualInputs++
			c.ManualApplyUs += us
		}
		c.mu.Unlock()
		return next, err
	}
	module.OnTimer = func(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
		at := time.Now()
		next, err := timer(ctx, match)
		us := time.Since(at).Microseconds()
		c.mu.Lock()
		defer c.mu.Unlock()
		c.open.AtUs, c.open.TimerUs = at.Sub(start).Microseconds(), us
		c.open.LatenessMs = ctx.Now.UnixMilli() - match.SystemDeadline
		c.Ticks = append(c.Ticks, c.open)
		c.open = waveSocketTick{}
		if bytes.Contains(next.Data, []byte(`"kind":"wave"`)) {
			var envelope struct {
				Data struct {
					Events []struct {
						Kind        string
						Frame, Wave int
					}
				}
			}
			if json.Unmarshal(next.Data, &envelope) == nil {
				for _, event := range envelope.Data.Events {
					if event.Kind == "wave" && event.Wave == 1 {
						c.FirstWaveEvents = append(c.FirstWaveEvents, event.Frame)
					}
				}
			}
		}
		return next, err
	}
	module.StreamView = func(match gameapi.Match, actor int, cursor string) (gameapi.StreamViewResult, error) {
		at := time.Now()
		view, err := stream(match, actor, cursor)
		us := time.Since(at).Microseconds()
		c.mu.Lock()
		c.Projections++
		c.ProjectionUs += us
		c.mu.Unlock()
		return view, err
	}
	return module
}

type waveSocketRun struct {
	Identity, Epoch, RoomID                                 string
	Teams                                                   []int
	PostWaveFrames, Moved, SharedRevisions, SharedChecksums int
	Peers                                                   []*waveSocketPeer
	Inputs                                                  []*waveSocketInput
	Snapshots                                               []waveSocketSnapshot
	Costs                                                   waveSocketCosts
	t                                                       *testing.T
	start                                                   time.Time
	inbox                                                   chan waveSocketRead
	operations                                              map[int]string
	checksums                                               map[[2]int]waveSocketDigest
}

func (r *waveSocketRun) require(ok bool, format string, args ...any) {
	r.t.Helper()
	if !ok {
		r.t.Fatalf(format, args...)
	}
}

func (r *waveSocketRun) open(person *client, seat int, name string) *waveSocketPeer {
	ctx, cancel := context.WithTimeout(r.t.Context(), 15*time.Second)
	defer cancel()
	url := "ws" + strings.TrimPrefix(person.base, "http") + "/api/ws?stream=1"
	conn, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: person.http, CompressionMode: websocket.CompressionDisabled})
	r.require(err == nil, "dial %s: %v", name, err)
	conn.SetReadLimit(2 << 20)
	lifetime, stop := context.WithCancel(r.t.Context())
	p := &waveSocketPeer{Name: name, Seat: seat, Revision: -1, FirstRevision: -1, Bytes: map[string]int{}, socket: conn, cancel: stop, done: make(chan struct{})}
	r.Peers = append(r.Peers, p)
	r.t.Cleanup(p.close)
	go func() {
		defer close(p.done)
		for {
			kind, body, err := conn.Read(lifetime)
			read := waveSocketRead{p, time.Since(r.start).Microseconds(), kind, body, err}
			select {
			case r.inbox <- read:
			case <-lifetime.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	r.wait(name+" metadata", 0, func() bool { return p.FirstRevision >= 0 })
	r.ping(p)
	return p
}

func (p *waveSocketPeer) close() {
	if p.closed {
		return
	}
	p.closed = true
	p.cancel()
	p.socket.CloseNow()
	<-p.done
}

func (r *waveSocketRun) ping(p *waveSocketPeer) {
	ctx, cancel := context.WithTimeout(r.t.Context(), 10*time.Second)
	defer cancel()
	start := time.Now()
	err := p.socket.Ping(ctx)
	p.PingUs = append(p.PingUs, time.Since(start).Microseconds())
	r.require(err == nil, "ping %s: %v", p.Name, err)
}

func (r *waveSocketRun) wait(label string, frames int, ready func() bool) {
	deadline := time.NewTimer(60*time.Second + time.Duration(frames)*50*time.Millisecond)
	defer deadline.Stop()
	for !ready() {
		select {
		case packet := <-r.inbox:
			if !packet.peer.closed {
				r.receive(packet)
			}
		case <-deadline.C:
			r.t.Fatal("timeout waiting for " + label)
		case <-r.t.Context().Done():
			r.t.Fatal(r.t.Context().Err())
		}
	}
}

func (r *waveSocketRun) through(target int, peers ...*waveSocketPeer) {
	r.wait(fmt.Sprintf("frame %d", target), max(0, target-peers[0].Frame), func() bool {
		for _, p := range peers {
			if p.Frame < target {
				return false
			}
		}
		return true
	})
}

func waveSocketLength(code byte) int {
	if code&128 != 0 {
		switch code & 127 {
		case 1, 6, 7, 13, 14, 23, 24, 30, 31, 32:
			return 0
		}
	}
	switch code & 127 {
	case 1, 3, 6, 8, 12, 13, 14, 23, 24, 25, 30, 31:
		return 12
	case 5, 7, 9, 16, 17, 21, 22, 26, 32:
		return 16
	case 2, 10, 11, 15, 18, 19, 20, 27, 28, 29, 33, 34, 35:
		return 20
	}
	return 0
}

func (r *waveSocketRun) receive(raw waveSocketRead) {
	p := raw.peer
	r.require(raw.err == nil && raw.kind == websocket.MessageText, "%s read: %v", p.Name, raw.err)
	var packet waveSocketEnvelope
	if err := json.Unmarshal(raw.body, &packet); err != nil {
		r.t.Fatal(err)
	}
	record := waveSocketMessage{Type: packet.Type, AtUs: raw.at, Bytes: len(raw.body)}
	if len(p.Messages) > 0 {
		record.GapUs = raw.at - p.Messages[len(p.Messages)-1].AtUs
	}
	p.Bytes[packet.Type] += record.Bytes
	defer func() { p.Messages = append(p.Messages, record) }()
	r.require(p.Revision >= 0 || packet.Type == "state", "%s missing initial state", p.Name)
	p.version = max(p.version, packet.Version)
	switch packet.Type {
	case "ack":
		order := p.inflight
		r.require(order != nil && order.Nonce == packet.Nonce, "%s unexpected ACK %s", p.Name, packet.Nonce)
		if err := json.Unmarshal(packet.Status, &order.Status); err != nil {
			r.t.Fatal(err)
		}
		order.AckUs = raw.at - order.SentUs
		p.inflight = nil
		return
	case "game":
		r.require(packet.RoomID == r.RoomID, "%s wrong game room", p.Name)
	case "state":
		room := packet.State.Room
		r.require(room.ID == r.RoomID && room.You == p.Seat, "%s incorrect room or seat", p.Name)
		p.version = max(p.version, room.Version)
		packet.Game = room.Game
	default:
		return
	}
	d := packet.Game.Data
	record.Frame, record.Revision, record.Checksum, record.Operations = d.Frame, d.Revision, d.Checksum, d.Operations
	r.require(d.Epoch == r.Epoch && !d.Recover && len(d.State) == 0 && len(d.Sequences) == 10 && d.Checksum != "" && d.Frame >= p.Frame && d.Revision >= p.Revision, "%s invalid stream at frame %d revision %d", p.Name, d.Frame, d.Revision)
	key := [2]int{d.Frame, d.Revision}
	if checksum, ok := r.checksums[key]; ok {
		r.require(checksum.value == d.Checksum, "authority diverged at %v", key)
		if checksum.seat != p.Seat && checksum.seat >= 0 {
			r.SharedChecksums++
			r.checksums[key] = waveSocketDigest{-1, d.Checksum}
		}
	} else {
		r.checksums[key] = waveSocketDigest{p.Seat, d.Checksum}
	}
	p.Frame, p.phase = d.Frame, d.Phase
	if p.Revision < 0 {
		r.require(d.Operations == "" && d.Revision >= 0, "%s replayed initial history", p.Name)
		p.FirstRevision, p.Revision, p.FirstSequences, p.Sequences = d.Revision, d.Revision, d.Sequences, slices.Clone(d.Sequences)
		return
	}
	payload, err := base64.StdEncoding.DecodeString(d.Operations)
	r.require(err == nil, "%s malformed operation payload", p.Name)
	record.OperationBytes = len(payload)
	p.Bytes["binaryOperations"] += len(payload)
	for len(payload) > 0 {
		size := waveSocketLength(payload[0])
		r.require(size > 0 && len(payload) >= size, "%s invalid operation at revision %d", p.Name, p.Revision+1)
		op := payload[:size]
		payload = payload[size:]
		actor, sequence, frame := int(op[1]), int(binary.LittleEndian.Uint32(op[4:])), int(binary.LittleEndian.Uint32(op[8:]))
		r.require(actor < 10 && sequence == p.Sequences[actor]+1 && frame > 0 && frame <= p.Frame+2, "%s seat %d sequence %d frame %d", p.Name, actor, sequence, frame)
		p.Sequences[actor] = sequence
		p.Revision++
		p.MaxOperationBytes = max(p.MaxOperationBytes, size)
		if old, ok := r.operations[p.Revision]; ok {
			r.require(old == string(op), "operation mismatch at revision %d", p.Revision)
			r.SharedRevisions++
		}
		r.operations[p.Revision] = string(op)
		if actor == 0 || actor == 5 {
			r.delivered(p, op, actor, sequence, frame, raw.at)
		}
	}
	r.require(p.Revision == d.Revision && slices.Equal(p.Sequences, d.Sequences), "%s missing operation at revision %d, got %d", p.Name, d.Revision, p.Revision)
}

func (r *waveSocketRun) delivered(p *waveSocketPeer, op []byte, actor, sequence, frame int, at int64) {
	for _, order := range r.Inputs {
		if order.Actor != actor || order.Sequence != sequence || order.Status >= 400 {
			continue
		}
		code := map[string]byte{"pick": 1, "move": 2, "stop": 3, "learn": 6, "hold": 12}[order.Command]
		if order.Queue {
			code |= 128
		}
		_, duplicate := order.DeliveryUs[p.Name]
		r.require(!duplicate && code == op[0] && int(binary.LittleEndian.Uint16(op[2:])) == order.Arg && at >= order.SentUs, "%s wrong operation for %s", p.Name, order.Nonce)
		if order.Command == "move" {
			r.require(int(int32(binary.LittleEndian.Uint32(op[12:]))) == order.X && int(int32(binary.LittleEndian.Uint32(op[16:]))) == order.Y, "move coordinates lost")
		}
		order.ExecuteFrame = frame
		order.DeliveryUs[p.Name] = at - order.SentUs
		return
	}
	r.t.Fatalf("unrequested human action from seat %d sequence %d", actor, sequence)
}

func (r *waveSocketRun) send(p *waveSocketPeer, sequence int, command string, arg, x, y int, queue, accept bool) int {
	nonce := fmt.Sprintf("dota-wave-%d-%08d", p.Seat, len(r.Inputs)+1)
	order := &waveSocketInput{Nonce: nonce, Actor: p.Seat, Command: command, Arg: arg, Sequence: sequence, X: x, Y: y, Queue: queue, DeliveryUs: map[string]int64{}}
	action := map[string]any{"type": "operation", "epoch": r.Epoch, "sequence": sequence, "command": command, "actor": 5 - p.Seat, "arg": arg}
	if command == "move" {
		action["x"], action["y"] = x, y
	}
	if queue {
		action["queue"] = true
	}
	payload, err := json.Marshal(map[string]any{"type": "input", "roomId": r.RoomID, "version": p.version, "nonce": nonce, "action": action})
	if err != nil {
		r.t.Fatal(err)
	}
	r.Inputs = append(r.Inputs, order)
	p.inflight = order
	p.Bytes["input"] += len(payload)
	ctx, cancel := context.WithTimeout(r.t.Context(), 10*time.Second)
	defer cancel()
	order.Bytes, order.SentUs = len(payload), time.Since(r.start).Microseconds()
	if err := p.socket.Write(ctx, websocket.MessageText, payload); err != nil {
		r.t.Fatal(err)
	}
	r.wait("ACK "+nonce, 0, func() bool { return p.inflight == nil })
	if !accept {
		r.require((order.Status == 400 || order.Status == 409) && len(order.DeliveryUs) == 0, "expected rejection for %s, got %d", nonce, order.Status)
		return 0
	}
	r.require(order.Status == 200, "input %s rejected with status %d", nonce, order.Status)
	r.wait("operation "+nonce, 0, func() bool {
		for _, peer := range r.Peers {
			if _, seen := order.DeliveryUs[peer.Name]; !peer.closed && !seen {
				return false
			}
		}
		return true
	})
	return order.ExecuteFrame
}

func (r *waveSocketRun) snapshot(person *client, seat int, label string) waveSocketSnapshot {
	req, err := http.NewRequestWithContext(r.t.Context(), "GET", person.base+"/api/rooms/"+r.RoomID+"/sync", nil)
	if err != nil {
		r.t.Fatal(err)
	}
	req.Header.Set("Accept-Encoding", "identity")
	start := time.Now()
	response, err := person.http.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	elapsed := time.Since(start).Microseconds()
	r.require(err == nil && response.StatusCode == 200, "checkpoint %s status=%d error=%v", label, response.StatusCode, err)
	var result struct {
		RoomID string
		Data   struct {
			Identity, Epoch        string
			Actor, Frame, Revision int
			State                  struct {
				Frame, Wave            int
				Sequences, PlayerTeams []int
				Draft                  struct{ Opening struct{ WaveAt, StockAt int } }
				Options                struct {
					Selection          string
					PreparationSeconds int
				}
				Units []waveSocketUnit
			}
		}
	}
	if err := json.Unmarshal(body, &result); err != nil {
		r.t.Fatal(err)
	}
	d := result.Data
	s := d.State
	if r.Epoch == "" {
		r.Identity, r.Epoch, r.Teams = d.Identity, d.Epoch, s.PlayerTeams
		r.require(len(r.Teams) == 10 && r.Teams[0] == 0 && r.Teams[5] == 1, "unexpected human factions %v", r.Teams)
	}
	r.require(result.RoomID == r.RoomID && d.Actor == seat && d.Identity != "" && d.Identity == r.Identity && d.Epoch != "" && d.Epoch == r.Epoch &&
		slices.Equal(s.PlayerTeams, r.Teams) && d.Frame == s.Frame && len(s.Sequences) == 10, "incorrect checkpoint identity for %s", label)
	r.require(s.Options.Selection == "ap" && s.Options.PreparationSeconds == 30 && s.Draft.Opening.WaveAt == waveSocketStart && s.Draft.Opening.StockAt == 300, "unexpected AP clock %s", label)
	sample := waveSocketSnapshot{Label: label, Actor: seat, Frame: d.Frame, Revision: d.Revision, Wave: s.Wave, AtUs: start.Sub(r.start).Microseconds(),
		ElapsedUs: elapsed, Bytes: len(body), Sequences: s.Sequences, Heroes: map[int]waveSocketUnit{}, Creeps: map[int]waveSocketUnit{}}
	for _, unit := range s.Units {
		switch unit.Kind {
		case "hero":
			sample.Heroes[unit.Actor] = unit
		case "creep":
			sample.Creeps[unit.ID] = unit
		}
	}
	r.Snapshots = append(r.Snapshots, sample)
	return sample
}

func (r *waveSocketRun) compare(revision int, sequences []int, peers ...*waveSocketPeer) {
	r.wait(fmt.Sprintf("prefix through revision %d", revision), 0, func() bool {
		for _, p := range peers {
			if p.Revision < revision {
				return false
			}
		}
		return true
	})
	prefix := make([]int, 10)
	for index := 1; index <= revision; index++ {
		op, ok := r.operations[index]
		r.require(ok, "missing reference revision %d", index)
		prefix[op[1]]++
	}
	r.require(slices.Equal(prefix, sequences), "sequence mismatch at %d: stream %v authority %v", revision, prefix, sequences)
}

func (r *waveSocketRun) checkHeroes(state waveSocketSnapshot) {
	r.require(len(state.Heroes) == 10 && state.Heroes[0].Key == "sven" && state.Heroes[5].Key == "warlock", "missing heroes in %s", state.Label)
	seen := map[string]bool{}
	for actor := range 10 {
		unit, ok := state.Heroes[actor]
		r.require(ok && unit.Team == r.Teams[actor] && !seen[unit.Key] && state.Sequences[actor] > 0, "invalid hero for seat %d: %v", actor, unit)
		seen[unit.Key] = true
	}
}

func (r *waveSocketRun) checkWave(first, after waveSocketSnapshot) {
	r.require(first.Frame >= waveSocketStart && after.Frame >= first.Frame+20 && first.Wave == 1 && after.Wave == 1 &&
		len(first.Creeps) == 24 && len(after.Creeps) == 24, "invalid wave observations %d (%d) and %d (%d)", first.Frame, len(first.Creeps), after.Frame, len(after.Creeps))
	groups := map[string]int{}
	for id, unit := range first.Creeps {
		groups[fmt.Sprintf("%d:%s:%s", unit.Team, unit.Lane, unit.Role)]++
		next, ok := after.Creeps[id]
		if ok && (next.X != unit.X || next.Y != unit.Y) && next.Team == unit.Team && next.Lane == unit.Lane && next.Role == unit.Role {
			r.Moved++
		}
	}
	for side := range 2 {
		for _, lane := range []string{"top", "middle", "bottom"} {
			key := fmt.Sprintf("%d:%s:", side, lane)
			r.require(groups[key+"melee"] == 3 && groups[key+"ranged"] == 1, "invalid wave groups %v", groups)
		}
	}
	r.require(r.Moved == 24, "only %d creeps moved", r.Moved)
	r.Costs.mu.Lock()
	events := slices.Clone(r.Costs.FirstWaveEvents)
	r.Costs.mu.Unlock()
	r.require(len(events) > 0 && !slices.ContainsFunc(events, func(frame int) bool { return frame != waveSocketStart }), "unexpected first-wave event frames %v", events)
}

func waveSocketClient(t *testing.T, url, name string) *client {
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &client{base: url, name: name, http: &http.Client{Jar: jar, Timeout: 30 * time.Second}}
}

func (r *waveSocketRun) exercise(host string) {
	t := r.t
	a, b := waveSocketClient(t, host, "wave-owner"), waveSocketClient(t, host, "wave-guest")
	login := map[string]any{"name": "波次验收客人", "password": "wave-guest-access"}
	a.request(t, "POST", "/api/login", map[string]any{"name": "波次验收房主", "password": "wave-owner-access"}, 200)
	b.request(t, "POST", "/api/register", map[string]any{"name": login["name"], "password": login["password"], "invite": "wave-invite"}, 200)
	created := a.request(t, "POST", "/api/rooms", map[string]any{"kind": "dota", "name": "十席平台首波", "capacity": 10,
		"options": map[string]any{"selection": "ap", "preparationSeconds": 30}}, 201)
	r.RoomID = created["id"].(string)
	for range 4 {
		a.command(t, "add_bot", nil, 200)
	}
	b.request(t, "POST", "/api/rooms/"+r.RoomID, map[string]any{"type": "join", "version": a.room(t)["version"], "nonce": "dota-wave-join-00001"}, 200)
	for range 4 {
		a.command(t, "add_bot", nil, 200)
	}
	for _, person := range []*client{a, b} {
		person.command(t, "ready", nil, 200)
	}
	a.command(t, "start", nil, 200)
	for i, person := range []*client{a, b} {
		loading := person.room(t)["loading"].(map[string]any)
		initial := r.snapshot(person, i*5, "loading")
		r.require(initial.Frame == 0 && initial.Revision == 0 && initial.Wave == 0, "premature clock or input")
		fields := map[string]any{"loadToken": loading["token"], "loadBuild": loading["build"], "loadClient": person.name}
		person.command(t, "load_begin", fields, 200)
		person.command(t, "load_ready", fields, 200)
	}
	left, right := r.open(a, 0, "sentinel"), r.open(b, 5, "scourge")
	r.require(left.FirstRevision == 0 && right.FirstRevision == 0 && left.Frame < 300 && right.Frame < 300, "lost initial draft")
	r.require(slices.Equal(left.FirstSequences, make([]int, 10)) && slices.Equal(left.FirstSequences, right.FirstSequences), "incorrect initial seat counters")
	r.send(left, 1, "pick", 0, 0, 0, false, false)
	locked := r.snapshot(a, 0, "locked")
	r.require(locked.Frame < 300 && locked.Revision == 0 && slices.Equal(locked.Sequences, make([]int, 10)), "stock consumed input")
	r.through(300, left, right)
	r.send(left, 1, "pick", 0, 0, 0, false, true)
	r.send(right, 1, "pick", 18, 0, 0, false, true)
	r.wait("ten selected heroes", 0, func() bool { return left.phase == "playing" && right.phase == "playing" })
	draft := r.snapshot(b, 5, "picked")
	r.checkHeroes(draft)
	r.send(left, 2, "learn", 0, 0, 0, false, true)
	r.send(right, 2, "learn", 0, 0, 0, false, true)
	f0 := r.send(left, 3, "move", 0, -6200, -6400, false, true)
	f5 := r.send(right, 3, "move", 0, 5990, 6006, false, true)
	r.send(right, 3, "stop", 0, 0, 0, false, false)
	r.through(max(f0, f5)+5, left, right)
	ready := r.snapshot(a, 0, "before-wave")
	r.require(ready.Frame < waveSocketStart && ready.Wave == 0 && len(ready.Creeps) == 0, "unexpected early wave or lost prep window")
	for _, seat := range []int{0, 5} {
		unit, base := ready.Heroes[seat], draft.Heroes[seat]
		r.require(ready.Sequences[seat] == 3 && len(unit.Skills) > 0 && unit.Skills[0] == 1 && (unit.X != base.X || unit.Y != base.Y), "missing actual movement or learning for %d", seat)
	}
	r.compare(ready.Revision, ready.Sequences, left, right)
	r.through(waveSocketStart, left, right)
	first := r.snapshot(b, 5, "first-wave")
	r.send(left, 4, "move", 0, -6050, -6200, true, true)
	r.send(right, 4, "move", 0, 5770, 5870, true, true)
	r.through(first.Frame+20, left, right)
	after := r.snapshot(a, 0, "wave-moved")
	r.checkWave(first, after)
	r.compare(after.Revision, after.Sequences, left, right)
	r.ping(left)
	r.ping(right)
	right.close()
	r.send(left, 5, "stop", 0, 0, 0, false, true)
	returning := waveSocketClient(t, host, "wave-return")
	returning.request(t, "POST", "/api/login", login, 200)
	resumed := r.open(returning, 5, "rejoined")
	r.require(resumed.Frame >= right.Frame && resumed.FirstRevision > right.Revision && resumed.FirstSequences[0] == 5 &&
		resumed.FirstSequences[5] == 4, "incorrect reconnection prefix")
	r.compare(resumed.FirstRevision, resumed.FirstSequences, left)
	restore := r.snapshot(returning, 5, "rejoined")
	r.checkHeroes(restore)
	r.compare(restore.Revision, restore.Sequences, left, resumed)
	r.through(waveSocketStart+r.PostWaveFrames, left, resumed)
	stop5 := r.send(resumed, 5, "hold", 0, 0, 0, false, true)
	stop0 := r.send(left, 6, "hold", 0, 0, 0, false, true)
	r.through(max(stop0, stop5), left, resumed)
	final := r.snapshot(returning, 5, "post-command")
	r.checkHeroes(final)
	r.compare(final.Revision, final.Sequences, left, resumed)
	r.require(final.Sequences[0] == 6 && final.Sequences[5] == 5 && final.Frame >= waveSocketStart+r.PostWaveFrames, "incorrect final sequence or frame")
	for _, seat := range []int{0, 5} {
		order := final.Heroes[seat].Order
		r.require(order != nil && order.Type == "hold", "seat %d did not execute hold", seat)
	}
	seats := returning.room(t)["seats"].([]any)
	r.require(len(seats) == 10, "seat count changed")
	for index, value := range seats {
		seat := value.(map[string]any)
		r.require((seat["bot"] == true) == (index != 0 && index != 5) && seat["autoPlay"] != true, "seat %d changed control", index)
	}
	r.require(r.SharedRevisions >= after.Revision+2 && r.SharedChecksums > 0, "insufficient overlapping stream evidence")
	r.ping(resumed)
}

func TestPlatformWaveSocket(t *testing.T) {
	if os.Getenv("DOTA_PLATFORM_WAVE_SOCKET") != "1" {
		t.Skip("set DOTA_PLATFORM_WAVE_SOCKET=1 for the real-time ten-seat room")
	}
	frames := 20
	if raw := os.Getenv("DOTA_PLATFORM_WAVE_FRAMES"); raw != "" {
		n, err := strconv.ParseUint(raw, 10, 31)
		if err != nil || n < 20 {
			t.Fatal("DOTA_PLATFORM_WAVE_FRAMES must be an integer of at least 20")
		}
		frames = int(n)
	}
	root, err := filepath.Abs("../../../.local/dota/validation/platform-perf/socket-wave")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	out, err := os.MkdirTemp(root, "run-")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(out, "result.json")
	t.Log("wave socket evidence", path)
	r := &waveSocketRun{t: t, start: time.Now(), PostWaveFrames: frames, inbox: make(chan waveSocketRead, 256), operations: map[int]string{}, checksums: map[[2]int]waveSocketDigest{}}
	completed := false
	t.Cleanup(func() {
		r.Costs.mu.Lock()
		defer r.Costs.mu.Unlock()
		raw, err := json.MarshalIndent(map[string]any{"passed": completed && !t.Failed(), "scope": "Real-time authenticated AP, 30s preparation, two scripted human sockets and eight bots",
			"elapsedUs": time.Since(r.start).Microseconds(), "run": r}, "", "  ")
		if err == nil {
			err = os.WriteFile(path, raw, 0644)
		}
		if err != nil {
			t.Error(err)
		}
	})
	database := filepath.Join(out, "database")
	if err = os.MkdirAll(database, 0700); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := os.RemoveAll(database); err != nil {
			t.Error(err)
		}
	})
	host, err := server.New(server.Config{DataDir: database, InviteCode: "wave-invite", AdminUsername: "波次验收房主", AdminPassword: "wave-owner-access",
		ClientLoading: true, Modules: []gameapi.Module{r.Costs.measure(r.start)}}, fstest.MapFS{"index.html": {Data: []byte("DotA wave socket")}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { host.Close() })
	server := httptest.NewServer(host.Handler())
	t.Cleanup(server.Close)
	r.exercise(server.URL)
	completed = true
}
