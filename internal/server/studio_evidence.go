package server

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func studioFailureEvidence(p *studio.Project, out studio.Output, report *studio.FluencyReport) ([]byte, []byte, error) {
	if report == nil {
		return nil, nil, nil
	}
	if p == nil || p.Meta.Fluency == nil || report.Revision != 1 || report.Source != p.Digest || out.Digest != p.Digest || report.Identity != out.Identity() || !studio.PinnedImage(out.Toolchain) || report.Toolchain != out.Toolchain || report.Scenario != p.Meta.Fluency.Digest() || report.Seed != p.Meta.Fluency.Seed || report.Samples != report.SampleDigest() || len(report.Cases) > 6 {
		return nil, nil, errors.New("fluency.evidence 失败证据与源码、产物或场景不匹配")
	}
	raw, err := json.Marshal(report)
	if err != nil || len(raw) > 8<<20 {
		return nil, nil, errors.New("fluency.evidence 失败证据超过8MiB或无法封存")
	}
	metrics, err := json.Marshal(studio.SummarizeFluency(report, p.Meta.Fluency.Hz))
	if err != nil || len(metrics) > 8192 {
		return nil, nil, errors.New("fluency.evidence 指标摘要无效")
	}
	return raw, metrics, nil
}

func (s *Server) studioEvidence(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	hash := r.PathValue("hash")
	if !studio.ValidDigest(hash) {
		http.NotFound(w, r)
		return
	}
	var owner, digest string
	var size int
	if s.db.QueryRow("SELECT owner,evidence_hash,length(evidence) FROM studio_jobs WHERE hash=? AND state='failed' AND evidence_hash<>''", hash).Scan(&owner, &digest, &size) != nil {
		http.NotFound(w, r)
		return
	}
	role := s.role(u.ID)
	if owner != u.ID && role != "admin" && role != "superadmin" {
		http.NotFound(w, r)
		return
	}
	if size < 1 || size > 8<<20 || !studio.ValidDigest(digest) {
		fail(w, 500, "流畅度证据大小或摘要无效")
		return
	}
	var data []byte
	if s.db.QueryRow("SELECT evidence FROM studio_jobs WHERE hash=? AND state='failed' AND evidence_hash=?", hash, digest).Scan(&data) != nil || len(data) != size || studio.Digest(data) != digest {
		fail(w, 500, "流畅度证据校验失败")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Content-SHA256", digest)
	w.Header().Set("Content-Disposition", `attachment; filename="fluency-`+hash+`.json"`)
	w.Write(data)
}
