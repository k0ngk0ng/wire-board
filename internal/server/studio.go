package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

const studioUploadLimit = studio.MaxArchive

type workshop struct {
	originals map[string]string
	builtins  map[string]gameapi.Module
	coverRefs map[string]string
	templates map[string]studio.Template
	previewMu sync.Mutex
	previews  map[string]*playSession
	tests     map[string]*studioTest
	client    studio.Remote
	slots     map[string]*studio.Slot
	gate      sync.Mutex
	frames    studioFrameCache
}
type submission struct {
	CanReview bool            `json:"canReview"`
	Active    bool            `json:"active"`
	Digest    string          `json:"digest"`
	Project   string          `json:"project"`
	Title     string          `json:"title"`
	Version   string          `json:"version"`
	Author    string          `json:"author"`
	Owner     string          `json:"-"`
	Status    string          `json:"status"`
	Report    json.RawMessage `json:"report"`
	Reason    string          `json:"reason"`
	Identity  string          `json:"identity"`
}

func (s *Server) initStudio() error {
	client := studio.Remote{URL: s.cfg.StudioURL, Token: s.cfg.StudioToken}
	if !client.Enabled() && (client.URL != "" || client.Token != "" && s.cfg.StudioActions == "") {
		return errors.New("工作室服务配置不完整")
	}
	s.workshop = &workshop{coverRefs: map[string]string{}, tests: map[string]*studioTest{}, previews: map[string]*playSession{}, client: client, slots: map[string]*studio.Slot{}}
	if err := s.initPlayerData(); err != nil {
		return err
	}
	if err := s.initPipeline(); err != nil {
		return err
	}
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS studio_builds(hash TEXT PRIMARY KEY, project TEXT NOT NULL, version TEXT NOT NULL, title TEXT NOT NULL, owner TEXT NOT NULL, status TEXT NOT NULL, identity TEXT NOT NULL, report BLOB NOT NULL, reason TEXT NOT NULL DEFAULT '',source BLOB NOT NULL, compiled BLOB NOT NULL, created INTEGER NOT NULL, UNIQUE(project,version)); CREATE INDEX IF NOT EXISTS studio_history ON studio_builds(owner,status);
CREATE TABLE IF NOT EXISTS studio_builds_rev(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL);
INSERT OR IGNORE INTO studio_builds_rev(id,rev) VALUES(1,0);
CREATE TRIGGER IF NOT EXISTS studio_builds_rev_ins AFTER INSERT ON studio_builds BEGIN UPDATE studio_builds_rev SET rev=rev+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS studio_builds_rev_upd AFTER UPDATE ON studio_builds BEGIN UPDATE studio_builds_rev SET rev=rev+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS studio_builds_rev_del AFTER DELETE ON studio_builds BEGIN UPDATE studio_builds_rev SET rev=rev+1 WHERE id=1; END;
CREATE TABLE IF NOT EXISTS studio_active(project TEXT PRIMARY KEY, hash TEXT NOT NULL REFERENCES studio_builds(hash));
CREATE TABLE IF NOT EXISTS studio_cover_refs(hash TEXT PRIMARY KEY REFERENCES studio_builds(hash), original TEXT NOT NULL REFERENCES studio_builds(hash));
INSERT OR IGNORE INTO studio_active(project,hash) SELECT project,hash FROM studio_builds WHERE status='published' ORDER BY rowid DESC;`)
	if err != nil {
		return err
	}
	additions, err := s.studioOriginals()
	if err != nil {
		return err
	}
	refs, err := s.db.Query("SELECT hash,original FROM studio_cover_refs")
	if err != nil {
		return err
	}
	for refs.Next() {
		var hash, original string
		if err := refs.Scan(&hash, &original); err != nil {
			refs.Close()
			return err
		}
		s.workshop.coverRefs[hash] = original
	}
	if err := refs.Close(); err != nil {
		return err
	}
	if err := refs.Err(); err != nil {
		return err
	}
	rows, err := s.db.Query("SELECT hash FROM studio_builds WHERE status='published' AND (hash IN (SELECT hash FROM studio_active) OR hash IN (SELECT json_extract(snapshot,'$.module.data.digest') FROM rooms WHERE json_valid(snapshot) AND json_extract(snapshot,'$.module.data.digest') IS NOT NULL)) ORDER BY hash IN (SELECT hash FROM studio_active),rowid")
	if err != nil {
		return err
	}
	var hashes []string
	for rows.Next() {
		var digest string
		if err = rows.Scan(&digest); err != nil {
			rows.Close()
			return err
		}
		hashes = append(hashes, digest)
	}
	if err = rows.Close(); err != nil {
		return err
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, digest := range hashes {
		var identity, owner string
		var source, compiled, proof []byte
		if err = s.db.QueryRow("SELECT identity,source,compiled,owner,report FROM studio_builds WHERE hash=?", digest).Scan(&identity, &source, &compiled, &owner, &proof); err != nil {
			return err
		}
		p, out, e := studioArtifact(source, compiled, digest, identity)
		if e != nil {
			return e
		}
		if !s.validStudioProof(p, out, proof, owner, true) {
			return errors.New("publish.identity 已发布的工作室工程凭证无效")
		}
		runtime, e := loadPublication(context.Background(), p, out)
		if e != nil {
			return e
		}
		if e = s.acceptRuntime(runtime); e != nil {
			runtime.Close()
			return e
		}
		s.installRuntime(runtime)
	}
	return s.saveOriginals(additions)
}
func studioArtifact(source, compiled []byte, hash, identity string) (*studio.Project, studio.Output, error) {
	p, err := studio.ReadProject(source)
	var out studio.Output
	if err != nil || p.Digest != hash || json.Unmarshal(compiled, &out) != nil || out.Digest != hash || out.Identity() != identity {
		return nil, out, errors.New("发布内容校验失败")
	}
	return p, out, nil
}
func loadPublication(ctx context.Context, p *studio.Project, out studio.Output) (*studio.Runtime, error) {
	frame, err := studio.Payload(p, out)
	if err != nil {
		return nil, err
	}
	runtime, err := studio.Load(ctx, p.Meta, out)
	if err == nil {
		runtime.FrameHash = studio.Digest(frame)
		runtime.FrameSize = len(frame)
	}
	return runtime, err
}
func (s *Server) acceptRuntime(r *studio.Runtime) error {
	id := s.studioKind(r.Meta)
	slot := s.workshop.slots[id]
	if builtin, ok := s.workshop.builtins[id]; ok {
		if !compatibleOriginal(r, builtin) {
			return errors.New("publish.switch 原作接口不兼容")
		}
	} else if slot == nil && s.gameNames[id] != "" {
		return errors.New("project.owner 内置标识冲突")
	}
	if slot != nil && !slot.Accepts(r) {
		return errors.New("publish.switch 不兼容的席位或接口变更，请新建作品")
	}
	return nil
}
func (s *Server) moduleSnapshot(id string) gameapi.Module {
	s.moduleMu.RLock()
	defer s.moduleMu.RUnlock()
	return s.modules[id]
}
func (s *Server) installRuntime(r *studio.Runtime) {
	id := s.studioKind(r.Meta)
	slot := s.workshop.slots[id]
	if slot == nil {
		slot = &studio.Slot{}
		s.workshop.slots[id] = slot
		if builtin, ok := s.workshop.builtins[id]; ok {
			slot.Original = &builtin
		} else {
			s.gameKinds = append(s.gameKinds, id)
			if s.gameConfigs != nil {
				s.gameConfigs[id] = gameBaseConfig{}
			}
		}
	}
	slot.Activate(r)
	m := slot.Module()
	s.moduleMu.Lock()
	s.modules[id] = m
	s.moduleMu.Unlock()
	s.gameNames[id] = r.Meta.Title
	for i, v := range s.cfg.Modules {
		if v.ID == id {
			s.cfg.Modules[i] = m
			return
		}
	}
	s.cfg.Modules = append(s.cfg.Modules, m)
}
func studioFrameFile(r *studio.Runtime) gameContentFile {
	path := fmt.Sprintf("/studio-games/%s/%s/%d/game.json", r.Code, r.FrameHash, r.FrameSize)
	return gameContentFile{URL: path, Path: path, Bytes: int64(r.FrameSize), MIME: "application/json", SHA256: r.FrameHash}
}

func (s *Server) studioContent(id string) (gameContent, bool) {
	slot := s.workshop.slots[id]
	if slot == nil {
		return gameContent{}, false
	}
	r := slot.Current()
	file := studioFrameFile(r)
	file.Owned = true
	path := file.Path
	rev := studio.Digest([]byte(fmt.Sprintf("%s\n%s\x00%s\x00%d\x00%s\x00\n", id, path, file.SHA256, file.Bytes, file.MIME)))
	return gameContent{GameID: id, Version: r.Meta.Version + "+" + rev[:12], Revision: rev, API: 1, Build: r.Code, Files: []gameContentFile{file}}, true
}
func (s *Server) studioCatalog() []map[string]any {
	var items []map[string]any
	for _, id := range s.gameKinds {
		if slot := s.workshop.slots[id]; slot != nil && !s.hiddenGames[id] {
			current := slot.Current()
			meta := current.Meta
			meta.Brief = ""
			items = append(items, map[string]any{
				"kind": id, "original": slot.Original != nil, "meta": meta, "digest": current.Code,
				"coverDigest": s.workshop.coverRefs[current.Code], "frameHash": current.FrameHash, "frameSize": current.FrameSize,
				"realtime": current.Module.Realtime, "preparation": current.Module.Prepare != nil, "prediction": current.Meta.Prediction,
			})
		}
	}
	return items
}
func (s *Server) studioRoutes(mux *http.ServeMux) {
	s.pipelineRoutes(mux)
	mux.HandleFunc("POST /api/studio/playtest", s.studioPlaytest)
	mux.HandleFunc("POST /api/studio/activate/{hash}", s.studioActivate)
	mux.HandleFunc("GET /api/studio/cover/{hash}", s.studioCover)
	mux.HandleFunc("GET /api/studio/templates", s.studioTemplates)
	mux.HandleFunc("GET /api/studio/templates/{id}", s.studioTemplates)
	mux.HandleFunc("GET /api/studio/entries", s.studioEntries)
	mux.HandleFunc("GET /api/studio/progress", s.studioProgress)
	mux.HandleFunc("GET /api/studio/source/{hash}", s.studioSource)
	mux.HandleFunc("GET /api/studio/frame/{hash}", s.studioFrame)
	mux.HandleFunc("GET /api/studio/shell/{hash}", s.studioFrame)
	mux.HandleFunc("GET /studio-games/{hash}/{content}/{size}/game.json", s.studioFrame)
	mux.HandleFunc("POST /api/studio/try/{hash}", s.studioTry)
	mux.HandleFunc("POST /api/studio/check", s.studioBuild)
	mux.HandleFunc("POST /api/studio/submit/{hash}", s.studioBuild)
	mux.HandleFunc("POST /api/studio/review/{hash}", s.studioReview)
}
func (s *Server) studioTemplates(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	list, err := s.workshop.client.Catalog(ctx)
	if err != nil {
		if r.PathValue("id") != "" {
			http.NotFound(w, r)
			return
		}
		s.mu.Lock()
		games := s.availableGames()
		s.mu.Unlock()
		body := map[string]any{"templates": []studio.Template{}, "host": studio.Format, "available": games, "online": false}
		if len(s.workshop.templates) > 0 {
			list := []studio.Template{}
			for id, item := range s.workshop.templates {
				if s.pipelineAllowed(id) {
					list = append(list, item)
				}
			}
			body["templates"] = list
			body["pipeline"] = "github"
		}
		respond(w, http.StatusOK, body)
		return
	}
	s.mu.Lock()
	items := []studio.Template{}
	for _, row := range list {
		if studio.Starter(row.Source) || s.gameNames[row.Source] != "" && !s.hiddenGames[row.Source] {
			items = append(items, row)
		}
	}
	s.mu.Unlock()
	id := r.PathValue("id")
	if id == "" || id == "kit.zip" {
		body := map[string]any{"templates": items, "host": studio.Format, "online": true}
		if len(list) > 0 && len(items) == len(list) {
			if kit, err := s.workshop.client.Kit(ctx); err == nil {
				if id == "kit.zip" {
					raw, e := s.workshop.client.Download(r.Context(), kit)
					if e != nil {
						fail(w, 502, e.Error())
						return
					}
					w.Header().Set("Content-Type", "application/zip")
					w.Header().Set("Content-Disposition", `attachment; filename="Joyverse-Studio-`+kit.Version+`.zip"`)
					w.Write(raw)
					return
				}
				body["kit"] = kit
			}
		}
		if id == "kit.zip" {
			fail(w, 404, "工作室下载包尚未发布")
			return
		}
		respond(w, 200, body)
		return
	}
	for _, item := range items {
		if item.Source != id {
			continue
		}
		raw, err := s.workshop.client.Source(r.Context(), item)
		if err != nil {
			fail(w, 502, "完整工程不可用")
			return
		}
		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", `attachment; filename="`+id+`.zip"`)
		w.Header().Set("X-Content-SHA256", item.Digest)
		w.Write(raw)
		return
	}
	fail(w, 404, "此工程未开放下载")
}
func (s *Server) studioEntries(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	role := s.role(u.ID)
	review := role == "admin" || role == "superadmin"
	project := r.URL.Query().Get("project")
	rows, e := s.db.Query(`SELECT hash,project,title,version,users.name,owner,status,reason,identity,hash IN (SELECT hash FROM studio_active) FROM studio_builds JOIN users ON owner=users.id WHERE (?='' OR project=?) AND (owner=? OR (? AND status='pending')) ORDER BY studio_builds.rowid DESC LIMIT 100`, project, project, u.ID, review && project == "")
	if e != nil {
		fail(w, 500, "无法读取作品")
		return
	}
	defer rows.Close()
	items := []submission{}
	for rows.Next() {
		var row submission
		if rows.Scan(&row.Digest, &row.Project, &row.Title, &row.Version, &row.Author, &row.Owner, &row.Status, &row.Reason, &row.Identity, &row.Active) != nil {
			fail(w, 500, "作品记录不完整")
			return
		}
		row.CanReview = row.Status == "pending" && canReviewStudio(role, u.ID, row.Owner)
		items = append(items, row)
	}
	if rows.Err() != nil {
		fail(w, 500, "读取作品失败")
		return
	}
	if e = rows.Close(); e != nil {
		fail(w, 500, "关闭作品游标失败")
		return
	}
	for i := range items {
		var raw []byte
		if s.db.QueryRow("SELECT report FROM studio_builds WHERE hash=? AND identity=?", items[i].Digest, items[i].Identity).Scan(&raw) != nil {
			fail(w, 500, "读取审核摘要失败")
			return
		}
		items[i].Report, e = studioListingProof(raw)
		if e != nil {
			fail(w, 500, e.Error())
			return
		}
	}
	relation, err := s.studioRelationship(u.ID, project)
	if err != nil {
		fail(w, 500, "无法核对作品归属")
		return
	}
	jobs, err := s.pipelineHistory(u.ID, project, review && project == "")
	if err != nil {
		fail(w, 500, "读取队列失败")
		return
	}
	respond(w, 200, map[string]any{"items": items, "reviewer": review, "user": u.Name, "jobs": jobs, "relationship": relation, "published": relation == "owner" && s.activeArtwork(u.ID, project) != ""})
}
func (s *Server) studioSource(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	var owner string
	var body []byte
	err := s.db.QueryRow("SELECT owner,source FROM studio_builds WHERE hash=?", r.PathValue("hash")).Scan(&owner, &body)
	if err != nil {
		fail(w, 404, "作品不存在")
		return
	}
	if owner != u.ID {
		if _, ok = s.needAdmin(w, r); !ok {
			return
		}
	}
	if studio.Digest(body) != r.PathValue("hash") {
		fail(w, 500, "源码包校验失败")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="project.zip"`)
	w.Write(body)
}
func (s *Server) studioFrame(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	if !studio.ValidDigest(hash) {
		http.NotFound(w, r)
		return
	}
	var status, author, identity string
	var rev int64
	if s.db.QueryRow("SELECT owner,status,identity,COALESCE((SELECT rev FROM studio_builds_rev WHERE id=1),0) FROM studio_builds WHERE hash=?", hash).Scan(&author, &status, &identity, &rev) != nil {
		http.NotFound(w, r)
		return
	}
	if status != "published" && r.PathValue("content") != "" {
		http.NotFound(w, r)
		return
	}
	if status != "published" {
		u, e := s.user(r)
		if e != nil || u.ID != author && s.role(u.ID) != "admin" && s.role(u.ID) != "superadmin" && !s.testMember(hash, u.ID) {
			http.NotFound(w, r)
			return
		}
	}
	mode := "frame"
	if r.PathValue("content") != "" {
		mode = "content"
	} else if r.Pattern == "GET /api/studio/shell/{hash}" {
		mode = "shell"
	}
	var document studioFrameDocument
	var loaded bool
	if !(mode == "shell" && status != "published") {
		if meta, ok := s.workshop.frames.lookupMeta(hash, identity, rev); ok {
			key := hash + "|" + identity + "|" + meta.sourceDigest + "|" + meta.compiledDigest + "|" + mode
			if cached, hit := s.workshop.frames.get(key); hit {
				document = cached
				loaded = true
			}
		}
	}
	if !loaded {
		var raw, compiled []byte
		var blobRev int64
		if s.db.QueryRow("SELECT owner,status,identity,source,compiled,COALESCE((SELECT rev FROM studio_builds_rev WHERE id=1),0) FROM studio_builds WHERE hash=?", hash).Scan(&author, &status, &identity, &raw, &compiled, &blobRev) != nil {
			http.NotFound(w, r)
			return
		}
		if status != "published" && r.PathValue("content") != "" {
			http.NotFound(w, r)
			return
		}
		if status != "published" {
			u, e := s.user(r)
			if e != nil || u.ID != author && s.role(u.ID) != "admin" && s.role(u.ID) != "superadmin" && !s.testMember(hash, u.ID) {
				http.NotFound(w, r)
				return
			}
		}
		if mode == "shell" && status != "published" {
			if _, _, err := studioArtifact(raw, compiled, hash, identity); err != nil {
				fail(w, 500, err.Error())
				return
			}
			http.NotFound(w, r)
			return
		}
		sourceDigest := studio.Digest(raw)
		compiledDigest := studio.Digest(compiled)
		key := hash + "|" + identity + "|" + sourceDigest + "|" + compiledDigest + "|" + mode
		var err error
		document, err = s.workshop.frames.load(key, func() (studioFrameDocument, error) { return studioFrameMaterial(raw, compiled, hash, identity, mode) })
		if err != nil {
			var failure studioFrameError
			if errors.As(err, &failure) && failure.status == 404 {
				http.NotFound(w, r)
			} else {
				fail(w, 500, err.Error())
			}
			return
		}
		s.workshop.frames.rememberMeta(hash, identity, blobRev, sourceDigest, compiledDigest)
	}
	if mode == "content" {
		if r.PathValue("content") != document.digest || r.PathValue("size") != fmt.Sprint(len(document.body)) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Vary", "Accept-Encoding")
		if len(document.gzip) > 0 && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
			w.Header().Set("Content-Encoding", "gzip")
			w.Write(document.gzip)
			return
		}
		w.Write(document.body)
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Security-Policy", document.policy)
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(document.body)
}
func (s *Server) studioHistory(id string) (string, string, error) {
	var author, version string
	e := s.db.QueryRow(`SELECT owner,version FROM studio_builds WHERE project=? AND status IN ('pending','published') ORDER BY rowid DESC LIMIT 1`, id).Scan(&author, &version)
	if errors.Is(e, sql.ErrNoRows) {
		return "", "", nil
	}
	return author, version, e
}
func (s *Server) studioBuild(w http.ResponseWriter, r *http.Request) {
	u, ok := s.needUser(w, r)
	if !ok {
		return
	}
	if !s.workshop.client.Enabled() {
		fail(w, 503, "未连接隔离构建节点")
		return
	}
	raw, e := io.ReadAll(http.MaxBytesReader(w, r.Body, studio.MaxArchive))
	if e != nil {
		fail(w, 413, "工程文件过大")
		return
	}
	p, e := studio.ReadProject(raw)
	if e != nil {
		fail(w, 400, e.Error())
		return
	}
	hash := r.PathValue("hash")
	submit := hash != ""
	if submit && hash != p.Digest {
		fail(w, 409, "bundle.integrity 请重新验证已更改的工程")
		return
	}
	if !s.workshop.gate.TryLock() {
		fail(w, 429, "隔离验证正在运行，请稍后再试")
		return
	}
	defer s.workshop.gate.Unlock()
	var prior, status, author, bind string
	var previousProof []byte
	err := s.db.QueryRow("SELECT hash,status,owner,identity,report FROM studio_builds WHERE project=? AND version=?", p.Meta.ID, p.Meta.Version).Scan(&prior, &status, &author, &bind, &previousProof)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		fail(w, 500, "读取历史失败")
		return
	}
	if prior != "" && author != u.ID {
		fail(w, 403, "project.owner 该版本属于其他作者")
		return
	}
	if prior != "" && status != "checked" {
		if prior != p.Digest || status == "rejected" {
			fail(w, 409, "project.owner 本版本已封存，请提高版本号")
			return
		}
		respond(w, 200, map[string]any{"status": status, "digest": prior, "identity": bind, "report": json.RawMessage(previousProof)})
		return
	}
	if !s.authorizeStudio(w, u.ID, p, submit) || s.studioAwaitingReview(w, p.Meta.ID) {
		return
	}
	if submit && (prior != hash || status != "checked") {
		fail(w, 409, "publish.bypass 缺少平台验证记录")
		return
	}
	owner, version, e := s.studioHistory(p.Meta.ID)
	if e != nil {
		fail(w, 500, "无法核对作者")
		return
	}
	if owner != "" && owner != u.ID {
		fail(w, 403, "project.owner 作品标识已被占用")
		return
	}
	if version != "" && !studio.Newer(version, p.Meta.Version) {
		fail(w, 409, "project.owner 版本必须递增")
		return
	}
	s.mu.Lock()
	sourceOK := studio.Starter(p.Meta.Source) || s.gameNames[p.Meta.Source] != "" && !s.hiddenGames[p.Meta.Source]
	s.mu.Unlock()
	if !sourceOK {
		fail(w, 404, "原工程未开放")
		return
	}
	if !submit {
		var count int
		if s.db.QueryRow("SELECT count(*) FROM studio_builds WHERE owner=? AND status IN ('checked','pending')", u.ID).Scan(&count) != nil || count >= 15 && prior == "" {
			fail(w, 429, "待处理的作品过多")
			return
		}
	}
	build, e := s.workshop.client.Verify(r.Context(), raw)
	if e != nil {
		fail(w, 422, e.Error())
		return
	}
	identity := build.Output.Identity()
	if submit && (identity != bind || !s.validStudioAdmission(p, build.Output, previousProof, u.ID, false)) {
		fail(w, 409, "bundle.rebuild 相同源码的构建结果已变化，请重新验证")
		return
	}
	runtime, e := studio.Load(r.Context(), p.Meta, build.Output)
	if e != nil {
		fail(w, 422, e.Error())
		return
	}
	defer runtime.Close()
	if runtime.Module.Realtime {
		if e = studio.ValidateFluency(p, build.Output, build.Fluency); e != nil {
			fail(w, 422, e.Error())
			return
		}
	}
	s.mu.Lock()
	e = s.acceptRuntime(runtime)
	s.mu.Unlock()
	if e != nil {
		fail(w, 409, e.Error())
		return
	}
	if e = s.checkStudioRoom(r.Context(), runtime); e != nil {
		fail(w, 422, "room.lifecycle "+e.Error())
		return
	}
	reportBytes := s.studioMeasuredProof(p, build.Output, build.Probe.Moves, u.ID, submit, build.Fluency)
	if !s.validStudioAdmission(p, build.Output, reportBytes, u.ID, submit) {
		fail(w, 422, "publish.identity 验收未完成")
		return
	}
	if submit {
		status = "pending"
		result, err := s.db.Exec(`UPDATE studio_builds SET status='pending',report=? WHERE hash=? AND owner=? AND identity=? AND status='checked'`, reportBytes, p.Digest, u.ID, identity)
		if err != nil {
			fail(w, 500, "提交失败")
			return
		}
		if n, _ := result.RowsAffected(); n != 1 {
			fail(w, 409, "验证状态已更改")
			return
		}
	} else {
		status = "checked"
		blob, _ := json.Marshal(build.Output)
		_, err = s.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,'checked',?,?,?,?,?) ON CONFLICT(project,version) DO UPDATE SET hash=excluded.hash,title=excluded.title,identity=excluded.identity,report=excluded.report,source=excluded.source,compiled=excluded.compiled,created=excluded.created WHERE studio_builds.status='checked' AND studio_builds.owner=excluded.owner`, p.Digest, p.Meta.ID, p.Meta.Version, p.Meta.Title, u.ID, identity, reportBytes, raw, blob, time.Now().Unix())
		if err != nil {
			fail(w, 500, "无法封存验收结果")
			return
		}
	}
	if prior != "" && prior != p.Digest {
		s.closeTests(prior)
	}
	respond(w, 200, map[string]any{"digest": p.Digest, "status": status, "identity": identity, "report": json.RawMessage(reportBytes)})
}
func (s *Server) studioReview(w http.ResponseWriter, r *http.Request) {
	actor, ok := s.needAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Digest  string `json:"digest"`
		Approve bool   `json:"approve"`
		Reason  string `json:"reason"`
	}
	if !decode(w, r, &req) {
		return
	}
	if req.Digest != r.PathValue("hash") || !studio.ValidDigest(req.Digest) {
		fail(w, 409, "审核版本不匹配")
		return
	}
	if len(req.Reason) > 800 || !req.Approve && req.Reason == "" {
		fail(w, 400, "请填写审核意见")
		return
	}
	if !s.workshop.gate.TryLock() {
		fail(w, 429, "构建正在进行，请稍后重试")
		return
	}
	defer s.workshop.gate.Unlock()
	var owner, status, identity string
	var raw, compiled, proof []byte
	err := s.db.QueryRow("SELECT owner,status,identity,source,compiled,report FROM studio_builds WHERE hash=?", req.Digest).Scan(&owner, &status, &identity, &raw, &compiled, &proof)
	if err != nil || status != "pending" {
		fail(w, 409, "该版本不在待审核队列中")
		return
	}
	if !canReviewStudio(s.role(actor.ID), actor.ID, owner) {
		fail(w, 403, "不能审核自己的作品")
		return
	}
	p, out, e := studioArtifact(raw, compiled, req.Digest, identity)
	if e != nil || !s.validStudioProof(p, out, proof, owner, true) {
		fail(w, 409, "publish.identity 验证结果失效")
		return
	}
	if req.Approve && !s.validStudioAdmission(p, out, proof, owner, true) {
		fail(w, 409, "fluency.missing 即时游戏缺少有效的真实房间流畅度实测")
		return
	}
	var runtime *studio.Runtime
	target := "rejected"
	if req.Approve {
		author, version, e := s.studioHistory(p.Meta.ID)
		if e != nil || author != owner || version != p.Meta.Version {
			fail(w, 409, "已存在较新版本")
			return
		}
		runtime, err = loadPublication(r.Context(), p, out)
		if err != nil {
			fail(w, 422, err.Error())
			return
		}
		if runtime.Module.Realtime {
			var measured studioResult
			if json.Unmarshal(proof, &measured) != nil || studio.ValidateFluency(p, out, measured.Fluency) != nil {
				runtime.Close()
				fail(w, 409, "fluency.missing 即时游戏缺少有效的真实房间流畅度实测")
				return
			}
		}
		target = "published"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !canReviewStudio(s.role(actor.ID), actor.ID, owner) {
		if runtime != nil {
			runtime.Close()
		}
		fail(w, 403, "审核权限已更改")
		return
	}
	if runtime != nil {
		if e = s.checkStudioTitle(p.Meta); e != nil {
			runtime.Close()
			fail(w, 409, e.Error())
			return
		}
		if e = s.acceptRuntime(runtime); e != nil {
			runtime.Close()
			fail(w, 409, e.Error())
			return
		}
	}
	inherited := ""
	if runtime != nil && p.Meta.Cover == "" {
		inherited = s.activeArtwork(owner, p.Meta.ID)
	}
	err = s.adminCommit(actor, "studio_"+target, s.studioKind(p.Meta), fmt.Sprintf("%s %s", p.Meta.Title, req.Digest), nil, func(tx *sql.Tx) error {
		if _, e := tx.Exec("UPDATE studio_builds SET status=?,reason=? WHERE hash=?", target, req.Reason, req.Digest); e != nil {
			return e
		}
		if runtime != nil {
			if inherited != "" {
				if _, err := tx.Exec("INSERT INTO studio_cover_refs(hash,original) VALUES(?,?)", p.Digest, inherited); err != nil {
					return err
				}
			}
			if err := setStudioVersion(tx, p); err != nil {
				return err
			}
			_, e := tx.Exec("INSERT OR IGNORE INTO game_settings(kind,enabled) VALUES(?,1)", s.studioKind(p.Meta))
			return e
		}
		return nil
	}, s.clientIP(r))
	if err != nil {
		if runtime != nil {
			runtime.Close()
		}
		fail(w, 500, "保存审核结果失败")
		return
	}
	if runtime != nil {
		if inherited != "" {
			s.workshop.coverRefs[p.Digest] = inherited
		}
		s.installRuntime(runtime)
		s.broadcast()
	}
	if target == "rejected" {
		s.closeTests(p.Digest)
	}
	respond(w, 200, map[string]any{"status": target, "kind": s.studioKind(p.Meta), "digest": p.Digest})
}
