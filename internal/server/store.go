package server

import "net/http"

func (s *Server) storeCatalog(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	games := s.availableGames()
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	respond(w, http.StatusOK, map[string]any{"availableGames": games, "version": s.cfg.Version})
}
