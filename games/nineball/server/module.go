package nineball

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const (
	schemaVersion = 1
	turnTimeout   = 60 * time.Second
	phaseRolling  = "rolling"
	maxLogEntries = 20
	phaseAim      = "aim"
	phasePlace    = "place"
	phaseDone     = "done"
)

type shotLog struct {
	Shooter      int   `json:"shooter"`
	FirstContact int   `json:"firstContact"`
	Pocketed     []int `json:"pocketed"`
	Scratch      bool  `json:"scratch"`
	Foul         bool  `json:"foul"`
	Continues    bool  `json:"continues"`
}

type snapshot struct {
	Motion *flight     `json:"motion,omitempty"`
	Schema int         `json:"schema"`
	Ply    int         `json:"ply"`
	Phase  string      `json:"phase"`
	Turn   int         `json:"turn"`
	Balls  []ballState `json:"balls"`
	Target int         `json:"target"`
	Last   *shotLog    `json:"last,omitempty"`
	Log    []string    `json:"log"`
	Winner int         `json:"winner,omitempty"`
	Reason string      `json:"reason,omitempty"`
}

type shootAction struct {
	Type  string `json:"type"`
	Angle int    `json:"angle"`
	Power int    `json:"power"`
	Ply   int    `json:"ply"`
}

type placeAction struct {
	Type string `json:"type"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
	Ply  int    `json:"ply"`
}

func Module() gameapi.Module {
	return gameapi.Module{
		ID:            "nineball",
		Name:          "九球对决",
		MinPlayers:    2,
		MaxPlayers:    2,
		Configure:     configure,
		Start:         start,
		Apply:         apply,
		View:          view,
		BotAction:     botAction,
		Reclaim:       reclaim,
		PreciseTimers: true, OnTimer: settle,
	}
}

func configure(capacity int, raw json.RawMessage) (json.RawMessage, error) {
	var options map[string]json.RawMessage
	if capacity != 2 || len(raw) > 0 && (json.Unmarshal(raw, &options) != nil || options == nil || len(options) > 0) {
		return nil, errors.New("九球对决仅支持双人标准对战")
	}
	return json.RawMessage("{}"), nil
}

func start(ctx gameapi.Context, _ json.RawMessage) (gameapi.Match, error) {
	if ctx.Players != 2 {
		return gameapi.Match{}, errors.New("九球对决需要两名玩家")
	}
	rack := rackPositions()
	balls := make([]ballState, 0, 10)
	balls = append(balls, ballState{Num: 0, X: cueStartX, Y: cueStartY, Alive: true})
	for num := 1; num <= 9; num++ {
		pos := rack[num]
		balls = append(balls, ballState{Num: num, X: pos[0], Y: pos[1], Alive: true})
	}
	snap := snapshot{
		Schema: schemaVersion,
		Ply:    0,
		Phase:  phaseAim,
		Turn:   0,
		Balls:  balls,
		Target: 1,
		Log:    []string{"由第一位玩家开球。"},
	}
	data, err := json.Marshal(snap)
	if err != nil {
		return gameapi.Match{}, err
	}
	deadline := ctx.Now.Add(turnTimeout).UnixMilli()
	return gameapi.Match{
		Schema:        schemaVersion,
		Data:          data,
		Actors:        []int{0},
		TimeoutActors: []int{0},
		Deadline:      deadline, Log: snap.Log,
	}, nil
}

type flight struct {
	Start  int64         `json:"start"`
	Frames []motionFrame `json:"frames"`
	Balls  []ballState   `json:"balls"`
	Shot   shotLog       `json:"shot"`
}

func decode(match gameapi.Match) (snapshot, error) {
	var s snapshot
	if match.Schema != schemaVersion || json.Unmarshal(match.Data, &s) != nil || s.Schema != schemaVersion || len(s.Balls) != 10 || s.Turn < 0 || s.Turn > 1 || s.Ply < 0 {
		return s, errors.New("九球快照无效")
	}
	for i, b := range s.Balls {
		if b.Num != i || b.X < 0 || b.X > 160000 || b.Y < 0 || b.Y > 90000 {
			return s, errors.New("球位无效")
		}
	}
	switch s.Phase {
	case phaseAim, phasePlace:
		if s.Target != lowestAlive(s.Balls) || s.Target == 0 || s.Balls[0].Alive != (s.Phase == phaseAim) {
			return s, errors.New("当前球位与阶段不符")
		}
	case phaseRolling:
		if s.Motion == nil || len(s.Motion.Balls) != 10 || len(s.Motion.Frames) < 2 || match.SystemDeadline <= 0 {
			return s, errors.New("缺少击球轨迹")
		}
	case phaseDone:
		if match.Result == nil {
			return s, errors.New("缺少胜负结果")
		}
	default:
		return s, errors.New("未知的九球阶段")
	}
	return s, nil
}

func apply(ctx gameapi.Context, match gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
	snap, err := decode(match)
	if err != nil {
		return gameapi.Match{}, err
	}
	if ctx.Players != 2 || match.Result != nil || match.Paused || len(match.Actors) != 1 || match.Actors[0] != ctx.Actor || ctx.Actor != snap.Turn {
		return gameapi.Match{}, errors.New("当前不能操作")
	}
	if ctx.Now.UnixMilli() >= match.Deadline && !(len(ctx.Automated) == 2 && ctx.Automated[ctx.Actor]) {
		return gameapi.Match{}, errors.New("操作已超时")
	}
	var action struct {
		Type  string `json:"type"`
		Ply   *int   `json:"ply"`
		Angle *int   `json:"angle"`
		Power *int   `json:"power"`
		X     *int   `json:"x"`
		Y     *int   `json:"y"`
	}
	reader := json.NewDecoder(bytes.NewReader(raw))
	reader.DisallowUnknownFields()
	if len(raw) > 1024 || !json.Valid(raw) || reader.Decode(&action) != nil || action.Ply == nil || *action.Ply != snap.Ply {
		return gameapi.Match{}, errors.New("击球参数错误或回合已过期")
	}
	if snap.Phase == phasePlace && action.Type == "place" && action.X != nil && action.Y != nil && action.Angle == nil && action.Power == nil {
		x, y := *action.X, *action.Y
		if !insidePlayable(x, y) || !freeOfBalls(x, y, snap.Balls, 0) {
			return gameapi.Match{}, errors.New("请将母球放在空旷的台面内")
		}
		snap.Balls[0] = ballState{Num: 0, X: x, Y: y, Alive: true}
		snap.Phase = phaseAim
		snap.Log = appendLog(snap.Log, "自由球放置完成。")
		return commitTurn(snap, ctx.Now)
	}
	if snap.Phase != phaseAim || action.Type != "shoot" || action.Angle == nil || action.Power == nil || action.X != nil || action.Y != nil || *action.Angle < 0 || *action.Angle >= 3600 || *action.Power < 1 || *action.Power > 100 {
		return gameapi.Match{}, errors.New("出杆角度或力度无效")
	}
	f := &flight{Start: ctx.Now.UnixMilli()}
	res := runShot(snap.Balls, *action.Angle, *action.Power, &f.Frames)
	f.Balls = res.balls
	f.Shot = shotLog{Shooter: ctx.Actor, FirstContact: res.firstContact, Pocketed: res.pocketed, Scratch: res.scratch, Foul: res.scratch || res.firstContact != snap.Target}
	snap.Motion = f
	snap.Phase = phaseRolling
	data, err := json.Marshal(snap)
	return gameapi.Match{Schema: schemaVersion, Data: data, Log: snap.Log, Attention: []int{}, SystemDeadline: f.Start + int64(len(f.Frames)-1)*frameMillis}, err
}

func settle(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	snap, err := decode(match)
	if err != nil {
		return gameapi.Match{}, err
	}
	if ctx.Actor != -1 || snap.Phase != phaseRolling || ctx.Now.UnixMilli() < match.SystemDeadline {
		return gameapi.Match{}, errors.New("等待本杆结束")
	}
	log := snap.Motion.Shot
	snap.Balls = snap.Motion.Balls
	snap.Motion = nil
	snap.Last = &log
	if containsInt(log.Pocketed, 9) {
		snap.Phase = phaseDone
		snap.Ply++
		snap.Winner = snap.Turn
		snap.Target = 0
		snap.Reason = "合法打入 9 号球，击球方获胜。"
		if log.Foul {
			snap.Winner = other(snap.Turn)
			snap.Reason = "犯规打入 9 号球，对手获胜。"
		}
		snap.Log = appendLog(snap.Log, snap.Reason)
		ranks := []int{2, 2}
		ranks[snap.Winner] = 1
		data, err := json.Marshal(snap)
		return gameapi.Match{Schema: schemaVersion, Data: data, Log: snap.Log, Result: &gameapi.Result{Ranks: ranks, Winners: []int{snap.Winner}}}, err
	}
	snap.Phase = phaseAim
	switch {
	case log.Foul:
		snap.Turn = other(snap.Turn)
		snap.Phase = phasePlace
		snap.Balls[0].Alive = false
		snap.Log = appendLog(snap.Log, foulMessage(log, snap.Target))
	case len(log.Pocketed) > 0:
		log.Continues = true
		snap.Log = appendLog(snap.Log, "合法进球，继续出杆。")
	default:
		snap.Turn = other(snap.Turn)
		snap.Log = appendLog(snap.Log, "未进球，换对手出杆。")
	}
	return commitTurn(snap, ctx.Now)
}

func commitTurn(snap snapshot, now time.Time) (gameapi.Match, error) {
	snap.Ply++
	snap.Target = lowestAlive(snap.Balls)
	data, err := json.Marshal(snap)
	if err != nil {
		return gameapi.Match{}, err
	}
	deadline := now.Add(turnTimeout).UnixMilli()
	return gameapi.Match{
		Schema:        schemaVersion,
		Data:          data,
		Actors:        []int{snap.Turn},
		TimeoutActors: []int{snap.Turn},
		Deadline:      deadline, Log: snap.Log,
	}, nil
}

func view(match gameapi.Match, viewer int) (any, error) {
	snap, err := decode(match)
	if err != nil {
		return nil, err
	}
	canAct := viewer == snap.Turn && (snap.Phase == phaseAim || snap.Phase == phasePlace)
	var motion any
	if f := snap.Motion; f != nil {
		motion = map[string]any{"start": f.Start, "frames": f.Frames, "interval": frameMillis}
	}
	return map[string]any{
		"ply": snap.Ply, "motion": motion,
		"phase":  snap.Phase,
		"turn":   snap.Turn,
		"target": snap.Target,
		"balls":  snap.Balls,
		"last":   snap.Last,
		"log":    snap.Log,
		"winner": snap.Winner,
		"reason": snap.Reason,
		"canAct": canAct,
		"you":    viewer,
	}, nil
}

func botAction(ctx gameapi.Context, match gameapi.Match) (json.RawMessage, error) {
	snap, err := decode(match)
	if err != nil {
		return nil, err
	}
	if ctx.Actor != snap.Turn {
		return nil, nil
	}
	switch snap.Phase {
	case phasePlace:
		x, y := botPlacement(snap.Balls)
		return json.Marshal(placeAction{Type: "place", X: x, Y: y, Ply: snap.Ply})
	case phaseAim:
		angle, power := botShot(snap.Balls, snap.Target)
		return json.Marshal(shootAction{Type: "shoot", Angle: angle, Power: power, Ply: snap.Ply})
	default:
		return nil, nil
	}
}

func reclaim(ctx gameapi.Context, match gameapi.Match) (gameapi.Match, error) {
	if match.Deadline > 0 && match.Deadline <= ctx.Now.UnixMilli() && len(match.TimeoutActors) == 1 && match.TimeoutActors[0] == ctx.Actor {
		match.Deadline = ctx.Now.Add(turnTimeout).UnixMilli()
	}
	return match, nil
}

func botShot(balls []ballState, target int) (int, int) {
	cue := findBall(balls, 0)
	obj := findBall(balls, target)
	if cue == nil || obj == nil {
		return 0, 50
	}
	direct := int(math.Round(math.Atan2(float64(obj.Y-cue.Y), float64(obj.X-cue.X)) * 1800 / math.Pi))
	candidates := []int{(direct + 3600) % 3600}
	for _, p := range pockets {
		dx := float64(p.X() - obj.X)
		dy := float64(p.Y() - obj.Y)
		dist := math.Sqrt(dx*dx + dy*dy)
		if p.X() == obj.X && p.Y() == obj.Y {
			continue
		}
		gx := float64(obj.X) - dx/dist*2*ballR
		gy := float64(obj.Y) - dy/dist*2*ballR
		deg := math.Atan2(gy-float64(cue.Y), gx-float64(cue.X)) * 1800 / math.Pi
		candidates = append(candidates, (int(math.Round(deg))+3600)%3600)
	}
	for deg := 0; deg < 3600; deg += 100 {
		candidates = append(candidates, deg)
	}

	bestAngle := 0
	bestPower := 50
	bestScore := -100000
	for _, deg := range candidates {
		for power := 40; power <= 90; power += 25 {
			res := simulate(balls, deg, power)
			score := 0
			if res.scratch {
				score -= 200
			}
			if res.firstContact == target && !res.scratch {
				score += 1000 + len(res.pocketed)*1000
				if containsInt(res.pocketed, 9) {
					return deg, power
				}
			} else if containsInt(res.pocketed, 9) {
				score -= 10000
			}
			if score > bestScore {
				bestScore = score
				bestAngle = deg
				bestPower = power
			}
		}
	}
	return bestAngle, bestPower
}

func botPlacement(balls []ballState) (int, int) {
	candidates := [][2]int{
		{cueStartX, cueStartY},
		{cueStartX, 20000},
		{cueStartX, 70000},
		{30000, 45000},
		{60000, 45000},
	}
	for _, c := range candidates {
		if insidePlayable(c[0], c[1]) && freeOfBalls(c[0], c[1], balls, 0) {
			return c[0], c[1]
		}
	}
	for x := tableL + ballR; x <= tableR-ballR; x += 8000 {
		for y := tableT + ballR; y <= tableB-ballR; y += 8000 {
			if insidePlayable(x, y) && freeOfBalls(x, y, balls, 0) {
				return x, y
			}
		}
	}
	return cueStartX, cueStartY
}

func lowestAlive(balls []ballState) int {
	for num := 1; num <= 9; num++ {
		if b := findBall(balls, num); b != nil && b.Alive {
			return num
		}
	}
	return 0
}

func findBall(balls []ballState, num int) *ballState {
	for i := range balls {
		if balls[i].Num == num {
			return &balls[i]
		}
	}
	return nil
}

func other(seat int) int {
	if seat == 0 {
		return 1
	}
	return 0
}

func containsInt(list []int, v int) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

func foulMessage(res shotLog, target int) string {
	switch {
	case res.Scratch:
		return "母球落袋，犯规，对手自由球。"
	case res.FirstContact == 0:
		return "未击中任何目标球，犯规，对手自由球。"
	case res.FirstContact != target:
		return fmt.Sprintf("先击中 %d 号，应先击打 %d 号，犯规，对手自由球。", res.FirstContact, target)
	default:
		return "犯规，对手自由球。"
	}
}

func appendLog(log []string, entry string) []string {
	log = append(log, entry)
	if len(log) > maxLogEntries {
		log = log[len(log)-maxLogEntries:]
	}
	return log
}
