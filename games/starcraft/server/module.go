package starcraft

import (
	"bytes"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"slices"
	"strconv"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const schema = 2
const tickMillis = 42
const leaseMillis = 2500

var invalid = errors.New("星际房间消息、席位或进度不符")

type options struct {
	Map   string   `json:"map"`
	Races []string `json:"races"`
	Teams []int    `json:"teams"`
}

type mapInfo struct {
	SourceHash string
	Width      int
	Height     int
	Slots      int
}

type command struct {
	Type      string `json:"type"`
	Units     []int  `json:"units,omitempty"`
	Kind      string `json:"kind,omitempty"`
	Target    *int   `json:"target,omitempty"`
	X         *int   `json:"x,omitempty"`
	Y         *int   `json:"y,omitempty"`
	Queue     *bool  `json:"queue,omitempty"`
	Enabled   *bool  `json:"enabled,omitempty"`
	Passenger *int   `json:"passenger,omitempty"`
}

type request struct {
	Actor    int     `json:"actor"`
	Sequence int     `json:"sequence"`
	At       int     `json:"at"`
	Command  command `json:"command"`
}

type receipt struct {
	Actor    int     `json:"actor"`
	Sequence int     `json:"sequence"`
	Frame    int     `json:"frame"`
	Command  command `json:"command"`
	Accepted bool    `json:"accepted"`
}

type controlEvent struct {
	Frame     int    `json:"frame"`
	Automated []bool `json:"automated"`
}

type relayState struct {
	Epoch            string         `json:"epoch"`
	Identity         string         `json:"identity"`
	Protocol         string         `json:"protocol"`
	Options          options        `json:"options"`
	Seed             uint32         `json:"seed"`
	Host             int            `json:"host"`
	Term             int            `json:"term"`
	Control          int            `json:"control"`
	Frame            int            `json:"frame"`
	Revision         int            `json:"revision"`
	Serial           int            `json:"serial"`
	Checksum         string         `json:"checksum"`
	Sequences        []int          `json:"sequences"`
	People           []bool         `json:"people"`
	Automated        []bool         `json:"automated"`
	InitialAutomated []bool         `json:"initialAutomated"`
	Controls         []controlEvent `json:"controls"`
	Inputs           []receipt      `json:"inputs"`
	Queue            []request      `json:"queue,omitempty"`
	Origin           int64          `json:"origin"`
	Last             int64          `json:"last"`
	Winner           *int           `json:"winner"`
	Winners          []int          `json:"winners"`
	Votes            []bool         `json:"votes,omitempty"`
}

type message struct {
	Type      string    `json:"type"`
	Epoch     string    `json:"epoch"`
	Identity  string    `json:"identity"`
	Protocol  string    `json:"protocol,omitempty"`
	Term      int       `json:"term"`
	Control   int       `json:"control"`
	Sequence  int       `json:"sequence,omitempty"`
	Command   command   `json:"command,omitempty"`
	Base      int       `json:"base,omitempty"`
	Frame     int       `json:"frame,omitempty"`
	Checksum  string    `json:"checksum,omitempty"`
	Inputs    []receipt `json:"inputs,omitempty"`
	Winner    *int      `json:"winner,omitempty"`
	Winners   []int     `json:"winners,omitempty"`
	Revision  *int      `json:"revision,omitempty"`
	Sequences []int     `json:"sequences,omitempty"`
}

func decode(raw []byte, target any) error {
	reader := json.NewDecoder(bytes.NewReader(raw))
	reader.DisallowUnknownFields()
	if err := reader.Decode(target); err != nil {
		return invalid
	}
	if reader.Decode(new(any)) != io.EOF {
		return invalid
	}
	return nil
}

func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	selected := "hunters"
	if players <= 2 {
		selected = "heartbreak-ridge"
	} else if players <= 4 {
		selected = "python"
	}
	config := options{Map: selected}
	if players < 2 || players > 8 || len(raw) > 2048 || len(raw) > 0 && decode(raw, &config) != nil {
		return nil, invalid
	}
	if config.Races == nil {
		config.Races = make([]string, players)
		for actor := range config.Races {
			config.Races[actor] = "terran"
		}
	}
	if config.Teams == nil {
		config.Teams = make([]int, players)
		for actor := range config.Teams {
			config.Teams[actor] = actor
		}
	}
	selectedMap, exists := referenceMaps[config.Map]
	if !exists || players > selectedMap.Slots || len(config.Races) < players || len(config.Races) > selectedMap.Slots || len(config.Teams) != len(config.Races) {
		return nil, invalid
	}
	for _, race := range config.Races {
		if race != "terran" && race != "protoss" && race != "zerg" {
			return nil, invalid
		}
	}
	for _, team := range config.Teams {
		if team < 0 || team > 7 {
			return nil, invalid
		}
	}
	config.Races = slices.Clone(config.Races[:players])
	config.Teams = slices.Clone(config.Teams[:players])
	return json.Marshal(config)
}

func Module() gameapi.Module {
	return gameapi.Module{ID: "starcraft", Name: "星际争霸：母巢之战", MinPlayers: 2, MaxPlayers: 8, Realtime: true,
		Configure: configure, Prepare: prepare, ReconcileSeats: reconcileSeats, Start: start, Apply: apply, View: view, StreamView: stream, StreamViewOnState: true, SyncSnapshot: syncSnapshot,
		BotAction: bot, Reclaim: reclaim, OnTimer: timer, Restore: restore, AcceptStale: acceptStale, IsHostControl: hostControl, IsPlayerInput: playerInput, OnAutomationChange: automation}
}

func prepare(ctx gameapi.PreparationContext, raw json.RawMessage, action json.RawMessage) (json.RawMessage, error) {
	var in struct {
		Type string `json:"type"`
		Seat int    `json:"seat"`
		Race string `json:"race"`
		Team int    `json:"team"`
		Map  string `json:"map"`
	}
	if decode(action, &in) != nil || len(ctx.Bots) > ctx.Capacity {
		return nil, invalid
	}
	var config options
	normalized, err := configure(ctx.Capacity, raw)
	if err != nil || json.Unmarshal(normalized, &config) != nil {
		return nil, invalid
	}
	if in.Type == "map" {
		if !ctx.Host {
			return nil, invalid
		}
		config.Map = in.Map
	} else {
		if in.Seat < 0 || in.Seat >= len(ctx.Bots) || in.Seat != ctx.Actor && !(ctx.Host && ctx.Bots[in.Seat]) {
			return nil, invalid
		}
		switch in.Type {
		case "race":
			config.Races[in.Seat] = in.Race
		case "team":
			config.Teams[in.Seat] = in.Team
		default:
			return nil, invalid
		}
	}
	next, _ := json.Marshal(config)
	return configure(ctx.Capacity, next)
}

func reconcileSeats(change gameapi.SeatChange, before json.RawMessage, next json.RawMessage) (json.RawMessage, error) {
	var original, config options
	normalized, err := configure(change.Capacity, next)
	if err != nil || json.Unmarshal(normalized, &config) != nil || len(change.Previous) > change.Capacity {
		return nil, invalid
	}
	if len(before) == 0 {
		original = config
	} else if json.Unmarshal(before, &original) != nil || len(original.Races) < 2 || len(original.Races) > 8 {
		return nil, invalid
	} else {
		previous, err := configure(len(original.Races), before)
		if err != nil || json.Unmarshal(previous, &original) != nil {
			return nil, invalid
		}
	}
	config.Races = slices.Clone(config.Races)
	config.Teams = slices.Clone(config.Teams)
	for actor, previous := range change.Previous {
		if previous < -1 || previous >= len(original.Races) {
			return nil, invalid
		}
		if previous >= 0 && previous < len(original.Races) {
			config.Races[actor] = original.Races[previous]
			if previous < len(original.Teams) {
				config.Teams[actor] = original.Teams[previous]
			}
		}
	}
	raw, _ := json.Marshal(config)
	return configure(change.Capacity, raw)
}

func start(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	var supplied options
	if len(raw) > 0 && decode(raw, &supplied) != nil {
		return gameapi.Match{}, invalid
	}
	capacity := max(ctx.Players, len(supplied.Races))
	encoded, err := configure(capacity, raw)
	if err != nil || ctx.Players < 2 || ctx.Players > 8 || ctx.Actor < 0 || ctx.Actor >= ctx.Players || len(ctx.Automated) != ctx.Players {
		return gameapi.Match{}, invalid
	}
	id := make([]byte, 20)
	if _, err = rand.Read(id); err != nil {
		return gameapi.Match{}, err
	}
	var config options
	json.Unmarshal(encoded, &config)
	config.Races = slices.Clone(config.Races[:ctx.Players])
	config.Teams = slices.Clone(config.Teams[:ctx.Players])
	if !slices.ContainsFunc(config.Teams, func(team int) bool { return team != config.Teams[0] }) {
		return gameapi.Match{}, invalid
	}
	now := ctx.Now.UnixMilli()
	s := relayState{Epoch: hex.EncodeToString(id[:16]), Identity: rulesIdentity, Protocol: protocolVersion, Options: config, Seed: binary.LittleEndian.Uint32(id[16:]), Host: ctx.Actor, Term: 1, People: make([]bool, ctx.Players), Automated: slices.Clone(ctx.Automated), InitialAutomated: slices.Clone(ctx.Automated), Sequences: make([]int, ctx.Players), Inputs: []receipt{}, Controls: []controlEvent{}, Origin: now, Last: now}
	for actor := range s.People {
		s.People[actor] = !ctx.Automated[actor]
	}
	s.People[ctx.Actor] = true
	return envelope(s, slices.Contains(ctx.Automated, true))
}

func read(match gameapi.Match) (relayState, error) {
	var s relayState
	if match.Schema != schema || json.Unmarshal(match.Data, &s) != nil {
		return s, invalid
	}
	count := len(s.Options.Races)
	selected, exists := referenceMaps[s.Options.Map]
	if s.Identity != rulesIdentity || s.Protocol != protocolVersion || !exists || count < 2 || count > selected.Slots || len(s.Options.Teams) != count || len(s.Sequences) != count || len(s.Automated) != count || len(s.InitialAutomated) != count || len(s.People) != count || s.Host < 0 || s.Host >= count || !s.People[s.Host] || s.Term < 1 || s.Frame < 0 || s.Revision != len(s.Inputs) || s.Control != len(s.Controls) || s.Winner != nil && (*s.Winner < -1 || *s.Winner >= count || len(s.Votes) != count) {
		return s, invalid
	}
	for actor, race := range s.Options.Races {
		if race != "terran" && race != "zerg" && race != "protoss" || s.Options.Teams[actor] < 0 || s.Options.Teams[actor] > 7 || s.Sequences[actor] < 0 || s.Sequences[actor] > 4294967295 {
			return s, invalid
		}
	}
	return s, nil
}

func envelope(s relayState, computer bool) (gameapi.Match, error) {
	raw, err := json.Marshal(s)
	if err != nil {
		return gameapi.Match{}, err
	}
	actors := make([]int, len(s.People))
	for actor := range actors {
		actors[actor] = actor
	}
	m := gameapi.Match{Schema: schema, Data: raw, HasComputerPlayers: computer, Actors: actors, Attention: []int{}, CheckpointKey: s.Epoch + ":" + strconv.Itoa(s.Term)}
	if s.Winner == nil {
		return m, nil
	}
	for actor, person := range s.People {
		if person && !s.Votes[actor] {
			return m, nil
		}
	}
	result := &gameapi.Result{Unrated: computer, Winners: []int{}, Ranks: make([]int, len(s.People))}
	teams := map[int]bool{}
	for _, team := range s.Options.Teams {
		if teams[team] {
			result.Team = true
		}
		teams[team] = true
	}
	if *s.Winner == -1 {
		result.Draw = true
		for actor := range result.Ranks {
			result.Ranks[actor] = 1
		}
	} else {
		result.Winners = slices.Clone(s.Winners)
		for actor := range result.Ranks {
			result.Ranks[actor] = 2
		}
		for _, actor := range result.Winners {
			result.Ranks[actor] = 1
		}
	}
	m.Actors = nil
	m.Result = result
	return m, nil
}

func contains(values []string, target string) bool { return slices.Contains(values, target) }

func validCommand(c command, mapID string) bool {
	if c.Type == "surrender" {
		return len(c.Units) == 0 && c.Kind == "" && c.Target == nil && c.X == nil && c.Y == nil && c.Queue == nil && c.Enabled == nil && c.Passenger == nil
	}
	if !contains([]string{"move", "attack-move", "attack", "gather", "stop", "hold", "repair", "resume", "lift", "land", "rally", "patrol", "follow", "recharge", "merge", "cast", "cloak", "burrow", "nydus-exit", "nydus-enter", "nuclear-strike", "load", "unload", "return-cargo", "research", "siege", "train", "addon", "morph", "build", "cancel"}, c.Type) || len(c.Units) == 0 || len(c.Units) > 12 {
		return false
	}
	seen := map[int]bool{}
	for _, id := range c.Units {
		if id <= 0 || id > 4294967295 || seen[id] {
			return false
		}
		seen[id] = true
	}
	selected := referenceMaps[mapID]
	if (c.X == nil) != (c.Y == nil) || c.X != nil && (*c.X < 0 || *c.Y < 0 || *c.X >= selected.Width*8192 || *c.Y >= selected.Height*8192) {
		return false
	}
	if contains([]string{"move", "attack-move", "build", "land", "patrol", "nydus-exit", "nuclear-strike"}, c.Type) && c.X == nil {
		return false
	}
	for _, id := range []*int{c.Target, c.Passenger} {
		if id != nil && (*id < 1 || *id > 4294967295) {
			return false
		}
	}
	if contains([]string{"attack", "gather", "repair", "resume", "follow", "load", "nydus-enter"}, c.Type) && c.Target == nil || contains([]string{"rally", "recharge"}, c.Type) && c.Target == nil && c.X == nil || c.Enabled != nil && c.Type != "cloak" && c.Type != "burrow" {
		return false
	}
	switch c.Type {
	case "research":
		return researchKinds[c.Kind]
	case "cast":
		return spellKinds[c.Kind]
	case "train", "addon", "morph", "build", "merge":
		return unitKinds[c.Kind]
	default:
		return c.Kind == ""
	}
}

func enqueue(s *relayState, actor int, in message) error {
	if s.Automated[actor] || len(s.Queue) >= 64 || !validCommand(in.Command, s.Options.Map) {
		return invalid
	}
	expected := s.Sequences[actor] + 1
	for _, input := range s.Queue {
		if input.Actor == actor {
			expected++
		}
	}
	if in.Sequence != expected || expected > s.Sequences[actor]+8 {
		return invalid
	}
	s.Queue = append(s.Queue, request{Actor: actor, Sequence: in.Sequence, At: s.Frame, Command: in.Command})
	return nil
}

func validChecksum(value string) bool {
	_, err := hex.DecodeString(value)
	return len(value) == 8 && err == nil
}

func validatedWinners(config options, winner int, supplied []int) ([]int, bool) {
	if winner == -1 {
		return []int{}, len(supplied) == 0
	}
	if winner < 0 || winner >= len(config.Races) {
		return nil, false
	}
	if supplied == nil {
		for actor, team := range config.Teams {
			if actor != winner && team == config.Teams[winner] {
				return nil, false
			}
		}
		supplied = []int{winner}
	}
	if len(supplied) == 0 || supplied[0] != winner {
		return nil, false
	}
	previous := -1
	for _, actor := range supplied {
		if actor <= previous || actor >= len(config.Races) || config.Teams[actor] != config.Teams[winner] {
			return nil, false
		}
		previous = actor
	}
	return slices.Clone(supplied), true
}

func publish(s *relayState, in message, now int64) error {
	if in.Base != s.Frame || in.Frame < s.Frame || in.Frame > s.Frame+120 || in.Frame > 4294967295 || int64(in.Frame)*tickMillis > now-s.Origin+1000 || !validChecksum(in.Checksum) || len(in.Inputs) > 64 || in.Winner == nil && in.Winners != nil || in.Frame == s.Frame && (in.Winner == nil || len(in.Inputs) == 0) {
		return invalid
	}
	last := s.Frame
	sequences := slices.Clone(s.Sequences)
	for _, input := range in.Inputs {
		if input.Actor < 0 || input.Actor >= len(s.People) || input.Frame < last || input.Frame > in.Frame || input.Frame == in.Frame && in.Winner == nil || input.Sequence != s.Sequences[input.Actor]+1 || input.Sequence > sequences[input.Actor]+8 || !validCommand(input.Command, s.Options.Map) {
			return invalid
		}
		last = input.Frame
		index := slices.IndexFunc(s.Queue, func(item request) bool { return item.Actor == input.Actor && item.Sequence == input.Sequence })
		if index >= 0 {
			if !reflect.DeepEqual(s.Queue[index].Command, input.Command) {
				return invalid
			}
			s.Queue = slices.Delete(s.Queue, index, index+1)
		} else if input.Actor != s.Host || s.Automated[input.Actor] {
			return invalid
		}
		s.Sequences[input.Actor] = input.Sequence
		s.Inputs = append(s.Inputs, input)
		s.Revision++
	}
	for _, input := range s.Queue {
		if in.Frame > input.At+24 {
			return invalid
		}
	}
	if in.Revision != nil && *in.Revision != s.Revision || in.Sequences != nil && !slices.Equal(in.Sequences, s.Sequences) {
		return invalid
	}
	s.Frame, s.Checksum, s.Last = in.Frame, in.Checksum, now
	if in.Winner != nil {
		winners, ok := validatedWinners(s.Options, *in.Winner, in.Winners)
		if !ok {
			return invalid
		}
		s.Winner = in.Winner
		s.Winners = winners
		s.Votes = make([]bool, len(s.People))
		s.Votes[s.Host] = true
		s.Queue = nil
	}
	return nil
}

func apply(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	var in message
	s, err := read(match)
	actor, now := ctx.Actor, ctx.Now.UnixMilli()
	if err != nil || len(raw) > 49152 || decode(raw, &in) != nil || match.Result != nil || actor < 0 || actor >= len(s.People) || !s.People[actor] || in.Epoch != s.Epoch || in.Identity != s.Identity || in.Term != s.Term || in.Control != s.Control || s.Winner != nil && in.Type != "hostResult" {
		return match, invalid
	}
	switch in.Type {
	case "order":
		if enqueue(&s, actor, in) != nil {
			return match, invalid
		}
	case "hostFrame":
		if actor != s.Host || publish(&s, in, now) != nil {
			return match, invalid
		}
	case "hostClaim":
		if actor == s.Host || now-s.Last < leaseMillis || in.Frame != s.Frame || !validChecksum(in.Checksum) || s.Checksum != "" && in.Checksum != s.Checksum {
			return match, invalid
		}
		s.Host, s.Term, s.Last = actor, s.Term+1, now
		s.Origin = now - int64(s.Frame)*tickMillis
		if s.Checksum == "" {
			s.Checksum = in.Checksum
		}
	case "hostResult":
		if s.Winner == nil || s.Votes[actor] || in.Frame != s.Frame || in.Checksum != s.Checksum || in.Winner == nil || *in.Winner != *s.Winner {
			return match, invalid
		}
		winners, ok := validatedWinners(s.Options, *in.Winner, in.Winners)
		if !ok || !slices.Equal(winners, s.Winners) {
			return match, invalid
		}
		s.Votes[actor] = true
	default:
		return match, invalid
	}
	s.Serial++
	return envelope(s, match.HasComputerPlayers)
}

func publicView(s relayState, actor int) map[string]any {
	phase := "playing"
	if s.Winner != nil {
		phase = "ended"
	}
	v := map[string]any{"hosted": true, "phase": phase, "epoch": s.Epoch, "identity": s.Identity, "protocol": s.Protocol, "host": s.Host, "term": s.Term, "control": s.Control, "frame": s.Frame, "revision": s.Revision, "serial": s.Serial, "checksum": s.Checksum, "sequences": s.Sequences, "automated": s.Automated, "winner": s.Winner}
	queue := []request{}
	for _, input := range s.Queue {
		if actor == s.Host || actor == input.Actor {
			queue = append(queue, input)
		}
	}
	if len(queue) > 0 {
		v["queue"] = queue
	}
	if s.Winner != nil {
		v["votes"] = s.Votes
		v["winners"] = s.Winners
	}
	return v
}

func view(match gameapi.Match, actor int) (any, error) {
	s, err := read(match)
	if err != nil {
		return nil, err
	}
	return publicView(s, actor), nil
}

func syncSnapshot(match gameapi.Match, actor int) (any, error) {
	s, err := read(match)
	if err != nil {
		return nil, err
	}
	v := publicView(s, actor)
	v["actor"], v["options"], v["seed"], v["initialAutomated"], v["controls"], v["inputs"], v["mapHash"] = actor, s.Options, s.Seed, s.InitialAutomated, s.Controls, s.Inputs, referenceMaps[s.Options.Map].SourceHash
	return v, nil
}

func stream(match gameapi.Match, actor int, cursor string) (gameapi.StreamViewResult, error) {
	s, err := read(match)
	if err != nil {
		return gameapi.StreamViewResult{}, err
	}
	next := fmt.Sprintf("%s:%d:%d:%d:%d", s.Epoch, s.Term, s.Control, s.Revision, s.Serial)
	if cursor == next {
		return gameapi.StreamViewResult{Cursor: next, Unchanged: true}, nil
	}
	v := publicView(s, actor)
	result := gameapi.StreamViewResult{Cursor: next, Data: v}
	if cursor == "" {
		return result, nil
	}
	parts := strings.Split(cursor, ":")
	if len(parts) != 5 || parts[0] != s.Epoch || parts[1] != strconv.Itoa(s.Term) || parts[2] != strconv.Itoa(s.Control) {
		v["recover"] = true
		return result, nil
	}
	prior, err := strconv.Atoi(parts[3])
	if err != nil || prior < 0 || prior > s.Revision || s.Revision-prior > 512 {
		v["recover"] = true
		return result, nil
	}
	if prior < s.Revision {
		v["inputs"] = s.Inputs[prior:]
	}
	return result, nil
}

func automation(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, err := read(match)
	if err != nil || len(ctx.Automated) != len(s.People) || s.Winner != nil || len(s.Controls) >= 4096 {
		return match, invalid
	}
	for actor, person := range s.People {
		if !person && !ctx.Automated[actor] {
			return match, invalid
		}
	}
	if slices.Equal(s.Automated, ctx.Automated) {
		return match, nil
	}
	s.Automated = slices.Clone(ctx.Automated)
	s.Controls = append(s.Controls, controlEvent{Frame: s.Frame, Automated: slices.Clone(s.Automated)})
	s.Control++
	s.Serial++
	return envelope(s, match.HasComputerPlayers || slices.Contains(s.Automated, true))
}

func restore(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, err := read(match)
	if err != nil {
		return match, err
	}
	s.Last = ctx.Now.UnixMilli()
	s.Origin = s.Last - int64(s.Frame)*tickMillis
	return envelope(s, match.HasComputerPlayers)
}

func acceptStale(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	_, err := apply(ctx, match, raw)
	return err == nil
}

func hostControl(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	var in message
	if decode(raw, &in) != nil || in.Type != "hostFrame" && in.Type != "hostClaim" && in.Type != "hostResult" {
		return false
	}
	return acceptStale(ctx, match, raw)
}

func playerInput(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	var in message
	s, err := read(match)
	if err != nil || decode(raw, &in) != nil || ctx.Actor < 0 || ctx.Actor >= len(s.People) || s.Automated[ctx.Actor] {
		return false
	}
	if in.Type == "order" {
		return acceptStale(ctx, match, raw)
	}
	for _, input := range in.Inputs {
		if input.Actor == ctx.Actor && input.Accepted && in.Type == "hostFrame" {
			return acceptStale(ctx, match, raw)
		}
	}
	return false
}

func bot(gameapi.Context, gameapi.Match) (json.RawMessage, error)           { return nil, nil }
func reclaim(_ gameapi.Context, match gameapi.Match) (gameapi.Match, error) { return match, nil }
func timer(_ gameapi.Context, match gameapi.Match) (gameapi.Match, error)   { return match, nil }
