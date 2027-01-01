package main

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestNativeMigrationAppKitDialogs(t *testing.T) {
	if runtime.GOOS != "darwin" || os.Getenv("STUDIO_MIGRATION_UI_E2E") != "1" {
		t.Skip("STUDIO_MIGRATION_UI_E2E enables actual AppKit migration dialogs")
	}
	e, dir, _ := nativeMigrationFixture(t)
	raw, err := json.Marshal(e.catalog)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(e.root, "templates.json"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	binary := filepath.Join(e.root, "studio-core")
	build := exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags", "-s -w -X main.trust="+studio.Digest(raw), "-o", binary, ".")
	build.Env = os.Environ()
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("native core build: %v %s", err, output)
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	command := exec.CommandContext(t.Context(), "node", filepath.Join(root, "sdk/studio/tests/migration-ui.mjs"), binary, dir)
	command.Env = os.Environ()
	command.Stdout, command.Stderr = os.Stdout, os.Stderr
	if err = command.Run(); err != nil {
		t.Fatal(err)
	}
}
