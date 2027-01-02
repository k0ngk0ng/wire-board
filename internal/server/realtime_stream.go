package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

// A memory response lets both transports use the same authenticated command
// rules, nonce deduplication and permissions. No loopback HTTP request.
type bufferedResponse struct {
	header  http.Header
	body    bytes.Buffer
	status  int
	pending streamReply
}

func (b *bufferedResponse) Header() http.Header {
	if b.header == nil {
		b.header = make(http.Header)
	}
	return b.header
}
func (b *bufferedResponse) WriteHeader(status int) { b.status = status }
func (b *bufferedResponse) Write(p []byte) (int, error) {
	if b.status == 0 {
		b.status = 200
	}
	return b.body.Write(p)
}

type streamInput struct {
	ServerInstance string          `json:"serverInstance,omitempty"`
	Type           string          `json:"type"`
	RoomID         string          `json:"roomId"`
	Version        int             `json:"version"`
	Nonce          string          `json:"nonce"`
	Action         json.RawMessage `json:"action"`
}
type streamAck struct {
	Durable bool   `json:"durable"`
	Type    string `json:"type"`
	Nonce   string `json:"nonce"`
	Status  int    `json:"status"`
	Version int    `json:"version,omitempty"`
	Error   string `json:"error,omitempty"`
}

type streamFrameNotice struct{ immediate bool }

type streamReply <-chan streamAck

func readyStreamReply(ack streamAck) streamReply {
	reply := make(chan streamAck, 1)
	reply <- ack
	return reply
}

type streamMessage struct {
	raw        []byte
	receivedAt time.Time
}

func (s *Server) streamCommand(r *http.Request, message streamMessage) streamReply {
	var input streamInput
	decoder := json.NewDecoder(bytes.NewReader(message.raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return readyStreamReply(streamAck{Type: "ack", Status: 400, Error: "无效实时输入"})
	}
	var trailing any
	if decoder.Decode(&trailing) != io.EOF || input.Type != "input" || len(input.RoomID) > 100 {
		return readyStreamReply(streamAck{Type: "ack", Nonce: input.Nonce, Status: 400, Error: "无效实时输入"})
	}
	s.mu.Lock()
	room := s.rooms[input.RoomID]
	supported := room != nil && s.modules[room.Kind].Realtime
	s.mu.Unlock()
	if room != nil && !supported {
		return readyStreamReply(streamAck{Type: "ack", Nonce: input.Nonce, Status: 400, Error: "该游戏不使用实时输入"})
	}
	body, _ := json.Marshal(map[string]any{"type": "action", "version": input.Version, "nonce": input.Nonce, "action": input.Action, "serverInstance": input.ServerInstance})
	request := r.Clone(context.WithValue(r.Context(), realtimeReceivedKey{}, message.receivedAt))
	request.Method = http.MethodPost
	request.Body = io.NopCloser(bytes.NewReader(body))
	request.ContentLength = int64(len(body))
	request.SetPathValue("id", input.RoomID)
	response := &bufferedResponse{}
	s.command(response, request)
	if response.pending != nil {
		return response.pending
	}
	ack := streamAck{Type: "ack", Nonce: input.Nonce, Status: response.status}
	var result struct {
		Version int    `json:"version"`
		Durable bool   `json:"durable"`
		Error   string `json:"error"`
	}
	_ = json.Unmarshal(response.body.Bytes(), &result)
	ack.Version, ack.Error, ack.Durable = result.Version, result.Error, result.Durable
	return readyStreamReply(ack)
}

// The high frequency packet deliberately excludes lobby, configuration, chat
// and room metadata. View is still computed per authenticated viewer; private
// data must never be shared between seats by a room-wide serialization cache.
type streamConnectionCursor struct {
	RoomID   string
	Viewer   int
	Value    string
	Envelope [sha256.Size]byte
}

func (c streamConnectionCursor) forViewer(room *Room, viewer int) string {
	if c.RoomID == room.ID && c.Viewer == viewer {
		return c.Value
	}
	return ""
}

type streamGameUnchanged struct{}

func streamEnvelopeFingerprint(packet map[string]any) ([sha256.Size]byte, error) {
	stable := make(map[string]any, len(packet))
	for key, value := range packet {
		if key != "version" && key != "serverNow" {
			stable[key] = value
		}
	}
	raw, err := json.Marshal(stable)
	return sha256.Sum256(raw), err
}

func (s *Server) streamGame(r *http.Request) (any, bool) {
	packet, _, ok := s.streamGameCursor(r, streamConnectionCursor{})
	return packet, ok
}

func (s *Server) stateModuleView(room *Room, viewer int, cursor *streamConnectionCursor) (map[string]any, error) {
	module := s.moduleSnapshot(room.Kind)
	if cursor == nil {
		return s.moduleView(room, viewer)
	}
	previous := cursor.forViewer(room, viewer)
	*cursor = streamConnectionCursor{}
	finishing := room.Status == "finished" && room.Module.Result != nil && previous != ""
	if !module.StreamViewOnState || (room.Status != "playing" && !finishing) {
		return s.moduleView(room, viewer)
	}
	match := *room.Module
	projection, err := module.StreamView(match, viewer, previous)
	if err == nil && projection.Unchanged && previous != "" {
		projection, err = module.StreamView(match, viewer, "")
	}
	if err != nil {
		return nil, err
	}
	if projection.Unchanged {
		return s.moduleView(room, viewer)
	}
	*cursor = streamConnectionCursor{RoomID: room.ID, Viewer: viewer, Value: projection.Cursor}
	return moduleViewData(room, match, projection.Data), nil
}

func (s *Server) streamGameCursor(r *http.Request, previous streamConnectionCursor) (any, streamConnectionCursor, bool) {
	s.mu.Lock()
	user, err := s.user(r)
	if err != nil {
		s.mu.Unlock()
		return nil, streamConnectionCursor{}, false
	}
	room := s.current(user.ID)
	if room == nil {
		room = s.watching(user.ID)
	}
	if room == nil || room.Module == nil || !s.modules[room.Kind].Realtime || room.Status != "playing" {
		s.mu.Unlock()
		return nil, streamConnectionCursor{}, true
	}
	module := s.modules[room.Kind]
	viewer := seatIndex(room, user.ID)
	envelope := func(view any) map[string]any {
		return map[string]any{"serverInstance": s.instance, "type": "game", "roomId": room.ID, "setupVersion": room.SetupVersion, "version": room.Version, "status": room.Status, "turnDeadline": room.TurnDeadline, "loading": room.loadingView(), "clockOffsetMs": room.ClockOffsetMS, "serverNow": time.Now().UnixMilli(), "game": view}
	}
	if module.StreamView == nil {
		// Existing games retain their original callback serialization contract.
		view, err := s.moduleView(room, viewer)
		packet := envelope(view)
		s.mu.Unlock()
		return packet, streamConnectionCursor{}, err == nil
	}
	next := streamConnectionCursor{RoomID: room.ID, Viewer: viewer}
	cursor := previous.forViewer(room, viewer)
	match := cloneModuleMatch(*room.Module)
	packet := map[string]any{
		"serverInstance": s.instance,
		"type":           "game",
		"roomId":         room.ID,
		"setupVersion":   float64(room.SetupVersion),
		"version":        float64(room.Version),
		"status":         room.Status,
		"turnDeadline":   float64(room.TurnDeadline),
		"loading":        room.loadingView(),
		"clockOffsetMs":  float64(room.ClockOffsetMS),
		"serverNow":      float64(time.Now().UnixMilli()),
		"game":           streamModuleViewData(room, match),
	}
	s.mu.Unlock()
	next.Envelope, err = streamEnvelopeFingerprint(packet)
	if err != nil {
		return nil, next, false
	}
	value, err := module.StreamView(match, viewer, cursor)
	if err != nil {
		return nil, next, false
	}
	if value.Unchanged {
		if cursor != "" && previous.RoomID == next.RoomID && previous.Viewer == next.Viewer && previous.Envelope == next.Envelope {
			return streamGameUnchanged{}, previous, true
		}
		if cursor != "" {
			value, err = module.StreamView(match, viewer, "")
			if err != nil {
				return nil, next, false
			}
		}
		if value.Unchanged {
			value.Data, err = module.View(match, viewer)
			value.Cursor = ""
			if err != nil {
				return nil, next, false
			}
		}
	}
	packet["game"].(map[string]any)["data"] = value.Data
	next.Value = value.Cursor
	return packet, next, true
}

// Copy every reference owned by Match without scanning or JSON-encoding the
// opaque game payload under the shared platform lock. Clone preserves nil vs
// explicit empty actor/attention slices, which have different host semantics.
func cloneModuleMatch(match gameapi.Match) gameapi.Match {
	match.Data = slices.Clone(match.Data)
	match.Actors = slices.Clone(match.Actors)
	match.TimeoutActors = slices.Clone(match.TimeoutActors)
	match.Attention = slices.Clone(match.Attention)
	match.Eliminated = slices.Clone(match.Eliminated)
	match.Log = slices.Clone(match.Log)
	if match.Result != nil {
		result := *match.Result
		result.Ranks = slices.Clone(result.Ranks)
		result.Winners = slices.Clone(result.Winners)
		result.Scores = slices.Clone(result.Scores)
		result.Details = slices.Clone(result.Details)
		match.Result = &result
	}
	return match
}

func disableStreamCompression(r *http.Request) bool {
	if strings.Contains(strings.ToLower(strings.Join(r.Header.Values("Sec-WebSocket-Extensions"), ",")), "x-webkit-deflate-frame") {
		return true
	}
	agent := strings.ToLower(r.Header.Get("User-Agent"))
	if strings.Contains(agent, "iphone") || strings.Contains(agent, "ipad") || strings.Contains(agent, "ipod") || strings.Contains(agent, "crios/") || strings.Contains(agent, "fxios/") || strings.Contains(agent, "edgios/") || strings.Contains(agent, "opios/") || strings.Contains(agent, "cfnetwork/") {
		return true
	}
	return strings.Contains(agent, "applewebkit/") && !strings.Contains(agent, "chrome/") && !strings.Contains(agent, "chromium/") && !strings.Contains(agent, "android") && !strings.Contains(agent, "edg/") && !strings.Contains(agent, "opr/")
}

func streamAcceptOptions(r *http.Request) *websocket.AcceptOptions {
	if disableStreamCompression(r) {
		return &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled}
	}
	return &websocket.AcceptOptions{CompressionMode: websocket.CompressionNoContextTakeover, CompressionThreshold: 128}
}

func (s *Server) streamSocket(w http.ResponseWriter, r *http.Request, user User) {
	conn, err := websocket.Accept(w, r, streamAcceptOptions(r))
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(16 * 1024)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	r = r.WithContext(ctx)
	changed, frames := make(chan struct{}, 1), make(chan streamFrameNotice, 1)
	networkChanged := make(chan struct{}, 1)
	replies := make(chan streamReply, 8)
	inputs := make(chan streamMessage, 32)
	s.mu.Lock()
	if s.streamFrames == nil {
		s.streamFrames = make(map[chan struct{}]chan streamFrameNotice)
	}
	if s.streamNetworks == nil {
		s.streamNetworks = make(map[chan struct{}]chan struct{})
		s.networkSamples = make(map[chan struct{}]networkSample)
	}
	s.watchers[changed], s.connections[changed], s.streamFrames[changed] = true, user.ID, frames
	s.streamNetworks[changed] = networkChanged
	s.trackPlayerConnection(changed, r)
	s.seen(user.ID)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.watchers, changed)
		delete(s.connections, changed)
		delete(s.streamFrames, changed)
		delete(s.streamNetworks, changed)
		delete(s.networkSamples, changed)
		s.untrackPlayerConnection(changed, user.ID, time.Now())
		s.notifyNetwork(user.ID)
		s.mu.Unlock()
	}()
	go func() {
		defer cancel()
		for {
			kind, raw, err := conn.Read(ctx)
			if err != nil || kind != websocket.MessageText {
				return
			}
			select {
			case inputs <- streamMessage{raw: raw, receivedAt: time.Now()}:
			case <-ctx.Done():
				return
			}
		}
	}()
	go func() {
		for {
			var message streamMessage
			select {
			case <-ctx.Done():
				return
			case message = <-inputs:
			}
			if ctx.Err() != nil {
				return
			}
			reply := s.streamCommand(r, message)
			select {
			case replies <- reply:
			case <-ctx.Done():
				return
			}
		}
	}()
	write := func(packet any) bool {
		raw, err := json.Marshal(packet)
		if err != nil {
			return false
		}
		writeCtx, stop := context.WithTimeout(ctx, 5*time.Second)
		defer stop()
		return conn.Write(writeCtx, websocket.MessageText, raw) == nil
	}
	cursor := streamConnectionCursor{}
	state := func() bool {
		next := cursor
		status, raw := s.statePayload(r, &next)
		if status != http.StatusOK {
			return false
		}
		if !write(struct {
			Type  string          `json:"type"`
			State json.RawMessage `json:"state"`
		}{"state", raw}) {
			return false
		}
		cursor = next
		return true
	}
	if !state() {
		return
	}
	go s.measureNetwork(ctx, cancel, conn, r, changed, user.ID)
	// A single pending frame always refers to current state. Slow clients cannot
	// accumulate an unbounded queue of old snapshots or hold the platform lock.
	push := time.NewTicker(50 * time.Millisecond)
	defer push.Stop()
	pending := false
	pushFrame := func() bool {
		pending = false
		packet, nextCursor, valid := s.streamGameCursor(r, cursor)
		if !valid {
			return false
		}
		if _, unchanged := packet.(streamGameUnchanged); unchanged {
			return true
		}
		if packet == nil {
			return state()
		}
		if !write(packet) {
			return false
		}
		cursor = nextCursor
		return true
	}
	nextReply := replies
	var pendingAck streamReply
	for {
		select {
		case <-ctx.Done():
			return
		case pendingAck = <-nextReply:
			nextReply = nil
		case ack := <-pendingAck:
			if !write(ack) {
				return
			}
			pendingAck = nil
			nextReply = replies
		case <-networkChanged:
			packet, valid := s.networkPacket(r, changed)
			if !valid || !write(packet) {
				return
			}
		case <-changed:
			if !state() {
				return
			}
			pending = false
		case frame := <-frames:
			pending = true
			if frame.immediate && !pushFrame() {
				return
			}
		case <-push.C:
			if pending && !pushFrame() {
				return
			}
		}
	}
}

// Match the existing moduleView envelope without invoking game code under the lock.
func streamModuleViewData(r *Room, match gameapi.Match) map[string]any {
	attention := match.Attention
	if attention == nil {
		attention = match.Actors
	}
	actors := match.Actors
	deadline := match.SystemDeadline
	if match.PrivateSystemDeadline {
		deadline = 0
	}
	if deadline > 0 {
		deadline += r.ClockOffsetMS
	}
	if r.Loading != nil || r.OfflineAtMS > 0 {
		actors = []int{}
		attention = []int{}
		deadline = 0
	}
	view := map[string]any{"kind": r.Kind, "data": nil, "actors": slices.Clone(actors), "attention": slices.Clone(attention), "eliminated": slices.Clone(match.Eliminated), "systemDeadline": float64(deadline), "finished": match.Result != nil, "winners": slices.Clone(r.Game.Winners), "log": slices.Clone(r.Game.Log), "phase": "module", "turn": float64(r.Game.Turn), "round": float64(1)}
	if match.Restartable {
		view["restartable"] = true
	}
	if match.Paused {
		view["paused"] = true
		view["pauseExpiresAt"] = float64(r.idleDeadline().UnixMilli())
	}
	if r.OfflineAtMS > 0 {
		view["paused"] = true
	}
	return view
}
