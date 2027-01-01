package server

import (
	"net/http"
	"strings"
)

type studioProgressItem struct {
	Project  string `json:"project"`
	Title    string `json:"title"`
	Version  string `json:"version"`
	Digest   string `json:"digest"`
	Status   string `json:"status"`
	Reason   string `json:"reason"`
	Active   bool   `json:"active"`
	Evidence bool   `json:"evidence,omitempty"`
}

func (s *Server) studioProgress(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	user, ok := s.needUser(w, r)
	if !ok {
		return
	}
	query := `SELECT b.project,b.title,b.version,b.hash,b.status,b.reason,b.created,b.rowid AS seq,EXISTS(SELECT 1 FROM studio_active a WHERE a.hash=b.hash) AS active,0 AS evidence
 FROM studio_builds b WHERE b.owner=?1 AND b.status IN ('pending','published','rejected')`
	if len(s.workshop.templates) > 0 {
		query += ` UNION ALL SELECT project,coalesce(nullif(title,''),project),version,hash,state,reason,created,rowid AS seq,0 AS active,evidence_hash<>'' AS evidence FROM studio_jobs WHERE owner=?1`
	}
	rows, err := s.db.Query(`WITH all_records AS (`+query+`), ordered AS (
 SELECT *,status IN ('queued','running','pending') AS waiting FROM all_records
	 ) SELECT project,title,version,hash,status,reason,active,evidence FROM ordered
 ORDER BY waiting DESC,created DESC,seq DESC LIMIT 100`, user.ID)
	if err != nil {
		fail(w, 500, "无法读取审核进度")
		return
	}
	defer rows.Close()
	items := []studioProgressItem{}
	for rows.Next() {
		var row studioProgressItem
		if rows.Scan(&row.Project, &row.Title, &row.Version, &row.Digest, &row.Status, &row.Reason, &row.Active, &row.Evidence) != nil {
			fail(w, 500, "无法读取审核记录")
			return
		}
		if len(row.Reason) > 4096 {
			row.Reason = strings.ToValidUTF8(row.Reason[:4096], "") + "…"
		}
		items = append(items, row)
	}
	if rows.Err() != nil {
		fail(w, 500, "读取审核进度失败")
		return
	}
	respond(w, 200, map[string]any{"user": user.Name, "items": items})
}

func (s *Server) studioAwaitingReview(w http.ResponseWriter, project string) bool {
	var waiting bool
	if s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM studio_builds WHERE project=? AND status='pending')", project).Scan(&waiting) != nil {
		fail(w, 500, "无法核对作品审核状态")
		return true
	}
	if waiting {
		fail(w, 409, "这款游戏正在等待审核，请先查看审核进度")
	}
	return waiting
}
