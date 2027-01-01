package main

import "testing"

func TestAuthorWorkspaceEditableFiles(t *testing.T) {
	for _, test := range []struct {
		path string
		want bool
	}{
		{"studio.json", true},
		{"rules/realtime.md", true},
		{"games/realtime/server/prediction_test.go", true},
		{"games/realtime/server/author_test.go", true},
		{"games/realtime/web/input.test.ts", true},
		{"games/realtime/server/module_test.go", false},
		{"games/realtime/server/tests/fixed_test.go", false},
		{"games/realtime/tests/fixed.go", false},
		{"games/realtime/assets/art.ts", false},
		{"games/realtime/web/Cover.tsx", false},
		{"internal/gameapi/module.go", false},
		{"web/src/game-api/module.ts", false},
		{"AGENTS.md", false},
		{"CLAUDE.md", false},
		{"SKILL.md", false},
		{"rules/other.md", false},
		{"games/other/server/author_test.go", false},
	} {
		if got := editableWorkspaceFile(test.path, "realtime"); got != test.want {
			t.Errorf("%s editable=%v want=%v", test.path, got, test.want)
		}
	}
	if editable("games/realtime/server/module_test.go") {
		t.Fatal("generic harness may not be created as author source")
	}
}
