package server

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
	"slices"
	"time"
)

const studioRealtimePreview = "即时游戏请在桌面工作室试运行，网页预览和邀请内测暂不支持即时对局"

type playSession struct {
	runtime *studio.Runtime
	hash    string
	state   gameapi.Match
	options json.RawMessage
	size    int
	version int
	touched time.Time
}

func (s *Server) studioTry(w http.ResponseWriter, r *http.Request) {
	user, ok := s.needUser(w, r)
	if !ok {
		return
	}
	hash := r.PathValue("hash")
	var data struct {
		Mode    string          `json:"mode"`
		Version int             `json:"version"`
		Action  json.RawMessage `json:"action"`
	}
	if !decode(w, r, &data) {
		return
	}
	service := s.workshop
	service.previewMu.Lock()
	defer service.previewMu.Unlock()
	now := time.Now()
	for id, item := range service.previews {
		if now.Sub(item.touched) > 10*time.Minute || id == user.ID && (data.Mode == "start" || data.Mode == "stop" && hash == item.hash) {
			item.runtime.Close()
			delete(service.previews, id)
		}
	}
	if data.Mode == "stop" {
		respond(w, 200, map[string]bool{"closed": true})
		return
	}
	session := service.previews[user.ID]
	if data.Mode == "start" {
		if len(service.previews) >= 8 {
			fail(w, 429, "试运行席位已满")
			return
		}
		var owner, identity string
		var raw, blob []byte
		if s.db.QueryRow("SELECT owner,identity,source,compiled FROM studio_builds WHERE hash=?", hash).Scan(&owner, &identity, &raw, &blob) != nil {
			fail(w, 404, "工程已更改，请重新验证")
			return
		}
		if owner != user.ID {
			if _, ok = s.needAdmin(w, r); !ok {
				return
			}
		}
		p, out, e := studioArtifact(raw, blob, hash, identity)
		if e != nil {
			fail(w, 409, e.Error())
			return
		}
		if p.Meta.Source == "realtime" {
			fail(w, 422, studioRealtimePreview)
			return
		}
		runtime, e := studio.Load(r.Context(), p.Meta, out)
		if e != nil {
			fail(w, 422, e.Error())
			return
		}
		n := p.Meta.Players[0]
		opts, e := runtime.Module.Configure(n, p.Meta.Options)
		if e != nil {
			runtime.Close()
			fail(w, 422, e.Error())
			return
		}
		m, e := runtime.Module.Start(gameapi.Context{Actor: 0, Players: n, Automated: make([]bool, n), Version: 1, RequestedVersion: 1, Now: now}, opts)
		if e != nil {
			runtime.Close()
			fail(w, 422, e.Error())
			return
		}
		session = &playSession{runtime: runtime, state: m, options: opts, hash: hash, size: n, version: 1}
		service.previews[user.ID] = session
	}
	if session == nil || session.hash != hash {
		fail(w, 409, "试运行已结束")
		return
	}
	session.touched = now
	current := func() int {
		if len(session.state.Attention) > 0 {
			return session.state.Attention[0]
		}
		if len(session.state.Actors) > 0 {
			return session.state.Actors[0]
		}
		return 0
	}
	module := session.runtime.Module
	if data.Mode != "start" {
		if session.version != data.Version || session.state.Result != nil {
			fail(w, 409, "试运行状态已更新")
			return
		}
		c := gameapi.Context{Actor: current(), Players: session.size, Now: now, Version: session.version, RequestedVersion: session.version, Automated: make([]bool, session.size)}
		var e error
		if data.Mode == "bot" {
			data.Action, e = module.BotAction(c, session.state)
		} else if data.Mode != "action" {
			fail(w, 400, "未知操作")
			return
		}
		if e != nil || len(data.Action) == 0 || !slices.Contains(session.state.Actors, c.Actor) {
			fail(w, 400, "当前席位无法操作")
			return
		}
		next, e := module.Apply(c, session.state, data.Action)
		if e != nil {
			fail(w, 400, e.Error())
			return
		}
		if len(next.Actors) == 0 && next.Result == nil && next.SystemDeadline > 0 && module.OnTimer != nil {
			c.Now = time.UnixMilli(next.SystemDeadline)
			c.Actor = -1
			next, e = module.OnTimer(c, next)
			if e != nil {
				fail(w, 400, e.Error())
				return
			}
		}
		session.state = next
		session.version++
	}
	seats := make([]map[string]any, session.size)
	for i := range seats {
		seats[i] = map[string]any{"id": i + 1, "name": "玩家 " + string(rune('1'+i)), "ready": true}
	}
	actor := current()
	view, e := module.View(session.state, actor)
	if e != nil {
		fail(w, 422, e.Error())
		return
	}
	status := "playing"
	winners := []int{}
	if result := session.state.Result; result != nil {
		status = "finished"
		winners = result.Winners
	}
	respond(w, 200, map[string]any{"id": "test", "host": "1", "name": session.runtime.Meta.Title, "kind": module.ID, "seats": seats, "capacity": session.size, "version": session.version, "status": status, "you": actor, "options": session.options, "game": map[string]any{"data": view, "actors": session.state.Actors, "finished": status == "finished", "winners": winners, "log": session.state.Log}})
}
