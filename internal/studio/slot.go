package studio

import (
	"encoding/json"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"slices"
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

func (s *Slot) Current() *Runtime { return s.active.Load() }
func (s *Slot) Accepts(r *Runtime) bool {
	old := s.Current()
	if old == nil {
		return true
	}
	a, b := old.Module, r.Module
	return old.Meta.Source == r.Meta.Source && slices.Equal(old.Meta.Players, r.Meta.Players) && a.PreciseTimers == b.PreciseTimers && (a.OnTimer == nil) == (b.OnTimer == nil) && (a.AcceptStale == nil) == (b.AcceptStale == nil) && a.ReclaimOnCancel == b.ReclaimOnCancel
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
		if r.Code == "" {
			return view, err
		}
		return map[string]any{"digest": r.Code, "version": r.Meta.Version, "view": view, "frameHash": r.FrameHash, "frameSize": r.FrameSize}, err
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
	return m
}
