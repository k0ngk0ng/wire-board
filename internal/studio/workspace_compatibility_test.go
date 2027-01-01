package studio

import (
	"bytes"
	"os"
	"testing"
)

func workspaceExample(t *testing.T) *Project {
	t.Helper()
	p, err := ReadProject(fixture(t, nil))
	if err != nil {
		t.Fatal(err)
	}
	p.Files["games/demo/server/module_test.go"] = []byte("package demo\nimport \"testing\"\nfunc TestContract(t *testing.T) {}")
	p.Files["games/demo/server/prediction_test.go"] = []byte("package demo\nimport \"testing\"\nfunc TestExample(t *testing.T) {}")
	p.Files["games/demo/server/client.go"] = []byte("package demo\nconst example = true")
	p.Files["games/demo/web/scene.ts"] = []byte("export const example = true;")
	p.Files["rules/demo.md"] = []byte("author rules")
	p.Files["internal/gameapi/module.go"] = []byte("trusted interface")
	return p
}

func copyWorkspace(p *Project) *Project {
	next := &Project{Meta: p.Meta, Digest: p.Digest, Files: make(map[string][]byte, len(p.Files))}
	for name, raw := range p.Files {
		next.Files[name] = bytes.Clone(raw)
	}
	return next
}

func TestStudioEditableExamples(t *testing.T) {
	base := workspaceExample(t)
	for _, remove := range []bool{false, true} {
		next := copyWorkspace(base)
		delete(next.Files, "games/demo/server/client.go")
		delete(next.Files, "games/demo/web/scene.ts")
		next.Files["rules/demo.md"] = []byte("author changed game rules")
		if remove {
			delete(next.Files, "games/demo/server/prediction_test.go")
			next.Files["games/demo/server/game_test.go"] = []byte("package demo\nimport \"testing\"\nfunc TestOwnGame(t *testing.T) {}")
		} else {
			next.Files["games/demo/server/prediction_test.go"] = []byte("package demo\nimport \"testing\"\nfunc TestOwnRules(t *testing.T) {}")
		}
		if err := CheckWorkspace(base, next); err != nil {
			t.Fatal("author examples cannot be rewritten", err)
		}
	}
}

func TestStudioExampleChangesRequireRunnableTests(t *testing.T) {
	base := workspaceExample(t)
	for _, body := range [][]byte{nil, []byte("package demo"), []byte("package demo\nfunc TestFake() {}"), []byte("package demo\nimport \"testing\"\nfunc TestExample(t testing.T) {}")} {
		next := copyWorkspace(base)
		if body == nil {
			delete(next.Files, "games/demo/server/prediction_test.go")
		} else {
			next.Files["games/demo/server/prediction_test.go"] = body
		}
		if CheckWorkspace(base, next) == nil {
			t.Fatal("example removed without executable author rule tests")
		}
	}
}

func TestStudioFixedHarnessAndEntrypointsStayProtected(t *testing.T) {
	base := workspaceExample(t)
	for _, name := range []string{"games/demo/server/module_test.go", "internal/gameapi/module.go", "LICENSE"} {
		for _, remove := range []bool{false, true} {
			next := copyWorkspace(base)
			if remove {
				delete(next.Files, name)
			} else {
				next.Files[name] = []byte("changed")
			}
			if CheckWorkspace(base, next) == nil {
				t.Fatal("trusted contract changed", name, remove)
			}
		}
	}
	for _, name := range []string{"games/demo/server/module.go", "games/demo/web/module.tsx", "games/demo/web/catalog.tsx"} {
		next := copyWorkspace(base)
		delete(next.Files, name)
		if CheckWorkspace(base, next) == nil {
			t.Fatal("actual entrypoint removed", name)
		}
	}
}

func TestStudioCurrentTemplateCandidate(t *testing.T) {
	template, candidate := os.Getenv("STUDIO_WORKSPACE_TEMPLATE"), os.Getenv("STUDIO_WORKSPACE_CANDIDATE")
	if template == "" || candidate == "" {
		t.Skip("requires a sealed author candidate and current trusted template")
	}
	read := func(name string) *Project {
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		p, err := ReadWorkspace(raw)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	base, author := read(template), read(candidate)
	if os.Getenv("STUDIO_WORKSPACE_MIGRATE") == "1" {
		plan, err := PlanWorkspaceMigration(base, author)
		if err != nil {
			t.Fatal(err)
		}
		updated, undo, err := ApplyWorkspaceMigration(base, author, plan)
		if err != nil {
			t.Fatal(err)
		}
		for name, raw := range author.Files {
			if !migrationFile(author.Meta.Source, name) && !bytes.Equal(raw, updated.Files[name]) {
				t.Fatal("author content changed during migration", name)
			}
		}
		restored, err := UndoWorkspaceMigration(base, updated, undo)
		if err != nil || len(restored.Files) != len(author.Files) {
			t.Fatal("migration undo failed", err)
		}
		for name, raw := range author.Files {
			if !bytes.Equal(raw, restored.Files[name]) {
				t.Fatal("migration undo changed author bytes", name)
			}
		}
		t.Logf("sealed author %s: reviewed fixed file changes=%d; author bytes and undo verified", author.Digest, len(plan.Changes))
		author = updated
	}
	if err := CheckWorkspace(base, author); err != nil {
		t.Fatal("current template rejected author candidate", err)
	}
}
