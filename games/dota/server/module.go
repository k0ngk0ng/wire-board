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
	Type     string `json:"type"`
	Actor    int    `json:"actor"`
	Sequence int    `json:"sequence"`
	Frame    int    `json:"frame"`
	Arg      int    `json:"arg"`
	Target   int    `json:"target,omitempty"`
	Unit     int    `json:"unit,omitempty"`
	X        int    `json:"x,omitempty"`
	Y        int    `json:"y,omitempty"`
}

type input struct {
	Type     string `json:"type"`
	Epoch    string `json:"epoch"`
	Sequence int    `json:"sequence"`
	Command  string `json:"command"`
	Arg      int    `json:"arg"`
	Target   int    `json:"target,omitempty"`
	Unit     int    `json:"unit,omitempty"`
	X        int    `json:"x,omitempty"`
	Y        int    `json:"y,omitempty"`
}

type state struct {
	Epoch      string      `json:"epoch"`
	Started    int64       `json:"started"`
	Data       ruleResult  `json:"data"`
	Operations []Operation `json:"operations"`
	Revision   int         `json:"revision"`
}

func NewModule() (gameapi.Module, error) {
	if _, e := newRuntime(); e != nil {
		return gameapi.Module{}, e
	}
	return Module(), nil
}

func Module() gameapi.Module {
	return gameapi.Module{ID: "dota", Name: "DotA", MinPlayers: 2, MaxPlayers: 2, Realtime: true, Configure: configure, Start: start, Apply: apply, View: view, StreamView: streamView, SyncSnapshot: snapshot, BotAction: bot, Reclaim: reclaim, Restore: restore, OnTimer: timer, AcceptStale: acceptStale}
}

func configure(players int, raw json.RawMessage) (json.RawMessage, error) {
	if players != 2 {
		return nil, errors.New("DotA 对战需要两个席位")
	}
	return json.RawMessage("{}"), nil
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
	m := gameapi.Match{Schema: 1, Data: raw, Actors: []int{0, 1}, Attention: []int{}, HasComputerPlayers: computer, SystemDeadline: s.Started + int64(s.Data.Frame+1)*50, CheckpointKey: fmt.Sprintf("%s:%d:%s", s.Epoch, s.Data.Round, s.Data.Phase)}
	m.PrivateSystemDeadline = true
	if s.Data.Phase == "ended" {
		ranks := []int{2, 2}
		ranks[s.Data.Winner] = 1
		m.Result = &gameapi.Result{Ranks: ranks, Winners: []int{s.Data.Winner}, Unrated: computer}
		m.Actors = nil
		m.SystemDeadline = 0
	}
	return m, nil
}

func start(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	if _, e := configure(ctx.Players, raw); e != nil {
		return gameapi.Match{}, e
	}
	id := make([]byte, 16)
	if _, e := rand.Read(id); e != nil {
		return gameapi.Match{}, e
	}
	data, e := executeRules("start", nil, map[string]any{})
	if e != nil {
		return gameapi.Match{}, e
	}
	s := state{Epoch: hex.EncodeToString(id), Started: ctx.Now.UnixMilli(), Data: data}
	return envelope(s, slices.Contains(ctx.Automated, true))
}

func validate(ctx gameapi.Context, s state, raw json.RawMessage) (input, error) {
	var in input
	if len(raw) > 256 || json.Unmarshal(raw, &in) != nil || in.Type != "operation" || in.Epoch != s.Epoch || ctx.Actor < 0 || ctx.Actor > 1 || in.Sequence != s.Data.Sequences[ctx.Actor]+1 || in.Command == "restart" {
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
	data, e := executeRules("input", s.Data.State, map[string]any{"command": in.Command, "actor": ctx.Actor, "sequence": in.Sequence, "arg": in.Arg, "target": in.Target, "unit": in.Unit, "x": in.X, "y": in.Y})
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
	if count > 120 {
		count = 120
	}
	data, e := executeRules("advance", s.Data.State, map[string]any{"count": count})
	if e != nil {
		return match, e
	}
	s.Data = data
	return envelope(s, match.HasComputerPlayers || slices.Contains(ctx.Automated, true))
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
