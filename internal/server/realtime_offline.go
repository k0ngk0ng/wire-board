package server

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/gameapi"
)

const offlineHTTPLease = 5 * time.Second

func (s *Server) trackPlayerConnection(ch chan struct{}, request *http.Request) {
	if s.connectionRequests == nil {
		s.connectionRequests = make(map[chan struct{}]*http.Request)
	}
	s.connectionRequests[ch] = request
}

func (s *Server) offlinePlayerConnected(room *Room) bool {
	for ch, user := range s.connections {
		if len(room.Seats) != 1 || room.Seats[0].ID != user {
			continue
		}
		request := s.connectionRequests[ch]
		if request == nil {
			return true
		}
		if request.Context().Err() == nil {
			if authenticated, err := s.user(request); err == nil && authenticated.ID == user {
				return true
			}
		}
	}
	return false
}

func (s *Server) untrackPlayerConnection(ch chan struct{}, user string, now time.Time) {
	delete(s.connectionRequests, ch)
	room := s.current(user)
	if room != nil && !s.offlinePlayerConnected(room) {
		s.pauseOfflineRoom(room, now)
	}
}

func (s *Server) pauseOfflineRoom(room *Room, now time.Time) bool {
	if !s.modules[room.Kind].PauseWhenOffline || room.Status != "playing" || room.Module == nil || room.Module.Result != nil || room.Loading != nil || room.OfflineAtMS != 0 {
		return false
	}
	next, err := cloneBotRoom(room)
	if err != nil {
		log.Printf("detach offline room %s: %v", room.ID, err)
		return false
	}
	next.OfflineAtMS = now.UnixMilli()
	next.Version++
	next.Updated = now.Unix()
	s.realtimeCheckpoint(room)
	s.rooms[next.ID] = next
	delete(s.deadlineRetries, next.ID)
	s.broadcastGameChange(next)
	return true
}

func (s *Server) pauseOfflineRooms(now time.Time, force bool) {
	for _, room := range s.rooms {
		if !s.modules[room.Kind].PauseWhenOffline || room.OfflineAtMS != 0 || len(room.Seats) != 1 {
			continue
		}
		if !force && (s.offlinePlayerConnected(room) || now.Sub(s.presence[room.Seats[0].ID]) <= offlineHTTPLease) {
			continue
		}
		s.pauseOfflineRoom(room, now)
	}
}

func (s *Server) initializeOfflineRooms(now time.Time) error {
	for _, room := range s.rooms {
		if s.pauseOfflineRoom(room, now) {
			next := s.rooms[room.ID]
			if err := s.save(next); err != nil {
				return err
			}
			s.realtimeSaved(next)
		}
	}
	return nil
}

func restoreOfflineCandidate(candidate *Room, module gameapi.Module, now time.Time) (err error) {
	defer func() {
		if failure := recover(); failure != nil {
			err = fmt.Errorf("offline restore panic: %v", failure)
		}
	}()
	match, err := module.Restore(moduleContext(candidate, -1, candidate.Version, now), *candidate.Module)
	if err != nil {
		return err
	}
	return setModuleResult(candidate, module, match)
}

func (s *Server) resumeOfflinePlayer(request *http.Request) error {
	user, err := s.user(request)
	if err != nil {
		return nil
	}
	for attempt := 0; attempt < 4; attempt++ {
		s.mu.Lock()
		room := s.current(user.ID)
		if room == nil || room.Status != "playing" || room.OfflineAtMS == 0 || !s.modules[room.Kind].PauseWhenOffline {
			s.mu.Unlock()
			return nil
		}
		if now := time.Now(); room.idleExpired(now) {
			err := s.expireIdleRoom(room, now)
			s.mu.Unlock()
			return err
		}
		candidate, err := cloneBotRoom(room)
		module := s.modules[room.Kind]
		version := room.Version
		s.mu.Unlock()
		if err != nil {
			return err
		}
		if err := restoreOfflineCandidate(candidate, module, time.Now()); err != nil {
			return err
		}
		s.mu.Lock()
		if err := request.Context().Err(); err != nil {
			s.mu.Unlock()
			return err
		}
		if authenticated, err := s.user(request); err != nil || authenticated.ID != user.ID {
			s.mu.Unlock()
			return errors.New("offline recovery session expired")
		}
		current := s.rooms[room.ID]
		if current != room || current.Version != version {
			s.mu.Unlock()
			continue
		}
		now := time.Now()
		if room.idleExpired(now) {
			err := s.expireIdleRoom(room, now)
			s.mu.Unlock()
			return err
		}
		candidate.ClockOffsetMS += max(0, now.UnixMilli()-candidate.OfflineAtMS)
		candidate.OfflineAtMS = 0
		candidate.Version++
		candidate.SetupVersion = candidate.Version
		candidate.Updated = now.Unix()
		if err := s.save(candidate); err != nil {
			s.mu.Unlock()
			return err
		}
		s.rooms[candidate.ID] = candidate
		s.realtimeSaved(candidate)
		s.broadcast()
		s.mu.Unlock()
		return nil
	}
	return errors.New("offline room changed during recovery")
}
