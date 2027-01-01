package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type reviewState struct {
	Project string `json:"project"`
	Title   string `json:"title"`
	Digest  string `json:"digest"`
	Version string `json:"version"`
	Status  string `json:"status"`
	Reason  string `json:"reason,omitempty"`
	Active  bool   `json:"active,omitempty"`
}
type localSubmission struct {
	Owner   string
	Version string
	Digest  string
	Status  string
}

func (row reviewState) waiting() bool {
	return row.Status == "queued" || row.Status == "running" || row.Status == "pending"
}
func (row reviewState) label() string {
	if row.Status == "published" && row.Active {
		return "已通过并上架"
	}
	return map[string]string{"queued": "排队中", "running": "平台复验中", "pending": "等待审核", "failed": "复验未通过", "rejected": "已退回", "published": "审核通过"}[row.Status]
}
func (row reviewState) describe(out response) {
	out["waiting"] = row.waiting()
	out["id"] = row.Project
	out["title"] = row.Title
	out["version"] = row.Version
	out["digest"] = row.Digest
	out["status"] = row.Status
	out["label"] = row.label()
	out["reason"] = row.Reason
}
func reviewDirectory() string {
	if updateTrial == "yes" {
		dir := os.Getenv("STUDIO_CHECK_DIR")
		if filepath.IsAbs(dir) {
			return filepath.Join(dir, ".review-test")
		}
		return ""
	}
	dir, err := os.UserConfigDir()
	if runtime.GOOS == "windows" {
		dir, err = os.UserCacheDir()
	}
	if err != nil || !filepath.IsAbs(dir) {
		return ""
	}
	return filepath.Join(dir, "JoyverseStudio", "Reviews")
}
func receiptName(project string) string {
	return studio.Digest([]byte(platformOrigin+"\n"+project)) + ".json"
}
func readSubmission(id string) (localSubmission, bool) {
	var saved localSubmission
	folder := reviewDirectory()
	if folder == "" || id == "" {
		return saved, false
	}
	raw, err := regular(filepath.Join(folder, receiptName(id)), 2048)
	if err != nil || json.Unmarshal(raw, &saved) != nil || !studio.ValidDigest(saved.Owner) || !studio.ValidDigest(saved.Digest) {
		return saved, false
	}
	return saved, (reviewState{Status: saved.Status}).waiting()
}
func (s *platformSession) remember(row reviewState) {
	folder := reviewDirectory()
	if s.user == "" || folder == "" || row.Project == "" {
		return
	}
	owner := studio.Digest([]byte(s.user))
	old, found := readSubmission(row.Project)
	if !row.waiting() {
		if found && old.Owner == owner {
			os.Remove(filepath.Join(folder, receiptName(row.Project)))
		}
		return
	}
	if !studio.ValidDigest(row.Digest) {
		return
	}
	saved := localSubmission{Owner: owner, Version: row.Version, Digest: row.Digest, Status: row.Status}
	if found && saved == old {
		return
	}
	if os.MkdirAll(folder, 0700) != nil {
		return
	}
	raw, _ := json.Marshal(saved)
	store := releaseFeed{cache: folder}
	store.write(receiptName(row.Project), raw)
}
func submissionIn(dir string) (reviewState, bool) {
	var row reviewState
	if !filepath.IsAbs(dir) {
		return row, false
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return row, false
	}
	defer root.Close()
	info, err := root.Lstat("studio.json")
	if err != nil || !info.Mode().IsRegular() || info.Size() > 32768 {
		return row, false
	}
	file, err := root.Open("studio.json")
	if err != nil {
		return row, false
	}
	defer file.Close()
	var spec struct{ ID, Title string }
	if json.NewDecoder(io.LimitReader(file, 32768)).Decode(&spec) != nil {
		return row, false
	}
	saved, present := readSubmission(spec.ID)
	if !present {
		return row, false
	}
	return reviewState{Project: spec.ID, Title: spec.Title, Digest: saved.Digest, Version: saved.Version, Status: saved.Status}, true
}
func (s *platformSession) progress(project string) (response, error) {
	out := response{"user": s.user, "history": "", "count": 0, "waiting": false, "canSubmit": false, "message": "登录后可查看所有游戏的审核进度。"}
	if s.user == "" {
		return out, nil
	}
	var data struct {
		User  string
		Items []reviewState
	}
	if err := s.request("studio/progress", nil, &data); err != nil {
		return nil, err
	}
	if data.User != s.user || data.Items == nil || len(data.Items) > 100 {
		return nil, errors.New("无法核对当前账号的审核进度")
	}
	for _, row := range data.Items {
		if len(row.Project) == 0 || row.Version == "" || !studio.ValidDigest(row.Digest) || row.label() == "" {
			return nil, errors.New("审核记录不完整，请刷新")
		}
	}
	var lines []string
	seen := map[string]bool{}
	count := 0
	for _, row := range data.Items {
		if !seen[row.Project] {
			seen[row.Project] = true
			s.remember(row)
			if row.waiting() {
				count++
			}
			if row.Project == project {
				row.describe(out)
			}
		}
		line := row.Title + "   v" + row.Version + "     ·     " + row.label()
		if row.Reason != "" {
			line += "\n" + row.Reason
		}
		lines = append(lines, line)
	}
	if project != "" && !seen[project] {
		s.remember(reviewState{Project: project})
	}
	out["history"] = strings.Join(lines, "\n\n")
	out["count"] = count
	out["message"] = "没有正在审核的游戏"
	if count > 0 {
		out["message"] = fmt.Sprintf("%d 款游戏在审核流程中", count)
	}
	return out, nil
}
func reviewGate(q request) (response, bool) {
	switch q.Op {
	case "check", "startCheck", "play", "save", "configure", "snapshot", "restore", "add", "image", "prompt", "open", "export", "fork", "submit", "verifyOnline", "waitState", "migration_apply", "migration_undo":
		if hold, ok := submissionIn(q.Dir); ok {
			info := response{"ok": q.Op == "waitState", "waiting": true, "root": q.Dir}
			if q.Op != "waitState" {
				info["error"] = "这款游戏正在审核，请先查看审核进度"
			}
			hold.describe(info)
			return info, true
		}
		if q.Op == "waitState" {
			return response{"ok": true, "waiting": false}, true
		}
	}
	return nil, false
}
