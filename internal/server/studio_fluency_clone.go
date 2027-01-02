package server

import (
	"bytes"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type studioFluencyControl struct {
	app      *Server
	kind     string
	token    string
	progress string
	ready    string
	clones   map[string]*studioFluencyTrial
	bases    map[string]*studioFluencyBase
}

type studioFluencyBase struct {
	Room     *Room
	Captured int64
}

type studioFluencyTrial struct {
	Rooms    [2]string
	Users    []string
	Captured int64
	Offset   int64
	Pause    studioFluencyPause
	Released bool
}

type studioFluencyPause struct {
	Paused         bool
	Deadline       int64
	SystemDeadline int64
	TimeoutActors  []int
	Attention      []int
	Result         *gameapi.Result
	TurnDeadline   int64
	ClockOffsetMS  int64
}

type studioFluencySession struct {
	Seat  int    `json:"seat"`
	Token string `json:"token"`
}

func cloneStudioFluencyRoom(source *Room, kind string) (*Room, error) {
	if source == nil || source.Kind != kind || source.Status != "playing" || source.Module == nil || source.Module.Paused || source.Module.Result != nil || source.Loading != nil {
		return nil, errors.New("fluency.clone 必须从同作品已就绪的真实进行中对局复制")
	}
	clone, err := cloneBotRoom(source)
	if err != nil {
		return nil, err
	}
	clone.ID, clone.MatchID = randomID(12), randomID(12)
	clone.Spectators, clone.Chat = nil, nil
	return clone, nil
}

func holdStudioFluencyRoom(room *Room, module gameapi.Module) (studioFluencyPause, error) {
	if room == nil || room.Module == nil || room.Module.Paused || room.Module.Result != nil {
		return studioFluencyPause{}, errors.New("fluency.clone 无法冻结非活动对局")
	}
	if err := module.ValidateMatch(*room.Module, len(room.Seats)); err != nil {
		return studioFluencyPause{}, err
	}
	original := studioFluencyPause{Paused: room.Module.Paused, Deadline: room.Module.Deadline, SystemDeadline: room.Module.SystemDeadline, TimeoutActors: slices.Clone(room.Module.TimeoutActors), Attention: slices.Clone(room.Module.Attention), Result: room.Module.Result, TurnDeadline: room.TurnDeadline, ClockOffsetMS: room.ClockOffsetMS}
	held := *room.Module
	held.Paused, held.Deadline, held.SystemDeadline = true, 0, 0
	held.TimeoutActors, held.Attention, held.Result = nil, []int{}, nil
	if err := module.ValidateMatch(held, len(room.Seats)); err != nil {
		return studioFluencyPause{}, err
	}
	room.Module, room.TurnDeadline = &held, 0
	return original, nil
}

func restoreStudioFluencyRoom(room *Room, module gameapi.Module, original studioFluencyPause, offset int64) error {
	if room == nil || room.Module == nil || !room.Module.Paused {
		return errors.New("fluency.clone 对照房间不再处于暂停初态")
	}
	if err := module.ValidateMatch(*room.Module, len(room.Seats)); err != nil {
		return err
	}
	restored := *room.Module
	restored.Paused, restored.Deadline, restored.SystemDeadline = original.Paused, original.Deadline, original.SystemDeadline
	restored.TimeoutActors, restored.Attention, restored.Result = slices.Clone(original.TimeoutActors), slices.Clone(original.Attention), original.Result
	if err := module.ValidateMatch(restored, len(room.Seats)); err != nil {
		return err
	}
	room.Module, room.ClockOffsetMS, room.TurnDeadline = &restored, offset, original.TurnDeadline
	if room.TurnDeadline > 0 {
		room.TurnDeadline += offset - original.ClockOffsetMS
	}
	return nil
}

func (c *studioFluencyControl) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+c.token)) != 1 {
		http.NotFound(w, r)
		return
	}
	if r.Method == http.MethodPost && r.URL.Path == "/_fluency/base" {
		c.base(w, r)
		return
	}
	if r.Method == http.MethodPost && r.URL.Path == "/_fluency/clone" {
		c.clone(w, r)
		return
	}
	if r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/_fluency/clone/") && strings.HasSuffix(r.URL.Path, "/release") {
		c.release(w, r)
		return
	}
	if r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/_fluency/clone/") {
		c.remove(w, r)
		return
	}
	http.NotFound(w, r)
}

func (c *studioFluencyControl) clone(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Room           string `json:"room"`
		Seat           int    `json:"seat"`
		OtherAutomated bool   `json:"otherAutomated"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || request.Room == "" {
		fail(w, http.StatusBadRequest, "fluency.clone 无效的原房间")
		return
	}
	c.app.mu.Lock()
	defer c.app.mu.Unlock()
	if len(c.clones) >= 4 {
		fail(w, http.StatusTooManyRequests, "fluency.clone 同时对照房间超限")
		return
	}
	base := c.bases[request.Room]
	captured := time.Now().UnixMilli()
	actual, err := cloneStudioFluencyBase(base, c.kind, captured)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	if request.OtherAutomated {
		if request.Seat < 0 || request.Seat >= len(actual.Seats) || actual.Seats[request.Seat].Bot || actual.Seats[request.Seat].AutoPlay || actual.Seats[request.Seat].Left {
			fail(w, http.StatusConflict, "fluency.clone 被测席位必须保留真人控制")
			return
		}
		for actor := range actual.Seats {
			if actor == request.Seat || actual.Seats[actor].Bot {
				continue
			}
			if err = c.app.applyModuleAutomation(actual, actor, true, actual.Version, time.UnixMilli(captured)); err != nil {
				fail(w, http.StatusConflict, err.Error())
				return
			}
			actual.Version++
		}
	}
	control, err := cloneStudioFluencyRoom(actual, c.kind)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	roles := make([]bool, len(actual.Seats))
	for actor, player := range actual.Seats {
		roles[actor] = player.Bot || player.AutoPlay
	}
	projection, err := c.app.modules[c.kind].View(*actual.Module, 0)
	if err != nil {
		fail(w, http.StatusConflict, "fluency.clone 无法读取真实规则投影")
		return
	}
	frame, err := studioFluencyProgress(projection, c.progress)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	controlProjection, err := c.app.modules[c.kind].View(*control.Module, 0)
	if err != nil {
		fail(w, http.StatusConflict, "fluency.clone 无法读取对照初态投影")
		return
	}
	controlFrame, err := studioFluencyProgress(controlProjection, c.progress)
	if err != nil || controlFrame != frame {
		fail(w, http.StatusConflict, "fluency.clone 两路初始规则帧不同或无效")
		return
	}
	pause, err := holdStudioFluencyRoom(actual, c.app.modules[c.kind])
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	if _, err = holdStudioFluencyRoom(control, c.app.modules[c.kind]); err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	trial := &studioFluencyTrial{Rooms: [2]string{actual.ID, control.ID}, Captured: captured, Offset: actual.ClockOffsetMS, Pause: pause}
	state, err := json.Marshal(map[string]any{"match": actual.Module, "automated": roles})
	if err != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法绑定规则状态")
		return
	}
	comparison, err := json.Marshal(map[string]any{"match": control.Module, "automated": roles})
	if err != nil || !bytes.Equal(state, comparison) {
		fail(w, http.StatusInternalServerError, "fluency.clone 两路初始状态不同")
		return
	}
	tx, err := c.app.db.Begin()
	if err != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法建立独立会话")
		return
	}
	defer tx.Rollback()
	sessions := [2][]studioFluencySession{}
	expires := time.Now().Add(10 * time.Minute).Unix()
	for branch, clone := range []*Room{actual, control} {
		for seat, player := range clone.Seats {
			if player.Bot || player.Left {
				continue
			}
			id, token := randomID(12), randomID(32)
			if _, err = tx.Exec("INSERT INTO users(id,name,password) VALUES(?,?,?)", id, "Fluency_"+id, "!"); err == nil {
				_, err = tx.Exec("INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)", digest(token), id, expires)
			}
			if err == nil {
				_, err = tx.Exec("INSERT INTO library_games(user_id,kind,source,acquired) VALUES(?,?,'fluency-clone',?)", id, c.kind, time.Now().Unix())
			}
			if err != nil {
				fail(w, http.StatusInternalServerError, "fluency.clone 无法复制独立权限")
				return
			}
			if clone.Host == player.ID {
				clone.Host = id
			}
			clone.Seats[seat].ID = id
			trial.Users = append(trial.Users, id)
			sessions[branch] = append(sessions[branch], studioFluencySession{Seat: seat, Token: token})
		}
		serialized, encodeErr := json.Marshal(clone)
		if encodeErr != nil {
			fail(w, http.StatusInternalServerError, "fluency.clone 无法保存对照房间")
			return
		}
		if _, err = tx.Exec("INSERT INTO rooms(id,snapshot) VALUES(?,?)", clone.ID, serialized); err != nil {
			fail(w, http.StatusInternalServerError, "fluency.clone 无法保存对照房间")
			return
		}
	}
	if tx.Commit() != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法保存对照权限")
		return
	}
	for _, id := range trial.Users {
		c.app.library.grant(id, c.kind)
	}
	for _, clone := range []*Room{actual, control} {
		c.app.rooms[clone.ID] = clone
		c.app.realtimeSaved(clone)
	}
	id := randomID(32)
	c.clones[id] = trial
	c.notifyUsers(trial.Users)
	respond(w, http.StatusOK, map[string]any{"trial": id, "room": actual.ID, "controlRoom": control.ID, "state": studio.Digest(state), "controlState": studio.Digest(comparison), "frame": frame, "controlFrame": controlFrame, "sessions": sessions[0], "controlSessions": sessions[1], "automated": roles})
}

func (c *studioFluencyControl) notifyUsers(users []string) {
	c.app.cancelStaleBotSearches()
	if len(users) == 0 {
		return
	}
	targets := make(map[string]struct{}, len(users))
	for _, id := range users {
		targets[id] = struct{}{}
	}
	for ch, userID := range c.app.connections {
		if _, ok := targets[userID]; !ok {
			continue
		}
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (c *studioFluencyControl) release(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/_fluency/clone/"), "/release")
	var request struct {
		Control *bool `json:"control"`
	}
	if r.ContentLength != 0 {
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil {
			fail(w, http.StatusBadRequest, "fluency.clone 无效释放请求")
			return
		}
	}
	c.app.mu.Lock()
	defer c.app.mu.Unlock()
	trial := c.clones[id]
	if trial == nil || trial.Released {
		fail(w, http.StatusConflict, "fluency.clone 对照不存在或已推进")
		return
	}
	offset := trial.Offset + time.Now().UnixMilli() - trial.Captured
	for _, roomID := range trial.Rooms {
		room := c.app.rooms[roomID]
		if room == nil || room.Module == nil || room.Status != "playing" {
			fail(w, http.StatusConflict, "fluency.clone 对照房间已失效")
			return
		}
	}
	var restored []*Room
	for branch, roomID := range trial.Rooms {
		if branch == 1 && request.Control != nil && !*request.Control {
			continue
		}
		room, err := cloneBotRoom(c.app.rooms[roomID])
		if err != nil {
			fail(w, http.StatusConflict, "fluency.clone 无法读取暂停初态")
			return
		}
		if err = restoreStudioFluencyRoom(room, c.app.modules[c.kind], trial.Pause, offset); err != nil {
			fail(w, http.StatusConflict, err.Error())
			return
		}
		room.Version++
		restored = append(restored, room)
	}
	tx, err := c.app.db.Begin()
	if err != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法恢复真实规则时钟")
		return
	}
	defer tx.Rollback()
	for _, room := range restored {
		serialized, encodeErr := json.Marshal(room)
		if encodeErr == nil {
			_, encodeErr = tx.Exec("INSERT INTO rooms(id,snapshot) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot", room.ID, serialized)
		}
		if encodeErr != nil {
			fail(w, http.StatusInternalServerError, "fluency.clone 无法恢复真实规则时钟")
			return
		}
	}
	if tx.Commit() != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法恢复真实规则时钟")
		return
	}
	for _, room := range restored {
		c.app.rooms[room.ID] = room
		c.app.realtimeSaved(room)
	}
	trial.Released = true
	c.notifyUsers(trial.Users)
	w.WriteHeader(http.StatusNoContent)
}

func (c *studioFluencyControl) remove(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/_fluency/clone/")
	c.app.mu.Lock()
	defer c.app.mu.Unlock()
	trial := c.clones[id]
	if trial == nil {
		http.NotFound(w, r)
		return
	}
	tx, err := c.app.db.Begin()
	if err != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法清理对照房间")
		return
	}
	defer tx.Rollback()
	for _, roomID := range trial.Rooms {
		if _, err = tx.Exec("DELETE FROM rooms WHERE id=?", roomID); err != nil {
			fail(w, http.StatusInternalServerError, "fluency.clone 无法清理对照房间")
			return
		}
	}
	for _, user := range trial.Users {
		if _, err = tx.Exec("DELETE FROM sessions WHERE user_id=?", user); err == nil {
			_, err = tx.Exec("DELETE FROM library_games WHERE user_id=?", user)
		}
		if err == nil {
			_, err = tx.Exec("DELETE FROM users WHERE id=?", user)
		}
		if err != nil {
			fail(w, http.StatusInternalServerError, "fluency.clone 无法清理独立权限")
			return
		}
	}
	if tx.Commit() != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法清理独立权限")
		return
	}
	for _, user := range trial.Users {
		delete(c.app.library.owned, user)
		delete(c.app.presence, user)
	}
	for _, roomID := range trial.Rooms {
		delete(c.app.rooms, roomID)
		delete(c.app.realtimeCheckpoints, roomID)
	}
	delete(c.clones, id)
	c.notifyUsers(trial.Users)
	w.WriteHeader(http.StatusNoContent)
}

func studioFluencyValue(view any, pointer string) (any, error) {
	raw, err := json.Marshal(map[string]any{"game": map[string]any{"data": view}})
	if err != nil || !strings.HasPrefix(pointer, "/") {
		return nil, errors.New("fluency.world 无效的规则帧投影")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if decoder.Decode(&value) != nil {
		return nil, errors.New("fluency.world 无法读取规则帧投影")
	}
	for _, part := range strings.Split(strings.TrimPrefix(pointer, "/"), "/") {
		part = strings.ReplaceAll(strings.ReplaceAll(part, "~1", "/"), "~0", "~")
		switch current := value.(type) {
		case map[string]any:
			var ok bool
			value, ok = current[part]
			if !ok {
				return nil, errors.New("fluency.world 缺少规则帧字段")
			}
		case []any:
			index, parseErr := strconv.Atoi(part)
			if parseErr != nil || index < 0 || index >= len(current) {
				return nil, errors.New("fluency.world 无效规则帧路径")
			}
			value = current[index]
		default:
			return nil, errors.New("fluency.world 无效规则帧路径")
		}
	}
	return value, nil
}

func studioFluencyProgress(view any, pointer string) (int64, error) {
	value, err := studioFluencyValue(view, pointer)
	if err != nil {
		return 0, err
	}
	number, ok := value.(json.Number)
	if !ok {
		return 0, errors.New("fluency.world 规则帧必须为整数")
	}
	frame, err := number.Int64()
	if err != nil || frame < 0 {
		return 0, fmt.Errorf("fluency.world 无效规则帧整数")
	}
	return frame, nil
}

func studioFluencyReady(view any, pointer string) error {
	if pointer == "" {
		return nil
	}
	value, err := studioFluencyValue(view, pointer)
	if err != nil {
		return err
	}
	ready, ok := value.(bool)
	if !ok || !ready {
		return errors.New("fluency.ready 世界仍未进入可操作状态")
	}
	return nil
}

func cloneStudioFluencyBase(base *studioFluencyBase, kind string, now int64) (*Room, error) {
	if base == nil || now < base.Captured {
		return nil, errors.New("fluency.clone 缺少已确认的冻结初态")
	}
	clone, err := cloneStudioFluencyRoom(base.Room, kind)
	if err != nil {
		return nil, err
	}
	clone.ClockOffsetMS += now - base.Captured
	if clone.TurnDeadline > 0 {
		clone.TurnDeadline += now - base.Captured
	}
	return clone, nil
}

func (c *studioFluencyControl) base(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Room string `json:"room"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&request) != nil || request.Room == "" {
		fail(w, http.StatusBadRequest, "fluency.clone 无效初态房间")
		return
	}
	c.app.mu.Lock()
	defer c.app.mu.Unlock()
	if c.bases[request.Room] != nil {
		fail(w, http.StatusConflict, "fluency.clone 初态已冻结")
		return
	}
	source := c.app.rooms[request.Room]
	snapshot, err := cloneStudioFluencyRoom(source, c.kind)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	snapshot.ID, snapshot.MatchID = source.ID, source.MatchID
	projection, err := c.app.modules[c.kind].View(*snapshot.Module, 0)
	if err != nil {
		fail(w, http.StatusConflict, "fluency.clone 无法读取已确认的初态")
		return
	}
	frame, err := studioFluencyProgress(projection, c.progress)
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	for actor, player := range snapshot.Seats {
		if player.Bot || player.Left {
			continue
		}
		view, viewErr := c.app.modules[c.kind].View(*snapshot.Module, actor)
		if viewErr != nil {
			fail(w, http.StatusConflict, "fluency.ready 无法读取真实参与者状态")
			return
		}
		if readyErr := studioFluencyReady(view, c.ready); readyErr != nil {
			fail(w, http.StatusConflict, readyErr.Error())
			return
		}
	}
	captured := time.Now().UnixMilli()
	held, err := cloneBotRoom(source)
	if err != nil {
		fail(w, http.StatusConflict, "fluency.clone 无法读取待冻结初态")
		return
	}
	if _, err = holdStudioFluencyRoom(held, c.app.modules[c.kind]); err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	held.Version++
	if c.app.save(held) != nil {
		fail(w, http.StatusInternalServerError, "fluency.clone 无法冻结初态")
		return
	}
	*source = *held
	c.bases[source.ID] = &studioFluencyBase{Room: snapshot, Captured: captured}
	c.app.broadcast()
	respond(w, http.StatusOK, map[string]any{"room": source.ID, "frame": frame})
}
