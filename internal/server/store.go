package server

import "net/http"

func (s *Server) storeCatalog(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	games := s.availableGames()
	items := s.studioCatalog()
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	body := map[string]any{"availableGames": games, "version": s.cfg.Version}
	if s.library != nil {
		body["libraryRequired"] = true
	}
	if len(items) > 0 {
		body["studioGames"] = items
	}
	respond(w, http.StatusOK, body)
}
