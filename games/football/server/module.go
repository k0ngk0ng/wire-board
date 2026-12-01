package football

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"

	"github.com/k0ngk0ng/wire-board/games/football/engine"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

type matchState struct {
	Schema int          `json:"schema"`
	Epoch  string       `json:"epoch"`
	BaseAt int64        `json:"baseAt"`
	World  engine.State `json:"world"`
}

type inputAction struct {
	Type  string `json:"type"`
	Epoch string `json:"epoch"`
	engine.Input
}

func computerParticipants(ctx gameapi.Context, previous bool) bool {
	for _, automated := range ctx.Automated {
		previous = previous || automated
	}
	return previous
}

func Module() gameapi.Module {
	return gameapi.Module{
		ID:                     "football",
		Name:                   "绿茵足球",
		MinPlayers:             2,
		MaxPlayers:             2,
		Configure:              configure,
		Start:                  start,
		Apply:                  apply,
		View:                   project,
		Realtime:               true,
		RealtimeDeadlineFrames: true,
		RealtimeDeferredInput:  deferredInput,
		StreamView:             streamView,
		SyncSnapshot:           syncSnapshot,
		OnTimer:                onTimer,
		BotAction:              botAction,
		Reclaim:                reclaim,
		Restore:                restore,
		AcceptStale:            acceptStale,
		IsInputRelease:         isInputRelease,
	}
}

func start(ctx gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
	configured, err := configure(ctx.Players, raw)
	if err != nil {
		return gameapi.Match{}, err
	}
	var options engine.Options
	if err = json.Unmarshal(configured, &options); err != nil {
		return gameapi.Match{}, err
	}
	var token [20]byte
	if _, err = rand.Read(token[:]); err != nil {
		return gameapi.Match{}, err
	}
	world, err := engine.New(options, binary.LittleEndian.Uint64(token[:8]))
	if err != nil {
		return gameapi.Match{}, err
	}
	state := matchState{
		Schema: 1,
		Epoch:  hex.EncodeToString(token[8:]),
		BaseAt: ctx.Now.UnixMilli(),
		World:  *world,
	}
	return envelope(&state, computerParticipants(ctx, false))
}

func decode(match gameapi.Match) (*matchState, error) {
	var state matchState
	if json.Unmarshal(match.Data, &state) != nil || state.Schema != 1 || len(state.Epoch) != 24 || state.BaseAt <= 0 || len(state.World.Players) != 22 {
		return nil, errors.New("足球比赛状态无法恢复")
	}
	return &state, nil
}

func validatedInput(ctx gameapi.Context, state *matchState, raw json.RawMessage) (inputAction, error) {
	var action inputAction
	fields, err := objectFields(raw, "type", "epoch", "seq", "moveX", "moveY", "buttons", "cancel")
	if err != nil {
		return action, err
	}
	if json.Unmarshal(raw, &action) != nil || action.Type != "input" || action.Epoch != state.Epoch || fields["seq"] == nil {
		return action, errors.New("操作已过期，请重新连接")
	}
	if ctx.Actor < 0 || ctx.Actor > 1 || state.World.Finished {
		return action, errors.New("当前席位不能操作")
	}
	seatInput := state.World.Inputs[ctx.Actor]
	if action.Seq <= seatInput.ReceivedSeq || action.Seq-seatInput.ReceivedSeq > 4096 || action.Seq > engine.MaxInputSeq {
		return action, errors.New("操作序号已过期")
	}
	if action.MoveX < -1000 || action.MoveX > 1000 || action.MoveY < -1000 || action.MoveY > 1000 {
		return action, errors.New("移动方向超出范围")
	}
	if action.Buttons < 0 || action.Buttons&^engine.BtnMask != 0 {
		return action, errors.New("操作按键无效")
	}
	if action.Cancel && (action.MoveX != 0 || action.MoveY != 0 || action.Buttons != 0) {
		return action, errors.New("取消操作必须释放全部输入")
	}
	if !ctx.InputReceivedAt.IsZero() {
		age := ctx.Now.UnixMilli() - ctx.InputReceivedAt.UnixMilli()
		if age > 250 || age < -50 {
			return action, errors.New("操作排队已过期")
		}
	}
	return action, nil
}

func apply(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	action, err := validatedInput(ctx, state, raw)
	if err != nil {
		return match, err
	}
	if err = engine.QueueInput(&state.World, ctx.Actor, action.Input); err != nil {
		return match, err
	}
	updated, err := envelope(state, computerParticipants(ctx, match.HasComputerPlayers))
	if err == nil {
		updated.SystemDeadline = match.SystemDeadline
	}
	return updated, err
}

func acceptStale(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	state, err := decode(match)
	if err != nil {
		return false
	}
	_, err = validatedInput(ctx, state, raw)
	return err == nil
}

func deferredInput(raw json.RawMessage) bool {
	var action struct {
		Type   string `json:"type"`
		Cancel bool   `json:"cancel"`
	}
	return json.Unmarshal(raw, &action) == nil && action.Type == "input" && !action.Cancel
}

func isInputRelease(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) bool {
	state, err := decode(match)
	if err != nil {
		return false
	}
	action, err := validatedInput(ctx, state, raw)
	return err == nil && action.Cancel && action.MoveX == 0 && action.MoveY == 0 && action.Buttons == 0
}

func onTimer(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	effFPS := int64(engine.EffectiveFPS(state.World.Options))
	targetFrame := (ctx.Now.UnixMilli() - state.BaseAt) * effFPS / 1000
	if targetFrame <= state.World.Frame {
		return match, nil
	}
	if targetFrame-state.World.Frame > 180 {
		targetFrame = state.World.Frame + 180
	}
	engine.Advance(&state.World, targetFrame)
	return envelope(state, computerParticipants(ctx, match.HasComputerPlayers))
}

func botAction(ctx gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
	state, err := decode(match)
	if err != nil {
		return nil, err
	}
	if state.World.Finished || ctx.Actor < 0 || ctx.Actor > 1 {
		return nil, nil
	}
	input := engine.BotInput(&state.World, ctx.Actor)
	return json.Marshal(inputAction{Type: "input", Epoch: state.Epoch, Input: input})
}

func reclaim(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	if ctx.Actor >= 0 && ctx.Actor <= 1 {
		engine.ClearInput(&state.World, ctx.Actor)
	}
	updated, err := envelope(state, computerParticipants(ctx, match.HasComputerPlayers))
	if err == nil {
		updated.SystemDeadline = match.SystemDeadline
	}
	return updated, err
}

func restore(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	state, err := decode(match)
	if err != nil {
		return match, err
	}
	for seat := range 2 {
		engine.ClearInput(&state.World, seat)
	}
	return envelope(state, computerParticipants(ctx, match.HasComputerPlayers))
}
