package dota

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const hostSchema = 2
const leaseMillis = 2500

type relayState struct {
	Phase     string      `json:"phase"`
	Epoch     string      `json:"epoch"`
	Term      int         `json:"term"`
	Host      int         `json:"host"`
	Frame     int         `json:"frame"`
	Revision  int         `json:"revision"`
	Serial    int         `json:"serial"`
	Checksum  string      `json:"checksum"`
	Sequences []int       `json:"sequences"`
	Automated []bool      `json:"automated"`
	People    []bool      `json:"people"`
	Seed      uint32      `json:"roomSeed"`
	Options   options     `json:"options"`
	Last      int64       `json:"last"`
	Origin    int64       `json:"origin"`
	Queue     []Operation `json:"queue,omitempty"`
	Tape      []byte      `json:"tape,omitempty"`
	Lengths   []byte      `json:"lengths,omitempty"`
	Winner    int         `json:"winner"`
	Votes     []bool      `json:"votes,omitempty"`
}

type relayMessage struct {
	Phase string `json:"phase"`
	input
	Term       int    `json:"term"`
	Base       int    `json:"base"`
	Frame      int    `json:"frame"`
	Checksum   string `json:"checksum"`
	Operations []byte `json:"operations"`
	Winner     *int   `json:"winner"`
}

var badRelay = errors.New("无效的 DotA 主机消息")

func HostedModule() gameapi.Module {
	m := Module()
	m.Start = startHosted
	m.IsHostControl = hostControl
	m.IsPlayerInput = relayPlayerInput
	m.OnAutomationChange = relayAutomation
	return m
}

func relayPlayerInput(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	if ctx.Actor < 0 || ctx.Actor >= ctx.Players || ctx.Actor < len(ctx.Automated) && ctx.Automated[ctx.Actor] {
		return false
	}
	if match.Schema != hostSchema {
		return match.Schema == 1
	}
	var msg relayMessage
	if json.Unmarshal(raw, &msg) != nil {
		return false
	}
	if msg.Type != "hostFrame" {
		return msg.Type == "operation"
	}
	for rest := msg.Operations; len(rest) > 0; {
		op, size, err := relayOrder(rest)
		if err != nil {
			return false
		}
		if op.Actor == ctx.Actor {
			return true
		}
		rest = rest[size:]
	}
	return false
}

func readRelay(match gameapi.Match) (relayState, error) {
	var s relayState
	if match.Schema != hostSchema || json.Unmarshal(match.Data, &s) != nil || len(s.Sequences) < 2 || len(s.People) != len(s.Sequences) || len(s.Automated) != len(s.People) || len(s.Options.PlayerTeams) != len(s.People) || s.Host < 0 || s.Host >= len(s.People) || !s.People[s.Host] || s.Term < 1 || s.Frame < 0 || s.Revision < len(s.Lengths) || s.Winner < -1 || s.Winner > 1 || s.Winner >= 0 && len(s.Votes) != len(s.People) {
		return s, badRelay
	}
	return s, nil
}

func startHosted(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	config, err := teamOptions(ctx.Players, raw)
	if err != nil {
		return gameapi.Match{}, err
	}
	if ctx.Actor < 0 || ctx.Actor >= ctx.Players {
		return gameapi.Match{}, badRelay
	}
	id := make([]byte, 20)
	if _, err = rand.Read(id); err != nil {
		return gameapi.Match{}, err
	}
	now := ctx.Now.UnixMilli()
	s := relayState{Phase: "picking", Epoch: hex.EncodeToString(id[:16]), Term: 1, Host: ctx.Actor, Last: now, Origin: now, People: make([]bool, ctx.Players), Automated: make([]bool, ctx.Players), Sequences: make([]int, ctx.Players), Options: config, Seed: binary.LittleEndian.Uint32(id[16:]), Winner: -1}
	copy(s.Automated, ctx.Automated)
	for i := range s.People {
		s.People[i] = !s.Automated[i] || i == ctx.Actor
	}
	return relayEnvelope(s, slices.Contains(s.Automated, true))
}

func relayEnvelope(s relayState, computer bool) (gameapi.Match, error) {
	body, err := json.Marshal(s)
	if err != nil {
		return gameapi.Match{}, err
	}
	m := gameapi.Match{Schema: hostSchema, Data: body, HasComputerPlayers: computer, Attention: []int{}, CheckpointKey: s.Epoch + ":" + strconv.Itoa(s.Term)}
	confirmed := s.Winner >= 0
	for i, person := range s.People {
		m.Actors = append(m.Actors, i)
		if person && (s.Winner < 0 || !s.Votes[i]) {
			confirmed = false
		}
	}
	if confirmed {
		result := &gameapi.Result{Unrated: computer, Team: len(s.People) > 2}
		for i, team := range s.Options.PlayerTeams {
			if team == s.Winner {
				result.Winners = append(result.Winners, i)
			}
		}
		for _, team := range s.Options.PlayerTeams {
			rank := 1
			if team != s.Winner {
				rank += len(result.Winners)
			}
			result.Ranks = append(result.Ranks, rank)
		}
		m.Actors = nil
		m.Result = result
	}
	return m, nil
}

func relayAutomation(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	if match.Schema != hostSchema {
		return match, nil
	}
	s, e := readRelay(match)
	if e != nil || len(ctx.Automated) != len(s.People) {
		return match, badRelay
	}
	copy(s.Automated, ctx.Automated)
	s.Serial++
	return relayEnvelope(s, match.HasComputerPlayers)
}

func hostControl(ctx gameapi.Context, m gameapi.Match, raw json.RawMessage) bool {
	if m.Schema != hostSchema {
		return false
	}
	var in struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(raw, &in) != nil || in.Type != "hostFrame" && in.Type != "hostClaim" && in.Type != "hostResult" {
		return false
	}
	_, e := applyRelay(ctx, m, raw)
	return e == nil
}

func validRelayOrder(op Operation) bool {
	if op.Type == "restart" || operationCodes[op.Type] == 0 || op.Arg < 0 || op.Arg > 65535 || op.Sequence < 1 || op.Sequence > 0xffffffff || op.Target < 0 || op.Target > 0xffffffff {
		return false
	}
	if payloadFor(op.Type).point && (op.X < -8192 || op.X > 8191 || op.Y < -8192 || op.Y > 8191) {
		return false
	}
	switch op.Type {
	case "pick":
		if op.Arg >= 112 {
			return false
		}
	case "learn":
		if op.Arg > 4 {
			return false
		}
	case "use", "usePoint", "useTarget", "sell":
		if op.Arg > 5 {
			return false
		}
	}
	_, e := packOperations([]Operation{op})
	return e == nil
}

func relayOrder(data []byte) (Operation, int, error) {
	if len(data) < 12 {
		return Operation{}, 0, badRelay
	}
	var op Operation
	for name, code := range operationCodes {
		if data[0]&127 == code {
			op.Type = name
			break
		}
	}
	p := payloadFor(op.Type)
	if len(data) < p.length {
		return op, 0, badRelay
	}
	op.Queue = data[0]&128 != 0
	op.Actor = int(data[1])
	op.Arg = int(binary.LittleEndian.Uint16(data[2:]))
	op.Sequence = int(binary.LittleEndian.Uint32(data[4:]))
	op.Frame = int(binary.LittleEndian.Uint32(data[8:]))
	if p.unit {
		op.Unit = int(binary.LittleEndian.Uint32(data[12:]))
		if p.point {
			op.X = int(int16(binary.LittleEndian.Uint16(data[16:])))
			op.Y = int(int16(binary.LittleEndian.Uint16(data[18:])))
		}
		if p.target {
			op.Target = int(binary.LittleEndian.Uint32(data[16:]))
		}
	} else if p.point {
		op.X = int(int32(binary.LittleEndian.Uint32(data[12:])))
		op.Y = int(int32(binary.LittleEndian.Uint32(data[16:])))
	} else if p.target {
		op.Target = int(binary.LittleEndian.Uint32(data[12:]))
	}
	if !validRelayOrder(op) {
		return op, 0, badRelay
	}
	return op, p.length, nil
}

func enqueueGuest(s *relayState, a int, m relayMessage) error {
	if a == s.Host || s.Automated[a] || len(s.Queue) >= 96 {
		return badRelay
	}
	expected := s.Sequences[a] + 1
	for _, op := range s.Queue {
		if op.Actor == a {
			expected++
		}
	}
	if m.Sequence != expected || expected > s.Sequences[a]+8 {
		return badRelay
	}
	op := Operation{Type: m.Command, Actor: a, Arg: m.Arg, Sequence: m.Sequence, Queue: m.Queue}
	p := payloadFor(op.Type)
	if p.unit {
		op.Unit = m.Unit
	}
	if p.point {
		op.X, op.Y = m.X, m.Y
	}
	if p.target {
		op.Target = m.Target
	}
	if !validRelayOrder(op) {
		return badRelay
	}
	s.Queue = append(s.Queue, op)
	return nil
}

func publishFrame(s *relayState, m relayMessage, now int64) error {
	if m.Base != s.Frame || m.Frame <= s.Frame || m.Frame > s.Frame+120 || int64(m.Frame)*50 > now-s.Origin+1000 || m.Frame > 0xffffffff || len(m.Checksum) != 8 || len(m.Operations) > 8*1024 {
		return badRelay
	}
	if _, e := hex.DecodeString(m.Checksum); e != nil {
		return badRelay
	}
	last := s.Frame + 1
	for remaining := m.Operations; len(remaining) > 0; {
		op, n, e := relayOrder(remaining)
		if e != nil || op.Actor >= len(s.Sequences) || op.Sequence != s.Sequences[op.Actor]+1 || op.Frame < last || op.Frame > m.Frame {
			return badRelay
		}
		last = op.Frame
		key := op
		key.Frame = 0
		index := slices.Index(s.Queue, key)
		if index >= 0 {
			s.Queue = slices.Delete(s.Queue, index, index+1)
		} else if op.Actor != s.Host && !s.Automated[op.Actor] {
			return badRelay
		}
		s.Sequences[op.Actor] = op.Sequence
		s.Lengths = append(s.Lengths, byte(n))
		s.Revision++
		remaining = remaining[n:]
	}
	if len(s.Lengths) > 512 {
		s.Lengths = s.Lengths[len(s.Lengths)-512:]
	}
	s.Tape = append(s.Tape, m.Operations...)
	s.Frame, s.Checksum, s.Last = m.Frame, m.Checksum, now
	if m.Phase == "playing" {
		s.Phase = "playing"
	}
	if m.Winner != nil {
		if *m.Winner < 0 || *m.Winner > 1 {
			return badRelay
		}
		s.Winner = *m.Winner
		s.Phase = "ended"
		s.Votes = make([]bool, len(s.People))
		s.Votes[s.Host] = true
		s.Queue = nil
	}
	return nil
}

func applyRelay(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	var in relayMessage
	a, now := ctx.Actor, ctx.Now.UnixMilli()
	if len(raw) > 12288 || match.Result != nil || json.Unmarshal(raw, &in) != nil {
		return match, badRelay
	}
	s, e := readRelay(match)
	if e != nil || a < 0 || a >= len(s.People) || !s.People[a] || in.Epoch != s.Epoch || in.Term != s.Term || s.Winner >= 0 && in.Type != "hostResult" {
		return match, badRelay
	}
	switch in.Type {
	case "hostFrame":
		if a != s.Host || publishFrame(&s, in, now) != nil {
			return match, badRelay
		}
	case "operation":
		if enqueueGuest(&s, a, in) != nil {
			return match, badRelay
		}
	case "hostClaim":
		if a == s.Host || now-s.Last < leaseMillis || in.Frame != s.Frame || in.Checksum != s.Checksum {
			return match, badRelay
		}
		s.Host = a
		s.Term++
		s.Last = now
		s.Origin = now - int64(s.Frame)*50
	case "hostResult":
		if s.Winner < 0 || s.Votes[a] || in.Frame != s.Frame || in.Checksum != s.Checksum || in.Winner == nil || *in.Winner != s.Winner {
			return match, badRelay
		}
		s.Votes[a] = true
	default:
		return match, badRelay
	}
	s.Serial++
	return relayEnvelope(s, match.HasComputerPlayers)
}

func relayView(s relayState, actor int) map[string]any {
	v := map[string]any{"phase": s.Phase, "hosted": true, "epoch": s.Epoch, "host": s.Host, "term": s.Term, "frame": s.Frame, "checksum": s.Checksum, "sequences": s.Sequences, "revision": s.Revision, "serial": s.Serial, "winner": s.Winner, "automated": s.Automated}
	if s.Winner >= 0 {
		v["votes"] = s.Votes
	}
	if len(s.Queue) > 0 {
		var queue []Operation
		for _, op := range s.Queue {
			if actor == s.Host || actor == op.Actor {
				queue = append(queue, op)
			}
		}
		if len(queue) > 0 {
			v["queue"], _ = packOperations(queue)
		}
	}
	return v
}

func relaySync(match gameapi.Match, actor int) (any, error) {
	s, e := readRelay(match)
	if e != nil {
		return nil, e
	}
	v := relayView(s, actor)
	v["actor"], v["options"], v["roomSeed"], v["identity"], v["operations"] = actor, s.Options, s.Seed, rulesIdentity, base64.StdEncoding.EncodeToString(s.Tape)
	return v, nil
}

func relayStream(match gameapi.Match, actor int, cursor string) (gameapi.StreamViewResult, error) {
	s, e := readRelay(match)
	if e != nil {
		return gameapi.StreamViewResult{}, e
	}
	next := fmt.Sprintf("%s:%d:%d:%d", s.Epoch, s.Term, s.Revision, s.Serial)
	if cursor == next {
		return gameapi.StreamViewResult{Cursor: next, Unchanged: true}, nil
	}
	v := relayView(s, actor)
	result := gameapi.StreamViewResult{Cursor: next, Data: v}
	if cursor == "" {
		return result, nil
	}
	parts := strings.Split(cursor, ":")
	if len(parts) != 4 || parts[0] != s.Epoch || parts[1] != strconv.Itoa(s.Term) {
		v["recover"] = true
		return result, nil
	}
	prior, err := strconv.Atoi(parts[2])
	missing := s.Revision - prior
	if err != nil || prior < 0 || prior > s.Revision || missing > len(s.Lengths) {
		v["recover"] = true
		return result, nil
	}
	if missing > 0 {
		start := len(s.Tape)
		for _, length := range s.Lengths[len(s.Lengths)-missing:] {
			start -= int(length)
		}
		if start < 0 {
			return gameapi.StreamViewResult{}, badRelay
		}
		v["operations"] = base64.StdEncoding.EncodeToString(s.Tape[start:])
	}
	return result, nil
}
