package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func nativeMigrationDir(t *testing.T) string {
	t.Helper()
	base := nativeTestBase(t)
	parent := filepath.Join(base, "tmp", "native-migration")
	if err := os.MkdirAll(parent, 0700); err != nil {
		t.Fatal(err)
	}
	dir, err := os.MkdirTemp(parent, "工程 升级-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func nativeMigrationContent(value string) *studio.WorkspaceMigrationContent {
	return &studio.WorkspaceMigrationContent{SHA256: studio.Digest([]byte(value)), Text: value}
}

func TestNativeMigrationFileTransactionAndInverse(t *testing.T) {
	dir := nativeMigrationDir(t)
	if err := os.MkdirAll(filepath.Join(dir, "internal/gameapi"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "internal/gameapi/module.go"), []byte("old"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "author.txt"), []byte("author"), 0600); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	changes := []studio.WorkspaceMigrationChange{{Path: "SKILL.md", After: nativeMigrationContent("skill")}, {Path: "internal/gameapi/module.go", Before: nativeMigrationContent("old"), After: nativeMigrationContent("new")}}
	if err = writeWorkspaceMigrationFiles(root, changes, root.Rename); err != nil {
		t.Fatal(err)
	}
	if value, _ := root.ReadFile("internal/gameapi/module.go"); string(value) != "new" {
		t.Fatal(string(value))
	}
	inverse := []studio.WorkspaceMigrationChange{{Path: "SKILL.md", Before: nativeMigrationContent("skill")}, {Path: "internal/gameapi/module.go", Before: nativeMigrationContent("new"), After: nativeMigrationContent("old")}}
	if err = writeWorkspaceMigrationFiles(root, inverse, root.Rename); err != nil {
		t.Fatal(err)
	}
	if _, err = root.Lstat("SKILL.md"); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	if value, _ := root.ReadFile("internal/gameapi/module.go"); string(value) != "old" {
		t.Fatal(string(value))
	}
	if value, _ := root.ReadFile("author.txt"); string(value) != "author" {
		t.Fatal(string(value))
	}
}

func TestNativeMigrationFileTransactionRejectsStaleBeforeAndLinks(t *testing.T) {
	dir := nativeMigrationDir(t)
	if err := os.WriteFile(filepath.Join(dir, "one.go"), []byte("external"), 0600); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, changes := range [][]studio.WorkspaceMigrationChange{
		{{Path: "one.go", Before: nativeMigrationContent("old"), After: nativeMigrationContent("new")}},
		{{Path: "one.go", After: nativeMigrationContent("new")}},
		{{Path: "../escape.go", After: nativeMigrationContent("new")}},
	} {
		if err := writeWorkspaceMigrationFiles(root, changes, root.Rename); err == nil {
			t.Fatal(changes)
		}
	}
	if err := os.Symlink("one.go", filepath.Join(dir, "linked.go")); err != nil {
		t.Fatal(err)
	}
	if err := writeWorkspaceMigrationFiles(root, []studio.WorkspaceMigrationChange{{Path: "linked.go", Before: nativeMigrationContent("external"), After: nativeMigrationContent("new")}}, root.Rename); err == nil {
		t.Fatal("file link was accepted")
	}
	if err := os.Mkdir(filepath.Join(dir, "safe"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("safe", filepath.Join(dir, "parent")); err != nil {
		t.Fatal(err)
	}
	if err := writeWorkspaceMigrationFiles(root, []studio.WorkspaceMigrationChange{{Path: "parent/new.go", After: nativeMigrationContent("new")}}, root.Rename); err == nil {
		t.Fatal("parent link was accepted")
	}
	if value, _ := root.ReadFile("one.go"); string(value) != "external" {
		t.Fatal(string(value))
	}
}

func TestNativeMigrationFileTransactionRollsBackFailedCommit(t *testing.T) {
	dir := nativeMigrationDir(t)
	for _, name := range []string{"one.go", "two.go"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("old"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	changes := []studio.WorkspaceMigrationChange{{Path: "one.go", Before: nativeMigrationContent("old"), After: nativeMigrationContent("new")}, {Path: "two.go", Before: nativeMigrationContent("old"), After: nativeMigrationContent("new")}}
	commit := func(before, after string) error {
		if after == "two.go" {
			return errors.New("simulated rename failure")
		}
		return root.Rename(before, after)
	}
	if err = writeWorkspaceMigrationFiles(root, changes, commit); err == nil {
		t.Fatal("failed commit accepted")
	}
	for _, name := range []string{"one.go", "two.go"} {
		if value, _ := root.ReadFile(name); string(value) != "old" {
			t.Fatal(name, string(value))
		}
	}
	items, err := os.ReadDir(dir)
	if err != nil || len(items) != 2 {
		t.Fatal(items, err)
	}
}

func nativeMigrationFixture(t *testing.T) (*engine, string, map[string][]byte) {
	t.Helper()
	dir := nativeMigrationDir(t)
	var old struct {
		Files map[string]struct {
			Text string `json:"text"`
		} `json:"files"`
	}
	raw, err := os.ReadFile("../../../internal/studio/testdata/migration-v1.json")
	if err != nil || json.Unmarshal(raw, &old) != nil {
		t.Fatal(err)
	}
	meta := studio.Spec{ID: "migration_author", Source: "realtime", Title: "迁移作者", Version: "3.2.1", API: 1, Protocol: 1, License: "MITNC-1.0", Brief: "保留任务书", Description: "作者玩法", Guide: "作者速查", Players: []int{2}, Options: json.RawMessage("{}")}
	files := map[string][]byte{"LICENSE": []byte("license"), "docs/THIRD_PARTY.md": []byte("notices"), "rules/realtime.md": []byte("作者规则"), "games/realtime/server/module.go": []byte("package server\nfunc Module() {}\n"), "games/realtime/web/module.tsx": []byte("export default {}"), "games/realtime/web/catalog.tsx": []byte("export default {}"), "games/realtime/server/fighter_test.go": []byte("package server\nimport \"testing\"\nfunc TestAuthorFighter(t *testing.T) { if 2 != 2 { t.Fatal(\"author\") } }\n")}
	for name, value := range old.Files {
		if name != "legacy-no-storage" {
			files[name] = []byte(value.Text)
		}
	}
	files["studio.json"], _ = json.MarshalIndent(meta, "", "  ")
	for name, value := range files {
		path := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, value, 0600); err != nil {
			t.Fatal(err)
		}
	}
	trusted := map[string][]byte{}
	for name, value := range files {
		trusted[name] = bytes.Clone(value)
	}
	meta.ID, meta.Brief = "realtime", ""
	trusted["studio.json"], _ = json.Marshal(meta)
	trusted["AGENTS.md"] = []byte("新版可信协作指导\n")
	trusted["SKILL.md"] = []byte("可信开发技能\n")
	var packed bytes.Buffer
	archive := zip.NewWriter(&packed)
	for name, value := range trusted {
		entry, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = entry.Write(value); err != nil {
			t.Fatal(err)
		}
	}
	if err = archive.Close(); err != nil {
		t.Fatal(err)
	}
	kit := nativeMigrationDir(t)
	if err = os.MkdirAll(filepath.Join(kit, "templates"), 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(kit, "templates/realtime.zip"), packed.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	return &engine{root: kit, catalog: []template{{Source: "realtime", Digest: studio.Digest(packed.Bytes())}}}, dir, files
}

func TestNativeMigrationRequestsPreviewApplyRestartUndo(t *testing.T) {
	e, dir, before := nativeMigrationFixture(t)
	if result := e.process(request{Op: "migration_apply", Dir: dir}); result["ok"] != false {
		t.Fatal(result)
	}
	preview := e.process(request{Op: "migration_preview", Dir: dir})
	if preview["ok"] != true || !strings.Contains(preview["diff"].(string), "AGENTS.md") || !strings.Contains(preview["diff"].(string), "SHA-256") {
		t.Fatal(preview)
	}
	plan := preview["plan"].(*studio.WorkspaceMigrationPlan)
	if result := e.process(request{Op: "migration_apply", Dir: dir, Base: "stale"}); result["ok"] != false {
		t.Fatal(result)
	}
	result := e.process(request{Op: "migration_apply", Dir: dir, Base: plan.SourceDigest})
	if result["ok"] != true || result["undoAvailable"] != true {
		t.Fatal(result)
	}
	for _, name := range []string{"studio.json", "rules/realtime.md", "games/realtime/server/module.go", "games/realtime/server/fighter_test.go"} {
		value, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(before[name], value) {
			t.Fatal(name, err)
		}
	}
	restarted := &engine{root: e.root, catalog: e.catalog}
	view := restarted.process(request{Op: "migration_preview", Dir: dir})
	if view["ok"] != true || view["undoAvailable"] != true || !strings.Contains(view["undoDiff"].(string), "SKILL.md") {
		t.Fatal(view)
	}
	undo := view["undo"].(*studio.WorkspaceMigrationPlan)
	if result := restarted.process(request{Op: "migration_undo", Dir: dir, Base: undo.SourceDigest}); result["ok"] != true {
		t.Fatal(result)
	}
	for name, value := range before {
		actual, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil || !bytes.Equal(value, actual) {
			t.Fatal(name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "SKILL.md")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}

func TestNativeMigrationRequestRejectsExternalChanges(t *testing.T) {
	e, dir, _ := nativeMigrationFixture(t)
	preview := e.process(request{Op: "migration_preview", Dir: dir})
	if preview["ok"] != true {
		t.Fatal(preview)
	}
	plan := preview["plan"].(*studio.WorkspaceMigrationPlan)
	if err := os.WriteFile(filepath.Join(dir, "rules/realtime.md"), []byte("外部规则更改"), 0600); err != nil {
		t.Fatal(err)
	}
	if result := e.process(request{Op: "migration_apply", Dir: dir, Base: plan.SourceDigest}); result["ok"] != false {
		t.Fatal(result)
	}
	if _, err := os.Stat(filepath.Join(dir, "SKILL.md")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
}

func TestNativeMigrationBlocksActiveCheckAndDiscardsCompletedResult(t *testing.T) {
	e, dir, _ := nativeMigrationFixture(t)
	e.inspection = &inspection{dir: dir, id: "old-check"}
	preview := e.process(request{Op: "migration_preview", Dir: dir})
	if preview["ok"] != true {
		t.Fatal(preview)
	}
	plan := preview["plan"].(*studio.WorkspaceMigrationPlan)
	if value := e.process(request{Op: "migration_apply", Dir: dir, Base: plan.SourceDigest}); value["ok"] != false {
		t.Fatal("active check permitted migration", value)
	}
	e.inspection.done = true
	e.inspection.result = response{"ok": true, "digest": "old-check-result"}
	if value := e.process(request{Op: "migration_apply", Dir: dir, Base: plan.SourceDigest}); value["ok"] != true {
		t.Fatal(value)
	}
	if e.inspection != nil || e.verified != "" {
		t.Fatal("old verification can overwrite the migrated state")
	}
}

func TestNativeMigrationLedgerRejectsInvalidText(t *testing.T) {
	dir := nativeMigrationDir(t)
	if err := os.MkdirAll(filepath.Join(dir, versionsDir), 0700); err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, raw := range [][]byte{
		append(append([]byte(`{"revision":1,"undo":{"direction":"undo","source":"`), 255), []byte(`"}}`)...),
		append(append([]byte(`{"revision":1,"undo":{"direction":"undo","source":"`), 0), []byte(`"}}`)...),
	} {
		if err := root.WriteFile(migrationLedgerPath, raw, 0600); err != nil {
			t.Fatal(err)
		}
		if _, _, err := readMigrationLedger(root); err == nil {
			t.Fatal("invalid ledger text was accepted")
		}
	}
}
