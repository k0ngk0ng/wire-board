package server

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"log"
	"time"
)

func (s *Server) commitRealtimeInputs(roomID string, jobs []*queuedRealtimeInput) {
	gate := s.roomExecution(roomID)
	gate.Lock()
	defer gate.Unlock()
	for attempt := 0; attempt < 4; attempt++ {
		answers, committed := s.realtimeInputAttempt(roomID, jobs)
		if committed {
			for index, job := range jobs {
				job.result <- answers[index]
			}
			return
		}
	}
	for _, job := range jobs {
		job.result <- streamAck{Type: "ack", Nonce: job.input.Nonce, Status: 409, Error: "房间状态已更新，请重新同步"}
	}
}

func (s *Server) realtimeInputAttempt(roomID string, jobs []*queuedRealtimeInput) ([]streamAck, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	answers := make([]streamAck, len(jobs))
	for index, job := range jobs {
		answers[index] = streamAck{Type: "ack", Nonce: job.input.Nonce, Status: 500, Error: "保存失败，操作未生效，请重试"}
	}
	original := s.rooms[roomID]
	candidate := original
	version := 0
	critical, deferredOnly := false, true
	var checkpoint *realtimeCheckpoint
	if original != nil {
		version = original.Version
		checkpoint = s.realtimeCheckpoint(original)
		var err error
		candidate, err = cloneBotRoom(original)
		if err != nil {
			return answers, true
		}
	}
	validBase := func() bool {
		return s.rooms[roomID] == original && (original == nil || original.Version == version)
	}
	entries := []realtimeJournalEntry{}
	duplicates := map[realtimeNonce]int{}
	dependent := map[int]int{}
	for index, job := range jobs {
		if job.request.Context().Err() != nil {
			answers[index].Status, answers[index].Error = 499, "连接已中断，请重新同步"
			continue
		}
		user, err := s.user(job.request)
		if err != nil || user.ID != job.userID {
			answers[index].Status, answers[index].Error = 401, "请先登录"
			continue
		}
		if candidate == nil {
			answers[index].Status, answers[index].Error = 404, "房间不存在"
			continue
		}
		if job.input.ServerInstance != "" && job.input.ServerInstance != s.instance {
			answers[index].Status, answers[index].Error = 409, "服务器已重启，请重新同步后操作"
			continue
		}
		key := realtimeNonce{user.ID, job.input.Nonce}
		if earlier, ok := duplicates[key]; ok {
			dependent[index] = earlier
			continue
		}
		if prior, ok := checkpoint.receipts[key]; ok {
			prior.Durable = prior.Version <= checkpoint.savedVersion
			answers[index] = prior
			continue
		}
		var slot *studio.Slot
		if s.workshop != nil {
			slot = s.workshop.slots[candidate.Kind]
		}
		s.mu.Unlock()
		next, record, status, err := s.prepareRealtimeInput(candidate, slot, user, job.input, time.Now(), job.receivedAt)
		deferred := err == nil && deferredRealtimeInput(s.moduleSnapshot(candidate.Kind), candidate, next, job.input.Action)
		s.mu.Lock()
		if !validBase() {
			return nil, false
		}
		if err != nil {
			answers[index].Status, answers[index].Error = status, err.Error()
			continue
		}
		deferredOnly = deferredOnly && deferred
		critical = critical || realtimeCritical(candidate, next)
		candidate = next
		entries = append(entries, realtimeJournalEntry{job: job, version: next.Version, record: record, at: next.Updated})
		duplicates[key] = index
	}
	if len(entries) > 0 {
		var snapshot []byte
		var err error
		if critical {
			s.mu.Unlock()
			snapshot, err = json.Marshal(candidate)
			s.mu.Lock()
			if !validBase() {
				return nil, false
			}
		}
		for _, entry := range entries {
			job := entry.job
			if job.request.Context().Err() != nil {
				return nil, false
			}
			if user, authErr := s.user(job.request); authErr != nil || user.ID != job.userID {
				return nil, false
			}
		}
		if critical && err == nil {
			err = s.persistRealtimeInputBatch(original, candidate, snapshot, entries)
		}
		if err != nil {
			log.Printf("save realtime input batch room %s: %v", roomID, err)
		} else {
			s.rooms[roomID] = candidate
			if critical {
				s.realtimeSaved(candidate)
			}
			for _, entry := range entries {
				key := realtimeNonce{entry.job.userID, entry.job.input.Nonce}
				ack := streamAck{Type: "ack", Nonce: entry.job.input.Nonce, Status: 200, Version: entry.version, Durable: critical}
				answers[duplicates[key]] = ack
				checkpoint.remember(key, ack)
			}
			if deferredOnly && !critical {
				s.cancelStaleBotSearches()
			} else {
				s.broadcastGameChange(candidate)
			}
		}
	}
	for index, earlier := range dependent {
		answers[index] = answers[earlier]
	}
	return answers, true
}
