package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
	"slices"
	"time"
)

type studioTest struct {
	*playSession
	members []string
	expiry  *time.Timer
	views   map[int]any
}

func (b *workshop) endTest(code string) {
	if t := b.tests[code]; t != nil {
		t.expiry.Stop()
		t.runtime.Close()
		delete(b.tests, code)
	}
}

func (s *Server) closeTests(hash string) {
	b := s.workshop
	b.previewMu.Lock()
	defer b.previewMu.Unlock()
	for code, t := range b.tests {
		if t.hash == hash {
			b.endTest(code)
		}
	}
}

func (s *Server) testMember(hash, user string) bool {
	b := s.workshop
	b.previewMu.Lock()
	defer b.previewMu.Unlock()
	for _, t := range b.tests {
		if t.hash == hash && time.Since(t.touched) < 10*time.Minute && slices.Contains(t.members, user) {
			return true
		}
	}
	return false
}

func (s *Server) newTest(r *http.Request, owner, hash string, count int) (*studioTest, error) {
	var identity, status string
	var source, compiled, report []byte
	if s.db.QueryRow("SELECT identity,status,source,compiled,report FROM studio_builds WHERE hash=? AND owner=?", hash, owner).Scan(&identity, &status, &source, &compiled, &report) != nil {
		return nil, errors.New("仅作者可以发起内测")
	}
	p, out, err := studioArtifact(source, compiled, hash, identity)
	if err != nil || status == "rejected" || !s.validStudioProof(p, out, report, owner, status != "checked") {
		return nil, errors.New("需要重新验证当前版本")
	}
	if p.Meta.Source == "realtime" {
		return nil, errors.New(studioRealtimePreview)
	}
	if count == 0 {
		count = p.Meta.Players[0]
	}
	if !slices.Contains(p.Meta.Players, count) || count < 2 {
		return nil, errors.New("请选择支持的多人席位数")
	}
	rt, err := studio.Load(r.Context(), p.Meta, out)
	if err != nil {
		return nil, err
	}
	opts, err := rt.Module.Configure(count, p.Meta.Options)
	if err != nil {
		rt.Close()
		return nil, err
	}
	now := time.Now()
	state, err := rt.Module.Start(gameapi.Context{Actor: -1, Players: count, Version: 1, RequestedVersion: 1, Automated: make([]bool, count), Now: now}, opts)
	if err != nil {
		rt.Close()
		return nil, err
	}
	return &studioTest{playSession: &playSession{runtime: rt, state: state, options: opts, size: count, hash: hash, version: 1, touched: now}, members: []string{owner}, views: map[int]any{}}, nil
}

func (b *workshop) touchTest(code string, t *studioTest) {
	t.touched = time.Now()
	if t.expiry != nil {
		t.expiry.Reset(10 * time.Minute)
		return
	}
	t.expiry = time.AfterFunc(10*time.Minute, func() {
		b.previewMu.Lock()
		defer b.previewMu.Unlock()
		if b.tests[code] == t && time.Since(t.touched) >= 10*time.Minute {
			b.endTest(code)
		}
	})
}

func (s *Server) studioPlaytest(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	var q struct {
		Mode, Code, Digest string
		Players, Version   int
		Action             json.RawMessage
	}
	if !decode(w, r, &q) {
		return
	}
	b := s.workshop
	if q.Mode == "create" {
		if !b.gate.TryLock() {
			fail(w, 429, "构建中，请稍后重试")
			return
		}
		defer b.gate.Unlock()
	}
	b.previewMu.Lock()
	defer b.previewMu.Unlock()
	for code, t := range b.tests {
		if time.Since(t.touched) >= 10*time.Minute {
			b.endTest(code)
		}
	}
	if q.Mode == "create" {
		if len(b.tests) >= 8 {
			fail(w, 429, "内测席位已满")
			return
		}
		t, err := s.newTest(r, u.ID, q.Digest, q.Players)
		if err != nil {
			fail(w, 403, err.Error())
			return
		}
		for code, old := range b.tests {
			if old.members[0] == u.ID {
				b.endTest(code)
			}
		}
		q.Code = randomID(12)
		b.tests[q.Code] = t
		b.touchTest(q.Code, t)
	}
	t := b.tests[q.Code]
	if t == nil {
		fail(w, 404, "内测已结束或邀请码无效")
		return
	}
	seat := slices.Index(t.members, u.ID)
	if seat < 0 && q.Mode == "join" {
		if len(t.members) >= t.size {
			fail(w, 409, "内测席位已满")
			return
		}
		seat = len(t.members)
		t.members = append(t.members, u.ID)
	}
	if seat < 0 {
		fail(w, 403, "请先加入内测")
		return
	}
	switch q.Mode {
	case "stop":
		if seat != 0 {
			fail(w, 403, "仅作者可结束内测")
			return
		}
		b.endTest(q.Code)
		respond(w, 200, map[string]bool{"closed": true})
		return
	case "action":
		if len(t.members) != t.size || q.Version != t.version || t.state.Result != nil || !slices.Contains(t.state.Actors, seat) {
			fail(w, 409, "当前席位不能操作或状态已变化")
			return
		}
		if len(q.Action) == 0 || len(q.Action) > 65536 {
			fail(w, 400, "操作格式不正确")
			return
		}
		c := gameapi.Context{Actor: seat, Players: t.size, Version: t.version, RequestedVersion: t.version, Automated: make([]bool, t.size), Now: time.Now()}
		next, err := t.runtime.Module.Apply(c, t.state, q.Action)
		if err != nil {
			fail(w, 409, err.Error())
			return
		}
		if len(next.Actors) == 0 && next.Result == nil && next.SystemDeadline > 0 && t.runtime.Module.OnTimer != nil {
			c.Actor = -1
			c.Now = time.UnixMilli(next.SystemDeadline)
			next, err = t.runtime.Module.OnTimer(c, next)
			if err != nil {
				fail(w, 422, err.Error())
				return
			}
		}
		t.state = next
		t.version++
		t.views = map[int]any{}
		b.touchTest(q.Code, t)
	case "state", "create", "join":
	default:
		fail(w, 400, "未知内测操作")
		return
	}
	if _, found := t.views[seat]; !found {
		v, err := t.runtime.Module.View(t.state, seat)
		if err != nil {
			fail(w, 422, err.Error())
			return
		}
		t.views[seat] = v
	}
	seats := make([]map[string]any, t.size)
	for i := range seats {
		seats[i] = map[string]any{"id": fmt.Sprint(i + 1), "name": fmt.Sprintf("玩家 %d", i+1), "ready": i < len(t.members)}
	}
	status := "playing"
	winners := []int{}
	if t.state.Result != nil {
		status = "finished"
		winners = t.state.Result.Winners
	}
	room := map[string]any{"id": "playtest", "name": t.runtime.Meta.Title, "host": "1", "kind": t.runtime.Module.ID, "seats": seats, "capacity": t.size, "you": seat, "version": t.version, "options": t.options, "status": status, "game": map[string]any{"data": t.views[seat], "actors": t.state.Actors, "log": t.state.Log, "finished": status == "finished", "winners": winners}}
	turn := t.state.Attention
	if turn == nil {
		turn = t.state.Actors
	}
	respond(w, 200, map[string]any{"myTurn": t.size == len(t.members) && slices.Contains(turn, seat), "digest": t.hash, "code": q.Code, "owner": seat == 0, "count": len(t.members), "room": room})
}
