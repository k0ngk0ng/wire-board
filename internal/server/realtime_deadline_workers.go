package server

import (
	"context"
	"fmt"
	"log"
	"sort"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const deadlineWorkerLimit = 4

func (s *Server) scheduleDeadlineFrames(ctx context.Context, now time.Time) {
	s.scheduleRealtimeFrames(ctx, now, realtimeDeadlineFrames)
}

func (s *Server) scheduleRealtimeFrames(ctx context.Context, now time.Time, cadence realtimeFrameCadence) {
	if ctx.Err() != nil || len(s.deadlineFrames) >= deadlineWorkerLimit {
		return
	}
	if s.deadlineFrames == nil {
		s.deadlineFrames = make(map[string]bool)
		s.deadlineRetries = make(map[string]int)
	}
	for id := range s.deadlineRetries {
		if current := s.rooms[id]; current == nil || current.Status != "playing" {
			delete(s.deadlineRetries, id)
		}
	}
	var ready []*Room
	for _, room := range s.rooms {
		module := s.modules[room.Kind]
		if module.RealtimeDeadlineFrames == (cadence == realtimeDeadlineFrames) && !s.deadlineFrames[room.ID] && realtimeFrameDue(room, module, now) && !room.idleExpired(now) {
			ready = append(ready, room)
		}
	}
	sort.Slice(ready, func(i, j int) bool {
		a, b := ready[i], ready[j]
		dueA, dueB := a.Module.SystemDeadline+a.ClockOffsetMS, b.Module.SystemDeadline+b.ClockOffsetMS
		return dueA < dueB || dueA == dueB && a.ID < b.ID
	})
	for _, room := range ready {
		if len(s.deadlineFrames) >= deadlineWorkerLimit {
			break
		}
		s.dispatchRealtimeFrame(ctx, room)
	}
}

func (s *Server) dispatchRealtimeFrame(ctx context.Context, room *Room) {
	gate := s.roomExecution(room.ID)
	if !gate.TryLock() {
		s.deferStudioDeadline(ctx, room)
		return
	}
	detached, err := cloneBotRoom(room)
	if err != nil {
		gate.Unlock()
		log.Printf("detach realtime frame room %s: %v", room.ID, err)
		return
	}
	s.deadlineFrames[room.ID] = true
	s.deadlineWG.Add(1)
	module := s.modules[room.Kind]
	go func() {
		defer gate.Unlock()
		s.runDeadlineFrame(ctx, room.ID, room, detached, module)
	}()
}

func (s *Server) deferStudioDeadline(ctx context.Context, room *Room) {
	if s.workshop == nil || s.workshop.slots[room.Kind] == nil {
		return
	}
	id, kind, match := room.ID, room.Kind, room.MatchID
	setup, version := room.SetupVersion, room.Version
	slot := s.workshop.slots[kind]
	s.inputMu.Lock()
	defer s.inputMu.Unlock()
	if queue := s.inputQueues[id]; queue != nil {
		queue.resumeDeadline = func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			current := s.rooms[id]
			if ctx.Err() != nil || len(s.deadlineFrames) >= deadlineWorkerLimit || s.deadlineFrames[id] || current == nil || current.Kind != kind || s.workshop.slots[kind] != slot || current.MatchID != match || current.SetupVersion != setup || current.Version < version {
				return
			}
			now := time.Now()
			if realtimeFrameDue(current, s.modules[kind], now) && !current.idleExpired(now) {
				s.dispatchRealtimeFrame(ctx, current)
			}
		}
	}
}

func (s *Server) runDeadlineFrame(ctx context.Context, id string, base, candidate *Room, module gameapi.Module) {
	defer s.deadlineWG.Done()
	now := time.Now()
	version, matchID := candidate.Version, candidate.MatchID
	yieldRequested := func() bool {
		if ctx.Err() != nil {
			return true
		}
		s.inputMu.Lock()
		defer s.inputMu.Unlock()
		return s.inputQueues[id] != nil
	}
	event, err := computeDeadlineFrame(candidate, module, now, yieldRequested)
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.deadlineFrames, id)
	if ctx.Err() != nil {
		return
	}
	current := s.rooms[id]
	if current != base || current.Version != version || current.MatchID != matchID || !s.modules[current.Kind].Realtime {
		if current != nil && current.Status == "playing" && current.OfflineAtMS == 0 && current.MatchID == matchID {
			s.deadlineRetries[id]++
		} else {
			delete(s.deadlineRetries, id)
		}
		return
	}
	delete(s.deadlineRetries, id)
	if err == nil {
		err = s.commitRealtimeModuleFrame(current, candidate, event, now)
	}
	if err != nil {
		log.Printf("realtime deadline frame room %s: %v", id, err)
	}
}

func computeDeadlineFrame(candidate *Room, module gameapi.Module, now time.Time, yieldRequested func() bool) (event realtimeFrame, err error) {
	defer func() {
		if failure := recover(); failure != nil {
			err = fmt.Errorf("realtime rule panic: %v", failure)
		}
	}()
	return computeRealtimeModuleFrame(candidate, module, now, yieldRequested)
}
