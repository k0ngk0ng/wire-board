package studio

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/tetratelabs/wazero"
	"github.com/tetratelabs/wazero/experimental"
	"github.com/tetratelabs/wazero/imports/wasi_snapshot_preview1"
	exit "github.com/tetratelabs/wazero/sys"
	"runtime"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

type Runtime struct {
	Module             gameapi.Module
	Meta               Spec
	Code               string
	FrameHash          string
	FrameSize          int
	applyInput         bool
	atomicInputVersion int
	streamBridge       bool
	callTimeout        time.Duration
	memoryMu           sync.Mutex
	memory             []*guestMemory
	memoryBytes        uint64
	memoryClosed       bool
	workersMu          sync.Mutex
	workersClosed      bool
	workers            []*streamWorker
	liveWorkers        map[*streamWorker]struct{}
	fluency            atomic.Pointer[runtimeFluencyStats]
	stream             streamProjectionCache
	invocationOnce     sync.Once
	invocationSlots    chan struct{}
	box                wazero.Runtime
	compiled           wazero.CompiledModule
}
type call struct {
	Op      string
	Context gameapi.Context
	Match   gameapi.Match
	Action  json.RawMessage
	Actor   int
	Prepare *gameapi.PreparationContext `json:",omitempty"`
	Seats   *gameapi.SeatChange         `json:",omitempty"`
	Options json.RawMessage             `json:",omitempty"`
	Cursor  string                      `json:",omitempty"`
}
type ProbeResult struct {
	Realtime    bool            `json:"realtime"`
	Preparation bool            `json:"preparation"`
	Players     int             `json:"players"`
	Moves       int             `json:"moves"`
	Source      string          `json:"source"`
	Room        map[string]any  `json:"room"`
	Min         int             `json:"min"`
	Max         int             `json:"max"`
	FirstAction json.RawMessage `json:"firstAction"`
	Prediction  bool            `json:"prediction,omitempty"`
	Sync        any             `json:"sync,omitempty"`
}

func (r *Runtime) Close() {
	r.stream.close()
	r.closeWorkers()
	r.memoryMu.Lock()
	r.memoryClosed = true
	r.memory = nil
	r.memoryBytes = 0
	r.memoryMu.Unlock()
	_ = r.box.Close(context.Background())
}

func invocationCapacity(cpus int) int {
	return max(1, min(4, cpus))
}

func (r *Runtime) acquireInvocation(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.invocationOnce.Do(func() { r.invocationSlots = make(chan struct{}, invocationCapacity(runtime.GOMAXPROCS(0))) })
	select {
	case r.invocationSlots <- struct{}{}:
		return func() { <-r.invocationSlots }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (r *Runtime) invoke(q call, target any) error {
	finish := r.beginFluency(q.Op)
	var guestCapacity uint64
	if finish != nil {
		defer func() { finish(guestCapacity) }()
	}
	q.Match.PlayerWrites = nil
	if q.Op != "start" {
		q.Context.PlayerData = nil
	}
	data, err := json.Marshal(q)
	if err != nil || len(data) > 2<<20 {
		return fmt.Errorf("sandbox.limits 规则输入不合法")
	}
	timeout := r.callTimeout
	if timeout <= 0 {
		timeout = 1500 * time.Millisecond
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	var response []byte
	if r.Meta.Source == "realtime" && r.streamBridge {
		release, err := r.acquireInvocation(ctx)
		if err != nil {
			return fmt.Errorf("sandbox.limits %s 规则执行失败或超时", q.Op)
		}
		defer release()
		response, guestCapacity, err = r.invokeStream(ctx, q.Op, data)
		if err != nil {
			return err
		}
	} else {
		if r.Meta.Source == "realtime" {
			release, err := r.acquireInvocation(ctx)
			if err != nil {
				return fmt.Errorf("sandbox.limits %s 规则执行失败或超时", q.Op)
			}
			defer release()
			memory := r.takeMemory()
			ctx = experimental.WithMemoryAllocator(ctx, memory)
			defer func() {
				if finish != nil {
					guestCapacity = uint64(cap(memory.data))
				}
				if ctx.Err() == nil {
					r.returnMemory(memory)
				}
			}()
		}
		out := &limitedBuffer{max: 2 << 20}
		cfg := wazero.NewModuleConfig().WithName("").WithRandSource(rand.Reader).WithStdin(bytes.NewReader(data)).WithStdout(out)
		mod, err := r.box.InstantiateModule(ctx, r.compiled, cfg)
		if mod != nil {
			defer mod.Close(ctx)
		}
		if err != nil {
			var status *exit.ExitError
			if !errors.As(err, &status) || status.ExitCode() != 0 {
				return fmt.Errorf("sandbox.limits %s 规则执行失败或超时", q.Op)
			}
		}
		response = out.Bytes()
	}
	var reply struct {
		Data  json.RawMessage
		Error string
	}
	if len(response) > 2<<20 || json.Unmarshal(response, &reply) != nil {
		return fmt.Errorf("project.api %s 未返回合法结果", q.Op)
	}
	if reply.Error != "" {
		if len(reply.Error) > 512 {
			return errors.New("规则返回异常")
		}
		return errors.New(reply.Error)
	}
	if q.Op == "bot" && string(reply.Data) == "null" {
		return nil
	}
	if len(reply.Data) == 0 || string(reply.Data) == "null" || json.Unmarshal(reply.Data, target) != nil {
		return fmt.Errorf("project.api %s 结果无效", q.Op)
	}
	return nil
}
func Load(ctx context.Context, m Spec, o Output) (*Runtime, error) {
	if len(o.Program) == 0 || len(o.Program) > 16<<20 || !ValidDigest(o.Digest) || !validSpec(m) || !validBrowser(m, o.Browser) {
		return nil, fmt.Errorf("bundle.contents 运行包不完整")
	}
	cfg := wazero.NewRuntimeConfig().WithCloseOnContextDone(true).WithMemoryLimitPages(1024)
	box := wazero.NewRuntimeWithConfig(ctx, cfg)
	r := &Runtime{Meta: m, Code: o.Digest, box: box}
	fail := func(err error) (*Runtime, error) { r.Close(); return nil, err }
	if _, err := wasi_snapshot_preview1.Instantiate(ctx, box); err != nil {
		return fail(err)
	}
	compiled, err := box.CompileModule(ctx, o.Program)
	if err != nil {
		return fail(fmt.Errorf("bundle.rebuild 规则程序加载失败"))
	}
	if m.Source == "realtime" && len(compiled.ImportedMemories()) == 0 {
		if prepared := compactStudioData(o.Program); prepared != nil {
			if replacement, e := box.CompileModule(ctx, prepared); e == nil {
				_ = compiled.Close(ctx)
				compiled = replacement
			}
		}
	}
	r.compiled = compiled
	return bindModule(r)
}
func validatePlayerTransition(op string, slots map[string]int, writes []gameapi.PlayerWrite, players int) error {
	if len(writes) != 0 && op != "apply" && op != "timer" {
		return errors.New("只能在 Apply 或 OnTimer 中写入玩家记录")
	}
	return gameapi.ValidatePlayerWrites(slots, writes, players)
}

func acceptedTransition(module gameapi.Module, op string, c gameapi.Context, last, v gameapi.Match) (gameapi.Match, error) {
	if err := validatePlayerTransition(op, module.PlayerSlots, v.PlayerWrites, c.Players); err != nil {
		return last, err
	}
	v.Unrated = true
	if v.Result != nil {
		v.Result.Unrated = true
	}
	if err := module.ValidateMatch(v, c.Players); err != nil {
		return last, err
	}
	return v, nil
}

func bindModule(r *Runtime) (*Runtime, error) {
	m := r.Meta
	fail := func(err error) (*Runtime, error) { r.Close(); return nil, err }
	var info struct {
		ControllerLayout                                        string
		ComboAB                                                 bool
		Module                                                  gameapi.Module
		Timer, Precise, Restore, Reclaim, Stale                 bool
		Realtime, Prepare, Seats, Automation, Input, ApplyInput bool
		DeadlineFrames                                          bool
		ClientRules, Stream, Sync, StreamOnState                bool
		AtomicInputVersion                                      int
		StreamBridge                                            bool
	}
	if err := r.invoke(call{Op: "meta"}, &info); err != nil {
		return fail(err)
	}
	module := info.Module
	if module.ID != m.Source || module.MinPlayers != m.Players[0] || module.MaxPlayers != m.Players[len(m.Players)-1] || module.SupportsSave || module.SupportsCheckpoint || module.RatingPolicy != "" || module.MaxPlayers > 8 || module.Name == "" {
		return fail(fmt.Errorf("project.metadata Go 模块标识、人数或能力与清单不一致"))
	}
	if info.Realtime != (m.Source == "realtime") || info.Realtime && !info.Timer || !info.Realtime && (info.Prepare || info.Seats || info.Automation || info.Input) {
		return fail(fmt.Errorf("project.metadata 即时工程必须声明 Realtime 并通过 OnTimer 推进"))
	}
	if info.ClientRules != m.Prediction || !m.Prediction && (info.Stream || info.Sync) || m.Prediction && (!info.Realtime || !info.Stream || !info.Sync) {
		return fail(fmt.Errorf("project.prediction 浏览器规则、增量流与恢复能力必须和工程声明一致"))
	}
	if info.AtomicInputVersion < 0 || info.AtomicInputVersion > 1 || info.AtomicInputVersion == 1 && (!info.Realtime || !info.Input || !info.ApplyInput || !info.Stale) {
		return fail(fmt.Errorf("project.api 不支持该原子输入能力版本"))
	}
	if layout := info.ControllerLayout; layout != "" {
		if !info.Realtime || layout != "classic-2" && layout != "md-6" {
			return fail(fmt.Errorf("project.controller 控制器预设无效"))
		}
		module.Controls = &gameapi.ControllerDefinition{Layout: layout}
	}
	if info.ComboAB {
		if info.ControllerLayout != "classic-2" {
			return fail(fmt.Errorf("project.controller A+B 需要 FC 预设"))
		}
		module.Controls.Actions = []gameapi.ControllerAction{{ID: "ab"}}
	}
	module.ID = m.Kind()
	module.Name = m.Title
	module.Realtime = info.Realtime
	module.RealtimeDeadlineFrames = info.DeadlineFrames
	r.applyInput = info.Realtime && info.Input && info.ApplyInput
	r.atomicInputVersion = info.AtomicInputVersion
	r.streamBridge = info.Realtime && info.StreamBridge
	module.PreciseTimers = info.Precise
	module.ReclaimOnCancel = info.Reclaim
	module.Configure = func(players int, raw json.RawMessage) (json.RawMessage, error) {
		if !slices.Contains(m.Players, players) {
			return nil, errors.New("不支持该席位数")
		}
		if len(raw) == 0 || string(raw) == "null" || string(raw) == "{}" {
			raw = m.Options
		}
		var v json.RawMessage
		err := r.invoke(call{Op: "configure", Context: gameapi.Context{Players: players}, Action: raw}, &v)
		return v, err
	}
	transition := func(op string, c gameapi.Context, last gameapi.Match, action json.RawMessage) (gameapi.Match, error) {
		q := call{Op: op, Context: c, Match: last, Action: action}
		var v gameapi.Match
		if err := r.invoke(q, &v); err != nil {
			return last, err
		}
		return acceptedTransition(module, op, c, last, v)
	}
	module.Start = func(c gameapi.Context, raw json.RawMessage) (gameapi.Match, error) {
		if len(module.PlayerSlots) > 0 && len(c.PlayerData) == 0 {
			c.PlayerData = make(gameapi.PlayerData, c.Players)
		}
		return transition("start", c, gameapi.Match{}, raw)
	}
	module.Apply = func(c gameapi.Context, last gameapi.Match, raw json.RawMessage) (gameapi.Match, error) {
		if !slices.Contains(last.Actors, c.Actor) || last.Result != nil {
			return last, errors.New("当前席位不能操作")
		}
		return transition("apply", c, last, raw)
	}
	module.View = func(last gameapi.Match, seat int) (any, error) {
		var v json.RawMessage
		err := r.invoke(call{Op: "view", Match: last, Actor: seat}, &v)
		return v, err
	}
	if info.Sync {
		module.SyncSnapshot = func(last gameapi.Match, seat int) (any, error) {
			var v json.RawMessage
			err := r.invoke(call{Op: "sync", Match: last, Actor: seat}, &v)
			return v, err
		}
	}
	if info.Stream {
		module.StreamViewOnState = info.StreamOnState
		module.StreamView = r.streamProjection
	}
	module.BotAction = func(c gameapi.Context, last gameapi.Match) (json.RawMessage, error) {
		if module.Realtime && c.Actor >= 0 && c.Actor < len(c.Automated) && c.Automated[c.Actor] {
			return nil, nil
		}
		var v json.RawMessage
		err := r.invoke(call{Op: "bot", Context: c, Match: last}, &v)
		return v, err
	}
	module.Reclaim = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
		return transition("reclaim", c, last, nil)
	}
	if info.Prepare {
		module.Prepare = func(c gameapi.PreparationContext, raw, action json.RawMessage) (json.RawMessage, error) {
			var v json.RawMessage
			err := r.invoke(call{Op: "prepare", Prepare: &c, Options: raw, Action: action}, &v)
			return v, err
		}
	}
	if info.Seats {
		module.ReconcileSeats = func(change gameapi.SeatChange, old, next json.RawMessage) (json.RawMessage, error) {
			var v json.RawMessage
			err := r.invoke(call{Op: "seats", Seats: &change, Options: old, Action: next}, &v)
			return v, err
		}
	}
	if info.Automation {
		module.OnAutomationChange = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
			return transition("automation", c, last, nil)
		}
	}
	if info.Input {
		module.IsPlayerInput = func(c gameapi.Context, last gameapi.Match, action json.RawMessage) bool {
			var ok bool
			return r.invoke(call{Op: "input", Context: c, Match: last, Action: action}, &ok) == nil && ok
		}
	}
	if info.Timer {
		module.OnTimer = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
			return transition("timer", c, last, nil)
		}
	}
	if info.Restore {
		module.Restore = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
			return transition("restore", c, last, nil)
		}
	}
	if info.Stale {
		module.AcceptStale = func(c gameapi.Context, last gameapi.Match, action json.RawMessage) bool {
			var ok bool
			return r.invoke(call{Op: "stale", Context: c, Match: last, Action: action}, &ok) == nil && ok
		}
	}
	if err := module.Validate(); err != nil {
		return fail(err)
	}
	r.Module = module
	return r, nil
}
func decisionSeats(m gameapi.Match) []int {
	if len(m.Attention) > 0 {
		return m.Attention
	}
	return m.Actors
}
func Probe(ctx context.Context, r *Runtime) (ProbeResult, error) { return ProbeProgress(ctx, r, nil) }
func ProbeTurnLimit(realtime bool) int {
	if realtime {
		return 4096
	}
	return 768
}
func ProbeProgress(ctx context.Context, r *Runtime, progress func(int, int)) (ProbeResult, error) {
	m := r.Module
	limit := ProbeTurnLimit(m.Realtime)
	result := ProbeResult{Source: r.Meta.Source, Min: m.MinPlayers, Max: m.MaxPlayers, Realtime: m.Realtime, Preparation: m.Prepare != nil, Prediction: r.Meta.Prediction}
	for _, n := range r.Meta.Players {
		opts, err := m.Configure(n, r.Meta.Options)
		if err != nil {
			return result, fmt.Errorf("project.metadata %d 人配置错误 %w", n, err)
		}
		c := gameapi.Context{Players: n, Now: time.UnixMilli(1800000000000), Automated: make([]bool, n), Actor: -1, Version: 1, RequestedVersion: 1}
		start := c
		var records gameapi.PlayerData
		last, err := m.Start(c, opts)
		if err != nil || last.Result != nil || len(last.Actors) == 0 || m.Realtime && last.SystemDeadline <= c.Now.UnixMilli() {
			return result, fmt.Errorf("room.loading 无法开局 %v", err)
		}
		seats := make([]map[string]any, n)
		for k := range seats {
			seats[k] = map[string]any{"id": fmt.Sprint(k + 1), "name": fmt.Sprintf("玩家 %d", k+1), "ready": true}
		}
		c.Actor = decisionSeats(last)[0]
		for i := -1; i < n; i++ {
			view, err := m.View(last, i)
			if err != nil {
				return result, fmt.Errorf("room.lifecycle 视图错误 %w", err)
			}
			if i == c.Actor && result.Room == nil {
				result.Players = n
				result.Room = map[string]any{"id": "sample", "name": "测试房间", "host": "1", "capacity": n, "kind": r.Meta.Kind(), "options": opts, "you": i, "seats": seats, "version": 1, "status": "playing", "game": map[string]any{"data": view, "actors": last.Actors, "finished": false, "winners": []int{}, "log": last.Log}}
				if r.Meta.Prediction {
					result.Sync, err = m.SyncSnapshot(last, i)
					if err != nil {
						return result, fmt.Errorf("room.sync 初始恢复状态错误 %w", err)
					}
				}
			}
		}
		if _, err = m.Apply(c, last, json.RawMessage(`{"type":"invalid-studio-action"}`)); err == nil {
			return result, errors.New("room.input 接受了未知操作")
		}
		if _, err = m.Reclaim(c, last); err != nil {
			return result, fmt.Errorf("room.bots 交还控制失败 %w", err)
		}
		if m.Realtime {
			sample, e := m.BotAction(c, last)
			if e != nil || len(sample) == 0 {
				return result, fmt.Errorf("room.input 即时工程缺少合法输入样例 %v", e)
			}
			if _, e = m.Apply(c, last, sample); e != nil {
				return result, fmt.Errorf("room.input 输入样例无效 %w", e)
			}
			if result.FirstAction == nil {
				result.FirstAction = sample
			}
			c.Actor = -1
			c.Automated = make([]bool, n)
			for i := range c.Automated {
				c.Automated[i] = true
			}
			last, err = m.Start(c, opts)
			if err != nil || last.Result != nil || last.SystemDeadline <= c.Now.UnixMilli() {
				return result, fmt.Errorf("room.loading 即时电脑对局没有有效计时器 %v", err)
			}
		}
		for turn := 0; last.Result == nil && turn < limit; turn++ {
			if progress != nil {
				progress(n, turn+1)
			}
			if ctx.Err() != nil {
				return result, ctx.Err()
			}
			if m.Realtime {
				if last.SystemDeadline <= c.Now.UnixMilli() {
					return result, errors.New("room.clock 即时计时器未推进")
				}
				c.Now = time.UnixMilli(max(last.SystemDeadline, c.Now.UnixMilli()+200))
				next, e := m.OnTimer(c, last)
				if e != nil {
					return result, fmt.Errorf("room.clock 第 %d 次计时失败 %w", turn+1, e)
				}
				replay, e := m.OnTimer(c, last)
				a, _ := json.Marshal(next)
				b, _ := json.Marshal(replay)
				if e != nil || !bytes.Equal(a, b) {
					return result, fmt.Errorf("host.replay 第 %d 次计时重演不一致", turn+1)
				}
				last = next
			} else if len(last.Actors) == 0 {
				if m.OnTimer == nil || last.SystemDeadline <= 0 {
					return result, errors.New("room.bots 没有可行动席位")
				}
				c.Actor = -1
				c.Now = time.UnixMilli(last.SystemDeadline)
				last, err = m.OnTimer(c, last)
			} else {
				seats := decisionSeats(last)
				c.Actor = seats[turn%len(seats)]
				c.Now = c.Now.Add(time.Millisecond * 220)
				act, e := m.BotAction(c, last)
				if e != nil {
					return result, fmt.Errorf("room.bots 电脑无法决策 %w", e)
				}
				if len(act) == 0 {
					return result, fmt.Errorf("room.bots 席位 %d 没有合法操作", c.Actor)
				}
				if result.FirstAction == nil {
					result.FirstAction = act
				}
				next, e := m.Apply(c, last, act)
				if e != nil {
					return result, fmt.Errorf("room.bots 第 %d 步不是合法操作 %w", turn+1, e)
				}
				replay, e := m.Apply(c, last, act)
				a, _ := json.Marshal(next)
				b, _ := json.Marshal(replay)
				if e != nil || !bytes.Equal(a, b) {
					return result, fmt.Errorf("host.replay 第 %d 步重演不一致", turn+1)
				}
				if bytes.Equal(next.Data, last.Data) && next.Result == nil {
					return result, errors.New("room.bots 空操作不能推进对局")
				}
				last = next
			}
			if err != nil {
				return result, err
			}
			records, err = records.Apply(m.PlayerSlots, last.PlayerWrites, n)
			if err != nil {
				return result, fmt.Errorf("room.storage 无法保存玩家记录 %w", err)
			}
			last.PlayerWrites = nil
			c.Version++
			c.RequestedVersion = c.Version
			result.Moves++
		}
		if last.Result == nil || len(last.Result.Ranks) != n {
			return result, errors.New("room.result 未在预算内产生合法结算")
		}
		if _, err = m.View(last, -1); err != nil {
			return result, errors.New("room.result 终局观战失败")
		}
		if len(records) > 0 {
			start.PlayerData = records
			start.Now = c.Now
			next, err := m.Start(start, opts)
			if err != nil || next.Result != nil || len(next.Actors) == 0 {
				return result, fmt.Errorf("room.storage 无法使用上局记录开局 %v", err)
			}
		}
	}
	return result, nil
}
