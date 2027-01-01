package server

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type pipelineTicket struct {
	ID, Lease, Digest string
	Source, Template  []byte
}
type pipelineResult struct {
	Lease, Digest, Rebuilt, Reason string
	Moves                          int
	Room                           bool
	Output                         studio.Output
	Realtime                       bool
	Fluency                        *studio.FluencyReport
}
type pipelineRecord struct {
	Project     string                  `json:"project"`
	Title       string                  `json:"title"`
	Author      string                  `json:"author"`
	Digest      string                  `json:"digest"`
	Version     string                  `json:"version"`
	Status      string                  `json:"status"`
	Reason      string                  `json:"reason"`
	Evidence    bool                    `json:"evidence,omitempty"`
	Performance []studio.FluencyMetrics `json:"performance,omitempty"`
}

func (s *Server) initPipeline() error {
	cfg := s.cfg
	if cfg.StudioActions == "" && cfg.StudioCatalog == "" && cfg.StudioDispatch == "" {
		return nil
	}
	if len(cfg.StudioActions) < 32 || len(cfg.StudioToken) < 32 || cfg.StudioActions == cfg.StudioToken || cfg.StudioURL != "" || !filepath.IsAbs(cfg.StudioCatalog) {
		return errors.New("工作室队列配置无效")
	}
	raw, err := os.ReadFile(filepath.Join(cfg.StudioCatalog, "catalog.json"))
	var list []studio.Template
	if err != nil || json.Unmarshal(raw, &list) != nil || len(list) == 0 {
		return errors.New("工作室目录缺失")
	}
	s.workshop.templates = map[string]studio.Template{}
	for _, item := range list {
		if item.ID != item.Source || studio.CheckSpec(item.Spec) != nil || !studio.ValidDigest(item.Digest) {
			return errors.New("工作室模板登记无效")
		}
		s.workshop.templates[item.Source] = item
		if _, err := s.pipelineTemplate(item.Source); err != nil {
			return err
		}
	}
	_, err = s.db.Exec(`CREATE TABLE IF NOT EXISTS studio_jobs(
 id TEXT PRIMARY KEY,hash TEXT UNIQUE NOT NULL,owner TEXT NOT NULL,project TEXT NOT NULL,version TEXT NOT NULL,
 state TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',source BLOB,created INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0,lease TEXT NOT NULL DEFAULT '',expires INTEGER NOT NULL DEFAULT 0);
 CREATE UNIQUE INDEX IF NOT EXISTS studio_ongoing ON studio_jobs(project) WHERE state IN ('queued','running');
 CREATE INDEX IF NOT EXISTS studio_by_user ON studio_jobs(owner,created);`)
	if err != nil {
		return err
	}
	for _, field := range []struct{ name, definition string }{{"title", "TEXT NOT NULL DEFAULT ''"}, {"evidence", "BLOB"}, {"evidence_hash", "TEXT NOT NULL DEFAULT ''"}, {"metrics", "BLOB"}} {
		var found bool
		if err = s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info('studio_jobs') WHERE name=?)", field.name).Scan(&found); err != nil {
			return err
		}
		if !found {
			if _, err = s.db.Exec("ALTER TABLE studio_jobs ADD COLUMN " + field.name + " " + field.definition); err != nil {
				return err
			}
		}
	}
	return err
}

func (s *Server) pipelineTemplate(id string) ([]byte, error) {
	row, ok := s.workshop.templates[id]
	if !ok {
		return nil, errors.New("原工程未开放")
	}
	data, err := os.ReadFile(filepath.Join(s.cfg.StudioCatalog, id+".zip"))
	if err != nil || len(data) != row.Bytes || studio.Digest(data) != row.Digest {
		return nil, errors.New("模板内容校验失败")
	}
	return data, nil
}

func (s *Server) pipelineRoutes(mux *http.ServeMux) {
	if len(s.workshop.templates) == 0 {
		return
	}
	mux.HandleFunc("POST /api/studio/queue/{hash}", s.queueStudio)
	mux.HandleFunc("GET /api/studio/evidence/{hash}", s.studioEvidence)
	for path, handle := range map[string]http.HandlerFunc{
		"GET /api/studio/ci/ready":        s.pipelineReady,
		"POST /api/studio/ci/claim":       s.pipelineClaim,
		"POST /api/studio/ci/result/{id}": s.pipelineFinish,
	} {
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+s.cfg.StudioActions)) != 1 {
				http.NotFound(w, r)
				return
			}
			handle(w, r)
		})
	}
}

func (s *Server) pipelineHistory(owner, project string, reviewer bool) ([]pipelineRecord, error) {
	jobs := []pipelineRecord{}
	if len(s.workshop.templates) == 0 {
		return jobs, nil
	}
	rows, err := s.db.Query("SELECT j.hash,j.version,j.state,j.reason,j.evidence_hash<>'',j.metrics,j.project,coalesce(nullif(j.title,''),j.project),u.name FROM studio_jobs j JOIN users u ON u.id=j.owner WHERE (j.owner=? OR ?) AND (?='' OR j.project=?) ORDER BY j.created DESC,j.rowid DESC LIMIT 15", owner, reviewer, project, project)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var row pipelineRecord
		var metrics []byte
		if err = rows.Scan(&row.Digest, &row.Version, &row.Status, &row.Reason, &row.Evidence, &metrics, &row.Project, &row.Title, &row.Author); err != nil {
			return nil, err
		}
		if len(metrics) > 8192 || len(metrics) > 0 && json.Unmarshal(metrics, &row.Performance) != nil {
			return nil, errors.New("流畅度指标损坏")
		}
		jobs = append(jobs, row)
	}
	return jobs, rows.Err()
}

func (s *Server) pipelineAllowed(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return studio.Starter(id) || s.gameNames[id] != "" && !s.hiddenGames[id]
}

func (s *Server) expireJobs(now int64) error {
	_, err := s.db.Exec("UPDATE studio_jobs SET state='failed',reason='复验超时，请重新提交',lease='',source=NULL WHERE (state='running' AND expires<=? AND attempts>=3) OR (state='queued' AND created<?)", now, now-86400)
	if err == nil {
		_, err = s.db.Exec("DELETE FROM studio_jobs WHERE state='failed' AND created<?", now-7*86400)
	}
	return err
}

func (s *Server) queueStudio(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	if !s.workshop.gate.TryLock() {
		fail(w, 429, "平台正处理其他提交，请稍后重试")
		return
	}
	defer s.workshop.gate.Unlock()
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, studio.MaxArchive))
	if err != nil {
		fail(w, 413, "工程超过 24 MB")
		return
	}
	hash := studio.Digest(body)
	if hash != r.PathValue("hash") {
		fail(w, 409, "工程已变化，请重新检查")
		return
	}
	p, err := studio.ReadProject(body)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	meta := p.Meta
	if meta.Source == "realtime" {
		if err = meta.Fluency.Validate(meta); err != nil {
			fail(w, 400, err.Error())
			return
		}
	}
	if !s.pipelineAllowed(meta.Source) {
		fail(w, 403, "工程来源暂未开放")
		return
	}
	original, err := s.pipelineTemplate(meta.Source)
	if err != nil {
		fail(w, 409, err.Error())
		return
	}
	base, err := studio.ReadProject(original)
	if err != nil {
		fail(w, 500, "模板不可用")
		return
	}
	if err = studio.CheckProject(base, p); err != nil {
		fail(w, 400, err.Error())
		return
	}
	now := time.Now().Unix()
	if s.expireJobs(now) != nil {
		fail(w, 500, "无法读取队列")
		return
	}
	var author, status, prior string
	err = s.db.QueryRow("SELECT owner,state,hash FROM studio_jobs WHERE project=? AND state IN ('queued','running')", meta.ID).Scan(&author, &status, &prior)
	if err == nil {
		if author != u.ID {
			fail(w, 403, "此作品已有其他作者提交")
			return
		}
		if prior != hash {
			fail(w, 409, "此作品已有版本正在复验，请等待结果")
			return
		}
		respond(w, 202, map[string]string{"digest": hash, "status": status})
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		fail(w, 500, "无法查询提交")
		return
	}
	err = s.db.QueryRow("SELECT owner,status,hash FROM studio_builds WHERE project=? AND version=?", meta.ID, meta.Version).Scan(&author, &status, &prior)
	if err == nil {
		if author != u.ID {
			fail(w, 403, "版本属于其他作者")
			return
		}
		if prior == hash && (status == "pending" || status == "published") {
			respond(w, 200, map[string]string{"digest": hash, "status": status})
			return
		}
		fail(w, 409, "版本已封存，请提高版本号")
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		fail(w, 500, "无法读取版本")
		return
	}
	if !s.authorizeStudio(w, u.ID, p, true) || s.studioAwaitingReview(w, meta.ID) {
		return
	}
	owner, previous, err := s.studioHistory(meta.ID)
	if err != nil {
		fail(w, 500, "无法核对作者")
		return
	}
	if owner != "" && owner != u.ID {
		fail(w, 403, "作品标识已被占用")
		return
	}
	if previous != "" && !studio.Newer(previous, meta.Version) {
		fail(w, 409, "请提高版本号")
		return
	}
	var active, total, recent, pending int
	if s.db.QueryRow("SELECT count(*) FILTER(WHERE owner=? AND state!='failed'), count(*) FILTER(WHERE state!='failed'), count(*) FILTER(WHERE owner=? AND created>=?), (SELECT count(*) FROM studio_builds WHERE owner=? AND status='pending') FROM studio_jobs", u.ID, u.ID, now-3600, u.ID).Scan(&active, &total, &recent, &pending) != nil || active >= 2 || total >= 20 || recent >= 6 || pending >= 15 {
		fail(w, 429, "复验队列已满或提交过于频繁，请稍后重试")
		return
	}
	id := randomID(16)
	created, err := s.db.Exec("INSERT INTO studio_jobs(id,hash,owner,project,version,state,source,created,title) VALUES(?,?,?,?,?,'queued',?,?,?) ON CONFLICT(hash) DO UPDATE SET id=excluded.id,title=excluded.title,state='queued',created=excluded.created,attempts=0,reason='',source=excluded.source,evidence=NULL,evidence_hash='',metrics=NULL WHERE state='failed' AND owner=excluded.owner", id, hash, u.ID, meta.ID, meta.Version, body, now, meta.Title)
	if err != nil {
		fail(w, 409, "无法封存提交")
		return
	}
	if count, err := created.RowsAffected(); err != nil || count != 1 {
		fail(w, 409, "原包已有其他提交，请核对作者和版本")
		return
	}
	if s.cfg.StudioDispatch != "" {
		go dispatchStudio(s.cfg.StudioDispatch)
	}
	respond(w, 202, map[string]string{"digest": hash, "status": "queued"})
}

func dispatchStudio(token string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.github.com/repos/k0ngk0ng/wire-board/actions/workflows/studio-verify.yml/dispatches", strings.NewReader(`{"ref":"main"}`))
	if err != nil {
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	if res, err := client.Do(req); err == nil {
		res.Body.Close()
	}
}

const claimable = "(state='queued' OR (state='running' AND expires<=? AND attempts<3))"

func (s *Server) pipelineReady(w http.ResponseWriter, r *http.Request) {
	now := time.Now().Unix()
	if s.expireJobs(now) != nil {
		fail(w, 500, "队列不可用")
		return
	}
	var n int
	if s.db.QueryRow("SELECT count(*) FROM studio_jobs WHERE "+claimable, now).Scan(&n) != nil {
		fail(w, 500, "无法读取队列")
		return
	}
	if n == 0 {
		w.WriteHeader(204)
		return
	}
	respond(w, 200, map[string]bool{"ready": true})
}

func (s *Server) pipelineClaim(w http.ResponseWriter, r *http.Request) {
	s.workshop.gate.Lock()
	defer s.workshop.gate.Unlock()
	now := time.Now().Unix()
	if s.expireJobs(now) != nil {
		fail(w, 500, "无法读取队列")
		return
	}
	var ticket pipelineTicket
	err := s.db.QueryRow("SELECT id,hash,source FROM studio_jobs WHERE "+claimable+" ORDER BY created,rowid LIMIT 1", now).Scan(&ticket.ID, &ticket.Digest, &ticket.Source)
	if errors.Is(err, sql.ErrNoRows) {
		w.WriteHeader(204)
		return
	}
	if err != nil {
		fail(w, 500, "无法取得复验任务")
		return
	}
	project, err := studio.ReadProject(ticket.Source)
	if err != nil || project.Digest != ticket.Digest {
		fail(w, 500, "工程封存校验失败")
		return
	}
	ticket.Template, err = s.pipelineTemplate(project.Meta.Source)
	if err != nil {
		fail(w, 500, "模板校验失败")
		return
	}
	ticket.Lease = randomID(32)
	res, err := s.db.Exec("UPDATE studio_jobs SET state='running',lease=?,expires=?,attempts=attempts+1 WHERE id=? AND "+claimable, digest(ticket.Lease), now+15*60, ticket.ID, now)
	if err != nil {
		fail(w, 500, "复验任务领取失败")
		return
	}
	if n, _ := res.RowsAffected(); n != 1 {
		w.WriteHeader(204)
		return
	}
	respond(w, 200, ticket)
}

func (s *Server) pipelineFinish(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, studio.MaxOutput+(8<<20))
	var result pipelineResult
	if !decode(w, r, &result) {
		return
	}
	s.workshop.gate.Lock()
	defer s.workshop.gate.Unlock()
	id := r.PathValue("id")
	now := time.Now().Unix()
	var raw []byte
	var owner string
	err := s.db.QueryRow("SELECT source,owner FROM studio_jobs WHERE id=? AND hash=? AND lease=? AND state='running' AND expires>?", id, result.Digest, digest(result.Lease), now).Scan(&raw, &owner)
	if err != nil {
		fail(w, 409, "任务票据无效")
		return
	}
	p, err := studio.ReadProject(raw)
	if err != nil || p.Digest != result.Digest {
		fail(w, 409, "任务摘要不匹配")
		return
	}
	if !s.pipelineAllowed(p.Meta.Source) {
		result.Reason = "原工程已停止开放"
	}
	s.mu.Lock()
	conflict := s.checkStudioTitle(p.Meta)
	s.mu.Unlock()
	if conflict != nil {
		result.Reason = conflict.Error()
	}
	if result.Reason != "" {
		evidence, metrics, err := studioFailureEvidence(p, result.Output, result.Fluency)
		if err != nil {
			fail(w, 409, err.Error())
			return
		}
		evidenceHash := ""
		if len(evidence) > 0 {
			evidenceHash = studio.Digest(evidence)
		}
		reason := []rune(result.Reason)
		_, err = s.db.Exec("UPDATE studio_jobs SET state='failed',source=NULL,lease='',reason=?,evidence=?,evidence_hash=?,metrics=? WHERE id=?", string(reason[:min(len(reason), 3000)]), evidence, evidenceHash, metrics, id)
		if err != nil {
			fail(w, 500, "无法记录验证结果")
			return
		}
		w.WriteHeader(204)
		return
	}
	out := result.Output
	if !result.Room || out.Digest != result.Digest || len(out.Program) == 0 || len(out.Board) == 0 || out.Identity() != result.Rebuilt {
		fail(w, 409, "复验结果不完整")
		return
	}
	if result.Realtime || p.Meta.Source == "realtime" || result.Fluency != nil {
		if err = studio.ValidateFluency(p, out, result.Fluency); err != nil {
			fail(w, 409, err.Error())
			return
		}
	}
	proof := s.studioMeasuredProof(p, out, result.Moves, owner, true, result.Fluency)
	if !s.validStudioAdmission(p, out, proof, owner, true) {
		fail(w, 409, "产物凭据无效")
		return
	}
	compiled, err := json.Marshal(out)
	if err != nil || len(compiled) > studio.MaxOutput {
		fail(w, 409, "产物无效")
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		fail(w, 500, "无法保存复验结果")
		return
	}
	defer tx.Rollback()
	_, err = tx.Exec("INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,'pending',?,?,?,?,?)", p.Digest, p.Meta.ID, p.Meta.Version, p.Meta.Title, owner, result.Rebuilt, proof, raw, compiled, now)
	if err == nil {
		_, err = tx.Exec("DELETE FROM studio_jobs WHERE id=?", id)
	}
	if err != nil || tx.Commit() != nil {
		fail(w, 500, "无法提交审核")
		return
	}
	w.WriteHeader(204)
}
