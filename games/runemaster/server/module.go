package runemaster

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

func strict(raw json.RawMessage, value any) error {
	if len(raw) > 2048 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return errors.New("无效请求")
	}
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
	if players != 1 {
		return nil, errors.New("RuneMaster Puzzle 需要 1 名玩家")
	}
	options := Options{Difficulty: "normal", Target: defaultTarget}
	var fields struct {
		Difficulty json.RawMessage `json:"difficulty"`
		Target     json.RawMessage `json:"target"`
	}
	if len(raw) != 0 {
		if err := strict(raw, &fields); err != nil {
			return nil, err
		}
	}
	if len(fields.Difficulty) > 0 {
		var difficulty string
		if err := json.Unmarshal(fields.Difficulty, &difficulty); err != nil || !validDifficulty(difficulty) {
			return nil, errors.New("难度须为 Easy、Normal 或 Hard")
		}
		options.Difficulty = difficulty
	}
	if len(fields.Target) > 0 {
		var target int
		if err := json.Unmarshal(fields.Target, &target); err != nil || target < minimumTarget || target > maximumTarget {
			return nil, errors.New("目标分数须为 100 至 1000000 之间的整数")
		}
		options.Target = target
	}
	return json.Marshal(options)
}

func decode(match gameapi.Match) (*State, error) {
	if match.Schema != 1 {
		return nil, errors.New("不支持的 RuneMaster 存档版本")
	}
	var state State
	if err := json.Unmarshal(match.Data, &state); err != nil {
		return nil, err
	}
	if state.Difficulty == "" {
		state.Difficulty = "easy"
	}
	if !validDifficulty(state.Difficulty) || state.Lives > continueLimit(state.Difficulty) {
		return nil, errors.New("无效 RuneMaster 难度")
	}
	if state.Columns != columns || state.Rows != rows || len(state.Board) != columns*rows || state.Session == "" || state.Revision < 1 || state.Spirit < 0 || state.Spirit > 1000000 || state.Lives < 0 || state.Lives > 3 || state.Score < 0 || state.Score > maxScore || state.Target < 1 || state.Target > maxScore || state.Moves < 0 || state.Seed == 0 || state.NextID < 1 {
		return nil, errors.New("无效 RuneMaster 局面")
	}
	if state.Phase != "playing" && state.Phase != "retry" && state.Phase != "won" && state.Phase != "lost" {
		return nil, errors.New("无效 RuneMaster 阶段")
	}
	if state.StormCount == 0 {
		state.StormCount = 1
	}
	if state.StormOffset < 0 || state.StormCount < 1 || state.StormCount > 2 {
		return nil, errors.New("无效 RuneMaster 冰风暴")
	}
	seen := map[int]bool{}
	for _, stone := range state.Board {
		if stone.ID < 1 || stone.ID >= state.NextID || stone.Color < 0 || stone.Color >= colors || seen[stone.ID] {
			return nil, errors.New("无效 RuneMaster 符石")
		}
		seen[stone.ID] = true
	}
	return &state, nil
}

func (state *State) envelope() (gameapi.Match, error) {
	raw, err := json.Marshal(state)
	match := gameapi.Match{Schema: 1, Data: raw, Unrated: true, Attention: []int{}}
	if err != nil {
		return match, err
	}
	if state.Phase == "playing" || state.Phase == "retry" {
		match.Actors = []int{0}
		match.Attention = []int{0}
		return match, nil
	}
	winners := []int{}
	if state.Phase == "won" {
		winners = []int{0}
	}
	details, err := json.Marshal(map[string]any{
		"phase": state.Phase, "score": state.Score, "target": state.Target, "difficulty": state.Difficulty,
		"moves": state.Moves, "spirit": state.Spirit, "maxCombo": state.MaxCombo,
	})
	match.Result = &gameapi.Result{Unrated: true, Cooperative: true, Ranks: []int{1}, Winners: winners, Scores: []int{state.Score}, Details: details}
	return match, err
}

func start(context gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	configured, err := configure(context.Players, raw)
	if err != nil {
		return gameapi.Match{}, err
	}
	var options Options
	if err = json.Unmarshal(configured, &options); err != nil {
		return gameapi.Match{}, err
	}
	seed := uint64(context.Now.UnixNano()) ^ 0x9e3779b97f4a7c15
	if seed == 0 {
		seed = 1
	}
	session := sha256.Sum256([]byte(fmt.Sprintf("%x-%x", context.Now.UnixNano(), seed)))
	state := &State{
		Session: fmt.Sprintf("%x", session[:12]), Revision: 1,
		Columns: columns, Rows: rows, Spirit: initialSpirit, Lives: continueLimit(options.Difficulty), Target: options.Target, Difficulty: options.Difficulty,
		Phase: "playing", Seed: seed, NextID: 1, Hint: []int{}, StormCount: 1, Event: Event{ID: 1, Frames: []Frame{}, Frozen: []int{}},
	}
	state.fillInitial()
	return state.envelope()
}

func apply(context gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	if context.Actor != 0 || context.Players != 1 {
		return match, errors.New("只有本局玩家可以操作")
	}
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	if state.Phase == "won" || state.Phase == "lost" || match.Result != nil {
		return match, errors.New("本局已经结束")
	}
	var action Action
	if err = strict(raw, &action); err != nil {
		return match, err
	}
	if action.Session != state.Session || action.Revision != state.Revision {
		return match, errors.New("局面已经更新，请重新操作")
	}
	previousScore, previousSpirit := state.Score, state.Spirit
	state.Hint = []int{}
	state.Event = Event{ID: state.Revision + 1, Kind: action.Type, Frames: []Frame{}, Frozen: []int{}}
	switch action.Type {
	case "swap":
		if state.Phase != "playing" {
			return match, errors.New("请先选择继续或结束本局")
		}
		if action.A == nil || action.B == nil || !adjacent(*action.A, *action.B) {
			return match, errors.New("请选择相邻的两颗符石")
		}
		if state.Spirit < 1 {
			return match, errors.New("灵力不足")
		}
		a, b := *action.A, *action.B
		if state.Board[a].Frozen || state.Board[b].Frozen {
			return match, errors.New("冰封符石不能交换，可通过匹配消除")
		}
		state.Event.A, state.Event.B = a, b
		state.Board[a], state.Board[b] = state.Board[b], state.Board[a]
		state.Spirit--
		state.Moves++
		if err = state.settle(); err != nil {
			return match, err
		}
		if state.Score >= state.Target {
			state.Phase = "won"
		} else if state.Spirit == 0 || !hasSwappable(state.Board) {
			state.Phase = "retry"
			if state.Lives == 0 {
				state.Phase = "lost"
			}
		}
	case "hint":
		if state.Phase != "playing" {
			return match, errors.New("请先选择继续或结束本局")
		}
		choice := bestSwap(state.Board, state.Event)
		if choice.a < 0 {
			return match, errors.New("没有可以交换的符石")
		}
		state.Hint = []int{choice.a, choice.b}
		state.Event.A, state.Event.B = choice.a, choice.b
	case "retry":
		if state.Phase != "retry" || state.Lives < 1 {
			return match, errors.New("当前不能继续")
		}
		state.Lives--
		state.resetAttempt()
	case "restart":
		session := sha256.Sum256([]byte(fmt.Sprintf("%s:%d:%x", state.Session, state.Revision, state.Seed)))
		state.Session = fmt.Sprintf("%x", session[:12])
		state.Revision = 0
		state.Event = Event{ID: 1, Kind: "restart", Frames: []Frame{}, Frozen: []int{}}
		state.Lives = continueLimit(state.Difficulty)
		state.resetAttempt()
	case "giveup":
		if state.Phase != "retry" {
			return match, errors.New("当前不能结束挑战")
		}
		state.Phase = "lost"
	default:
		return match, errors.New("不支持的操作")
	}
	state.Revision++
	state.Event.ScoreDelta = state.Score - previousScore
	state.Event.SpiritDelta = state.Spirit - previousSpirit
	return state.envelope()
}

func (state *State) resetAttempt() {
	state.Spirit = initialSpirit
	state.Score = 0
	state.Moves = 0
	state.MaxCombo = 0
	state.StormOffset = 0
	state.StormCount = 1
	state.Phase = "playing"
	state.fillInitial()
}

func projection(match gameapi.Match, seat int) (any, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	return View{
		Difficulty: state.Difficulty, InitialSpirit: initialSpirit, ContinueLimit: continueLimit(state.Difficulty), StormStart: stormStart,
		Session: state.Session, Revision: state.Revision, Columns: columns, Rows: rows,
		Board: state.Board, Spirit: state.Spirit, Lives: state.Lives, Score: state.Score, Target: state.Target,
		Moves: state.Moves, Phase: state.Phase, Tools: state.Tools, Hint: state.Hint,
		Event: state.Event, MaxCombo: state.MaxCombo, CanAct: seat == 0 && (state.Phase == "playing" || state.Phase == "retry"),
	}, nil
}

func reclaim(context gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	if context.Actor != 0 || context.Players != 1 {
		return match, errors.New("无效玩家")
	}
	if _, err := decode(match); err != nil {
		return match, err
	}
	return match, nil
}

func resumeSaved(context gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	if (state.Phase != "playing" && state.Phase != "retry") || context.Players != 1 {
		return match, errors.New("无法继续本局")
	}
	state.Revision++
	state.Hint = []int{}
	state.Event = Event{ID: state.Revision, Kind: "resume", Frames: []Frame{}, Frozen: []int{}}
	return state.envelope()
}

func Module() gameapi.Module {
	return gameapi.Module{
		ID: "runemaster", Name: "符文大师", MinPlayers: 1, MaxPlayers: 1,
		Configure: configure, Start: start, Apply: apply, View: projection,
		BotAction: botAction, Reclaim: reclaim, SupportsSave: true, ResumeSaved: resumeSaved,
	}
}
