package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
	"net/http/httptest"
	"os"
	"testing/fstest"
	"time"
)

type validationRoom struct {
	ctx     context.Context
	handler http.Handler
	cookies []*http.Cookie
	version int
	path    string
}

func (v *validationRoom) post(seat int, path string, body map[string]any, expected int) (map[string]any, error) {
	if v.ctx.Err() != nil {
		return nil, v.ctx.Err()
	}
	data, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req := httptest.NewRequestWithContext(v.ctx, "POST", path, bytes.NewReader(data))
	req.Header.Set("Content-Type", "application/json")
	if v.cookies[seat] != nil {
		req.AddCookie(v.cookies[seat])
	}
	w := httptest.NewRecorder()
	v.handler.ServeHTTP(w, req)
	if w.Code != expected {
		return nil, fmt.Errorf("%s %v 状态 %d，预期 %d", path, body["type"], w.Code, expected)
	}
	if path == "/api/register" {
		for _, cookie := range w.Result().Cookies() {
			if cookie.Name == "wb_session" {
				v.cookies[seat] = cookie
			}
		}
		if v.cookies[seat] == nil {
			return nil, errors.New("验收会话无效")
		}
	}
	var result map[string]any
	if json.Unmarshal(w.Body.Bytes(), &result) != nil {
		return nil, errors.New("平台未返回房间数据")
	}
	if version, ok := result["version"].(float64); ok {
		v.version = int(version)
	}
	return result, nil
}
func (v *validationRoom) command(seat int, kind string, more map[string]any, status int) error {
	body := map[string]any{"type": kind, "nonce": randomID(12), "version": v.version}
	for key, val := range more {
		body[key] = val
	}
	_, err := v.post(seat, v.path, body, status)
	return err
}
func (s *Server) checkStudioRoom(ctx context.Context, runtime *studio.Runtime) error {
	dir, err := os.MkdirTemp(s.cfg.DataDir, "verify-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(ctx, 55*time.Second)
	defer cancel()
	invite := randomID(16)
	slot := &studio.Slot{}
	slot.Activate(runtime)
	module := slot.Module()
	host, err := New(Config{DataDir: dir, InviteCode: invite, ClientLoading: true, Modules: []gameapi.Module{module}}, fstest.MapFS{"index.html": {Data: []byte("studio-v1")}})
	if err != nil {
		return err
	}
	defer host.Close()
	if module.Realtime {
		host.cancel()
		<-host.done
	}
	for _, players := range runtime.Meta.Players {
		room := &validationRoom{ctx: ctx, handler: host.Handler(), cookies: make([]*http.Cookie, players+1)}
		for seat := range room.cookies {
			if _, err = room.post(seat, "/api/register", map[string]any{"name": "用户" + randomID(5), "password": randomID(14), "invite": invite}, 200); err != nil {
				return err
			}
		}
		created, e := room.post(0, "/api/rooms", map[string]any{"name": "隔离验证", "kind": module.ID, "capacity": players, "options": runtime.Meta.Options}, 201)
		if e != nil {
			return e
		}
		id, ok := created["id"].(string)
		if !ok {
			return errors.New("未获得房间编号")
		}
		room.path = "/api/rooms/" + id
		for i := 1; i < players; i++ {
			if e = room.command(i, "join", nil, 200); e != nil {
				return e
			}
		}
		for i := 0; i < players; i++ {
			if e = room.command(i, "ready", nil, 200); e != nil {
				return e
			}
		}
		if e = room.command(0, "start", nil, 200); e != nil {
			return e
		}
		host.mu.Lock()
		state := host.rooms[id]
		loading := state.Loading
		host.mu.Unlock()
		if loading == nil {
			return errors.New("缺少客户端就绪屏障")
		}
		for i := 0; i < players; i++ {
			input := map[string]any{"loadToken": loading.Token, "loadBuild": loading.Build, "loadClient": "harness"}
			if e = room.command(i, "load_begin", input, 200); e != nil {
				return e
			}
			if e = room.command(i, "load_ready", input, 200); e != nil {
				return e
			}
		}
		if e = room.command(players, "action", map[string]any{"action": map[string]string{"type": "invalid"}}, 400); e != nil {
			return e
		}
		host.mu.Lock()
		state = host.rooms[id]
		if state.Loading != nil || state.Module == nil || len(state.Module.Actors) == 0 {
			host.mu.Unlock()
			return errors.New("对局未就绪")
		}
		seat := state.Module.Actors[0]
		if len(state.Module.Attention) > 0 {
			seat = state.Module.Attention[0]
		}
		action, e := module.BotAction(moduleContext(state, seat, state.Version, time.Now()), *state.Module)
		host.mu.Unlock()
		if e != nil || len(action) == 0 {
			return errors.New("无法取得有效测试输入")
		}
		body := map[string]any{"type": "action", "nonce": randomID(12), "version": room.version, "action": action}
		if _, e = room.post(seat, room.path, body, 200); e != nil {
			return e
		}
		before := room.version
		if _, e = room.post(seat, room.path, body, 200); e != nil || room.version != before {
			return errors.New("重复提交没有去重")
		}
		host.mu.Lock()
		current := host.rooms[id]
		if current.Version != before || current.Module == nil {
			host.mu.Unlock()
			return errors.New("重复输入改变对局")
		}
		if module.Realtime && current.Module.Result == nil {
			due := time.UnixMilli(current.Module.SystemDeadline + current.ClockOffsetMS)
			if !realtimeFrameDue(current, module, due) {
				host.mu.Unlock()
				return errors.New("即时对局缺少有效时钟")
			}
			if e = host.runRealtimeModuleFrame(current, due); e != nil {
				host.mu.Unlock()
				return fmt.Errorf("即时对局推进失败 %w", e)
			}
			current = host.rooms[id]
			if current.Version != before+1 || current.Module == nil || current.Module.Result == nil && current.Module.SystemDeadline <= 0 {
				host.mu.Unlock()
				return errors.New("即时对局未推进到下一帧")
			}
		}
		for who := -1; who < players; who++ {
			if _, e = host.moduleView(current, who); e != nil {
				host.mu.Unlock()
				return e
			}
		}
		host.mu.Unlock()
	}
	return nil
}
