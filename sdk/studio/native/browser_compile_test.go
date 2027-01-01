package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestBrowserPlatformBoundary(t *testing.T) {
	for _, code := range []string{"WebAssembly.instantiate(bytes,{})", "new Go()", "studioClientRules('{}')"} {
		if !privilegedRuntime.MatchString(code) {
			t.Fatal(code)
		}
	}
	if privilegedRuntime.MatchString("props.rules.request({op:'step'})") {
		t.Fatal("platform rule port rejected")
	}
}

func TestBrowserNativeCompilerNeedsWorkspace(t *testing.T) {
	p := &studio.Project{Meta: studio.Spec{ID: "example", Source: "realtime", Prediction: true}}
	for _, owner := range []string{"", ".", "relative/project"} {
		e := &engine{owner: owner}
		if _, err := e.rulesTarget(t.Context(), p, true); err == nil || !strings.Contains(err.Error(), "工程目录") {
			t.Fatal(owner, err)
		}
	}
}

func TestBrowserNativeCompilerRejectsLinkedWorkspaceCache(t *testing.T) {
	area := t.TempDir()
	owner := filepath.Join(area, "project")
	outside := filepath.Join(area, "outside")
	for _, directory := range []string{owner, outside} {
		if err := os.MkdirAll(directory, 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(owner, ".local")); err != nil {
		t.Fatal(err)
	}
	p := &studio.Project{Meta: studio.Spec{ID: "example", Source: "realtime", Prediction: true}}
	e := &engine{owner: owner}
	if _, err := e.rulesTarget(t.Context(), p, true); err == nil || !strings.Contains(err.Error(), "链接") {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(outside)
	if err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
}

func TestBrowserNativeCompiler(t *testing.T) {
	area := os.Getenv("KAKUTOU_LATENCY_ROOT")
	if area == "" {
		t.Skip("KAKUTOU_LATENCY_ROOT enables packaged compiler E2E")
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(area, "tmp", "native-browser-compiler")
	if err = os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	run := func(target string, args ...string) string {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), "go", args...)
		cmd.Dir = root
		cmd.Env = append(os.Environ(), "GOOS="+target, "GOARCH=wasm", "CGO_ENABLED=0")
		out, failure := cmd.CombinedOutput()
		if failure != nil {
			t.Fatalf("%v: %s", failure, out)
		}
		return strings.TrimSpace(string(out))
	}
	for _, target := range []string{"wasip1", "js"} {
		if err = os.MkdirAll(filepath.Join(dir, target), 0700); err != nil {
			t.Fatal(err)
		}
		packages := []string{"list", "-mod=readonly", "-trimpath", "-export", "-deps", "-f", "{{if .Export}}{{.ImportPath}} {{.Export}}{{end}}", "encoding/json", "fmt", "io", "os", "reflect", "slices", "./internal/gameapi"}
		if target == "js" {
			packages = append(packages, "syscall/js")
		}
		libs := map[string]string{}
		for _, line := range strings.Split(run(target, packages...), "\n") {
			if line == "" {
				continue
			}
			name, file, found := strings.Cut(line, " ")
			if !found {
				t.Fatal(line)
			}
			local := filepath.Join(target, studio.Digest([]byte(name))+".a")
			if err = os.Symlink(file, filepath.Join(dir, local)); err != nil {
				t.Fatal(err)
			}
			libs[name] = local
		}
		name := "lib.json"
		if target == "js" {
			name = "lib-browser.json"
		}
		raw, _ := json.Marshal(libs)
		if err = os.WriteFile(filepath.Join(dir, name), raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"bridge.go.in", "browser-bridge.go.in"} {
		raw, failure := os.ReadFile(filepath.Join(root, "sdk/studio/build", name))
		if failure != nil {
			t.Fatal(failure)
		}
		if err = os.WriteFile(filepath.Join(dir, name), raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"compile", "link"} {
		if runtime.GOOS == "windows" {
			name += ".exe"
		}
		if err = os.Symlink(filepath.Join(runtime.GOROOT(), "pkg/tool", runtime.GOOS+"_"+runtime.GOARCH, name), filepath.Join(dir, name)); err != nil {
			t.Fatal(err)
		}
	}
	p := &studio.Project{Meta: studio.Spec{ID: "example", Source: "realtime", Prediction: true}, Files: map[string][]byte{
		"games/realtime/server/module.go": []byte(`package server
import("encoding/json";"github.com/k0ngk0ng/wire-board/internal/gameapi")
func Module() gameapi.Module{return gameapi.Module{Realtime:true,ClientRules:func(raw json.RawMessage)(any,error){return raw,nil}}}
`),
	}}
	e := &engine{root: dir, owner: dir}
	for _, browser := range []bool{false, true} {
		program, failure := e.rulesTarget(context.Background(), p, browser)
		if failure != nil || !bytes.HasPrefix(program, []byte{0, 97, 115, 109, 1, 0, 0, 0}) {
			t.Fatalf("browser=%v bytes=%d failure=%v", browser, len(program), failure)
		}
	}
}
