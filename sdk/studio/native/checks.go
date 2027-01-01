package main

import (
	"context"
	"fmt"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

type inspection struct {
	mu                    sync.Mutex
	id, dir, title, label string
	start                 time.Time
	cancel                context.CancelFunc
	completed             int
	done, cancelled       bool
	result                response
}

func (e *engine) beginInspection(dir string) (response, error) {
	if !filepath.IsAbs(dir) {
		return nil, fmt.Errorf("先选择工程")
	}
	if prev := e.inspection; prev != nil {
		prev.mu.Lock()
		active := !prev.done
		prev.mu.Unlock()
		if active {
			return nil, fmt.Errorf("已有工程正在检查")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	state := &inspection{dir: dir, id: fmt.Sprintf("%x", random()), start: time.Now(), cancel: cancel, label: "准备检查"}
	e.inspection = state
	e.verified = ""
	worker := &engine{root: e.root, catalog: e.catalog, parent: ctx}
	worker.report = func(n int, label string) {
		state.mu.Lock()
		state.completed = n
		state.label = label
		state.mu.Unlock()
	}
	go func() {
		defer cancel()
		result := worker.process(request{Dir: dir, Op: "check"})
		state.mu.Lock()
		defer state.mu.Unlock()
		state.result = result
		state.done = true
	}()
	return response{"id": state.id}, nil
}

func (e *engine) inspectionStatus(q request) response {
	state := e.inspection
	if state == nil || q.ID != state.id || q.Dir != state.dir {
		return response{"ok": false, "error": "检查任务不存在"}
	}
	state.mu.Lock()
	defer state.mu.Unlock()
	if q.Op == "cancelCheck" && !state.done {
		state.cancelled = true
		state.cancel()
	}
	passed := state.done && !state.cancelled && state.result["ok"] == true
	message := state.label
	if state.cancelled {
		message = "已取消检查"
	} else if state.done && !passed {
		message, _ = state.result["error"].(string)
	}
	if state.done && e.owner == state.dir {
		if passed {
			e.verified, _ = state.result["digest"].(string)
			e.problem = ""
		} else if !state.cancelled {
			e.verified = ""
			e.problem = message
		}
	}
	return response{"ok": true, "id": state.id, "dir": state.dir, "done": state.done, "passed": passed, "label": message, "completed": state.completed, "total": 6, "seconds": int(time.Since(state.start) / time.Second), "cancelled": state.cancelled, "digest": state.result["digest"], "moves": state.result["moves"]}
}

func editableModule(name, source string) bool {
	if name == "rules/"+source+".md" {
		return true
	}
	if !strings.HasPrefix(name, "games/"+source+"/") || name == "games/"+source+"/server/module_test.go" || strings.HasSuffix(name, "/web/Cover.tsx") || strings.Contains(name, "/tests/") || strings.Contains(name, "/shared/poker/") || strings.Contains(name, "/assets/") {
		return false
	}
	return slices.Contains([]string{".go", ".ts", ".tsx", ".css", ".js", ".mjs", ".c", ".h", ".cpp"}, path.Ext(name))
}

func editableWorkspaceFile(name, source string) bool {
	return name == "studio.json" || editableModule(name, source)
}

type fileSection struct {
	Key   string   `json:"key"`
	Title string   `json:"title"`
	Files []string `json:"files"`
}

func projectGroups(names []string, source string) []fileSection {
	sections := []fileSection{{Key: "server", Title: "游戏规则"}, {Key: "web", Title: "游戏界面"}, {Key: "engine", Title: "引擎与模块"}, {Key: "tests", Title: "测试"}, {Key: "assets", Title: "素材"}, {Key: "project", Title: "配置与文档"}, {Key: "api", Title: "平台接口"}}
	prefix := "games/" + source + "/"
	for _, name := range names {
		base := strings.TrimPrefix(name, prefix)
		group := 5
		switch {
		case strings.HasPrefix(name, "web/") || strings.HasPrefix(name, "internal/") || strings.HasPrefix(base, "shared/poker/"):
			group = 6
		case strings.HasSuffix(name, "_test.go") || strings.Contains(base, ".test.") || strings.Contains(base, ".spec.") || strings.HasPrefix(base, "tests/"):
			group = 3
		case strings.HasPrefix(base, "assets/"):
			group = 4
		case strings.HasPrefix(base, "server/"):
			group = 0
		case strings.HasPrefix(base, "web/"):
			group = 1
		case editableModule(name, source):
			group = 2
		}
		sections[group].Files = append(sections[group].Files, name)
	}
	return slices.DeleteFunc(sections, func(row fileSection) bool { return len(row.Files) == 0 })
}
