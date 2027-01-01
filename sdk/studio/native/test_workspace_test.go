package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func nativeTestBase(t *testing.T) string {
	t.Helper()
	repository, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	base, err := nativeTestRoot(repository, os.Getenv("KAKUTOU_LATENCY_ROOT"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(base, 0700); err != nil {
		t.Fatal(err)
	}
	return base
}

func nativeTestRoot(repository, requested string) (string, error) {
	repository, err := filepath.EvalSymlinks(repository)
	if err != nil {
		return "", err
	}
	if requested == "" {
		requested = filepath.Join(repository, ".local", "_common", "studio", "native-tests")
	}
	if !filepath.IsAbs(requested) {
		return "", fmt.Errorf("native test directory must be absolute")
	}
	for _, part := range strings.FieldsFunc(requested, func(value rune) bool { return value == '/' || value == '\\' }) {
		if part == ".." {
			return "", fmt.Errorf("native test directory cannot contain parent traversal")
		}
	}
	requested = filepath.Clean(requested)
	root := filepath.Join(repository, ".local")
	if !nativeTestInside(root, requested) {
		common, err := nativeTestCommonRepository(repository)
		if err != nil {
			return "", fmt.Errorf("native test directory must be inside a repository .local directory: %w", err)
		}
		root = filepath.Join(common, ".local")
	}
	if err := nativeTestDirectory(root, requested); err != nil {
		return "", err
	}
	return requested, nil
}

func nativeTestInside(root, path string) bool {
	relative, err := filepath.Rel(root, path)
	return err == nil && !filepath.IsAbs(relative) && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

func nativeTestDirectory(root, path string) error {
	if !nativeTestInside(root, path) {
		return fmt.Errorf("native test directory must be inside %s", root)
	}
	relative, err := filepath.Rel(root, path)
	if err != nil {
		return err
	}
	parts := []string{}
	if relative != "." {
		parts = strings.Split(relative, string(filepath.Separator))
	}
	current := root
	for index := -1; index < len(parts); index++ {
		if index >= 0 {
			current = filepath.Join(current, parts[index])
		}
		info, err := os.Lstat(current)
		if os.IsNotExist(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("native test directory contains a link or non-directory: %s", current)
		}
	}
	return nil
}

func nativeTestMetadata(path string) (string, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("Git metadata must be a regular file: %s", path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	value := strings.TrimSpace(string(data))
	if value == "" {
		return "", fmt.Errorf("Git metadata is empty: %s", path)
	}
	return value, nil
}

func nativeTestCommonRepository(repository string) (string, error) {
	worktree := filepath.Join(repository, ".git")
	value, err := nativeTestMetadata(worktree)
	if err != nil {
		return "", err
	}
	gitDir, ok := strings.CutPrefix(value, "gitdir: ")
	if !ok {
		return "", fmt.Errorf("worktree Git metadata has no gitdir")
	}
	if !filepath.IsAbs(gitDir) {
		gitDir = filepath.Join(repository, gitDir)
	}
	gitDir = filepath.Clean(gitDir)
	physical, err := filepath.EvalSymlinks(gitDir)
	if err != nil || physical != gitDir {
		return "", fmt.Errorf("worktree Git directory is invalid: %s", gitDir)
	}
	common, err := nativeTestMetadata(filepath.Join(gitDir, "commondir"))
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(common) {
		common = filepath.Join(gitDir, common)
	}
	common = filepath.Clean(common)
	if filepath.Base(common) != ".git" || filepath.Dir(filepath.Dir(gitDir)) != common || filepath.Base(filepath.Dir(gitDir)) != "worktrees" {
		return "", fmt.Errorf("worktree common Git directory is invalid")
	}
	back, err := nativeTestMetadata(filepath.Join(gitDir, "gitdir"))
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(back) {
		back = filepath.Join(gitDir, back)
	}
	if filepath.Clean(back) != worktree {
		return "", fmt.Errorf("worktree Git back-reference does not match")
	}
	return filepath.Dir(common), nil
}

func nativeWorkspaceFixture(t *testing.T) string {
	t.Helper()
	repository, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(repository, ".local", "_common", "studio", "native-tests", "policy-fixtures")
	if err = os.MkdirAll(base, 0700); err != nil {
		t.Fatal(err)
	}
	fixture, err := os.MkdirTemp(base, "workspace-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(fixture) })
	return fixture
}

func TestNativeWorkspaceDefaultRunsWithoutTaskEnv(t *testing.T) {
	t.Setenv("KAKUTOU_LATENCY_ROOT", "")
	for _, name := range []string{"migration", "scan"} {
		ran := false
		t.Run(name, func(t *testing.T) {
			if name == "migration" {
				dir := nativeMigrationDir(t)
				if _, err := os.Stat(dir); err != nil {
					t.Fatal(err)
				}
				repository, err := filepath.Abs("../../..")
				if err != nil {
					t.Fatal(err)
				}
				root := filepath.Join(repository, ".local", "_common", "studio", "native-tests")
				if path, err := filepath.Rel(root, dir); err != nil || filepath.IsAbs(path) || path == ".." || len(path) > 3 && path[:3] == ".."+string(filepath.Separator) {
					t.Fatal("default migration fixture escaped the repository root", dir, err)
				}
			} else {
				TestScanIgnoresProjectLocalBuildArtifacts(t)
			}
			ran = true
		})
		if !ran {
			t.Fatalf("ordinary CI skipped mandatory %s verification without a task environment", name)
		}
	}
}

func TestNativeWorkspaceRootRejectsOutsideAndLinks(t *testing.T) {
	fixture := nativeWorkspaceFixture(t)
	repository := filepath.Join(fixture, "repository")
	if err := os.MkdirAll(filepath.Join(repository, ".local"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{
		filepath.Join(fixture, "outside"),
		"relative-task",
		filepath.Join(repository, ".local-sibling", "task"),
		filepath.Join(repository, ".local", "..", "outside"),
		filepath.Join(repository, ".local") + string(filepath.Separator) + "safe" + string(filepath.Separator) + ".." + string(filepath.Separator) + "task",
	} {
		if value, err := nativeTestRoot(repository, path); err == nil {
			t.Fatalf("uncontrolled test path accepted: %q -> %q", path, value)
		}
	}
	outside := filepath.Join(fixture, "external-directory")
	if err := os.Mkdir(outside, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(repository, ".local", "linked")); err != nil {
		t.Fatal(err)
	}
	if value, err := nativeTestRoot(repository, filepath.Join(repository, ".local", "linked", "task")); err == nil {
		t.Fatal("link escaped the repository local directory", value)
	}
	if value, err := nativeTestRoot(repository, filepath.Join(repository, ".local", "linked")); err == nil {
		t.Fatal("target link escaped the repository local directory", value)
	}
	if err := os.Symlink(filepath.Join(outside, "missing"), filepath.Join(repository, ".local", "dangling")); err != nil {
		t.Fatal(err)
	}
	if value, err := nativeTestRoot(repository, filepath.Join(repository, ".local", "dangling", "task")); err == nil {
		t.Fatal("dangling link escaped the repository local directory", value)
	}
	inside := filepath.Join(repository, ".local", "feature", "nested")
	if value, err := nativeTestRoot(repository, inside); err != nil || value != inside {
		t.Fatal(value, err)
	}
	want := filepath.Join(repository, ".local", "_common", "studio", "native-tests")
	if value, err := nativeTestRoot(repository, ""); err != nil || value != want {
		t.Fatal(value, err)
	}
	linked := filepath.Join(fixture, "linked-repository")
	if err := os.MkdirAll(linked, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(linked, ".local")); err != nil {
		t.Fatal(err)
	}
	if value, err := nativeTestRoot(linked, ""); err == nil {
		t.Fatal("default root followed an external local-directory link", value)
	}
}

func TestNativeWorkspaceRootAllowsVerifiedWorktreeCommonRepository(t *testing.T) {
	fixture := nativeWorkspaceFixture(t)
	common := filepath.Join(fixture, "common")
	worktree := filepath.Join(fixture, "worktree")
	git := filepath.Join(common, ".git")
	gitDir := filepath.Join(git, "worktrees", "task")
	for _, dir := range []string{gitDir, worktree, filepath.Join(common, ".local")} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for path, value := range map[string]string{
		filepath.Join(worktree, ".git"):    "gitdir: " + gitDir + "\n",
		filepath.Join(gitDir, "commondir"): "../..\n",
		filepath.Join(gitDir, "gitdir"):    filepath.Join(worktree, ".git") + "\n",
	} {
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	want := filepath.Join(common, ".local", "any-game", "task")
	if value, err := nativeTestRoot(worktree, want); err != nil || value != want {
		t.Fatal(value, err)
	}
	for _, path := range []string{
		filepath.Join(common, ".local-sibling", "task"),
		filepath.Join(common, ".local") + string(filepath.Separator) + ".." + string(filepath.Separator) + "outside",
	} {
		if value, err := nativeTestRoot(worktree, path); err == nil {
			t.Fatal("verified common repository accepted an external path", value)
		}
	}
	if err := os.WriteFile(filepath.Join(gitDir, "gitdir"), []byte(filepath.Join(fixture, "unrelated", ".git")), 0600); err != nil {
		t.Fatal(err)
	}
	if value, err := nativeTestRoot(worktree, want); err == nil {
		t.Fatal("forged worktree back-reference accepted", value)
	}
}
