package dotatest

import (
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	dota "github.com/k0ngk0ng/wire-board/games/dota/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type streamSummary struct {
	Epoch      string          `json:"epoch"`
	Actor      int             `json:"actor"`
	Frame      int             `json:"frame"`
	Revision   int             `json:"revision"`
	Sequences  []int           `json:"sequences"`
	Operations string          `json:"operations"`
	Recover    bool            `json:"recover"`
	State      json.RawMessage `json:"state"`
}

type platformSocketPacket struct {
	Type    string
	Nonce   string
	Status  json.RawMessage
	Version int
	Game    struct{ Data streamSummary }
	State   struct {
		Room struct {
			You     int
			Version int
			ID      string
			Game    struct{ Data streamSummary }
		}
	}
}

type socketFrame struct {
	kind websocket.MessageType
	body []byte
	err  error
}

type socketProbe struct {
	conn              *websocket.Conn
	inbox             <-chan socketFrame
	roomID            string
	epoch             string
	version           int
	revision          int
	seat              int
	frame             int
	sequences         []int
	ackOffset         int
	Received          int   `json:"receivedOperations"`
	GameBytes         int   `json:"gameMessageBytes"`
	OperationBytes    int   `json:"binaryOperationBytes"`
	InputBytes        int   `json:"inputMessageBytes"`
	MaxOperationBytes int   `json:"maxOperationBytes"`
	Acks              int   `json:"acknowledgements"`
	GapRevisions      []int `json:"gapRevisions"`
}

func openPlatformSocket(t *testing.T, player *client, roomID string, seat int) *socketProbe {
	t.Helper()
	url := "ws" + strings.TrimPrefix(player.base, "http") + "/api/ws?stream=1"
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: player.http})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	conn.SetReadLimit(2 << 20)
	inbox := make(chan socketFrame, 32)
	lifetime := t.Context()
	go func() {
		for {
			kind, body, err := conn.Read(lifetime)
			select {
			case inbox <- socketFrame{kind, body, err}:
			case <-lifetime.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	probe := &socketProbe{conn: conn, inbox: inbox, roomID: roomID, seat: seat}
	first, _ := probe.read(t, ctx)
	room := first.State.Room
	data := room.Game.Data
	if first.Type != "state" || room.ID != roomID || room.You != seat || data.Epoch == "" || data.Operations != "" || len(data.State) != 0 || len(data.Sequences) != 2 || data.Recover {
		t.Fatal("connection did not start with the expected public room metadata")
	}
	probe.epoch, probe.version, probe.revision, probe.frame = data.Epoch, room.Version, data.Revision, data.Frame
	probe.sequences, probe.ackOffset = data.Sequences, data.Sequences[seat]
	return probe
}

func (p *socketProbe) read(t *testing.T, ctx context.Context) (platformSocketPacket, int) {
	t.Helper()
	var frame socketFrame
	select {
	case frame = <-p.inbox:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if frame.err != nil {
		t.Fatal(frame.err)
	}
	var packet platformSocketPacket
	if frame.kind != websocket.MessageText {
		t.Fatal("expected a text stream envelope")
	}
	if err := json.Unmarshal(frame.body, &packet); err != nil {
		t.Fatal(err)
	}
	return packet, len(frame.body)
}

func (p *socketProbe) send(t *testing.T, sequence int, command string) {
	t.Helper()
	action := map[string]any{"type": "operation", "epoch": p.epoch, "sequence": sequence, "command": command}
	if command == "pick" {
		action["arg"] = p.seat
	} else if command == "move" {
		action["x"] = -1200 + sequence
		action["y"] = 512
		action["queue"] = sequence > 2
	}
	body, err := json.Marshal(map[string]any{
		"type": "input", "roomId": p.roomID, "version": p.version,
		"nonce": fmt.Sprintf("transport-seat-%d-%08d", p.seat, sequence), "action": action,
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	if err := p.conn.Write(ctx, websocket.MessageText, body); err != nil {
		t.Fatal(err)
	}
	p.InputBytes += len(body)
}

func (p *socketProbe) receiveThrough(t *testing.T, revision, acknowledgements int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	for p.revision < revision || p.Acks < acknowledgements {
		packet, n := p.read(t, ctx)
		switch packet.Type {
		case "ack":
			if string(packet.Status) != "200" || packet.Nonce != fmt.Sprintf("transport-seat-%d-%08d", p.seat, p.ackOffset+p.Acks+1) {
				t.Fatalf("seat %d invalid acknowledgement %s %s", p.seat, packet.Status, packet.Nonce)
			}
			p.Acks++
		case "game", "state":
			data := packet.Game.Data
			if packet.Type == "state" {
				room := packet.State.Room
				if room.ID != p.roomID || room.You != p.seat {
					t.Fatal("a full state changed the authenticated seat")
				}
				p.version = room.Version
				data = room.Game.Data
			} else {
				p.GameBytes += n
			}
			if data.Epoch != p.epoch || data.Revision < p.revision || data.Frame < p.frame || data.Recover || len(data.State) > 0 {
				t.Fatalf("unexpected snapshot, recovery, or rewind on seat %d", p.seat)
			}
			payload, err := base64.StdEncoding.DecodeString(data.Operations)
			if err != nil {
				t.Fatal(err)
			}
			p.OperationBytes += len(payload)
			count := 0
			for len(payload) > 0 {
				if len(payload) < 12 {
					t.Fatal("truncated stream header")
				}
				length := 12
				if payload[0]&0x7f == 2 {
					length = 20
				}
				actor := int(payload[1])
				seq := int(binary.LittleEndian.Uint32(payload[4:]))
				if len(payload) < length || actor >= len(p.sequences) || seq != p.sequences[actor]+1 {
					t.Fatal("invalid stream operation")
				}
				p.sequences[actor] = seq
				if length == 20 && ((payload[0]&0x80 != 0) != (seq > 2) || int(int32(binary.LittleEndian.Uint32(payload[12:]))) != -1200+seq || binary.LittleEndian.Uint32(payload[16:]) != 512) {
					t.Fatal("queued command lost its flag or its coordinates")
				}
				p.MaxOperationBytes = max(p.MaxOperationBytes, length)
				payload = payload[length:]
				count++
			}
			p.Received += count
			if count != data.Revision-p.revision || !slices.Equal(p.sequences, data.Sequences) {
				p.GapRevisions = append(p.GapRevisions, data.Revision)
			}
			p.revision, p.frame = data.Revision, data.Frame
		}
		p.version = max(p.version, packet.Version)
	}
}

func TestPlatformSocketContinuity(t *testing.T) {
	out := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-transport")
	module := dota.Module()
	timer := module.OnTimer
	type timing struct {
		EndFrame  int   `json:"endFrame"`
		ElapsedUs int64 `json:"elapsedUs"`
		Waiting   bool  `json:"waiting"`
	}
	var ticks []timing
	module.OnTimer = func(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
		began := time.Now()
		next, err := timer(ctx, match)
		tick := timing{ElapsedUs: time.Since(began).Microseconds(), Waiting: ctx.YieldRequested != nil && ctx.YieldRequested()}
		var envelope struct{ Data struct{ Frame int } }
		if json.Unmarshal(next.Data, &envelope) == nil {
			tick.EndFrame = envelope.Data.Frame
		}
		ticks = append(ticks, tick)
		return next, err
	}
	t.Cleanup(func() {
		raw, err := json.MarshalIndent(ticks, "", "  ")
		if err != nil {
			t.Error(err)
		} else if err = os.WriteFile(filepath.Join(out, "socket-timers.json"), raw, 0644); err != nil {
			t.Error(err)
		}
	})
	a, b, _, roomID := newPlatformMatch(t, out, module)
	for _, player := range []*client{a, b} {
		gate := player.room(t)["loading"].(map[string]any)
		fields := map[string]any{"loadToken": gate["token"], "loadBuild": gate["build"], "loadClient": player.name}
		player.command(t, "load_begin", fields, 200)
		player.command(t, "load_ready", fields, 200)
	}
	report := map[string]any{"scope": "Two authenticated loopback WebSockets, paused application processing with active heartbeats, and seat reconnection"}
	defer func() {
		report["passed"] = !t.Failed()
		raw, err := json.MarshalIndent(report, "", "  ")
		if err != nil {
			t.Error(err)
			return
		}
		if err := os.WriteFile(filepath.Join(out, "sockets.json"), raw, 0644); err != nil {
			t.Error(err)
		}
	}()
	report["tavernOpeningFrame"] = awaitTavernStock(t, a, 0)
	fast := openPlatformSocket(t, a, roomID, 0)
	report["fast"] = fast
	fast.send(t, 1, "pick")
	fast.receiveThrough(t, 1, 1)
	slow := openPlatformSocket(t, b, roomID, 1)
	report["paused"] = slow
	slow.send(t, 1, "pick")
	slow.receiveThrough(t, 2, 1)
	fast.receiveThrough(t, 2, 1)
	burstStart := time.Now()
	for seq := 2; seq <= 7; seq++ {
		fast.send(t, seq, "move")
	}
	func() {
		defer func() {
			report["burst"] = map[string]any{
				"elapsedUs":    time.Since(burstStart).Microseconds(),
				"acknowledged": fast.Acks - 1, "delivered": fast.revision - 2, "sent": 6,
			}
		}()
		fast.receiveThrough(t, 8, 7)
	}()
	if slow.revision != 2 {
		t.Fatal("the paused client was consumed during the burst")
	}
	slow.receiveThrough(t, 8, 1)
	slow.conn.CloseNow()
	fast.send(t, 8, "stop")
	fast.receiveThrough(t, 9, 8)
	rejoined := openPlatformSocket(t, b, roomID, 1)
	report["rejoined"] = rejoined
	if rejoined.revision != 9 || rejoined.epoch != slow.epoch {
		t.Fatal("reconnect lost the latest revision or changed identity")
	}
	fast.send(t, 9, "hold")
	fast.receiveThrough(t, 10, 9)
	rejoined.receiveThrough(t, 10, 0)
	rejoined.send(t, 2, "move")
	rejoined.receiveThrough(t, 11, 1)
	fast.receiveThrough(t, 11, 9)
	recovery := b.snapshot(t)
	raw, err := json.Marshal(recovery)
	if err != nil {
		t.Fatal(err)
	}
	report["recoveryDataBytes"] = len(raw)
	var snapshot streamSummary
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Actor != 1 || snapshot.Epoch != fast.epoch || snapshot.Revision != 11 || snapshot.Frame < max(fast.frame, rejoined.frame) {
		t.Fatal("explicit recovery returned a different match or seat")
	}
	report["finalSequences"] = fast.sequences
	for _, seat := range b.room(t)["seats"].([]any) {
		if seat.(map[string]any)["autoPlay"] == true {
			t.Fatal("a human seat was handed to automation")
		}
	}
	for _, probe := range []*socketProbe{fast, slow, rejoined} {
		if len(probe.GapRevisions) > 0 {
			t.Errorf("seat %d missing streamed operations at %v", probe.seat, probe.GapRevisions)
		}
	}
	if fast.Received != 11 || slow.Received != 7 || rejoined.Received != 2 || !slices.Equal(fast.sequences, []int{9, 2}) || !slices.Equal(fast.sequences, rejoined.sequences) {
		t.Errorf("operation counts %d/%d/%d", fast.Received, slow.Received, rejoined.Received)
	}
}
