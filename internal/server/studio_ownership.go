package server

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"unicode"

	"github.com/k0ngk0ng/wire-board/internal/studio"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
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
		if strings.HasPrefix(project, "ugc_") {
			return "taken", nil
		}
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

func (s *Server) activeArtwork(actor, id string) string {
	var hash string
	if s.db.QueryRow("SELECT COALESCE(c.original,b.hash) FROM studio_active a JOIN studio_builds b ON b.hash=a.hash LEFT JOIN studio_cover_refs c ON c.hash=b.hash WHERE a.project=? AND b.project=? AND b.owner=? AND b.status='published'", id, id, actor).Scan(&hash) != nil {
		return ""
	}
	return hash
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
	s.mu.Lock()
	err = s.checkStudioTitle(p.Meta)
	s.mu.Unlock()
	if err != nil {
		fail(w, 409, err.Error())
		return false
	}
	if publish && (p.Meta.Cover != "" || s.activeArtwork(actor, p.Meta.ID) == "") {
		if err := studio.CheckCover(p); err != nil {
			fail(w, 400, err.Error())
			return false
		}
	}
	return true
}

func canReviewStudio(role, actor, owner string) bool {
	return actor != "" && owner != "" && (role == "superadmin" || role == "admin" && actor != owner)
}

func studioTitle(title string) string {
	folded := cases.Fold().String(norm.NFKC.String(title))
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.IsControl(r) || unicode.In(r, unicode.Cf, unicode.Variation_Selector) {
			return -1
		}
		return r
	}, folded)
}

func (s *Server) studioKind(m studio.Spec) string {
	if id := s.workshop.originals[m.Kind()]; id != "" {
		return id
	}
	return m.Kind()
}

func (s *Server) checkStudioTitle(m studio.Spec) error {
	id := s.studioKind(m)
	name := studioTitle(m.Title)
	if name == "" {
		return errors.New("project.title 请填写有效游戏名称")
	}
	if original, ok := s.workshop.builtins[id]; ok && (m.Source != id || original.Name != m.Title) {
		return errors.New("project.owner 原作更新必须沿用游戏来源和名称")
	}
	taken := errors.New("project.title 已有同名游戏。更新请打开原作者的工程，新作请修改游戏名称")
	for key, title := range s.gameNames {
		if key != id && studioTitle(title) == name {
			return taken
		}
	}
	query := "SELECT title FROM studio_builds WHERE status='pending' AND project<>?1"
	if len(s.workshop.templates) > 0 {
		query += " UNION ALL SELECT title FROM studio_jobs WHERE state IN ('queued','running') AND project<>?1"
	}
	rows, err := s.db.Query(query, m.ID)
	unavailable := errors.New("无法核对游戏名称，请稍后重试")
	if err != nil {
		return unavailable
	}
	defer rows.Close()
	for rows.Next() {
		var title string
		if rows.Scan(&title) != nil {
			return unavailable
		}
		if studioTitle(title) == name {
			return taken
		}
	}
	if rows.Err() != nil {
		return unavailable
	}
	return nil
}
