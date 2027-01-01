package studio

import (
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
)

type Slot struct {
	Original *gameapi.Module
	versions sync.Map
	active   atomic.Pointer[Runtime]
}
type pinned struct {
	Digest string          `json:"digest"`
	State  json.RawMessage `json:"state"`
}

var ErrStaleInput = errors.New("stale input rejected")

func (s *Slot) Current() *Runtime { return s.active.Load() }
func (s *Slot) Accepts(r *Runtime) bool {
	old := s.Current()
	if old == nil {
		return true
	}
	a, b := old.Module, r.Module
	if (a.Controls == nil) != (b.Controls == nil) || a.Controls != nil && a.Controls.Layout != b.Controls.Layout {
		return false
	}
	return old.Meta.Source == r.Meta.Source && slices.Equal(old.Meta.Players, r.Meta.Players) &&
		a.PreciseTimers == b.PreciseTimers && (a.OnTimer == nil) == (b.OnTimer == nil) &&
		(a.AcceptStale == nil) == (b.AcceptStale == nil) && a.ReclaimOnCancel == b.ReclaimOnCancel &&
		a.Realtime == b.Realtime && (a.Prepare == nil) == (b.Prepare == nil) &&
		(a.ReconcileSeats == nil) == (b.ReconcileSeats == nil) &&
		(a.OnAutomationChange == nil) == (b.OnAutomationChange == nil) &&
		(a.IsPlayerInput == nil) == (b.IsPlayerInput == nil)
}
func (s *Slot) Version(digest string) *Runtime {
	v, _ := s.versions.Load(digest)
	r, _ := v.(*Runtime)
	return r
}
func (s *Slot) Activate(r *Runtime) {
	s.versions.Store(r.Code, r)
	s.active.Store(r)
}
func (s *Slot) Close() {
	s.versions.Range(func(_, value any) bool { value.(*Runtime).Close(); return true })
}
func MatchDigest(m gameapi.Match) string {
	var p struct {
		Digest string `json:"digest"`
	}
	if json.Unmarshal(m.Data, &p) != nil {
		return ""
	}
	return p.Digest
}
func (s *Slot) resolve(m gameapi.Match) (*Runtime, gameapi.Match, error) {
	var p pinned
	if json.Unmarshal(m.Data, &p) == nil {
		if p.Digest == "" && len(p.State) == 0 && s.Original != nil {
			return &Runtime{Module: *s.Original}, m, nil
		}
		if len(p.State) == 0 {
			return nil, m, errors.New("对局缺少版本状态")
		}
		if v, ok := s.versions.Load(p.Digest); ok {
			m.Data = p.State
			return v.(*Runtime), m, nil
		}
	}
	return nil, m, errors.New("对局锁定的游戏版本不可用")
}
func pin(r *Runtime, m gameapi.Match, err error) (gameapi.Match, error) {
	if err != nil || r.Code == "" {
		return m, err
	}
	m.Data, err = json.Marshal(pinned{r.Code, m.Data})
	return m, err
}
func publishedView(r *Runtime, view any) any {
	if r.Code == "" {
		return view
	}
	value := map[string]any{"digest": r.Code, "version": r.Meta.Version, "view": view, "frameHash": r.FrameHash, "frameSize": r.FrameSize}
	if r.Meta.Prediction {
		value["prediction"] = true
	}
	return value
}
func (s *Slot) Module() gameapi.Module {
	m := s.Current().Module
	if s.Original != nil {
		m.ID = s.Original.ID
		m.Controls = s.Original.Controls
		m.DefaultAutoFullscreen = s.Original.DefaultAutoFullscreen
	}
	m.Configure = func(n int, data json.RawMessage) (json.RawMessage, error) {
		return s.Current().Module.Configure(n, data)
	}
	if m.Prepare != nil {
		m.Prepare = func(c gameapi.PreparationContext, o, a json.RawMessage) (json.RawMessage, error) {
			return s.Current().Module.Prepare(c, o, a)
		}
	}
	if m.ReconcileSeats != nil {
		m.ReconcileSeats = func(c gameapi.SeatChange, old, next json.RawMessage) (json.RawMessage, error) {
			return s.Current().Module.ReconcileSeats(c, old, next)
		}
	}
	m.Start = func(c gameapi.Context, opts json.RawMessage) (gameapi.Match, error) {
		r := s.Current()
		state, err := r.Module.Start(c, opts)
		return pin(r, state, err)
	}
	m.Apply = func(c gameapi.Context, last gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
		r, v, err := s.resolve(last)
		if err != nil {
			return last, err
		}
		next, err := r.Module.Apply(c, v, a)
		return pin(r, next, err)
	}
	m.View = func(last gameapi.Match, seat int) (any, error) {
		r, v, err := s.resolve(last)
		if err != nil {
			return nil, err
		}
		view, err := r.Module.View(v, seat)
		return publishedView(r, view), err
	}
	if m.Realtime {
		m.SyncSnapshot = func(last gameapi.Match, seat int) (any, error) {
			r, v, err := s.resolve(last)
			if err != nil {
				return nil, err
			}
			if r.Meta.Prediction && r.Module.SyncSnapshot != nil || r.Code == "" && r.Module.SyncSnapshot != nil {
				view, err := r.Module.SyncSnapshot(v, seat)
				return publishedView(r, view), err
			}
			return m.View(last, seat)
		}
		m.StreamView = func(last gameapi.Match, seat int, previous string) (gameapi.StreamViewResult, error) {
			r, v, err := s.resolve(last)
			if err != nil {
				return gameapi.StreamViewResult{}, err
			}
			if r.Meta.Prediction && r.Module.StreamView != nil || r.Code == "" && r.Module.StreamView != nil {
				prefix := strconv.Itoa(seat) + ":" + r.Code + ":"
				cursor := ""
				if strings.HasPrefix(previous, prefix) {
					cursor = strings.TrimPrefix(previous, prefix)
				}
				value, err := r.Module.StreamView(v, seat, cursor)
				if err != nil || value.Unchanged {
					return value, err
				}
				if len(value.Cursor) == 0 || len(value.Cursor) > 1024 {
					return gameapi.StreamViewResult{}, errors.New("增量视图缺少有效游标")
				}
				value.Data = publishedView(r, value.Data)
				value.Cursor = prefix + value.Cursor
				return value, nil
			}
			raw, err := json.Marshal(last)
			if err != nil {
				return gameapi.StreamViewResult{}, err
			}
			cursor := strconv.Itoa(seat) + ":" + Digest(raw)
			if cursor == previous {
				return gameapi.StreamViewResult{Unchanged: true}, nil
			}
			view, err := m.View(last, seat)
			return gameapi.StreamViewResult{Data: view, Cursor: cursor}, err
		}
	}
	m.BotAction = func(c gameapi.Context, last gameapi.Match) (json.RawMessage, error) {
		r, v, err := s.resolve(last)
		if err != nil {
			return nil, err
		}
		return r.Module.BotAction(c, v)
	}
	m.Restore = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
		r, v, err := s.resolve(last)
		if err != nil {
			return last, err
		}
		if r.Module.Restore == nil {
			return last, r.Module.ValidateMatch(v, c.Players)
		}
		next, err := r.Module.Restore(c, v)
		return pin(r, next, err)
	}
	m.Reclaim = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
		r, v, err := s.resolve(last)
		if err != nil {
			return last, err
		}
		next, err := r.Module.Reclaim(c, v)
		return pin(r, next, err)
	}
	if m.OnTimer != nil {
		m.OnTimer = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
			r, v, err := s.resolve(last)
			if err != nil {
				return last, err
			}
			next, err := r.Module.OnTimer(c, v)
			return pin(r, next, err)
		}
	}
	if m.AcceptStale != nil {
		m.AcceptStale = func(c gameapi.Context, last gameapi.Match, a json.RawMessage) bool {
			r, v, err := s.resolve(last)
			return err == nil && r.Module.AcceptStale(c, v, a)
		}
	}
	if m.IsPlayerInput != nil {
		m.IsPlayerInput = func(c gameapi.Context, last gameapi.Match, a json.RawMessage) bool {
			r, v, err := s.resolve(last)
			return err == nil && r.Module.IsPlayerInput(c, v, a)
		}
	}
	if m.OnAutomationChange != nil {
		m.OnAutomationChange = func(c gameapi.Context, last gameapi.Match) (gameapi.Match, error) {
			r, v, err := s.resolve(last)
			if err != nil {
				return last, err
			}
			next, err := r.Module.OnAutomationChange(c, v)
			return pin(r, next, err)
		}
	}
	return m
}

func (s *Slot) ApplyInput(c gameapi.Context, last gameapi.Match, raw json.RawMessage) (gameapi.Match, bool, error) {
	r, v, err := s.resolve(last)
	if err != nil {
		return last, false, err
	}
	if !slices.Contains(v.Actors, c.Actor) || v.Result != nil {
		return last, false, errors.New("当前席位不能操作")
	}
	var next gameapi.Match
	var active bool
	if r.applyInput {
		var result struct {
			Match gameapi.Match
			Input *bool
		}
		if err = r.invoke(call{Op: "applyInput", Context: c, Match: v, Action: raw}, &result); err != nil {
			return last, false, err
		}
		if result.Input == nil {
			return last, false, errors.New("即时操作缺少分类")
		}
		next, err = acceptedTransition(r.Module, "apply", c, v, result.Match)
		active = *result.Input
	} else {
		next, err = r.Module.Apply(c, v, raw)
		if err == nil {
			active = r.Module.IsPlayerInput == nil || r.Module.IsPlayerInput(c, v, raw)
		}
	}
	if err != nil {
		return last, false, err
	}
	next, err = pin(r, next, nil)
	if err != nil {
		return last, false, err
	}
	return next, active, nil
}

func (s *Slot) SupportsAtomicInput(last gameapi.Match) bool {
	r, _, err := s.resolve(last)
	return err == nil && r.atomicInputVersion == 1 && r.applyInput && r.Module.AcceptStale != nil
}

func (s *Slot) ApplyInputAtomic(c gameapi.Context, last gameapi.Match, raw json.RawMessage) (gameapi.Match, bool, error) {
	r, value, err := s.resolve(last)
	if err != nil {
		return last, false, err
	}
	if r.atomicInputVersion != 1 || !r.applyInput || r.Module.AcceptStale == nil {
		return last, false, errors.New("锁定版本不支持原子输入")
	}
	if c.Actor < 0 || c.Actor >= c.Players || len(c.Automated) != c.Players || c.Automated[c.Actor] || !slices.Contains(value.Actors, c.Actor) || value.Result != nil {
		return last, false, errors.New("当前席位不能操作")
	}
	if c.RequestedVersion < 0 || c.RequestedVersion > c.Version {
		return last, false, ErrStaleInput
	}
	var reply struct {
		Accepted *bool
		Match    *gameapi.Match
		Input    *bool
	}
	if err := r.invoke(call{Op: "applyInputAtomicV1", Context: c, Match: value, Action: raw}, &reply); err != nil {
		return last, false, err
	}
	if reply.Accepted == nil || !*reply.Accepted && (reply.Match != nil || reply.Input != nil) {
		return last, false, errors.New("原子输入缺少有效接受结果")
	}
	if !*reply.Accepted {
		return last, false, ErrStaleInput
	}
	if reply.Match == nil || reply.Input == nil {
		return last, false, errors.New("原子输入缺少状态或分类")
	}
	next, err := acceptedTransition(r.Module, "apply", c, value, *reply.Match)
	if err != nil {
		return last, false, err
	}
	next, err = pin(r, next, nil)
	if err != nil {
		return last, false, err
	}
	return next, *reply.Input, nil
}
