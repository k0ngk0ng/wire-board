package studio

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"path"
	"reflect"
	"slices"
	"strings"
	"unicode/utf8"
)

type WorkspaceMigrationContent struct {
	SHA256 string `json:"sha256"`
	Text   string `json:"text"`
}

type WorkspaceMigrationChange struct {
	Path   string                     `json:"path"`
	Before *WorkspaceMigrationContent `json:"before"`
	After  *WorkspaceMigrationContent `json:"after"`
}

type WorkspaceMigrationPlan struct {
	Revision            int                        `json:"revision"`
	Direction           string                     `json:"direction"`
	Source              string                     `json:"source"`
	TemplateDigest      string                     `json:"templateDigest"`
	SourceDigest        string                     `json:"sourceDigest"`
	TargetDigest        string                     `json:"targetDigest"`
	SourceArchiveDigest string                     `json:"sourceArchiveDigest"`
	Changes             []WorkspaceMigrationChange `json:"changes"`
}

func migrationFile(source, name string) bool {
	if !protectedWorkspaceFile(source, name) {
		return false
	}
	if name == "SKILL.md" {
		return true
	}
	if Starter(source) && (name == "AGENTS.md" || name == "CLAUDE.md" || name == "games/"+source+"/server/module_test.go") {
		return true
	}
	return (strings.HasPrefix(name, "internal/") || strings.HasPrefix(name, "web/")) && !strings.HasSuffix(name, "_test.go") && !strings.Contains(name, "/tests/") && !strings.Contains(name, ".test.") && !strings.Contains(name, ".spec.")
}

func migrationKnownBaseline(source, name, sum string) bool {
	switch name {
	case "SKILL.md":
		return source == "realtime" && sum == "88a81a64f8d4a0dd43cad4e3ce159b94355f2494de65f22891f9747279049058"
	case "internal/gameapi/module.go":
		return sum == "adf04a6ad689e52eb5f41b459c38bb14963b69e6d8ae4313e5eaaac7ba6338d5" || sum == "35cc6a3cd1106cdb92f08eb7f1b2540f81240258307a71e5ae7877aedbd8faee"
	case "internal/gameapi/player_data.go":
		return sum == "b9d1926e4b5e717d9b344e8f8f63ed5a247bcbab4611db656480bde7e91e2d32"
	case "web/src/game-api/module.ts":
		return sum == "c1de945af155a843b79ac786e5eb4094dd0ac8c47c1d9234c8c4603de6df8580"
	case "AGENTS.md":
		return Starter(source) && sum == "eef967ddf3eb34c031e97825ca71c0284b27640349c5eca1b28777a7db8c3da5"
	case "CLAUDE.md":
		return Starter(source) && sum == "9e785de1f1ad35ffcea9614ace740713b30336bb73e1a8e80c474748769e0a7c"
	}
	return Starter(source) && name == "games/"+source+"/server/module_test.go" && sum == "6281e886c47da57c52769e60ad098e8a8385df7b48cd4ed29a85216834dd22b3"
}

func migrationProject(project *Project) error {
	if project == nil || len(project.Files) == 0 || len(project.Files) > 1200 || !idPattern.MatchString(project.Meta.Source) {
		return fmt.Errorf("workspace.migration 缺少有效的工程数据")
	}
	var meta Spec
	if strict(project.Files["studio.json"], &meta) != nil || !validSpec(meta) {
		return fmt.Errorf("workspace.migration studio.json 无效")
	}
	before, err := json.Marshal(project.Meta)
	after, other := json.Marshal(meta)
	if err != nil || other != nil || !bytes.Equal(before, after) {
		return fmt.Errorf("workspace.migration 工程元数据已变化，请重新读取")
	}
	if project.Digest != "" && !ValidDigest(project.Digest) || len(project.Archive) > 0 && (project.Digest == "" || Digest(project.Archive) != project.Digest) {
		return fmt.Errorf("workspace.migration 源归档摘要不匹配")
	}
	total := 0
	for name, raw := range project.Files {
		if len(name) > 224 || path.Clean(name) != name || path.IsAbs(name) || strings.Contains(name, "\\") {
			return fmt.Errorf("workspace.migration 工程路径无效 %s", name)
		}
		for _, part := range strings.Split(name, "/") {
			if !filePattern.MatchString(part) || strings.HasSuffix(part, ".") || devicePattern.MatchString(part) {
				return fmt.Errorf("workspace.migration 工程路径无效 %s", name)
			}
		}
		total += len(raw)
		if len(raw) > 8<<20 || total > MaxOutput {
			return fmt.Errorf("workspace.migration 工程内容超过限制")
		}
	}
	return nil
}

func migrationDigest(files map[string][]byte) string {
	keys := make([]string, 0, len(files))
	for name := range files {
		keys = append(keys, name)
	}
	slices.Sort(keys)
	hash := sha256.New()
	write := func(raw []byte) {
		var size [8]byte
		binary.BigEndian.PutUint64(size[:], uint64(len(raw)))
		_, _ = hash.Write(size[:])
		_, _ = hash.Write(raw)
	}
	for _, name := range keys {
		write([]byte(name))
		write(files[name])
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func migrationContent(raw []byte) *WorkspaceMigrationContent {
	return &WorkspaceMigrationContent{SHA256: Digest(raw), Text: string(raw)}
}

func migrationClone(project *Project) *Project {
	meta := project.Meta
	meta.Options = bytes.Clone(meta.Options)
	meta.Players = slices.Clone(meta.Players)
	if meta.Artwork != nil {
		meta.Artwork = make(map[string]Artwork, len(project.Meta.Artwork))
		for name, value := range project.Meta.Artwork {
			meta.Artwork[name] = value
		}
	}
	if project.Meta.Fluency != nil {
		value := *project.Meta.Fluency
		value.Options = bytes.Clone(value.Options)
		value.ResponseRegions = slices.Clone(value.ResponseRegions)
		value.Inputs = slices.Clone(value.Inputs)
		value.Setup = slices.Clone(value.Setup)
		for i := range value.Setup {
			value.Setup[i].Value = bytes.Clone(value.Setup[i].Value)
		}
		meta.Fluency = &value
	}
	files := make(map[string][]byte, len(project.Files))
	for name, raw := range project.Files {
		files[name] = bytes.Clone(raw)
	}
	return &Project{Meta: meta, Files: files}
}

func PlanWorkspaceMigration(trustedTemplate, authorProject *Project) (*WorkspaceMigrationPlan, error) {
	if err := migrationProject(trustedTemplate); err != nil {
		return nil, err
	}
	if err := migrationProject(authorProject); err != nil {
		return nil, err
	}
	if trustedTemplate.Meta.Source != authorProject.Meta.Source || trustedTemplate.Meta.SourceOnly != authorProject.Meta.SourceOnly {
		return nil, fmt.Errorf("workspace.migration 工程来源或模式与可信模板不一致")
	}
	source := authorProject.Meta.Source
	keys := make([]string, 0, len(trustedTemplate.Files)+len(authorProject.Files))
	for name := range authorProject.Files {
		if migrationFile(source, name) {
			if _, exists := trustedTemplate.Files[name]; !exists {
				return nil, fmt.Errorf("workspace.migration 固定接口不在当前可信模板内 %s", name)
			}
		}
	}
	for name := range trustedTemplate.Files {
		if migrationFile(source, name) {
			keys = append(keys, name)
		}
	}
	slices.Sort(keys)
	plan := &WorkspaceMigrationPlan{Revision: 1, Direction: "apply", Source: source, TemplateDigest: migrationDigest(trustedTemplate.Files), SourceDigest: migrationDigest(authorProject.Files), SourceArchiveDigest: authorProject.Digest, Changes: []WorkspaceMigrationChange{}}
	next := migrationClone(authorProject)
	for _, name := range keys {
		after := trustedTemplate.Files[name]
		before, exists := authorProject.Files[name]
		if len(after) > 1<<20 || !utf8.Valid(after) || bytes.ContainsRune(after, 0) {
			return nil, fmt.Errorf("workspace.migration 可信固定文件不是有效文本 %s", name)
		}
		if exists && bytes.Equal(before, after) {
			continue
		}
		if exists && !migrationKnownBaseline(source, name, Digest(before)) {
			return nil, fmt.Errorf("workspace.migration 固定文件已被作者修改，请先合并 %s", name)
		}
		change := WorkspaceMigrationChange{Path: name, After: migrationContent(after)}
		if exists {
			change.Before = migrationContent(before)
		}
		plan.Changes = append(plan.Changes, change)
		next.Files[name] = bytes.Clone(after)
	}
	if err := migrationProject(next); err != nil {
		return nil, err
	}
	plan.TargetDigest = migrationDigest(next.Files)
	return plan, nil
}

func migrationApplyChanges(trustedTemplate, current *Project, plan *WorkspaceMigrationPlan) (*Project, error) {
	if plan == nil || plan.Revision != 1 || plan.Source != current.Meta.Source || plan.TemplateDigest != migrationDigest(trustedTemplate.Files) || plan.SourceDigest != migrationDigest(current.Files) || !ValidDigest(plan.TargetDigest) || plan.SourceArchiveDigest != "" && plan.SourceArchiveDigest != current.Digest {
		return nil, fmt.Errorf("workspace.migration 工程或模板已变化，请重新预览迁移计划")
	}
	next := migrationClone(current)
	prior := ""
	for _, change := range plan.Changes {
		if !migrationFile(plan.Source, change.Path) || change.Path <= prior {
			return nil, fmt.Errorf("workspace.migration 计划路径越界或重复 %s", change.Path)
		}
		if _, trusted := trustedTemplate.Files[change.Path]; !trusted {
			return nil, fmt.Errorf("workspace.migration 计划缺少可信固定文件 %s", change.Path)
		}
		prior = change.Path
		before, exists := current.Files[change.Path]
		if change.Before == nil {
			if exists {
				return nil, fmt.Errorf("workspace.migration 文件已存在 %s", change.Path)
			}
		} else if !exists || change.Before.SHA256 != Digest(before) || !bytes.Equal(before, []byte(change.Before.Text)) {
			return nil, fmt.Errorf("workspace.migration 文件已变化 %s", change.Path)
		}
		if change.After == nil {
			delete(next.Files, change.Path)
			continue
		}
		if len(change.After.Text) > 1<<20 || !utf8.ValidString(change.After.Text) || strings.ContainsRune(change.After.Text, 0) || change.After.SHA256 != Digest([]byte(change.After.Text)) {
			return nil, fmt.Errorf("workspace.migration 计划文件内容无效 %s", change.Path)
		}
		next.Files[change.Path] = []byte(change.After.Text)
	}
	if migrationDigest(next.Files) != plan.TargetDigest {
		return nil, fmt.Errorf("workspace.migration 目标内容摘要不匹配")
	}
	if err := migrationProject(next); err != nil {
		return nil, err
	}
	return next, nil
}

func migrationInverse(plan *WorkspaceMigrationPlan) *WorkspaceMigrationPlan {
	undo := &WorkspaceMigrationPlan{Revision: 1, Direction: "undo", Source: plan.Source, TemplateDigest: plan.TemplateDigest, SourceDigest: plan.TargetDigest, TargetDigest: plan.SourceDigest, Changes: make([]WorkspaceMigrationChange, 0, len(plan.Changes))}
	for _, change := range plan.Changes {
		reverse := WorkspaceMigrationChange{Path: change.Path}
		if change.After != nil {
			value := *change.After
			reverse.Before = &value
		}
		if change.Before != nil {
			value := *change.Before
			reverse.After = &value
		}
		undo.Changes = append(undo.Changes, reverse)
	}
	return undo
}

func ApplyWorkspaceMigration(trustedTemplate, authorProject *Project, plan *WorkspaceMigrationPlan) (*Project, *WorkspaceMigrationPlan, error) {
	expected, err := PlanWorkspaceMigration(trustedTemplate, authorProject)
	if err != nil {
		return nil, nil, err
	}
	if plan == nil || !reflect.DeepEqual(expected, plan) {
		return nil, nil, fmt.Errorf("workspace.migration 迁移计划已变化，请重新预览")
	}
	next, err := migrationApplyChanges(trustedTemplate, authorProject, plan)
	if err != nil {
		return nil, nil, err
	}
	return next, migrationInverse(plan), nil
}

func UndoWorkspaceMigration(trustedTemplate, currentProject *Project, undo *WorkspaceMigrationPlan) (*Project, error) {
	if err := migrationProject(trustedTemplate); err != nil {
		return nil, err
	}
	if err := migrationProject(currentProject); err != nil {
		return nil, err
	}
	if undo == nil || undo.Direction != "undo" || trustedTemplate.Meta.Source != currentProject.Meta.Source || trustedTemplate.Meta.SourceOnly != currentProject.Meta.SourceOnly {
		return nil, fmt.Errorf("workspace.migration 撤销计划不属于当前工程")
	}
	restored, err := migrationApplyChanges(trustedTemplate, currentProject, undo)
	if err != nil {
		return nil, err
	}
	forward, err := PlanWorkspaceMigration(trustedTemplate, restored)
	if err != nil {
		return nil, err
	}
	if !reflect.DeepEqual(migrationInverse(forward), undo) {
		return nil, fmt.Errorf("workspace.migration 撤销内容不属于本次固定文件迁移")
	}
	return restored, nil
}
