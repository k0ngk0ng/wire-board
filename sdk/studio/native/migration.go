package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

const migrationLedgerPath = versionsDir + "/sdk-migration.json"
const migrationLedgerLimit = 2 << 20

type nativeMigrationLedger struct {
	Revision int                            `json:"revision"`
	Undo     *studio.WorkspaceMigrationPlan `json:"undo"`
}

type nativeMigrationPreview struct {
	Dir     string
	Forward *studio.WorkspaceMigrationPlan
	Ledger  *nativeMigrationLedger
	Raw     []byte
}

func migrationPath(name string) bool {
	return name != "" && path.Clean(name) == name && !path.IsAbs(name) && !strings.HasPrefix(name, "../") && !strings.ContainsAny(name, "\\:\x00\r\n") && name != "."
}

func migrationParents(root *os.Root, name string, create bool) ([]string, error) {
	created := []string{}
	parts := strings.Split(path.Dir(name), "/")
	current := ""
	for _, part := range parts {
		if part == "." {
			continue
		}
		current = path.Join(current, part)
		info, err := root.Lstat(current)
		if errors.Is(err, os.ErrNotExist) {
			if !create {
				return created, nil
			}
			if err = root.Mkdir(current, 0700); err != nil {
				return created, err
			}
			created = append(created, current)
			continue
		}
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return created, fmt.Errorf("迁移目录不是工程内的普通目录 %s", current)
		}
	}
	return created, nil
}

func migrationMatches(root *os.Root, name string, expected *studio.WorkspaceMigrationContent) error {
	if !migrationPath(name) {
		return fmt.Errorf("迁移路径无效 %s", name)
	}
	if _, err := migrationParents(root, name, false); err != nil {
		return err
	}
	info, err := root.Lstat(name)
	if expected == nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("迁移目标已经存在 %s", name)
	}
	if err != nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 || info.Size() > migrationLedgerLimit {
		return fmt.Errorf("迁移文件已变化或不是普通文件 %s", name)
	}
	raw, err := root.ReadFile(name)
	if err != nil || !studio.ValidDigest(expected.SHA256) || studio.Digest(raw) != expected.SHA256 || !bytes.Equal(raw, []byte(expected.Text)) {
		return fmt.Errorf("迁移冲突，外部工具已修改 %s", name)
	}
	return nil
}

func migrationStage(root *os.Root, name string, content *studio.WorkspaceMigrationContent, mode os.FileMode) (string, error) {
	if content == nil {
		return "", nil
	}
	if len(content.Text) > migrationLedgerLimit || !utf8.ValidString(content.Text) || strings.ContainsRune(content.Text, 0) || studio.Digest([]byte(content.Text)) != content.SHA256 {
		return "", fmt.Errorf("迁移内容无效 %s", name)
	}
	temp := path.Join(path.Dir(name), fmt.Sprintf(".studio-migration-%x", random()))
	file, err := root.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return "", err
	}
	_, err = file.WriteString(content.Text)
	if err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = root.Remove(temp)
		return "", err
	}
	return temp, nil
}

func writeWorkspaceMigrationFiles(root *os.Root, changes []studio.WorkspaceMigrationChange, rename func(string, string) error) error {
	previous := ""
	for _, change := range changes {
		if change.Path <= previous || change.Before == nil && change.After == nil {
			return fmt.Errorf("迁移包含重复或无效路径 %s", change.Path)
		}
		previous = change.Path
		if err := migrationMatches(root, change.Path, change.Before); err != nil {
			return err
		}
	}
	temps := make([]string, len(changes))
	modes := make([]os.FileMode, len(changes))
	created := []string{}
	committed := 0
	finished := false
	defer func() {
		for _, temp := range temps {
			if temp != "" {
				_ = root.Remove(temp)
			}
		}
		if !finished {
			for i := len(created) - 1; i >= 0; i-- {
				_ = root.Remove(created[i])
			}
		}
	}()
	for i, change := range changes {
		dirs, err := migrationParents(root, change.Path, true)
		created = append(created, dirs...)
		if err != nil {
			return err
		}
		modes[i] = 0600
		if info, err := root.Lstat(change.Path); err == nil {
			modes[i] = info.Mode().Perm()
		}
		temps[i], err = migrationStage(root, change.Path, change.After, modes[i])
		if err != nil {
			return err
		}
	}
	rollback := func(failure error) error {
		for i := committed - 1; i >= 0; i-- {
			change := changes[i]
			if err := migrationMatches(root, change.Path, change.After); err != nil {
				failure = errors.Join(failure, fmt.Errorf("回滚保留外部改动：%w", err))
				continue
			}
			if change.Before == nil {
				if err := root.Remove(change.Path); err != nil {
					failure = errors.Join(failure, err)
				}
				continue
			}
			temp, err := migrationStage(root, change.Path, change.Before, modes[i])
			if err == nil {
				err = root.Rename(temp, change.Path)
				_ = root.Remove(temp)
			}
			if err != nil {
				failure = errors.Join(failure, fmt.Errorf("回滚失败 %s：%w", change.Path, err))
			}
		}
		return failure
	}
	for i, change := range changes {
		if err := migrationMatches(root, change.Path, change.Before); err != nil {
			return rollback(err)
		}
		var err error
		if change.After == nil {
			err = root.Remove(change.Path)
		} else {
			err = rename(temps[i], change.Path)
		}
		if err != nil {
			return rollback(err)
		}
		committed++
	}
	finished = true
	return nil
}

func readMigrationLedger(root *os.Root) (*nativeMigrationLedger, []byte, error) {
	info, err := root.Lstat(migrationLedgerPath)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil, nil
	}
	if err != nil || !info.Mode().IsRegular() || info.Mode()&os.ModeSymlink != 0 || info.Size() > migrationLedgerLimit {
		return nil, nil, fmt.Errorf("SDK 撤销记录不是有效普通文件")
	}
	if _, err = migrationParents(root, migrationLedgerPath, false); err != nil {
		return nil, nil, err
	}
	raw, err := root.ReadFile(migrationLedgerPath)
	if err != nil {
		return nil, nil, err
	}
	if !utf8.Valid(raw) || bytes.ContainsRune(raw, 0) {
		return nil, nil, fmt.Errorf("SDK 撤销记录不是有效 UTF-8 文本")
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	var ledger nativeMigrationLedger
	var trailing any
	if decoder.Decode(&ledger) != nil || decoder.Decode(&trailing) != io.EOF || ledger.Revision != 1 || ledger.Undo == nil || ledger.Undo.Direction != "undo" {
		return nil, nil, fmt.Errorf("SDK 撤销记录损坏")
	}
	return &ledger, raw, nil
}

func migrationDiff(plan *studio.WorkspaceMigrationPlan) string {
	var text strings.Builder
	fmt.Fprintf(&text, "源内容 SHA-256 %s\n目标内容 SHA-256 %s\n", plan.SourceDigest, plan.TargetDigest)
	for _, change := range plan.Changes {
		fmt.Fprintf(&text, "\n@@ %s\n", change.Path)
		before, after := "", ""
		if change.Before == nil {
			text.WriteString("旧文件：不存在\n")
		} else {
			before = change.Before.Text
			fmt.Fprintf(&text, "旧 SHA-256 %s\n", change.Before.SHA256)
		}
		if change.After == nil {
			text.WriteString("新文件：删除本次新增文件\n")
		} else {
			after = change.After.Text
			fmt.Fprintf(&text, "新 SHA-256 %s\n", change.After.SHA256)
		}
		oldLines, newLines := strings.Split(before, "\n"), strings.Split(after, "\n")
		first := 0
		for first < len(oldLines) && first < len(newLines) && oldLines[first] == newLines[first] {
			first++
		}
		last := 0
		for last < len(oldLines)-first && last < len(newLines)-first && oldLines[len(oldLines)-1-last] == newLines[len(newLines)-1-last] {
			last++
		}
		for _, line := range oldLines[max(0, first-3):first] {
			fmt.Fprintf(&text, " %s\n", line)
		}
		for _, line := range oldLines[first : len(oldLines)-last] {
			fmt.Fprintf(&text, "-%s\n", line)
		}
		for _, line := range newLines[first : len(newLines)-last] {
			fmt.Fprintf(&text, "+%s\n", line)
		}
		for _, line := range newLines[len(newLines)-last : min(len(newLines), len(newLines)-last+3)] {
			fmt.Fprintf(&text, " %s\n", line)
		}
	}
	return text.String()
}

func (e *engine) workspaceMigration(root *os.Root, author, trusted *studio.Project, q request) (response, error) {
	if q.Op != "migration_preview" && e.inspection != nil {
		e.inspection.mu.Lock()
		active := e.inspection.dir == q.Dir && !e.inspection.done
		e.inspection.mu.Unlock()
		if active {
			return nil, fmt.Errorf("请先完成或取消当前工程的检查，再升级 SDK 固定文件")
		}
	}
	if e.game != nil && q.Op != "migration_preview" {
		return nil, fmt.Errorf("请先关闭试运行窗口，再升级 SDK 固定文件")
	}
	if q.Op == "migration_preview" {
		forward, err := studio.PlanWorkspaceMigration(trusted, author)
		if err != nil {
			return nil, err
		}
		encoded, err := json.Marshal(forward)
		if err != nil || len(encoded) > migrationLedgerLimit {
			return nil, fmt.Errorf("SDK 升级差异超过可审阅限制")
		}
		ledger, raw, err := readMigrationLedger(root)
		if err != nil {
			return nil, err
		}
		view := response{"plan": forward, "diff": migrationDiff(forward), "undoAvailable": false}
		if ledger != nil {
			if _, err = studio.UndoWorkspaceMigration(trusted, author, ledger.Undo); err != nil {
				view["undoNotice"] = "之前的撤销记录已过期，当前文件不会被覆盖。"
				ledger = nil
			} else {
				view["undoAvailable"], view["undo"], view["undoDiff"] = true, ledger.Undo, migrationDiff(ledger.Undo)
			}
		}
		e.migration = &nativeMigrationPreview{Dir: q.Dir, Forward: forward, Ledger: ledger, Raw: raw}
		return view, nil
	}
	preview := e.migration
	if preview == nil || preview.Dir != q.Dir {
		return nil, fmt.Errorf("请先预览 SDK 固定文件迁移差异")
	}
	var changes []studio.WorkspaceMigrationChange
	created := []string{}
	committed := false
	defer func() {
		if !committed {
			for i := len(created) - 1; i >= 0; i-- {
				_ = root.Remove(created[i])
			}
		}
	}()
	if q.Op == "migration_apply" {
		plan := preview.Forward
		if plan == nil || q.Base != plan.SourceDigest || len(plan.Changes) == 0 {
			return nil, fmt.Errorf("迁移计划已变化或没有需要升级的文件，请重新预览")
		}
		_, undo, err := studio.ApplyWorkspaceMigration(trusted, author, plan)
		if err != nil {
			return nil, err
		}
		changes = slices.Clone(plan.Changes)
		for _, change := range append(slices.Clone(changes), studio.WorkspaceMigrationChange{Path: migrationLedgerPath}) {
			dirs, err := migrationParents(root, change.Path, true)
			created = append(created, dirs...)
			if err != nil {
				return nil, err
			}
		}
		ledger := nativeMigrationLedger{Revision: 1, Undo: undo}
		raw, err := json.Marshal(ledger)
		if err != nil || len(raw) > migrationLedgerLimit {
			return nil, fmt.Errorf("SDK 撤销记录超过限制")
		}
		var before *studio.WorkspaceMigrationContent
		if preview.Raw != nil {
			before = &studio.WorkspaceMigrationContent{SHA256: studio.Digest(preview.Raw), Text: string(preview.Raw)}
		}
		changes = append(changes, studio.WorkspaceMigrationChange{Path: migrationLedgerPath, Before: before, After: &studio.WorkspaceMigrationContent{SHA256: studio.Digest(raw), Text: string(raw)}})
	} else if q.Op == "migration_undo" {
		ledger := preview.Ledger
		if ledger == nil || q.Base != ledger.Undo.SourceDigest {
			return nil, fmt.Errorf("请先预览当前可撤销的固定文件升级")
		}
		if _, err := studio.UndoWorkspaceMigration(trusted, author, ledger.Undo); err != nil {
			return nil, err
		}
		changes = slices.Clone(ledger.Undo.Changes)
		changes = append(changes, studio.WorkspaceMigrationChange{Path: migrationLedgerPath, Before: &studio.WorkspaceMigrationContent{SHA256: studio.Digest(preview.Raw), Text: string(preview.Raw)}})
	} else {
		return nil, fmt.Errorf("未知 SDK 迁移请求")
	}
	slices.SortFunc(changes, func(a, b studio.WorkspaceMigrationChange) int { return strings.Compare(a.Path, b.Path) })
	if err := writeWorkspaceMigrationFiles(root, changes, root.Rename); err != nil {
		return nil, err
	}
	committed = true
	if e.inspection != nil && e.inspection.dir == q.Dir {
		e.inspection = nil
	}
	e.clear()
	message := "已升级 SDK 固定文件，请重新检查工程。"
	if q.Op == "migration_undo" {
		message = "已撤销本次 SDK 固定文件升级，请重新检查工程。"
	}
	return response{"changed": len(changes) - 1, "undoAvailable": q.Op == "migration_apply", "message": message}, nil
}
