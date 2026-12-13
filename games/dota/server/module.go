package dota

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type Operation struct {
	Type     string    `json:"type"`
	Actor    int       `json:"actor"`
	Sequence int       `json:"sequence"`
	Frame    int       `json:"frame"`
	Arg      int       `json:"arg"`
	Target   int       `json:"target,omitempty"`
	Unit     int       `json:"unit,omitempty"`
	X        int       `json:"x,omitempty"`
	Y        int       `json:"y,omitempty"`
	Queue    queueFlag `json:"queue,omitempty"`
}

type input struct {
	Type     string    `json:"type"`
	Epoch    string    `json:"epoch"`
	Sequence int       `json:"sequence"`
	Command  string    `json:"command"`
	Arg      int       `json:"arg"`
	Target   int       `json:"target,omitempty"`
	Unit     int       `json:"unit,omitempty"`
	X        int       `json:"x,omitempty"`
	Y        int       `json:"y,omitempty"`
	Queue    queueFlag `json:"queue,omitempty"`
}

type state struct {
	Epoch      string      `json:"epoch"`
	Started    int64       `json:"started"`
	Data       ruleResult  `json:"data"`
	Operations []Operation `json:"operations"`
	Revision   int         `json:"revision"`
}

type options struct {
	Selection          string `json:"selection,omitempty"`
	Easy               bool   `json:"easy"`
	PreparationSeconds *int   `json:"preparationSeconds,omitempty"`
	PlayerTeams        []int  `json:"playerTeams,omitempty"`
	Factions           []int  `json:"factions,omitempty"`
}

const defaultPreparationSeconds = 60

func readOptions(raw json.RawMessage) (options, error) {
	result := options{Selection: "ap"}
	if len(raw) == 0 {
		return result, nil
	}
	seconds := defaultPreparationSeconds
	fields := &struct {
		Selection          *string `json:"selection"`
		Easy               *bool   `json:"easy"`
		PreparationSeconds *int    `json:"preparationSeconds"`
		PlayerTeams        []int   `json:"playerTeams"`
		Factions           []int   `json:"factions"`
	}{Selection: &result.Selection, Easy: &result.Easy, PreparationSeconds: &seconds}
	if json.Unmarshal(raw, &fields) != nil || fields == nil || fields.Selection == nil || fields.Easy == nil || fields.PreparationSeconds == nil {
		return options{}, errors.New("无效的 DotA 开局设置")
	}
	switch *fields.PreparationSeconds {
	case defaultPreparationSeconds:
		fields.PreparationSeconds = nil
	case 0, 30, 90, 120, 180:
	default:
		return options{}, errors.New("无效的 DotA 准备时间")
	}
	switch *fields.Selection {
	case "ap", "ar", "normal", "sd":
		return options{Selection: *fields.Selection, Easy: *fields.Easy, PreparationSeconds: fields.PreparationSeconds, PlayerTeams: fields.PlayerTeams, Factions: fields.Factions}, nil
	default:
		return options{}, errors.New("无效的 DotA 选人模式")
	}
}

func validatedOptions(players int, raw json.RawMessage, assignTeams bool) (options, error) {
	if players < 2 || players > 10 {
		return options{}, errors.New("DotA 需要二至十个席位")
	}
	result, err := readOptions(raw)
	if err != nil {
		return options{}, err
	}
	if result.Factions != nil {
		if len(result.Factions) > players || result.PlayerTeams != nil {
			return options{}, errors.New("阵营设置与座位不符")
		}
		counts := [2]int{}
		for _, team := range result.Factions {
			if team < 0 || team > 1 || counts[team] == 5 {
				return options{}, errors.New("每个阵营最多五人")
			}
			counts[team]++
		}
		if !assignTeams {
			return result, nil
		}
		result.PlayerTeams, result.Factions = result.Factions, nil
	}
	if result.PlayerTeams == nil {
		if !assignTeams {
			return result, nil
		}
		result.PlayerTeams = make([]int, players)
		for actor := (players + 1) / 2; actor < players; actor++ {
			result.PlayerTeams[actor] = 1
		}
	}
	if len(result.PlayerTeams) != players {
		return result, errors.New("DotA 阵营与席位数量不一致")
	}
	counts := [2]int{}
	for _, team := range result.PlayerTeams {
		if team < 0 || team > 1 {
			return result, errors.New("无效的 DotA 阵营")
		}
		counts[team]++
	}
	if counts[0] < 1 || counts[1] < 1 || counts[0] > 5 || counts[1] > 5 {
		return result, errors.New("DotA 双方各需一至五个席位")
	}
	return result, nil
}

func teamOptions(players int, raw json.RawMessage) (options, error) {
	return validatedOptions(players, raw, true)
}

func NewModule() (gameapi.Module, error) {
	runtime, e := acquireRuntime()
	if e != nil {
		return gameapi.Module{}, e
	}
	releaseRuntime(runtime)
	return Module(), nil
}

func Module() gameapi.Module {
	return gameapi.Module{
		ID: "dota", Name: "DotA", MinPlayers: 2, MaxPlayers: 10, Realtime: true,
		Configure: configure, Prepare: prepareFaction, ReconcileSeats: reconcileFactions, Start: start, Apply: apply, View: view,
		StreamView: streamView, StreamViewOnState: true, SyncSnapshot: snapshot,
		BotAction: bot, Reclaim: reclaim, Restore: restore, OnTimer: timer, AcceptStale: acceptStale,
	}
}

func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	configuration, err := validatedOptions(players, raw, false)
	if err != nil {
		return nil, err
	}
	return json.Marshal(configuration)
}

func decode(match gameapi.Match) (state, error) {
	var result state
	e := json.Unmarshal(match.Data, &result)
	return result, e
}

func envelope(s state, computer bool) (gameapi.Match, error) {
	raw, e := json.Marshal(s)
	if e != nil {
		return gameapi.Match{}, e
	}
	configuration := options{PlayerTeams: s.Data.PlayerTeams}
	if configuration.PlayerTeams == nil {
		if err := json.Unmarshal(s.Data.State, &configuration); err != nil {
			return gameapi.Match{}, err
		}
	}
	encoded, _ := json.Marshal(configuration)
	configuration, e = teamOptions(len(s.Data.Sequences), encoded)
	if e != nil {
		return gameapi.Match{}, e
	}
	actors := make([]int, len(configuration.PlayerTeams))
	for actor := range actors {
		actors[actor] = actor
	}
	m := gameapi.Match{Schema: 1, Data: raw, Actors: actors, Attention: []int{}, HasComputerPlayers: computer, SystemDeadline: s.Started + int64(s.Data.Frame+1)*50, CheckpointKey: fmt.Sprintf("%s:%d:%s", s.Epoch, s.Data.Round, s.Data.Phase)}
	m.PrivateSystemDeadline = true
	if s.Data.Phase == "ended" {
		if s.Data.Winner < 0 || s.Data.Winner > 1 {
			return gameapi.Match{}, errors.New("无效的 DotA 获胜阵营")
		}
		winners := []int{}
		for actor, team := range configuration.PlayerTeams {
			if team == s.Data.Winner {
				winners = append(winners, actor)
			}
		}
		ranks := make([]int, len(actors))
		for actor, team := range configuration.PlayerTeams {
			ranks[actor] = len(winners) + 1
			if team == s.Data.Winner {
				ranks[actor] = 1
			}
		}
		m.Result = &gameapi.Result{Ranks: ranks, Winners: winners, Unrated: computer, Team: len(actors) > 2}
		m.Actors = nil
		m.SystemDeadline = 0
	}
	return m, nil
}

func start(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	configuration, e := teamOptions(ctx.Players, raw)
	if e != nil {
		return gameapi.Match{}, e
	}
	id := make([]byte, 16)
	if _, e := rand.Read(id); e != nil {
		return gameapi.Match{}, e
	}
	initial := struct {
		options
		RoomSeed uint32 `json:"roomSeed,omitempty"`
	}{options: configuration}
	if configuration.Selection == "ar" || configuration.Selection == "sd" {
		initial.RoomSeed = binary.LittleEndian.Uint32(id[:4])
	}
	data, e := executeRules("start", nil, initial)
	if e != nil {
		return gameapi.Match{}, e
	}
	s := state{Epoch: hex.EncodeToString(id), Started: ctx.Now.UnixMilli(), Data: data}
	return envelope(s, slices.Contains(ctx.Automated, true))
}

func validate(ctx gameapi.Context, s state, raw json.RawMessage) (input, error) {
	var in input
	if len(raw) > 256 || json.Unmarshal(raw, &in) != nil || in.Type != "operation" || in.Epoch != s.Epoch || ctx.Actor < 0 || ctx.Actor >= len(s.Data.Sequences) || in.Sequence != s.Data.Sequences[ctx.Actor]+1 || in.Command == "restart" {
		return in, errors.New("无效的 DotA 操作")
	}
	return in, nil
}

func apply(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	s, e := readState(match)
	if e != nil {
		return match, e
	}
	in, e := validate(ctx, s, raw)
	if e != nil {
		return match, e
	}
	arguments := map[string]any{"command": in.Command, "actor": ctx.Actor, "sequence": in.Sequence, "arg": in.Arg}
	payload := payloadFor(in.Command)
	if payload.unit {
		arguments["unit"] = in.Unit
	}
	if payload.point {
		arguments["x"], arguments["y"] = in.X, in.Y
	}
	if payload.target {
		arguments["target"] = in.Target
	}
	if in.Queue {
		arguments["queue"] = true
	}
	data, e := acceptInput(s.Data, arguments)
	if e != nil {
		return match, e
	}
	s.Data = data
	s.Revision++
	s.Operations = append(slices.Clip(s.Operations), *data.Operation)
	if len(s.Operations) > 512 {
		s.Operations = s.Operations[len(s.Operations)-512:]
	}
	result, e := envelope(s, match.HasComputerPlayers || slices.Contains(ctx.Automated, true))
	if e == nil {
		rememberQueue(result, s)
	}
	if result.SystemDeadline > 0 {
		result.SystemDeadline = match.SystemDeadline
	}
	return result, e
}

func acceptInput(before ruleResult, arguments map[string]any) (ruleResult, error) {
	switch arguments["command"] {
	case "learn", "buy", "sell", "move", "attackMove", "patrol", "hold", "stop", "attack", "buyback", "fortify":
	default:
		return executeRules("input", before.State, arguments)
	}
	var state map[string]json.RawMessage
	if err := json.Unmarshal(before.State, &state); err != nil {
		return ruleResult{}, err
	}
	queue, err := json.Marshal(map[string]json.RawMessage{
		"frame": state["frame"], "playerTeams": state["playerTeams"],
		"sequences": state["sequences"], "pending": state["pending"],
	})
	if err != nil {
		return ruleResult{}, err
	}
	result, err := executeRules("enqueue", queue, arguments)
	if err != nil {
		return ruleResult{}, err
	}
	state["pending"] = result.Pending
	state["sequences"], err = json.Marshal(result.Sequences)
	if err != nil {
		return ruleResult{}, err
	}
	if before.queueBase == nil {
		before.queueBase = before.State
	}
	before.queued = result.Pending
	before.State, err = json.Marshal(state)
	before.Operation = result.Operation
	before.Sequences = result.Sequences
	before.Events = []json.RawMessage{}
	return before, err
}

func timer(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, e := readState(match)
	if e != nil {
		return match, e
	}
	wanted := int((ctx.Now.UnixMilli() - s.Started) / 50)
	count := wanted - s.Data.Frame
	if count <= 0 {
		return match, nil
	}
	count = min(count, 120)
	arguments := map[string]any{"count": count}
	snapshot := s.Data.withQueue(arguments)
	data, err := executeInterruptible("advance", snapshot, arguments, ctx.YieldRequested)
	if err != nil {
		return match, err
	}
	s.Data = data
	result, e := envelope(s, match.HasComputerPlayers || slices.Contains(ctx.Automated, true))
	if result.SystemDeadline != 0 && result.SystemDeadline <= ctx.Now.UnixMilli() {
		result.SystemDeadline = ctx.Now.UnixMilli() + 50
	}
	return result, e
}

func bot(ctx gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
	s, e := readState(match)
	if e != nil {
		return nil, e
	}
	arguments := map[string]any{"actor": ctx.Actor, "automated": ctx.Automated}
	snapshot := s.Data.withQueue(arguments)
	data, e := executeRules("propose", snapshot, arguments)
	if e != nil {
		return nil, e
	}
	if data.Operation == nil {
		return nil, nil
	}
	op := data.Operation
	return json.Marshal(input{Type: "operation", Epoch: s.Epoch, Sequence: s.Data.Sequences[ctx.Actor] + 1, Command: op.Type, Arg: op.Arg, Target: op.Target, Unit: op.Unit, X: op.X, Y: op.Y})
}

func reclaim(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) { return match, nil }
func restore(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, e := readState(match)
	if e != nil {
		return match, e
	}
	var checkpoint struct {
		Options json.RawMessage `json:"options"`
	}
	if e = json.Unmarshal(s.Data.State, &checkpoint); e != nil {
		return match, e
	}
	if _, e = readOptions(checkpoint.Options); e != nil {
		return match, e
	}
	if len(checkpoint.Options) == 0 {
		s.Data, e = executeRules("restore", s.Data.State, struct{}{})
		if e != nil {
			return match, e
		}
	}
	s.Started = ctx.Now.UnixMilli() - int64(s.Data.Frame)*50
	return envelope(s, match.HasComputerPlayers)
}
func acceptStale(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	s, e := readState(match)
	if e != nil {
		return false
	}
	_, e = validate(ctx, s, raw)
	return e == nil
}
