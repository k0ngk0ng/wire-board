package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestStudioFluencyHelperRejectsAnUnmaterializedHost(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STUDIO_FLUENCY_INPUT", filepath.Join(root, "input"))
	t.Setenv("STUDIO_FLUENCY_WEB", filepath.Join(root, "missing-web"))
	t.Setenv("STUDIO_FLUENCY_RUNNER", filepath.Join(root, "missing-runner.mjs"))
	t.Setenv("TMPDIR", root)
	t.Setenv("STUDIO_FLUENCY_WORK", root)
	var output bytes.Buffer
	if err := runStudioFluencyHost(context.Background(), &output); err == nil || output.Len() != 0 {
		t.Fatal("untrusted or absent host produced a report", output.String(), err)
	}
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 0 {
		t.Fatal("failed command retained a runtime", entries, err)
	}
}
