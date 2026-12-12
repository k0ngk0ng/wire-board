package dota

import (
	"crypto/rand"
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
	PlayerTeams []int `json:"playerTeams"`
}

func teamOptions(players int, raw json.RawMessage) (options, error) {
	var result options
	if players < 2 || players > 10 {
		return result, errors.New("DotA 需要二至十个席位")
	}
	if len(raw) > 0 && json.Unmarshal(raw, &result) != nil {
		return result, errors.New("无效的 DotA 阵营设置")
	}
	if result.PlayerTeams == nil {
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
		Configure: configure, Start: start, Apply: apply, View: view,
		StreamView: streamView, StreamViewOnState: true, SyncSnapshot: snapshot,
		BotAction: bot, Reclaim: reclaim, Restore: restore, OnTimer: timer, AcceptStale: acceptStale,
	}
}

func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	configuration, err := teamOptions(players, raw)
	if err != nil {
		return nil, err
	}
	var supplied options
	if len(raw) > 0 {
		if err = json.Unmarshal(raw, &supplied); err != nil {
			return nil, err
		}
	}
	if supplied.PlayerTeams == nil {
		return json.RawMessage("{}"), nil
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
	data, e := executeRules("start", nil, configuration)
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
	s, e := decode(match)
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
	data, e := executeRules("input", s.Data.State, arguments)
	if e != nil {
		return match, e
	}
	s.Data = data
	s.Revision++
	s.Operations = append(s.Operations, *data.Operation)
	if len(s.Operations) > 512 {
		s.Operations = s.Operations[len(s.Operations)-512:]
	}
	result, e := envelope(s, match.HasComputerPlayers || slices.Contains(ctx.Automated, true))
	if result.SystemDeadline > 0 {
		result.SystemDeadline = match.SystemDeadline
	}
	return result, e
}

func timer(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	s, e := decode(match)
	if e != nil {
		return match, e
	}
	wanted := int((ctx.Now.UnixMilli() - s.Started) / 50)
	count := wanted - s.Data.Frame
	if count <= 0 {
		return match, nil
	}
	count = min(count, 120)
	for remaining := count; remaining > 0; {
		steps := remaining
		if ctx.YieldRequested != nil {
			steps = 1
		}
		data, err := executeRules("advance", s.Data.State, map[string]any{"count": steps})
		if err != nil {
			return match, err
		}
		if remaining != count {
			data.Events = append(s.Data.Events, data.Events...)
		}
		s.Data = data
		remaining -= steps
		if s.Data.Phase == "ended" || remaining > 0 && ctx.YieldRequested != nil && ctx.YieldRequested() {
			break
		}
	}
	result, e := envelope(s, match.HasComputerPlayers || slices.Contains(ctx.Automated, true))
	if result.SystemDeadline != 0 && result.SystemDeadline <= ctx.Now.UnixMilli() {
		result.SystemDeadline = ctx.Now.UnixMilli() + 50
	}
	return result, e
}

func bot(ctx gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
	s, e := decode(match)
	if e != nil {
		return nil, e
	}
	data, e := executeRules("bot", s.Data.State, map[string]any{"actor": ctx.Actor, "automated": ctx.Automated})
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
	s, e := decode(match)
	if e != nil {
		return match, e
	}
	s.Started = ctx.Now.UnixMilli() - int64(s.Data.Frame)*50
	return envelope(s, match.HasComputerPlayers)
}
func acceptStale(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	s, e := decode(match)
	if e != nil {
		return false
	}
	_, e = validate(ctx, s, raw)
	return e == nil
}
