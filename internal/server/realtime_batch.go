package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type queuedRealtimeInput struct {
	request    *http.Request
	userID     string
	input      streamInput
	at         time.Time
	receivedAt time.Time
	result     chan streamAck
}
type realtimeReceivedKey struct{}
type realtimeInputQueue struct {
	pending        []*queuedRealtimeInput
	outstanding    int
	resumeDeadline func()
}

// A short per-room collection window orders concurrent inputs in memory.
// Every accepted command keeps its own nonce, version and acknowledgement.
func (s *Server) enqueueRealtimeInput(r *http.Request, userID string, input streamInput, receivedAt time.Time) streamReply {
	now := time.Now()
	if receivedAt.IsZero() {
		receivedAt = now
	}
	job := &queuedRealtimeInput{request: r, userID: userID, input: input, at: now, receivedAt: receivedAt, result: make(chan streamAck, 1)}
	s.inputMu.Lock()
	if s.inputClosing {
		s.inputMu.Unlock()
		return readyStreamReply(streamAck{Type: "ack", Nonce: input.Nonce, Status: 503, Error: "服务正在关闭，请稍后重试"})
	}
	if s.inputQueues == nil {
		s.inputQueues = make(map[string]*realtimeInputQueue)
	}
	queue := s.inputQueues[input.RoomID]
	if queue != nil && queue.outstanding >= 64 {
		s.inputMu.Unlock()
		return readyStreamReply(streamAck{Type: "ack", Nonce: input.Nonce, Status: 429, Error: "实时输入过于频繁，请稍后重试"})
	}
	fresh := queue == nil
	if fresh {
		queue = &realtimeInputQueue{}
		s.inputQueues[input.RoomID] = queue
	}
	queue.pending = append(queue.pending, job)
	queue.outstanding++
	if fresh {
		s.inputWG.Add(1)
		go s.runRealtimeInputQueue(input.RoomID, queue)
	}
	s.inputMu.Unlock()
	return job.result
}

func (s *Server) runRealtimeInputQueue(roomID string, queue *realtimeInputQueue) {
	defer s.inputWG.Done()
	for {
		s.inputMu.Lock()
		delay := s.inputBatchDelay
		if delay <= 0 {
			delay = time.Millisecond
		}
		due := queue.pending[0].at.Add(delay)
		s.inputMu.Unlock()
		timer := time.NewTimer(time.Until(due))
		<-timer.C
		s.inputMu.Lock()
		jobs := queue.pending
		queue.pending = nil
		s.inputMu.Unlock()
		s.commitRealtimeInputs(roomID, jobs)
		s.inputMu.Lock()
		queue.outstanding -= len(jobs)
		resume := queue.resumeDeadline
		queue.resumeDeadline = nil
		idle := len(queue.pending) == 0
		if idle {
			delete(s.inputQueues, roomID)
		}
		s.inputMu.Unlock()
		if resume != nil {
			resume()
		}
		if idle {
			return
		}
	}
}

type realtimeJournalEntry struct {
	job     *queuedRealtimeInput
	version int
	record  []byte
	at      int64
}
type realtimeNonce struct{ user, nonce string }

func deferredRealtimeInput(module gameapi.Module, before, after *Room, action json.RawMessage) (deferred bool) {
	defer func() {
		if recover() != nil {
			deferred = false
		}
	}()
	if module.RealtimeDeferredInput == nil || before.Module == nil || after.Module == nil || before.Game == nil || after.Game == nil ||
		before.Module.Paused || after.Module.Paused || before.Module.SystemDeadline <= 0 || after.Module.SystemDeadline <= 0 ||
		realtimeCritical(before, after) || before.Kind != after.Kind || before.SetupVersion != after.SetupVersion ||
		before.ClockOffsetMS != after.ClockOffsetMS || before.TurnDeadline != after.TurnDeadline ||
		!reflect.DeepEqual(before.loadingView(), after.loadingView()) ||
		!reflect.DeepEqual(streamModuleViewData(before, *before.Module), streamModuleViewData(after, *after.Module)) {
		return false
	}
	return module.RealtimeDeferredInput(slices.Clone(action))
}

func (s *Server) persistRealtimeInputBatch(before, after *Room, snapshot []byte, entries []realtimeJournalEntry) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	updated, err := tx.Exec("UPDATE rooms SET snapshot=? WHERE id=?", snapshot, after.ID)
	if err != nil {
		return err
	}
	rows, err := updated.RowsAffected()
	if err != nil {
		return err
	}
	if rows != 1 {
		return fmt.Errorf("durable room row missing")
	}
	if err = archiveGame(tx, before); err != nil {
		return err
	}
	if err = archiveGame(tx, after); err != nil {
		return err
	}
	for _, entry := range entries {
		if _, err = tx.Exec("INSERT INTO actions VALUES(?,?,?,?,?,?)", after.ID, entry.job.userID, entry.job.input.Nonce, entry.version, entry.record, entry.at); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Shares the ordinary module Apply/ValidateMatch path. Rechecking ownership and
// stale-version permission at commit time prevents queued controls surviving a
// takeover, departure, close or rematch. A failed callback owns only its clone.
func (s *Server) prepareRealtimeInput(room *Room, slot *studio.Slot, user User, input streamInput, now, receivedAt time.Time) (next *Room, record []byte, status int, err error) {
	status = 400
	defer func() {
		if recovered := recover(); recovered != nil {
			next = nil
			status = 500
			err = fmt.Errorf("实时操作处理失败")
		}
	}()
	module := s.moduleSnapshot(room.Kind)
	if room.idleExpired(now) {
		return nil, nil, 409, fmt.Errorf("房间已过期，请重新同步")
	}
	if room.Loading != nil || room.OfflineAtMS > 0 || !module.Realtime || room.Module == nil || room.Status != "playing" || room.Module.Result != nil {
		return nil, nil, 400, fmt.Errorf("无法执行游戏行动")
	}
	actor := seatIndex(room, user.ID)
	if actor < 0 {
		return nil, nil, 400, fmt.Errorf("只有牌桌玩家可以操作游戏")
	}
	if room.Seats[actor].AutoPlay && !s.moduleInputReleaseAllowed(room, actor, input.Version, input.Action, now) {
		return nil, nil, 400, fmt.Errorf("当前由电脑托管，请先取消托管再手动操作")
	}
	manual := !room.Seats[actor].computerControlled()
	combined := manual && slot != nil && module.IsPlayerInput != nil
	atomic := combined && slot.SupportsAtomicInput(*room.Module)
	if input.Version != room.Version {
		allowed := input.Version >= room.SetupVersion && input.Version < room.Version
		if allowed && !atomic {
			allowed = module.AcceptStale != nil
			if allowed {
				match := cloneModuleMatch(*room.Module)
				allowed = module.AcceptStale(moduleContext(room, actor, input.Version, now), match, input.Action)
			}
		}
		if !allowed {
			return nil, nil, 409, fmt.Errorf("局面已更新，请根据最新画面重试")
		}
	}
	next, err = cloneBotRoom(room)
	if err != nil {
		return nil, nil, 500, err
	}
	record, err = json.Marshal(map[string]any{"type": "action", "nonce": input.Nonce, "version": input.Version, "action": input.Action, "appliedAt": now.UnixMilli(), "receivedAt": receivedAt.UnixMilli()})
	if err != nil {
		return nil, nil, 400, err
	}
	ctx := moduleContext(next, actor, input.Version, now)
	ctx.InputReceivedAt = next.gameNow(receivedAt)
	var active bool
	if combined {
		module.Apply = func(c gameapi.Context, v gameapi.Match, a json.RawMessage) (gameapi.Match, error) {
			apply := slot.ApplyInput
			if atomic {
				apply = slot.ApplyInputAtomic
			}
			result, classified, e := apply(c, v, a)
			active = classified
			return result, e
		}
	}
	if err = applyModuleRules(next, module, ctx, input.Action); err != nil {
		if errors.Is(err, studio.ErrStaleInput) {
			return nil, nil, 409, fmt.Errorf("局面已更新，请根据最新画面重试")
		}
		return nil, nil, 400, err
	}
	next.Version++
	next.BotAt = now.Add(900 * time.Millisecond).UnixMilli()
	next.Updated = now.Unix()
	if !combined && manual {
		active = module.IsPlayerInput == nil || module.IsPlayerInput(ctx, cloneModuleMatch(*room.Module), slices.Clone(input.Action))
	}
	if active {
		next.recordPlayerActivity(now)
	}
	return next, record, 200, nil
}
