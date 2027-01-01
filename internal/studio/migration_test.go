package studio

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func migrationFixture(t *testing.T) (*Project, *Project, map[string]WorkspaceMigrationContent) {
	t.Helper()
	raw, err := os.ReadFile("testdata/migration-v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var stored struct {
		Files map[string]WorkspaceMigrationContent `json:"files"`
	}
	if err = json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	for path, content := range stored.Files {
		if Digest([]byte(content.Text)) != content.SHA256 {
			t.Fatal("damaged baseline", path)
		}
	}
	meta := Spec{ID: "realtime", Source: "realtime", Title: "可信模板", Version: "1.0.0", API: 1, Protocol: 1, License: "MITNC-1.0", Description: "模板", Guide: "说明", Players: []int{2, 4}, Options: json.RawMessage("{}")}
	files := map[string][]byte{}
	for path, content := range stored.Files {
		if path != "legacy-no-storage" {
			files[path] = []byte(content.Text)
		}
	}
	read := func(path string) []byte {
		t.Helper()
		value, failure := os.ReadFile(path)
		if failure != nil {
			t.Fatal(failure)
		}
		return value
	}
	files["internal/gameapi/module.go"] = read("../gameapi/module.go")
	files["web/src/game-api/module.ts"] = read("../../web/src/game-api/module.ts")
	files["AGENTS.md"] = []byte("新版可信协作约定\n")
	files["CLAUDE.md"] = []byte("先读新版协作约定与技能\n")
	files["SKILL.md"] = []byte("新版可信通用技能\n")
	files["games/realtime/server/module_test.go"] = append(bytes.Clone(files["games/realtime/server/module_test.go"]), '\n')
	files["games/realtime/server/module.go"] = []byte("package server\nvar demo = 1\n")
	files["games/realtime/server/race_test.go"] = []byte("package server\nvar demoTest = 1\n")
	files["rules/realtime.md"] = []byte("示范规则\n")
	files["LICENSE"] = []byte("原有许可\n")
	files["games/realtime/assets/public/original.png"] = []byte{137, 80, 78, 71, 0, 255}
	configuration, _ := json.MarshalIndent(meta, "", "  ")
	files["studio.json"] = configuration
	trusted := &Project{Meta: meta, Digest: Digest([]byte("trusted archive")), Files: files}
	authorMeta := meta
	authorMeta.ID, authorMeta.Title, authorMeta.Version, authorMeta.Brief = "author_fighter", "作者作品", "7.4.2", "完整保留作者任务书与版本"
	authorFiles := map[string][]byte{}
	for path, content := range files {
		authorFiles[path] = bytes.Clone(content)
	}
	for _, path := range []string{"internal/gameapi/module.go", "web/src/game-api/module.ts", "AGENTS.md", "CLAUDE.md", "games/realtime/server/module_test.go"} {
		authorFiles[path] = []byte(stored.Files[path].Text)
	}
	delete(authorFiles, "SKILL.md")
	delete(authorFiles, "games/realtime/server/race_test.go")
	authorFiles["rules/realtime.md"] = []byte("作者自己的复杂格斗规则\n")
	authorFiles["games/realtime/server/module.go"] = []byte("package server\nvar fighters = 18\n")
	authorFiles["games/realtime/server/fighter_test.go"] = []byte("package server\nimport \"testing\"\nfunc TestFighter(t *testing.T) { if 18 < 2 { t.Fatal(18) } }\n")
	authorFiles["games/realtime/web/custom.test.ts"] = []byte("export const authorTest = 18\n")
	authorFiles["studio.json"], _ = json.MarshalIndent(authorMeta, "", "    ")
	author := &Project{Meta: authorMeta, Digest: Digest([]byte("author archive")), Archive: []byte("author archive"), Files: authorFiles}
	return trusted, author, stored.Files
}

func TestWorkspaceMigrationPlanApplyUndo(t *testing.T) {
	trusted, author, _ := migrationFixture(t)
	before, _ := json.Marshal(author.Files)
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil || plan == nil || plan.Revision != 1 || plan.Direction != "apply" || plan.SourceArchiveDigest != author.Digest || len(plan.Changes) < 5 {
		t.Fatal(plan, err)
	}
	paths := []string{}
	for _, change := range plan.Changes {
		paths = append(paths, change.Path)
		if change.Path == "studio.json" || strings.HasPrefix(change.Path, "rules/") || strings.Contains(change.Path, "/assets/") || strings.HasSuffix(change.Path, "/fighter_test.go") || strings.HasSuffix(change.Path, "/race_test.go") || change.Path == "LICENSE" {
			t.Fatal("migration touched author or unrelated content", change.Path)
		}
		if change.After == nil || change.After.SHA256 != Digest([]byte(change.After.Text)) || change.Before != nil && change.Before.SHA256 != Digest([]byte(change.Before.Text)) {
			t.Fatal(change)
		}
	}
	if !slices.IsSorted(paths) || !slices.Contains(paths, "SKILL.md") {
		t.Fatal(paths)
	}
	next, undo, err := ApplyWorkspaceMigration(trusted, author, plan)
	if err != nil || next == nil || undo == nil || undo.Direction != "undo" || next.Digest != "" || next.Archive != nil {
		t.Fatal(next, undo, err)
	}
	if !reflect.DeepEqual(author.Meta, next.Meta) || !bytes.Equal(next.Files["studio.json"], author.Files["studio.json"]) {
		t.Fatal("author metadata changed")
	}
	for path, content := range author.Files {
		if !slices.Contains(paths, path) && !bytes.Equal(content, next.Files[path]) {
			t.Fatal("author content changed", path)
		}
	}
	if _, found := next.Files["games/realtime/server/race_test.go"]; found {
		t.Fatal("template demonstration test copied into author project")
	}
	next.Digest = Digest([]byte("legitimate native repack"))
	next.Archive = []byte("legitimate native repack")
	restored, err := UndoWorkspaceMigration(trusted, next, undo)
	if err != nil || restored.Digest != "" || restored.Archive != nil || !reflect.DeepEqual(restored.Files, author.Files) || !reflect.DeepEqual(restored.Meta, author.Meta) {
		t.Fatal("undo did not restore exactly the migrated files", err)
	}
	after, _ := json.Marshal(author.Files)
	if !bytes.Equal(before, after) {
		t.Fatal("pure migration mutated original project")
	}
}

func TestWorkspaceMigrationPreviousPredictionSkill(t *testing.T) {
	raw, err := os.ReadFile("testdata/migration-prediction-skill.json")
	if err != nil {
		t.Fatal(err)
	}
	var previous struct {
		Source   string `json:"source"`
		Template string `json:"template"`
		SHA256   string `json:"sha256"`
		Text     string `json:"text"`
	}
	if err = json.Unmarshal(raw, &previous); err != nil || previous.Source != "realtime" || !ValidDigest(previous.Template) || previous.SHA256 != "88a81a64f8d4a0dd43cad4e3ce159b94355f2494de65f22891f9747279049058" || Digest([]byte(previous.Text)) != previous.SHA256 {
		t.Fatal("damaged trusted intermediate SDK skill", err)
	}
	trusted, _, _ := migrationFixture(t)
	author := migrationClone(trusted)
	author.Files["SKILL.md"] = []byte(previous.Text)
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil || len(plan.Changes) != 1 || plan.Changes[0].Path != "SKILL.md" || plan.Changes[0].Before.SHA256 != previous.SHA256 {
		t.Fatal("verified SDK guidance cannot migrate", plan, err)
	}
	next, undo, err := ApplyWorkspaceMigration(trusted, author, plan)
	if err != nil || !bytes.Equal(next.Files["SKILL.md"], trusted.Files["SKILL.md"]) {
		t.Fatal("trusted skill update failed", err)
	}
	restored, err := UndoWorkspaceMigration(trusted, next, undo)
	if err != nil || !reflect.DeepEqual(restored.Files, author.Files) {
		t.Fatal("trusted skill update did not undo exactly", err)
	}
	author.Files["SKILL.md"] = append(author.Files["SKILL.md"], ' ')
	if _, err = PlanWorkspaceMigration(trusted, author); err == nil {
		t.Fatal("altered intermediate SDK skill accepted")
	}
	if migrationKnownBaseline("turnbased", "SKILL.md", previous.SHA256) || migrationKnownBaseline("pal", "SKILL.md", previous.SHA256) {
		t.Fatal("realtime skill baseline crossed source scope")
	}
}

func TestWorkspaceMigrationLegacyStorageInterface(t *testing.T) {
	trusted, author, old := migrationFixture(t)
	author.Files["internal/gameapi/module.go"] = []byte(old["legacy-no-storage"].Text)
	delete(author.Files, "internal/gameapi/player_data.go")
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil {
		t.Fatal(err)
	}
	next, undo, err := ApplyWorkspaceMigration(trusted, author, plan)
	if err != nil || !bytes.Equal(next.Files["internal/gameapi/module.go"], trusted.Files["internal/gameapi/module.go"]) || !bytes.Equal(next.Files["internal/gameapi/player_data.go"], trusted.Files["internal/gameapi/player_data.go"]) {
		t.Fatal("previous exact interface was not upgraded", err)
	}
	restored, err := UndoWorkspaceMigration(trusted, next, undo)
	if err != nil {
		t.Fatal(err)
	}
	if _, present := restored.Files["internal/gameapi/player_data.go"]; present || !bytes.Equal(restored.Files["internal/gameapi/module.go"], author.Files["internal/gameapi/module.go"]) {
		t.Fatal("undo did not remove only the newly added API file")
	}
}

func TestWorkspaceMigrationRejectsCustomFixedFiles(t *testing.T) {
	for _, path := range []string{"internal/gameapi/module.go", "web/src/game-api/module.ts", "AGENTS.md", "CLAUDE.md", "games/realtime/server/module_test.go", "SKILL.md", "internal/gameapi/custom.go"} {
		t.Run(path, func(t *testing.T) {
			trusted, author, _ := migrationFixture(t)
			author.Files[path] = []byte("author changed this fixed file\n")
			before, _ := json.Marshal(author.Files)
			if plan, err := PlanWorkspaceMigration(trusted, author); err == nil || plan != nil || !strings.Contains(err.Error(), path) {
				t.Fatal("custom fixed file was silently overwritten", path, plan, err)
			}
			after, _ := json.Marshal(author.Files)
			if !bytes.Equal(before, after) {
				t.Fatal("conflict mutated author files")
			}
		})
	}
}

func TestWorkspaceMigrationRejectsStaleOrTamperedPlan(t *testing.T) {
	for _, failure := range []string{"author-file", "metadata", "archive", "template", "after-text", "after-hash", "before-hash", "target", "path", "direction"} {
		t.Run(failure, func(t *testing.T) {
			trusted, author, _ := migrationFixture(t)
			plan, err := PlanWorkspaceMigration(trusted, author)
			if err != nil {
				t.Fatal(err)
			}
			switch failure {
			case "author-file":
				author.Files["games/realtime/server/fighter_test.go"] = []byte("changed after preview")
			case "metadata":
				author.Meta.Brief = "changed metadata without changing studio.json"
			case "archive":
				author.Digest = Digest([]byte("other archive"))
				author.Archive = nil
			case "template":
				trusted.Files["SKILL.md"] = []byte("newer trusted catalog")
			case "after-text":
				plan.Changes[0].After.Text += "tampered"
			case "after-hash":
				plan.Changes[0].After.SHA256 = Digest(nil)
			case "before-hash":
				plan.Changes[0].Before.SHA256 = Digest(nil)
			case "target":
				plan.TargetDigest = Digest(nil)
			case "path":
				plan.Changes[0].Path = "../outside"
			case "direction":
				plan.Direction = "undo"
			}
			if next, undo, err := ApplyWorkspaceMigration(trusted, author, plan); err == nil || next != nil || undo != nil {
				t.Fatal("stale or tampered plan accepted", failure, err)
			}
		})
	}
}

func TestWorkspaceMigrationUndoProtectsLaterChanges(t *testing.T) {
	for _, path := range []string{"SKILL.md", "rules/realtime.md", "games/realtime/server/fighter_test.go"} {
		t.Run(path, func(t *testing.T) {
			trusted, author, _ := migrationFixture(t)
			plan, err := PlanWorkspaceMigration(trusted, author)
			if err != nil {
				t.Fatal(err)
			}
			next, undo, err := ApplyWorkspaceMigration(trusted, author, plan)
			if err != nil {
				t.Fatal(err)
			}
			next.Files[path] = []byte("author edited after migration")
			if restored, err := UndoWorkspaceMigration(trusted, next, undo); err == nil || restored != nil {
				t.Fatal("undo accepted a stale workspace")
			}
			if string(next.Files[path]) != "author edited after migration" {
				t.Fatal("failed undo mutated author changes")
			}
		})
	}
}

func TestWorkspaceMigrationAllSourcesReceiveTrustedSkill(t *testing.T) {
	trusted, author, _ := migrationFixture(t)
	for _, project := range []*Project{trusted, author} {
		project.Meta.Source, project.Meta.SourceOnly = "gomoku", true
		project.Files["studio.json"], _ = json.Marshal(project.Meta)
		for name, raw := range project.Files {
			if strings.HasPrefix(name, "games/realtime/") || name == "rules/realtime.md" {
				replacement := strings.ReplaceAll(name, "realtime", "gomoku")
				project.Files[replacement] = raw
				delete(project.Files, name)
			}
		}
		delete(project.Files, "AGENTS.md")
		delete(project.Files, "CLAUDE.md")
	}
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, change := range plan.Changes {
		if change.Path == "SKILL.md" {
			found = true
		}
		if strings.Contains(change.Path, "games/") || strings.HasPrefix(change.Path, "rules/") {
			t.Fatal("source-only game or rules were rewritten", change.Path)
		}
	}
	if !found {
		t.Fatal("trusted root skill was not offered for an existing source-only project")
	}
}

func TestWorkspaceMigrationRejectsInvalidInputsAndFixedTargets(t *testing.T) {
	for _, failure := range []string{"nil-template", "nil-author", "source", "source-only", "archive", "path", "utf8", "nul", "size"} {
		t.Run(failure, func(t *testing.T) {
			trusted, author, _ := migrationFixture(t)
			switch failure {
			case "nil-template":
				trusted = nil
			case "nil-author":
				author = nil
			case "source":
				author.Meta.Source = "turnbased"
				author.Files["studio.json"], _ = json.Marshal(author.Meta)
			case "source-only":
				author.Meta.SourceOnly = true
				author.Files["studio.json"], _ = json.Marshal(author.Meta)
			case "archive":
				author.Archive = []byte("corrupted archive")
			case "path":
				trusted.Files["internal/../../outside"] = []byte("bad path")
			case "utf8", "nul", "size":
				raw := []byte{255}
				if failure == "nul" {
					raw = []byte{0}
				}
				if failure == "size" {
					raw = bytes.Repeat([]byte("x"), 1<<20+1)
				}
				trusted.Files["internal/gameapi/module.go"] = raw
				author.Files["internal/gameapi/module.go"] = bytes.Clone(raw)
			}
			if plan, err := PlanWorkspaceMigration(trusted, author); err == nil || plan != nil {
				t.Fatal("invalid migration input accepted", failure, err)
			}
		})
	}
}

func TestWorkspaceMigrationRejectsForgedUndo(t *testing.T) {
	for _, failure := range []string{"path", "after", "before", "target", "direction", "catalog"} {
		t.Run(failure, func(t *testing.T) {
			trusted, author, _ := migrationFixture(t)
			plan, err := PlanWorkspaceMigration(trusted, author)
			if err != nil {
				t.Fatal(err)
			}
			next, undo, err := ApplyWorkspaceMigration(trusted, author, plan)
			if err != nil {
				t.Fatal(err)
			}
			switch failure {
			case "path":
				undo.Changes[0].Path = "studio.json"
			case "after":
				undo.Changes[0].After.Text = "injected content"
			case "before":
				undo.Changes[0].Before.SHA256 = Digest(nil)
			case "target":
				undo.TargetDigest = Digest(nil)
			case "direction":
				undo.Direction = "apply"
			case "catalog":
				trusted.Files["SKILL.md"] = []byte("different trusted catalog")
			}
			if restored, err := UndoWorkspaceMigration(trusted, next, undo); err == nil || restored != nil {
				t.Fatal("forged undo accepted", failure)
			}
		})
	}
}

func TestWorkspaceMigrationNoChangesAndInputIsolation(t *testing.T) {
	trusted, author, _ := migrationFixture(t)
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil {
		t.Fatal(err)
	}
	next, _, err := ApplyWorkspaceMigration(trusted, author, plan)
	if err != nil {
		t.Fatal(err)
	}
	empty, err := PlanWorkspaceMigration(trusted, next)
	if err != nil || len(empty.Changes) != 0 || empty.SourceDigest != empty.TargetDigest {
		t.Fatal(empty, err)
	}
	next.Meta.Options[0] = '!'
	next.Files["rules/realtime.md"][0] = '!'
	if author.Meta.Options[0] != '{' || author.Files["rules/realtime.md"][0] == '!' {
		t.Fatal("migration result aliases author data")
	}
}

func TestWorkspaceMigrationFluencyMetadataDoesNotAlias(t *testing.T) {
	trusted, author, _ := migrationFixture(t)
	author.Meta.Fluency = &FluencyScenario{
		Revision: 1, Seed: 42, Players: 2, Hz: 60, Canvas: "canvas", Progress: "/game/data/view/frame",
		Region:          FluencyRegion{Width: 10000, Height: 10000},
		ResponseRegions: []FluencyRegion{{Width: 5000, Height: 10000}, {X: 5000, Width: 5000, Height: 10000}},
		Inputs:          []FluencyInput{{Key: "ArrowRight", Touch: "button"}},
		Setup:           []FluencySetup{{Seat: 0, Type: "prepare", Value: json.RawMessage(`{"type":"ready"}`)}},
		Options:         json.RawMessage(`{"arena":7}`),
	}
	author.Files["studio.json"], _ = json.Marshal(author.Meta)
	plan, err := PlanWorkspaceMigration(trusted, author)
	if err != nil {
		t.Fatal(err)
	}
	next, _, err := ApplyWorkspaceMigration(trusted, author, plan)
	if err != nil {
		t.Fatal(err)
	}
	next.Meta.Fluency.ResponseRegions[0].X = 1
	next.Meta.Fluency.Inputs[0].Key = "Other"
	next.Meta.Fluency.Setup[0].Value[0] = '!'
	next.Meta.Fluency.Options[0] = '!'
	if author.Meta.Fluency.ResponseRegions[0].X != 0 || author.Meta.Fluency.Inputs[0].Key != "ArrowRight" || author.Meta.Fluency.Setup[0].Value[0] != '{' || author.Meta.Fluency.Options[0] != '{' {
		t.Fatal("migration result aliases mutable fluency metadata")
	}
}
