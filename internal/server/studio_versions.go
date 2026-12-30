package server

import (
	"database/sql"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"net/http"
)

func setStudioVersion(tx *sql.Tx, p *studio.Project) error {
	_, err := tx.Exec("INSERT INTO studio_active(project,hash) VALUES(?,?) ON CONFLICT(project) DO UPDATE SET hash=excluded.hash", p.Meta.ID, p.Digest)
	return err
}

func (s *Server) studioActivate(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	var req struct {
		Current string `json:"current"`
	}
	if !decode(w, r, &req) {
		return
	}
	if !s.workshop.gate.TryLock() {
		fail(w, 429, "构建中，请稍后重试")
		return
	}
	defer s.workshop.gate.Unlock()
	hash := r.PathValue("hash")
	var owner, identity, status string
	var raw, compiled, report []byte
	err := s.db.QueryRow("SELECT owner,status,identity,source,compiled,report FROM studio_builds WHERE hash=?", hash).Scan(&owner, &status, &identity, &raw, &compiled, &report)
	if err != nil || owner != u.ID {
		fail(w, 403, "仅作者可管理该版本")
		return
	}
	p, out, err := studioArtifact(raw, compiled, hash, identity)
	if err != nil || status != "published" || !s.validStudioProof(p, out, report, owner, true) {
		fail(w, 409, "只能切换到已审核的历史版本")
		return
	}
	s.mu.Lock()
	slot := s.workshop.slots[s.studioKind(p.Meta)]
	s.mu.Unlock()
	if slot == nil || slot.Current().Code != req.Current || req.Current == hash {
		fail(w, 409, "当前版本已变化，请刷新")
		return
	}
	target := slot.Version(hash)
	cold := target == nil
	if cold {
		target, err = loadPublication(r.Context(), p, out)
		if err != nil {
			fail(w, 409, "历史版本加载失败")
			return
		}
		defer func() {
			if cold {
				target.Close()
			}
		}()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err = s.checkStudioTitle(p.Meta); err != nil {
		fail(w, 409, err.Error())
		return
	}
	if err = s.acceptRuntime(target); err != nil {
		fail(w, 409, "目标版本与当前宿主不兼容")
		return
	}
	err = s.adminCommit(u, "studio_switch", s.studioKind(p.Meta), fmt.Sprintf("%s → %s", req.Current, hash), nil, func(tx *sql.Tx) error {
		return setStudioVersion(tx, p)
	}, s.clientIP(r))
	if err != nil {
		fail(w, 500, "切换版本失败")
		return
	}
	cold = false
	s.installRuntime(target)
	s.broadcast()
	respond(w, 200, map[string]any{"active": true, "digest": hash})
}

func (s *Server) studioCover(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	var raw []byte
	if !studio.ValidDigest(hash) || s.db.QueryRow("SELECT b.source,b.hash FROM studio_builds a LEFT JOIN studio_cover_refs c ON a.hash=c.hash JOIN studio_builds b ON b.hash=COALESCE(c.original,a.hash) AND a.owner=b.owner AND a.project=b.project WHERE a.hash=? AND a.status='published' AND b.status='published'", hash).Scan(&raw, &hash) != nil {
		http.NotFound(w, r)
		return
	}
	p, err := studio.ReadProject(raw)
	if err != nil || p.Digest != hash || studio.CheckCover(p) != nil {
		http.NotFound(w, r)
		return
	}
	image := p.Files[studio.CoverFile(p)]
	kind := http.DetectContentType(image)
	if kind != "image/png" && kind != "image/jpeg" && kind != "image/webp" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", kind)
	w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(image)
}
