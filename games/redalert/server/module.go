package redalert

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/k0ngk0ng/wire-board/games/redalert/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

var actionKinds = []string{"select", "command", "build", "hold", "cancel", "placement", "place", "stop", "area", "sell", "repair", "guard", "scatter", "selectAdd", "dismiss", "forceAttack", "forceMove", "special"}

type Input struct {
	Epoch    string             `json:"epoch"`
	Sequence int64              `json:"sequence"`
	Action   engine.WorldAction `json:"action"`
}

type Command struct {
	Frame    int
	Actor    int
	Sequence int64
	Action   engine.WorldAction
}

type queuedInput struct {
	Input
	ReceivedAt int64 `json:"receivedAt"`
}

type View struct {
	TickRate     int       `json:"t,omitempty"`
	HistoryFloor int       `json:"b,omitempty"`
	Map          string    `json:"m,omitempty"`
	Visible      []byte    `json:"v,omitempty"`
	Perspective  int       `json:"p,omitempty"`
	Epoch        string    `json:"e"`
	Actor        int       `json:"a"`
	Frame        int       `json:"f"`
	Received     int64     `json:"r"`
	Applied      int64     `json:"s"`
	Rejected     int64     `json:"x,omitempty"`
	Alive        int       `json:"l"`
	Commands     []Command `json:"c,omitempty"`
	Resync       bool      `json:"resync,omitempty"`
	Digest       string    `json:"h,omitempty"`
	DigestFrame  int       `json:"hf,omitempty"`
}

type SyncView struct {
	View       View   `json:"view"`
	Checkpoint []byte `json:"checkpoint,omitempty"`
}

type state struct {
	TickRate        int               `json:"tickRate,omitempty"`
	Map             string            `json:"map,omitempty"`
	Epoch           string            `json:"epoch"`
	Players         int               `json:"players"`
	Teams           []int             `json:"teams"`
	Frame           int               `json:"frame"`
	Anchor          int64             `json:"anchor"`
	Checkpoint      json.RawMessage   `json:"checkpoint"`
	CheckpointFrame int               `json:"checkpointFrame,omitempty"`
	Received        []int64           `json:"received"`
	Applied         []int64           `json:"applied"`
	Rejected        []int64           `json:"rejected"`
	Queues          [][]queuedInput   `json:"queues"`
	Bots            []engine.BotState `json:"bots"`
	Automated       []bool            `json:"automated"`
	History         []Command         `json:"history"`
	HistoryFloor    int               `json:"historyFloor"`
	Alive           int               `json:"alive"`
	Ranks           []int             `json:"ranks"`
	Digest          string            `json:"digest"`
	DigestFrame     int               `json:"digestFrame"`
}

type stateHeader struct {
	TickRate        int               `json:"tickRate,omitempty"`
	Map             string            `json:"map,omitempty"`
	Epoch           string            `json:"epoch"`
	Players         int               `json:"players"`
	Teams           []int             `json:"teams"`
	Frame           int               `json:"frame"`
	Anchor          int64             `json:"anchor"`
	CheckpointFrame int               `json:"checkpointFrame,omitempty"`
	Received        []int64           `json:"received"`
	Applied         []int64           `json:"applied"`
	Rejected        []int64           `json:"rejected"`
	Queues          [][]queuedInput   `json:"queues"`
	Bots            []engine.BotState `json:"bots"`
	Automated       []bool            `json:"automated"`
	History         []Command         `json:"history"`
	HistoryFloor    int               `json:"historyFloor"`
	Alive           int               `json:"alive"`
	Ranks           []int             `json:"ranks"`
	Digest          string            `json:"digest"`
	DigestFrame     int               `json:"digestFrame"`
}

var trailingCheckpointKey = []byte(`,"checkpoint":`)

func splitTrailingCheckpoint(raw []byte) ([]byte, json.RawMessage, bool) {
	if len(raw) < 170 || raw[0] != '{' || raw[len(raw)-1] != '}' || raw[len(raw)-2] != '"' {
		return nil, nil, false
	}
	limit := len(raw)
	if limit > 131072 {
		limit = 131072
	}
	marker := bytes.Index(raw[:limit], trailingCheckpointKey)
	if marker <= 0 {
		return nil, nil, false
	}
	valueStart := marker + len(trailingCheckpointKey)
	valueEnd := len(raw) - 1
	if valueEnd-valueStart < 154 || raw[valueStart] != '"' {
		return nil, nil, false
	}
	body := raw[valueStart+1 : valueEnd-1]
	if bytes.IndexByte(body, '"') >= 0 || bytes.IndexByte(body, '\\') >= 0 {
		return nil, nil, false
	}
	return raw[:marker], json.RawMessage(raw[valueStart:valueEnd]), true
}

func isQuotedBase64(raw json.RawMessage) bool {
	if len(raw) < 154 || raw[0] != '"' || raw[len(raw)-1] != '"' {
		return false
	}
	body := raw[1 : len(raw)-1]
	return bytes.IndexByte(body, '"') < 0 && bytes.IndexByte(body, '\\') < 0
}

type streamState struct {
	TickRate     int       `json:"tickRate,omitempty"`
	Map          string    `json:"map,omitempty"`
	Epoch        string    `json:"epoch"`
	Players      int       `json:"players"`
	Frame        int       `json:"frame"`
	Received     []int64   `json:"received"`
	Applied      []int64   `json:"applied"`
	Rejected     []int64   `json:"rejected"`
	History      []Command `json:"history"`
	HistoryFloor int       `json:"historyFloor"`
	Alive        int       `json:"alive"`
	Digest       string    `json:"digest"`
	DigestFrame  int       `json:"digestFrame"`
}

type cachedWorld struct {
	mu      sync.Mutex
	removed bool
	epoch   string
	frame   int
	tag     [32]byte
	world   *engine.World
}

type worldCache struct {
	mu      sync.Mutex
	entries []*cachedWorld
}

type browserCheckpointCache struct {
	mu    sync.Mutex
	epoch string
	frame int
	tag   [32]byte
	body  []byte
}

func encodeCheckpoint(raw []byte) json.RawMessage {
	encoded := make([]byte, base64.StdEncoding.EncodedLen(len(raw))+2)
	encoded[0] = '"'
	base64.StdEncoding.Encode(encoded[1:len(encoded)-1], raw)
	encoded[len(encoded)-1] = '"'
	return encoded
}

func decodeCheckpoint(raw json.RawMessage) ([]byte, error) {
	if len(raw) < 154 || raw[0] != '"' || raw[len(raw)-1] != '"' {
		return nil, errors.New("红警存档格式无效")
	}
	return base64.StdEncoding.DecodeString(string(raw[1 : len(raw)-1]))
}

func checkpointTag(checkpoint json.RawMessage) ([32]byte, bool) {
	var tag [32]byte
	if len(checkpoint) < 154 || checkpoint[0] != '"' || checkpoint[len(checkpoint)-1] != '"' {
		return tag, false
	}
	return sha256.Sum256(checkpoint[len(checkpoint)-64:]), true
}

func (c *worldCache) checkout(epoch string, frame int, checkpoint json.RawMessage) (*engine.World, bool) {
	tag, ok := checkpointTag(checkpoint)
	if !ok {
		return nil, false
	}
	var matched *cachedWorld
	c.mu.Lock()
	for index, entry := range c.entries {
		if entry.epoch == epoch && entry.frame == frame && entry.tag == tag {
			c.entries = append(c.entries[:index], c.entries[index+1:]...)
			matched = entry
			break
		}
	}
	c.mu.Unlock()
	if matched == nil {
		return nil, false
	}
	matched.mu.Lock()
	matched.removed = true
	world := matched.world
	matched.mu.Unlock()
	return world, true
}

func (c *worldCache) read(epoch string, frame int, checkpoint json.RawMessage, fn func(*engine.World) error) (bool, error) {
	tag, ok := checkpointTag(checkpoint)
	if !ok {
		return false, nil
	}
	var matched *cachedWorld
	c.mu.Lock()
	for _, entry := range c.entries {
		if entry.epoch == epoch && entry.frame == frame && entry.tag == tag {
			matched = entry
			break
		}
	}
	c.mu.Unlock()
	if matched == nil {
		return false, nil
	}
	matched.mu.Lock()
	defer matched.mu.Unlock()
	if matched.removed || matched.frame != frame || matched.tag != tag {
		return false, nil
	}
	return true, fn(matched.world)
}

func (c *worldCache) checkin(ctx context.Context, epoch string, frame int, checkpoint json.RawMessage, world *engine.World) {
	tag, ok := checkpointTag(checkpoint)
	if !ok || world == nil {
		if world != nil {
			world.Close(ctx)
		}
		return
	}
	var stale []*cachedWorld
	c.mu.Lock()
	kept := c.entries[:0]
	for _, entry := range c.entries {
		if entry.epoch == epoch {
			stale = append(stale, entry)
		} else {
			kept = append(kept, entry)
		}
	}
	c.entries = append(kept, &cachedWorld{epoch: epoch, frame: frame, tag: tag, world: world})
	for len(c.entries) > 2 {
		stale = append(stale, c.entries[0])
		c.entries = c.entries[1:]
	}
	c.mu.Unlock()
	for _, old := range stale {
		old.mu.Lock()
		old.removed = true
		old.world.Close(ctx)
		old.mu.Unlock()
	}
}

func (c *worldCache) close(ctx context.Context) {
	c.mu.Lock()
	items := c.entries
	c.entries = nil
	c.mu.Unlock()
	for _, entry := range items {
		entry.mu.Lock()
		entry.removed = true
		entry.world.Close(ctx)
		entry.mu.Unlock()
	}
}

type adapter struct {
	factory      *engine.WorldFactory
	observations *observationCache
	worlds       *worldCache
	syncCache    *browserCheckpointCache
}

func (command Command) MarshalJSON() ([]byte, error) {
	kind := -1
	for index, name := range actionKinds {
		if name == command.Action.Kind {
			kind = index
		}
	}
	if kind < 0 {
		return nil, errors.New("unknown redalert operation")
	}
	a := command.Action
	values := []int64{int64(command.Frame), int64(command.Actor), command.Sequence, int64(kind), int64(a.ObjectType), int64(a.ID), int64(a.X), int64(a.Y), int64(a.X2), int64(a.Y2)}
	if len(a.Units) > 0 {
		if len(a.Units) > 64 {
			return nil, errors.New("redalert command contains too many units")
		}
		values = append(values, int64(len(a.Units)))
		for _, unit := range a.Units {
			values = append(values, int64(unit[0]), int64(unit[1]))
		}
	} else {
		for len(values) > 4 && values[len(values)-1] == 0 {
			values = values[:len(values)-1]
		}
	}
	return json.Marshal(values)
}

func (command *Command) UnmarshalJSON(raw []byte) error {
	var values []int64
	if err := json.Unmarshal(raw, &values); err != nil || len(values) < 4 || len(values) > 139 {
		return errors.New("invalid redalert operation tuple")
	}
	var units []engine.UnitRef
	if len(values) > 10 {
		count := values[10]
		if count < 1 || count > 64 || len(values) != 11+int(count)*2 {
			return errors.New("invalid redalert unit collection")
		}
		for index := 0; index < int(count); index++ {
			typeID, id := values[11+index*2], values[12+index*2]
			if typeID < 0 || typeID > 40 || id < 0 || id > 65535 {
				return errors.New("invalid redalert unit identity")
			}
			units = append(units, [2]int{int(typeID), int(id)})
		}
		values = values[:10]
	} else {
		values = append(values, make([]int64, 10-len(values))...)
	}
	if values[0] < 0 || values[0] > 1296000 || values[1] < 0 || values[1] > 7 || values[2] < 0 || values[2] > 1<<53-1 || values[3] < 0 || values[3] >= int64(len(actionKinds)) {
		return errors.New("invalid redalert operation identity")
	}
	for _, value := range values[4:] {
		if value < 0 || value > 65535 {
			return errors.New("invalid redalert operation value")
		}
	}
	*command = Command{Frame: int(values[0]), Actor: int(values[1]), Sequence: values[2], Action: engine.WorldAction{Units: units, Kind: actionKinds[values[3]], ObjectType: int(values[4]), ID: int(values[5]), X: int(values[6]), Y: int(values[7]), X2: int(values[8]), Y2: int(values[9])}}
	return nil
}

func strict(raw []byte, value any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		return err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return errors.New("请求包含多余内容")
	}
	return nil
}

func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	if players < 2 || players > 8 {
		return nil, errors.New("红警支持 2～8 个席位")
	}
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	var options *engine.WorldOptions
	if err := strict(raw, &options); err != nil || options == nil {
		return nil, errors.New("无效的红警房间选项")
	}
	if len(options.Factions) > 8 || len(options.Teams) > 8 || options.Factions != nil && options.Teams != nil && len(options.Factions) != len(options.Teams) {
		return nil, errors.New("阵营和队伍数量须与席位一致")
	}
	for _, faction := range options.Factions {
		if faction < 0 || faction > 1 {
			return nil, errors.New("无效的阵营")
		}
	}
	for _, team := range options.Teams {
		if team < 0 || team > 7 {
			return nil, errors.New("无效的队伍")
		}
	}
	slots := max(players, len(options.Factions), len(options.Teams))
	normalized, err := engine.NormalizeWorldOptions(slots, *options)
	if err != nil {
		return nil, err
	}
	active := engine.WorldOptions{Factions: normalized.Factions[:players], Teams: normalized.Teams[:players], Map: normalized.Map}
	if _, err := engine.NormalizeWorldOptions(players, active); err != nil {
		return nil, err
	}
	return json.Marshal(normalized)
}

func NewModule(factory *engine.WorldFactory) (gameapi.Module, error) {
	if factory == nil {
		return gameapi.Module{}, errors.New("红警规则尚未初始化")
	}
	a := adapter{factory: factory, observations: &observationCache{values: map[string]observedFrame{}}, worlds: &worldCache{}, syncCache: &browserCheckpointCache{}}
	module := gameapi.Module{ID: "redalert", Name: "红色警戒", MinPlayers: 2, MaxPlayers: 8, DefaultAutoFullscreen: true, Realtime: true, RealtimeDeadlineFrames: true, Configure: configure, Start: a.start, Apply: a.apply, View: a.view, SyncSnapshot: a.sync, StreamView: a.stream, OnTimer: a.timer, Restore: a.restore, Reclaim: a.reclaim, AcceptStale: a.acceptStale, BotAction: func(gameapi.Context, gameapi.Match) (json.RawMessage, error) { return nil, nil }}
	module.Controls = originalControls()
	return module, module.Validate()
}

func execution() (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.Background(), 2*time.Second)
}

func (a adapter) start(c gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	normalized, err := configure(c.Players, raw)
	if err != nil {
		return gameapi.Match{}, err
	}
	var options engine.WorldOptions
	if err := json.Unmarshal(normalized, &options); err != nil {
		return gameapi.Match{}, err
	}
	options.Factions, options.Teams = options.Factions[:c.Players], options.Teams[:c.Players]
	if len(c.Automated) != 0 && len(c.Automated) != c.Players {
		return gameapi.Match{}, errors.New("无效的席位信息")
	}
	ctx, cancel := execution()
	defer cancel()
	world, err := a.factory.New(ctx)
	if err != nil {
		return gameapi.Match{}, err
	}
	var nonce [8]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		world.Close(ctx)
		return gameapi.Match{}, err
	}
	if err := world.StartConfigured(ctx, c.Players, uint32(c.Now.UnixMilli()), options); err != nil {
		world.Close(ctx)
		return gameapi.Match{}, err
	}
	rawCheckpoint, err := world.Checkpoint(ctx)
	if err != nil {
		world.Close(ctx)
		return gameapi.Match{}, err
	}
	checkpoint := encodeCheckpoint(rawCheckpoint)
	s := state{TickRate: 60, Map: options.Map, Teams: options.Teams, Epoch: hex.EncodeToString(nonce[:]), Players: c.Players, Anchor: c.Now.UnixMilli(), Checkpoint: checkpoint, CheckpointFrame: 0, Received: make([]int64, c.Players), Applied: make([]int64, c.Players), Rejected: make([]int64, c.Players), Queues: make([][]queuedInput, c.Players), Bots: make([]engine.BotState, c.Players), Automated: make([]bool, c.Players), History: []Command{}, Alive: (1 << c.Players) - 1, Ranks: make([]int, c.Players)}
	copy(s.Automated, c.Automated)
	a.worlds.checkin(ctx, s.Epoch, s.Frame, checkpoint, world)
	match := gameapi.Match{Schema: 1, Attention: []int{}, CheckpointKey: s.Epoch + ":start", PrivateSystemDeadline: true}
	for seat := 0; seat < c.Players; seat++ {
		match.Actors = append(match.Actors, seat)
	}
	match.SystemDeadline = s.Anchor + 67
	return store(match, s)
}

func decode(match gameapi.Match) (state, error) {
	var s state
	if match.Schema != 1 || len(match.Data) > 4194304 {
		return s, errors.New("红警对局状态不兼容")
	}
	if prefix, cp, ok := splitTrailingCheckpoint(match.Data); ok {
		buf := make([]byte, len(prefix)+1)
		copy(buf, prefix)
		buf[len(prefix)] = '}'
		var header stateHeader
		if err := json.Unmarshal(buf, &header); err != nil {
			return s, errors.New("红警对局状态不兼容")
		}
		s = state{TickRate: header.TickRate, Map: header.Map, Epoch: header.Epoch, Players: header.Players, Teams: header.Teams, Frame: header.Frame, Anchor: header.Anchor, Checkpoint: cp, CheckpointFrame: header.CheckpointFrame, Received: header.Received, Applied: header.Applied, Rejected: header.Rejected, Queues: header.Queues, Bots: header.Bots, Automated: header.Automated, History: header.History, HistoryFloor: header.HistoryFloor, Alive: header.Alive, Ranks: header.Ranks, Digest: header.Digest, DigestFrame: header.DigestFrame}
	} else if json.Unmarshal(match.Data, &s) != nil {
		return s, errors.New("红警对局状态不兼容")
	}
	if len(s.Epoch) != 16 || s.Players < 2 || s.Players > 8 || s.Frame < 0 || s.Frame > 1296000 || len(s.Received) != s.Players || len(s.Applied) != s.Players || len(s.Rejected) != s.Players || len(s.Queues) != s.Players || len(s.Bots) != s.Players || len(s.Automated) != s.Players || len(s.Ranks) != s.Players || len(s.Teams) != s.Players || len(s.History) > 2048 || len(s.Checkpoint) < 154 || s.Checkpoint[0] != '"' || s.Checkpoint[len(s.Checkpoint)-1] != '"' {
		return s, errors.New("红警对局状态不兼容")
	}
	if s.TickRate == 0 {
		s.TickRate = 15
	}
	if s.TickRate != 15 && s.TickRate != 60 {
		return s, errors.New("红警规则时钟无效")
	}
	if s.Map == "" {
		s.Map = engine.DefaultMapID()
	}
	if _, ok := engine.MapIndex(s.Map); !ok {
		return s, errors.New("无效的地图")
	}
	return s, nil
}

func decodeStream(match gameapi.Match) (streamState, error) {
	var s streamState
	if match.Schema != 1 || len(match.Data) > 4194304 {
		return s, errors.New("红警对局状态不兼容")
	}
	if prefix, _, ok := splitTrailingCheckpoint(match.Data); ok {
		buf := make([]byte, len(prefix)+1)
		copy(buf, prefix)
		buf[len(prefix)] = '}'
		if json.Unmarshal(buf, &s) != nil {
			return s, errors.New("红警对局状态不兼容")
		}
	} else if json.Unmarshal(match.Data, &s) != nil {
		return s, errors.New("红警对局状态不兼容")
	}
	if len(s.Epoch) != 16 || s.Players < 2 || s.Players > 8 || s.Frame < 0 || s.Frame > 1296000 || len(s.Received) != s.Players || len(s.Applied) != s.Players || len(s.Rejected) != s.Players || len(s.History) > 2048 {
		return s, errors.New("红警对局状态不兼容")
	}
	if s.TickRate == 0 {
		s.TickRate = 15
	}
	if s.TickRate != 15 && s.TickRate != 60 {
		return s, errors.New("红警规则时钟无效")
	}
	if s.Map == "" {
		s.Map = engine.DefaultMapID()
	}
	if _, ok := engine.MapIndex(s.Map); !ok {
		return s, errors.New("无效的地图")
	}
	return s, nil
}

func store(match gameapi.Match, s state) (gameapi.Match, error) {
	if isQuotedBase64(s.Checkpoint) {
		header, err := json.Marshal(stateHeader{TickRate: s.TickRate, Map: s.Map, Epoch: s.Epoch, Players: s.Players, Teams: s.Teams, Frame: s.Frame, Anchor: s.Anchor, CheckpointFrame: s.CheckpointFrame, Received: s.Received, Applied: s.Applied, Rejected: s.Rejected, Queues: s.Queues, Bots: s.Bots, Automated: s.Automated, History: s.History, HistoryFloor: s.HistoryFloor, Alive: s.Alive, Ranks: s.Ranks, Digest: s.Digest, DigestFrame: s.DigestFrame})
		if err != nil {
			return match, err
		}
		if len(header) >= 2 && header[len(header)-1] == '}' {
			data := make([]byte, len(header)+len(trailingCheckpointKey)+len(s.Checkpoint))
			offset := copy(data, header[:len(header)-1])
			offset += copy(data[offset:], trailingCheckpointKey)
			offset += copy(data[offset:], s.Checkpoint)
			data[offset] = '}'
			match.Data = data
			return match, nil
		}
	}
	data, err := json.Marshal(s)
	if err != nil {
		return match, err
	}
	match.Data = data
	return match, nil
}

func parseInput(c gameapi.Context, s state, raw json.RawMessage) (Input, error) {
	var input Input
	if len(raw) > 2048 || strict(raw, &input) != nil || c.Actor < 0 || c.Actor >= s.Players || c.Players != s.Players || input.Epoch != s.Epoch || input.Sequence <= s.Received[c.Actor] || input.Sequence > 1<<53-1 {
		return input, errors.New("操作代次或序号无效")
	}
	known := false
	for _, kind := range actionKinds {
		known = known || input.Action.Kind == kind
	}
	a := input.Action
	if a.Kind == "select" || a.Kind == "selectAdd" || a.Kind == "area" {
		return input, errors.New("选择操作仅在本地执行")
	}
	if !known || len(a.Units) > 64 || a.ID < 0 || a.ID > 65535 || a.ObjectType < 0 || a.ObjectType > 40 || a.X < 0 || a.X > 3072 || a.Y < 0 || a.Y > 3072 || a.X2 < 0 || a.X2 > 3072 || a.Y2 < 0 || a.Y2 > 3072 || len(s.Queues[c.Actor]) >= 32 || s.Alive&(1<<c.Actor) == 0 {
		return input, errors.New("操作不合法或等待队列已满")
	}
	return input, nil
}

func (a adapter) apply(c gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	s, err := decode(match)
	if err != nil {
		return match, err
	}
	input, err := parseInput(c, s, raw)
	if err != nil {
		return match, err
	}
	received := c.Now.UnixMilli()
	if !c.InputReceivedAt.IsZero() {
		received = c.InputReceivedAt.UnixMilli()
	}
	if received > c.Now.UnixMilli() || c.Now.UnixMilli()-received > 750 {
		return match, errors.New("操作已过期")
	}
	s.Received[c.Actor] = input.Sequence
	s.Queues[c.Actor] = append(s.Queues[c.Actor], queuedInput{input, received})
	return store(match, s)
}

func (a adapter) acceptStale(c gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	s, err := decode(match)
	if err != nil || c.RequestedVersion > c.Version {
		return false
	}
	_, err = parseInput(c, s, raw)
	return err == nil
}

func publicView(s state, seat int) View {
	view := View{TickRate: s.TickRate, HistoryFloor: s.HistoryFloor, Map: s.Map, Epoch: s.Epoch, Actor: seat, Frame: s.Frame, Alive: s.Alive, Digest: s.Digest, DigestFrame: s.DigestFrame}
	if seat >= 0 && seat < s.Players {
		view.Received, view.Applied, view.Rejected = s.Received[seat], s.Applied[seat], s.Rejected[seat]
	}
	return view
}

func publicStreamView(s streamState, seat int) View {
	view := View{TickRate: s.TickRate, HistoryFloor: s.HistoryFloor, Map: s.Map, Epoch: s.Epoch, Actor: seat, Frame: s.Frame, Alive: s.Alive, Digest: s.Digest, DigestFrame: s.DigestFrame}
	if seat >= 0 && seat < s.Players {
		view.Received, view.Applied, view.Rejected = s.Received[seat], s.Applied[seat], s.Rejected[seat]
	}
	return view
}

func (a adapter) view(match gameapi.Match, seat int) (any, error) {
	if seat >= 0 {
		s, err := decodeStream(match)
		if err != nil {
			return nil, err
		}
		view := publicStreamView(s, seat)
		view.Commands = append([]Command(nil), s.History...)
		return view, nil
	}
	s, err := decode(match)
	if err != nil {
		return nil, err
	}
	return a.addObservation(s, publicView(s, seat))
}

func (a adapter) restoreAtFrame(ctx context.Context, s state) (*engine.World, error) {
	raw, err := decodeCheckpoint(s.Checkpoint)
	if err != nil {
		return nil, err
	}
	world, err := a.factory.Restore(ctx, raw)
	if err != nil {
		return nil, err
	}
	from := world.Frame()
	if from > s.Frame || from < s.HistoryFloor && from < s.Frame {
		world.Close(ctx)
		return nil, errors.New("红警存档帧位不一致")
	}
	if from < s.Frame {
		index := 0
		for index < len(s.History) && s.History[index].Frame <= from {
			index++
		}
		for target := from + 1; target <= s.Frame; target++ {
			for index < len(s.History) && s.History[index].Frame == target {
				command := s.History[index]
				index++
				if err := world.Action(ctx, command.Actor, command.Action); err != nil {
					world.Close(ctx)
					return nil, err
				}
			}
			if err := world.Advance(ctx); err != nil {
				world.Close(ctx)
				return nil, err
			}
		}
	}
	return world, nil
}

func (a adapter) sync(match gameapi.Match, seat int) (any, error) {
	s, err := decode(match)
	if err != nil {
		return nil, err
	}
	view, err := a.addObservation(s, publicView(s, seat))
	if err != nil {
		return nil, err
	}
	out := SyncView{View: view}
	if seat >= 0 && seat < s.Players {
		tag, hasTag := checkpointTag(s.Checkpoint)
		if hasTag && a.syncCache != nil {
			a.syncCache.mu.Lock()
			if a.syncCache.epoch == s.Epoch && a.syncCache.frame == s.Frame && a.syncCache.tag == tag && len(a.syncCache.body) > 0 {
				out.Checkpoint = append([]byte(nil), a.syncCache.body...)
				a.syncCache.mu.Unlock()
				return out, nil
			}
			a.syncCache.mu.Unlock()
		}
		ctx, cancel := execution()
		defer cancel()
		var checkpoint []byte
		hit, readErr := a.worlds.read(s.Epoch, s.Frame, s.Checkpoint, func(world *engine.World) error {
			var err error
			checkpoint, err = world.BrowserCheckpoint(ctx)
			return err
		})
		if hit {
			if readErr != nil {
				return nil, readErr
			}
			out.Checkpoint = checkpoint
		} else {
			world, err := a.restoreAtFrame(ctx, s)
			if err != nil {
				return nil, err
			}
			out.Checkpoint, err = world.BrowserCheckpoint(ctx)
			world.Close(ctx)
			if err != nil {
				return nil, err
			}
		}
		if hasTag && a.syncCache != nil {
			a.syncCache.mu.Lock()
			a.syncCache.epoch = s.Epoch
			a.syncCache.frame = s.Frame
			a.syncCache.tag = tag
			a.syncCache.body = append([]byte(nil), out.Checkpoint...)
			a.syncCache.mu.Unlock()
		}
	}
	return out, nil
}

func (a adapter) stream(match gameapi.Match, seat int, cursor string) (gameapi.StreamViewResult, error) {
	s, err := decodeStream(match)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	view := publicStreamView(s, seat)
	next := fmt.Sprintf("%s:%d:%d:%d:%d:%d:%d", s.Epoch, seat, s.Frame, view.Received, view.Applied, view.Rejected, s.Alive)
	previous := strings.Split(cursor, ":")
	frame := -1
	if len(previous) == 7 && previous[0] == s.Epoch && previous[1] == strconv.Itoa(seat) {
		if parsed, err := strconv.Atoi(previous[2]); err == nil && parsed >= s.HistoryFloor && parsed <= s.Frame {
			frame = parsed
		}
	}
	if cursor == "" && s.HistoryFloor == 0 {
		frame = 0
	}
	if frame < 0 {
		view.Resync = seat >= 0 && seat < s.Players
		if view.Resync {
			view.Commands = append([]Command(nil), s.History...)
		}
	} else {
		if len(previous) == 7 {
			view.TickRate, view.HistoryFloor, view.Map = 0, 0, ""
		}
		hasOwnCommand := false
		for _, command := range s.History {
			if command.Frame > frame && seat >= 0 && seat < s.Players {
				view.Commands = append(view.Commands, command)
				if command.Actor == seat {
					hasOwnCommand = true
				}
			}
		}
		unchangedMetadata := len(previous) == 7 && previous[3] == strconv.FormatInt(view.Received, 10) && previous[4] == strconv.FormatInt(view.Applied, 10) && previous[5] == strconv.FormatInt(view.Rejected, 10) && previous[6] == strconv.Itoa(s.Alive)
		if unchangedMetadata && !hasOwnCommand && s.Frame-frame < s.TickRate/5 {
			return gameapi.StreamViewResult{Unchanged: true, Cursor: cursor}, nil
		}
		if len(previous) == 7 {
			digestReady := s.DigestFrame > 0 && s.Frame-s.DigestFrame >= s.TickRate/5
			if !digestReady || frame >= s.DigestFrame+s.TickRate/5 {
				view.Digest, view.DigestFrame = "", 0
			}
		}
	}
	if seat < 0 {
		full, err := decode(match)
		if err != nil {
			return gameapi.StreamViewResult{}, err
		}
		view, err = a.addObservation(full, view)
		if err != nil {
			return gameapi.StreamViewResult{}, err
		}
	}
	return gameapi.StreamViewResult{Data: view, Cursor: next}, nil
}

func recordedActionWithView(ctx context.Context, world *engine.World, seat int, action engine.WorldAction, preloaded *engine.WorldView) (engine.WorldAction, bool, error) {
	if action.Kind == "select" || action.Kind == "selectAdd" || action.Kind == "area" {
		return action, false, nil
	}
	if (action.Kind == "command" || action.Kind == "stop" || action.Kind == "guard" || action.Kind == "scatter" || action.Kind == "forceAttack" || action.Kind == "forceMove") && len(action.Units) == 0 {
		var view engine.WorldView
		if preloaded != nil {
			view = *preloaded
		} else {
			var err error
			view, err = world.ControlView(ctx, seat)
			if err != nil {
				return action, false, err
			}
		}
		for _, object := range view.Objects {
			if object.Owner == seat+12 && object.Selected && object.Sub == 0 {
				action.Units = append(action.Units, [2]int{object.Type, object.ID})
			}
		}
	}
	return action, true, nil
}

func (a adapter) timer(c gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	if match.Result != nil || c.Now.UnixMilli() < match.SystemDeadline {
		return match, nil
	}
	s, err := decode(match)
	if err != nil {
		return match, err
	}
	if c.Actor != -1 || c.Players != s.Players || len(c.Automated) != 0 && len(c.Automated) != s.Players {
		return match, errors.New("无效的红警规则时钟")
	}
	ctx, cancel := execution()
	defer cancel()
	world, cached := a.worlds.checkout(s.Epoch, s.Frame, s.Checkpoint)
	if !cached {
		world, err = a.restoreAtFrame(ctx, s)
		if err != nil {
			return match, err
		}
		for seat := range s.Bots {
			s.Bots[seat].Pending = false
			s.Bots[seat].Group = nil
			s.Bots[seat].GroupNext = 0
		}
	}
	keepWorld := false
	defer func() {
		if !keepWorld && world != nil {
			world.Close(ctx)
		}
	}()
	botCadence := max(4, s.TickRate/5)
	steps := min(16, max(1, int((c.Now.UnixMilli()-s.Anchor)*int64(s.TickRate)/1000)-s.Frame))
	for step := 0; step < steps; step++ {
		for seat := 0; seat < s.Players; seat++ {
			automated := len(c.Automated) == s.Players && c.Automated[seat]
			if automated != s.Automated[seat] {
				s.Queues[seat] = nil
				s.Bots[seat].Pending = false
				s.Automated[seat] = automated
			}
			if s.Alive&(1<<seat) == 0 {
				continue
			}
			queue := s.Queues[seat]
			consumed := 0
			for consumed < len(queue) && consumed < 8 {
				input := queue[consumed]
				consumed++
				if c.Now.UnixMilli()-input.ReceivedAt > 750 || automated {
					s.Rejected[seat] = input.Sequence
					continue
				}
				record, publish, err := recordedActionWithView(ctx, world, seat, input.Action, nil)
				if err != nil {
					return match, err
				}
				if err := world.Action(ctx, seat, input.Action); err != nil {
					s.Rejected[seat] = input.Sequence
					continue
				}
				s.Applied[seat] = input.Sequence
				if publish {
					s.History = append(s.History, Command{Frame: s.Frame + 1, Actor: seat, Sequence: input.Sequence, Action: record})
				}
				break
			}
			s.Queues[seat] = queue[consumed:]
			cadence := botCadence
			stagger := seat * 4
			if s.TickRate >= 60 && !s.Bots[seat].Pending && len(s.Bots[seat].Group) == 0 {
				cadence = 30
				stagger = seat * 6
			}
			if automated && (s.Frame+stagger)%cadence == 0 && s.Frame >= s.Bots[seat].NextFrame {
				view, err := world.ControlView(ctx, seat)
				if err != nil {
					return match, err
				}
				if action, ok := engine.BotDecision(view, seat, &s.Bots[seat]); ok {
					record, publish, err := recordedActionWithView(ctx, world, seat, action, &view)
					if err != nil {
						return match, err
					}
					if err := world.ActionWithView(ctx, seat, action, &view); err == nil && publish {
						s.History = append(s.History, Command{Frame: s.Frame + 1, Actor: seat, Action: record})
					}
				}
			}
		}
		if err := world.Advance(ctx); err != nil {
			return match, err
		}
		s.Frame++
		if s.Frame%s.TickRate == 0 {
			crc, err := world.CRC(ctx)
			if err != nil {
				return match, err
			}
			s.Digest = fmt.Sprintf("%08x", crc)
			s.DigestFrame = s.Frame
		}
	}
	overview, err := world.Overview(ctx)
	if err != nil {
		return match, err
	}
	dead := 0
	for _, rank := range s.Ranks {
		if rank != 0 {
			dead++
		}
	}
	eliminated := false
	for seat, player := range overview.Players {
		if player.Defeated && s.Alive&(1<<seat) != 0 {
			s.Alive &^= 1 << seat
			s.Ranks[seat] = s.Players - dead
			dead++
			eliminated = true
			match.CheckpointKey = fmt.Sprintf("%s:eliminated:%d", s.Epoch, dead)
		}
	}
	checkpointInterval := s.TickRate * 3
	if len(s.History) >= 64 {
		checkpointInterval = s.TickRate * 2
	}
	historyWindow := max(180, s.TickRate*3+60)
	s.HistoryFloor = max(s.HistoryFloor, s.Frame-historyWindow)
	for len(s.History) > 0 && (s.History[0].Frame <= s.HistoryFloor || len(s.History) > 2048) {
		s.HistoryFloor = max(s.HistoryFloor, s.History[0].Frame)
		s.History = s.History[1:]
	}
	result := finishResult(s)
	if s.Frame-s.CheckpointFrame >= checkpointInterval || s.CheckpointFrame < s.HistoryFloor || s.CheckpointFrame > s.Frame || eliminated || result != nil {
		rawCheckpoint, err := world.Checkpoint(ctx)
		if err != nil {
			return match, err
		}
		s.Checkpoint = encodeCheckpoint(rawCheckpoint)
		s.CheckpointFrame = s.Frame
	}
	match.Actors, match.Eliminated = []int{}, []int{}
	for seat := 0; seat < s.Players; seat++ {
		if s.Alive&(1<<seat) != 0 {
			match.Actors = append(match.Actors, seat)
		} else {
			match.Eliminated = append(match.Eliminated, seat)
		}
	}
	if result != nil {
		match.Result = result
		match.Actors, match.SystemDeadline = []int{}, 0
	} else {
		batch := max(1, s.TickRate/15)
		match.SystemDeadline = s.Anchor + (int64(s.Frame+batch)*1000+int64(s.TickRate)-1)/int64(s.TickRate)
		if match.SystemDeadline <= c.Now.UnixMilli() {
			s.Anchor = c.Now.UnixMilli() - int64(s.Frame)*1000/int64(s.TickRate)
			match.SystemDeadline = c.Now.UnixMilli() + 67
		}
	}
	updated, err := store(match, s)
	if err != nil {
		return match, err
	}
	if updated.Result == nil {
		a.worlds.checkin(ctx, s.Epoch, s.Frame, s.Checkpoint, world)
		keepWorld = true
	}
	return updated, nil
}

func (a adapter) reclaim(c gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, err := decode(match)
	if err != nil {
		return match, err
	}
	if c.Actor < 0 || c.Actor >= s.Players {
		return match, errors.New("无效的接管席位")
	}
	s.Queues[c.Actor] = nil
	s.Bots[c.Actor].Pending = false
	s.Automated[c.Actor] = false
	return store(match, s)
}

func (a adapter) restore(c gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, err := decode(match)
	if err != nil {
		return match, err
	}
	ctx, cancel := execution()
	defer cancel()
	world, err := a.restoreAtFrame(ctx, s)
	if err != nil {
		return match, err
	}
	if s.CheckpointFrame != s.Frame {
		rawCheckpoint, err := world.Checkpoint(ctx)
		if err != nil {
			world.Close(ctx)
			return match, err
		}
		s.Checkpoint = encodeCheckpoint(rawCheckpoint)
		s.CheckpointFrame = s.Frame
	}
	for seat := range s.Queues {
		if len(s.Queues[seat]) != 0 {
			s.Rejected[seat] = s.Received[seat]
		}
		s.Queues[seat] = nil
		s.Bots[seat].Pending = false
		s.Bots[seat].Group = nil
		s.Bots[seat].GroupNext = 0
	}
	s.Anchor = c.Now.UnixMilli() - int64(s.Frame)*1000/int64(s.TickRate)
	if match.Result == nil {
		match.SystemDeadline = c.Now.UnixMilli() + 67
	}
	updated, err := store(match, s)
	if err != nil {
		world.Close(ctx)
		return match, err
	}
	if updated.Result == nil {
		a.worlds.checkin(ctx, s.Epoch, s.Frame, s.Checkpoint, world)
	} else {
		world.Close(ctx)
	}
	return updated, nil
}
