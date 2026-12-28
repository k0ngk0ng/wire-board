package server

import (
	"database/sql"
	"errors"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
)

func (s *Server) studioRelationship(actor, project string) (string, error) {
	if project == "" {
		return "", nil
	}
	s.mu.Lock()
	builtin := s.gameNames[project] != ""
	s.mu.Unlock()
	if builtin {
		return "taken", nil
	}
	var owner string
	err := s.db.QueryRow("SELECT owner FROM studio_builds WHERE project=? ORDER BY status='checked', rowid DESC LIMIT 1", project).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) && len(s.workshop.templates) > 0 {
		err = s.db.QueryRow("SELECT owner FROM studio_jobs WHERE project=? AND state IN ('queued','running')", project).Scan(&owner)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "new", nil
	}
	if err != nil {
		return "", err
	}
	if actor != owner {
		return "taken", nil
	}
	return "owner", nil
}

func (s *Server) authorizeStudio(w http.ResponseWriter, actor string, p *studio.Project, publish bool) bool {
	relation, err := s.studioRelationship(actor, p.Meta.ID)
	if err != nil {
		fail(w, 500, "无法核对作品归属")
		return false
	}
	if relation == "taken" {
		fail(w, 403, "project.owner 只有作者能更新原作，请另存为新作")
		return false
	}
	if publish {
		if err := studio.CheckCover(p); err != nil {
			fail(w, 400, err.Error())
			return false
		}
	}
	return true
}
