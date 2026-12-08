package server

import "sync"

func (s *Server) roomExecution(id string) *sync.Mutex {
	s.roomWorkMu.Lock()
	defer s.roomWorkMu.Unlock()
	if s.roomWork == nil {
		s.roomWork = make(map[string]*sync.Mutex)
	}
	gate := s.roomWork[id]
	if gate == nil {
		gate = &sync.Mutex{}
		s.roomWork[id] = gate
	}
	return gate
}
