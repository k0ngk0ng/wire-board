package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type initialProject struct {
	Title string `json:"title"`
	Brief string `json:"brief"`
}

type request struct {
	ID                                                                string
	Progress                                                          bool
	Name, Password                                                    string
	Welcome                                                           *initialProject `json:"welcome,omitempty"`
	Op, Dir, Source, Archive, Path, Goal, Body, Base, Intent, License string
	ArtworkSource, ArtworkNotice                                      string
	Action                                                            json.RawMessage
	Version                                                           int
}
type response map[string]any
type template struct {
	SourceOnly bool   `json:"sourceOnly"`
	Limitation string `json:"limitation"`
	Source     string `json:"source"`
	Title      string `json:"title"`
	Digest     string `json:"digest"`
	Files      int    `json:"files"`
	Limited    bool   `json:"limited"`
}
type engine struct {
	inspection               *inspection
	parent                   context.Context
	report                   func(int, string)
	platform                 platformSession
	root                     string
	catalog                  []template
	verified, problem, owner string
	game                     *session
	preview                  previewRecords
	migration                *nativeMigrationPreview
}

var trust string

func main() {
	exe, err := os.Executable()
	if err != nil {
		panic(err)
	}
	e := engine{root: filepath.Dir(exe)}
	raw, err := os.ReadFile(filepath.Join(e.root, "templates.json"))
	if err != nil || studio.Digest(raw) != trust || json.Unmarshal(raw, &e.catalog) != nil {
		fmt.Fprintln(os.Stderr, "工作室工程目录校验失败")
		os.Exit(2)
	}
	if len(os.Args) == 3 && os.Args[1] == "--check" {
		msg := e.process(request{Op: "check", Dir: os.Args[2]})
		json.NewEncoder(os.Stdout).Encode(msg)
		if msg["ok"] != true {
			os.Exit(1)
		}
		return
	}
	input := bufio.NewScanner(os.Stdin)
	input.Buffer(make([]byte, 65536), 8<<20)
	output := json.NewEncoder(os.Stdout)
	for input.Scan() {
		var q request
		if json.Unmarshal(input.Bytes(), &q) != nil {
			output.Encode(response{"ok": false, "error": "无效请求"})
			continue
		}
		e.report = nil
		if q.Progress && (q.Op == "check" || q.Op == "updateCheck") {
			total := 6
			if q.Op == "updateCheck" {
				total = 100
			}
			e.report = func(count int, label string) {
				output.Encode(response{"progress": response{"completed": count, "total": total, "label": label}})
			}
		}
		if output.Encode(e.process(q)) != nil {
			break
		}
	}
}
func (e *engine) step(count int, label string) {
	if e.report != nil {
		e.report(count, label)
	}
}
func (e *engine) process(q request) (out response) {
	defer func() {
		if recover() != nil {
			out = response{"ok": false, "error": "工作室未能处理该工程"}
		}
	}()
	if q.Op == "updateStart" || q.Op == "updateRestart" || q.Op == "updateCheck" {
		f, err := installedFeed()
		var result response
		if err == nil {
			if q.Op == "updateStart" {
				result, err = f.start()
			} else if q.Op == "updateRestart" {
				result = response{"launched": f.activate(f.launch)}
			} else {
				result, err = f.check(e.report)
			}
		}
		if err != nil {
			return response{"ok": false, "error": err.Error()}
		}
		result["ok"] = true
		return result
	}
	if q.Op == "progress" {
		info, err := e.platform.progress(q.ID)
		if err != nil {
			return response{"ok": false, "user": e.platform.user, "error": err.Error()}
		}
		info["ok"] = true
		return info
	}
	if info, blocked := reviewGate(q); blocked {
		return info
	}
	if q.Op == "checkStatus" || q.Op == "cancelCheck" {
		return e.inspectionStatus(q)
	}
	if e.owner != q.Dir && q.Op != "list" {
		e.clear()
		e.owner = q.Dir
		e.problem = ""
	}
	msg, err := e.handle(q)
	if err != nil {
		if q.Op == "verifyOnline" || q.Op == "submit" {
			e.platform.resetProof()
			e.problem = err.Error()
		}
		if q.Op == "check" || q.Op == "play" {
			e.problem = err.Error()
			e.verified = ""
		}
		return response{"ok": false, "error": err.Error()}
	}
	msg["ok"] = true
	return msg
}
func (e *engine) clear() {
	e.migration = nil
	e.platform.resetProof()
	e.verified = ""
	e.stop()
}
func (e *engine) stop() {
	if e.game != nil {
		e.game.runtime.Close()
		e.game = nil
	}
}
func (e *engine) originRow(id string) template {
	for _, row := range e.catalog {
		if row.Source == id {
			return row
		}
	}
	return template{}
}
func (e *engine) original(id string) (*studio.Project, error) {
	for _, row := range e.catalog {
		if row.Source == id {
			data, err := os.ReadFile(filepath.Join(e.root, "templates", id+".zip"))
			if err != nil || studio.Digest(data) != row.Digest {
				return nil, fmt.Errorf("模板校验失败 %s", id)
			}
			origin, err := studio.ReadWorkspace(data)
			if err != nil {
				return nil, err
			}
			if origin.Meta.Source != id || origin.Meta.SourceOnly != row.SourceOnly {
				return nil, fmt.Errorf("模板来源或模式不一致")
			}
			return origin, nil
		}
	}
	return nil, fmt.Errorf("studio.json 缺少有效的 source")
}
func exclusive(file string, data []byte) error {
	f, err := os.OpenFile(file, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if err != nil {
		return fmt.Errorf("无法新建文件，请选择未占用的名称 %w", err)
	}
	_, err = f.Write(data)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(file)
	}
	return err
}
func newProject(q request, e *engine) (string, error) {
	var p *studio.Project
	var err error
	if q.Op == "import" {
		f, openErr := os.Open(q.Archive)
		if openErr != nil {
			return "", openErr
		}
		defer f.Close()
		raw, readErr := io.ReadAll(io.LimitReader(f, studio.MaxArchive+1))
		if readErr != nil {
			return "", readErr
		}
		p, err = studio.ReadWorkspace(raw)
		if err == nil {
			base, loadErr := e.original(p.Meta.Source)
			if loadErr != nil {
				return "", loadErr
			}
			err = studio.CheckWorkspace(base, p)
		}
	} else {
		p, err = e.original(q.Source)
		if err == nil {
			p.Meta.ID = fmt.Sprintf("my_%s_%x", p.Meta.Source, random())
			if q.Welcome != nil {
				p.Meta.Title = strings.TrimSpace(q.Welcome.Title)
				p.Meta.Brief = q.Welcome.Brief
				if err := studio.CheckSpec(p.Meta); err != nil {
					return "", err
				}
			}
			cfg, err := json.MarshalIndent(p.Meta, "", "  ")
			if err != nil || len(cfg) >= 32768 {
				return "", fmt.Errorf("工程清单过大，请缩短任务书")
			}
			p.Files["studio.json"] = append(cfg, '\n')
		}
	}
	if err != nil {
		return "", err
	}
	return writeProject(q.Dir, p)
}
func writeProject(parent string, p *studio.Project) (string, error) {
	dir, err := os.MkdirTemp(parent, p.Meta.ID+"-")
	if err != nil {
		return "", err
	}
	complete := false
	defer func() {
		if !complete {
			os.RemoveAll(dir)
		}
	}()
	if !studio.Starter(p.Meta.Source) {
		p.Files["AGENTS.md"] = []byte(instructions(p.Meta))
		p.Files["CLAUDE.md"] = []byte("先阅读并遵守 AGENTS.md。仅操作当前工作室工程。\n")
	}
	for name, body := range p.Files {
		target := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0700); err != nil {
			return "", err
		}
		if err := exclusive(target, body); err != nil {
			return "", err
		}
	}
	complete = true
	return dir, nil
}
func random() []byte { b := make([]byte, 4); rand.Read(b); return b }

var codeFile = regexp.MustCompile(`^games/[a-z][a-z0-9_]*/(web/([A-Za-z0-9_-]+/)*[A-Za-z][\w-]*\.((test|spec)\.tsx?|tsx?|css)|server/([A-Za-z0-9_-]+/)*[A-Za-z][\w]*\.go)$`)

func editable(name string) bool {
	return name == "studio.json" || codeFile.MatchString(name) && !strings.HasSuffix(name, "/web/Cover.tsx") && !strings.HasSuffix(name, "/server/module_test.go")
}
func ignored(name string) bool {
	switch strings.Split(name, "/")[0] {
	case ".git", ".idea", ".vscode", ".cursor", ".claude", ".studio-versions", ".local", "AI_TASK.md":
		return true
	}
	return filepath.Base(name) == ".DS_Store"
}

type snapshot struct {
	files                 map[string][]byte
	names, edits, changed []string
	meta                  studio.Spec
}

func scan(root *os.Root) (*snapshot, error) {
	s := &snapshot{files: map[string][]byte{}}
	meta, err := root.Lstat("studio.json")
	if err != nil || !meta.Mode().IsRegular() || meta.Size() > 1<<20 {
		return nil, fmt.Errorf("studio.json 必须是工程内的普通文件")
	}
	cfg, err := root.ReadFile("studio.json")
	if err != nil {
		return nil, err
	}
	json.Unmarshal(cfg, &s.meta)
	size, count := 0, 0
	err = fs.WalkDir(root.FS(), ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || name == "." {
			return err
		}
		if ignored(name) || (name == "AGENTS.md" || name == "CLAUDE.md") && !studio.Starter(s.meta.Source) {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		count++
		if count > 1800 || len(name) > 224 || strings.ContainsAny(name, "\n\r\\:") || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") || d.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("project.layout 请移除链接或非工程文件 %s", name)
		}
		if d.IsDir() {
			return nil
		}
		if !d.Type().IsRegular() || len(s.names) >= 1200 {
			return fmt.Errorf("bundle.contents 不支持 %s", name)
		}
		file, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			return err
		}
		defer file.Close()
		raw, err := io.ReadAll(io.LimitReader(file, (8<<20)+1))
		size += len(raw)
		if err != nil || len(raw) > 8<<20 || size > studio.MaxOutput {
			return fmt.Errorf("bundle.contents 文件过大 %s", name)
		}
		s.files[name] = raw
		s.names = append(s.names, name)
		if editableWorkspaceFile(name, s.meta.Source) {
			s.edits = append(s.edits, name)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if _, ok := s.files["studio.json"]; !ok {
		return nil, fmt.Errorf("请选择包含 studio.json 的工程文件夹")
	}
	if !bytes.Equal(cfg, s.files["studio.json"]) {
		return nil, fmt.Errorf("工程已变化，请重新载入")
	}
	return s, nil
}
func (s *snapshot) pack() ([]byte, error) {
	var data bytes.Buffer
	archive := zip.NewWriter(&data)
	for _, name := range s.names {
		entry, err := archive.Create(name)
		if err != nil {
			return nil, err
		}
		if _, err = entry.Write(s.files[name]); err != nil {
			return nil, err
		}
	}
	if err := archive.Close(); err != nil {
		return nil, err
	}
	if data.Len() > studio.MaxArchive {
		return nil, fmt.Errorf("bundle.contents ZIP 超过 24 MB")
	}
	return data.Bytes(), nil
}
func save(r *os.Root, s *snapshot, q request) (response, error) {
	if !slices.Contains(s.edits, q.Path) || q.Base == "" || len(q.Body) > 1<<20 || strings.ContainsRune(q.Body, 0) {
		return nil, fmt.Errorf("文件受保护、格式错误或超过 1 MB")
	}
	name := filepath.FromSlash(q.Path)
	temp := filepath.Join(filepath.Dir(name), fmt.Sprintf(".studio-%x", random()))
	f, err := r.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return nil, err
	}
	defer r.Remove(temp)
	_, err = f.WriteString(q.Body)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return nil, err
	}
	old, err := r.ReadFile(name)
	if err != nil || studio.Digest(old) != q.Base {
		return nil, fmt.Errorf("保存冲突，外部工具已修改此文件。请保留编辑内容并重新载入")
	}
	if err = r.Rename(temp, name); err != nil {
		return nil, err
	}
	return response{"key": studio.Digest([]byte(q.Body))}, nil
}
func (e *engine) handle(q request) (response, error) {
	if q.Op == "check" {
		e.step(0, "正在核对工程文件、素材和许可")
	}
	switch q.Op {
	case "login", "logout":
		return e.account(q)
	case "startCheck":
		return e.beginInspection(q.Dir)
	case "list":
		return response{"templates": e.catalog}, nil
	case "stop":
		e.stop()
		return response{}, nil
	case "action", "bot", "prepare", "begin", "timer", "sync":
		if e.game == nil {
			return nil, fmt.Errorf("请重新试运行")
		}
		return e.game.step(q)
	}
	if !filepath.IsAbs(q.Dir) {
		return nil, fmt.Errorf("请选择工程目录")
	}
	if q.Op == "create" || q.Op == "import" {
		dir, err := newProject(q, e)
		if err != nil {
			return nil, err
		}
		e.clear()
		e.owner = dir
		e.problem = ""
		q.Op = "open"
		q.Dir = dir
	}
	r, err := os.OpenRoot(q.Dir)
	if err != nil {
		return nil, err
	}
	defer r.Close()
	if _, err = r.Lstat("studio.json"); err != nil {
		return nil, fmt.Errorf("请选择包含 studio.json 的工程文件夹")
	}
	s, err := scan(r)
	if err != nil {
		return nil, err
	}
	base, baseErr := e.original(s.meta.Source)
	if base != nil {
		for _, name := range s.names {
			if editableWorkspaceFile(name, s.meta.Source) && !slices.Contains(s.edits, name) {
				s.edits = append(s.edits, name)
			}
		}
	}
	if q.Op == "read" {
		b, found := s.files[q.Path]
		if !found {
			return nil, fmt.Errorf("文件不存在")
		}
		text := string(b)
		binary := !utf8.Valid(b) || bytes.ContainsRune(b, 0) || len(b) > 1<<20
		if binary {
			text = fmt.Sprintf("二进制素材 · %d 字节\nSHA-256 %s", len(b), studio.Digest(b))
		}
		return response{"text": text, "key": studio.Digest(b), "editable": slices.Contains(s.edits, q.Path) && !binary}, nil
	}
	if q.Op == "save" {
		e.clear()
		return save(r, s, q)
	}
	for _, name := range s.names {
		if base == nil || !bytes.Equal(s.files[name], base.Files[name]) {
			s.changed = append(s.changed, name)
		}
	}
	if q.Op == "open" {
		row := e.originRow(s.meta.Source)
		return response{"groups": projectGroups(s.names, s.meta.Source), "limitation": row.Limitation, "sourceOnly": row.SourceOnly, "root": q.Dir, "name": s.meta.Title, "files": s.names, "editable": s.edits, "changed": s.changed, "source": s.meta.Source, "id": s.meta.ID, "version": s.meta.Version}, nil
	}
	switch q.Op {
	case "overview":
		return e.overview(r, s, base)
	case "configure":
		return e.configure(r, s, q)
	case "restore":
		return e.restore(r, s, q)
	}
	if q.Op == "prompt" {
		text := prompt(q, s, e.problem)
		return response{"text": text}, nil
	}
	if baseErr != nil {
		return nil, baseErr
	}
	if q.Op == "add" || q.Op == "image" {
		e.clear()
		return addFile(r, s, q)
	}
	data, err := s.pack()
	if err != nil {
		return nil, err
	}
	p, err := studio.ReadWorkspace(data)
	if err != nil {
		return nil, err
	}
	if q.Op == "migration_preview" || q.Op == "migration_apply" || q.Op == "migration_undo" {
		return e.workspaceMigration(r, p, base, q)
	}
	if err = studio.CheckWorkspace(base, p); err != nil {
		return nil, err
	}
	if base.Meta.SourceOnly && q.Op != "export" && q.Op != "fork" {
		return nil, fmt.Errorf("源码工程可编辑和导出。%s", e.originRow(s.meta.Source).Limitation)
	}
	switch q.Op {
	case "fork":
		if p.Digest != q.Base || !filepath.IsAbs(q.Archive) {
			return nil, fmt.Errorf("请刷新原工程并选择新作保存位置")
		}
		p.Meta.ID = fmt.Sprintf("my_%s_%x", p.Meta.Source, random())
		p.Meta.Version = "1.0.0"
		cfg, err := json.MarshalIndent(p.Meta, "", "  ")
		if err != nil {
			return nil, err
		}
		p.Files["studio.json"] = append(cfg, '\n')
		dir, err := writeProject(q.Archive, p)
		if err != nil {
			return nil, err
		}
		return e.handle(request{Op: "open", Dir: dir})
	case "review":
		return e.review(p, base, len(data))
	case "verifyOnline", "submit":
		receipt, err := e.upload(q, p, base, data)
		if err == nil {
			status, _ := receipt["status"].(string)
			row := reviewState{Project: p.Meta.ID, Title: p.Meta.Title, Digest: p.Digest, Version: p.Meta.Version, Status: status}
			if row.waiting() || status == "published" {
				e.platform.remember(row)
				row.describe(receipt)
				receipt["user"] = e.platform.user
			}
		}
		return receipt, err
	}
	if q.Op == "snapshot" {
		if e.verified != p.Digest {
			return nil, fmt.Errorf("请先通过本机检查")
		}
		return saveVersion(r, p, data)
	}
	if q.Op == "export" {
		if !base.Meta.SourceOnly && e.verified != p.Digest {
			return nil, fmt.Errorf("工程未检查或已被修改，请重新检查")
		}
		if !filepath.IsAbs(q.Archive) || !strings.HasSuffix(strings.ToLower(q.Archive), ".zip") {
			return nil, fmt.Errorf("请选择 ZIP 路径")
		}
		if err = exclusive(q.Archive, data); err != nil {
			return nil, err
		}
		return response{"digest": p.Digest}, nil
	}
	if q.Op != "check" && q.Op != "play" {
		return nil, fmt.Errorf("未知请求")
	}
	e.platform.resetProof()
	if q.Op == "check" && q.Base != "" {
		if p.Digest != q.Base {
			return nil, fmt.Errorf("工程已变化，请刷新并确认新摘要")
		}
		if err = e.platform.checkCover(p); err != nil {
			return nil, err
		}
	}
	e.stop()
	if p.Digest != e.verified {
		e.verified = ""
	}
	parent := e.parent
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 100*time.Second)
	defer cancel()
	out, err := e.compile(ctx, p)
	if err != nil {
		return nil, err
	}
	e.step(3, "正在加载受限的规则环境")
	rt, err := studio.Load(ctx, p.Meta, out)
	if err != nil {
		return nil, err
	}
	if q.Op == "check" {
		defer rt.Close()
		e.step(4, "正在测试电脑对局")
		result, err := studio.ProbeProgress(ctx, rt, func(n, turn int) {
			if turn == 1 || turn%10 == 0 {
				e.step(4, fmt.Sprintf("正在测试 %d 人对局 · 第 %d 步", n, turn))
			}
		})
		if err != nil {
			return nil, err
		}
		e.step(5, "正在核对运行包和素材")
		if _, err := studio.Payload(p, out); err != nil {
			return nil, err
		}
		e.step(6, "本机检查通过")
		e.verified = p.Digest
		e.problem = ""
		return response{"digest": p.Digest, "moves": result.Moves}, nil
	}
	game, err := e.startPreview(q.Dir, rt)
	if err != nil {
		rt.Close()
		return nil, err
	}
	e.game = game
	res, err := game.view()
	if err != nil {
		return nil, err
	}
	frame, _, err := studio.Frame(p, out)
	if err != nil {
		return nil, err
	}
	res["frame"] = string(frame)
	res["source"] = p.Meta.Source
	return res, nil
}
