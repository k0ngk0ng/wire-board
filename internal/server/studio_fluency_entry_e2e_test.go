package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioFluencyEntryRealHTTP(t *testing.T) {
	if os.Getenv("STUDIO_FLUENCY_ENTRY_E2E") != "1" {
		t.Skip("STUDIO_FLUENCY_ENTRY_E2E enables the real browser and sealed package fixture")
	}
	task := os.Getenv("KAKUTOU_LATENCY_ROOT")
	root, err := filepath.Abs("../..")
	if err != nil || task == "" {
		t.Fatal("missing task workspace", err)
	}
	read := func(path string) []byte {
		t.Helper()
		value, failure := os.ReadFile(path)
		if failure != nil {
			t.Fatal(failure)
		}
		return value
	}
	archive := read(filepath.Join(task, "tmp/ui/candidate/project.zip"))
	project, err := studio.ReadProject(archive)
	if err != nil {
		t.Fatal(err)
	}
	game := filepath.Join(task, "tmp/ui/candidate/game")
	out := studio.Output{Digest: project.Digest, Program: read(filepath.Join(game, "rules.wasm")), Browser: read(filepath.Join(game, "browser.wasm")), Board: read(filepath.Join(game, "frame.js")), Style: read(filepath.Join(game, "frame.css"))}
	runtime, err := loadPublication(t.Context(), project, out)
	if err != nil {
		t.Fatal(err)
	}
	app, err := New(Config{DataDir: t.TempDir(), InviteCode: "test-invite", ClientLoading: true, RequireLibrary: true}, os.DirFS(filepath.Join(task, "tmp/fluency-entry/dist")))
	if err != nil {
		t.Fatal(err)
	}
	defer app.Close()
	app.mu.Lock()
	err = app.acceptRuntime(runtime)
	if err == nil {
		app.installRuntime(runtime)
	}
	compiled, err := json.Marshal(out)
	if err == nil {
		_, err = app.db.Exec(`INSERT INTO studio_builds(hash,project,version,title,owner,status,identity,report,source,compiled,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, project.Digest, project.Meta.ID, project.Meta.Version, project.Meta.Title, "local-entry-fixture", "published", out.Identity(), []byte("{}"), archive, compiled, 0)
	}
	app.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	control := &studioFluencyControl{app: app, kind: project.Meta.Kind(), token: randomID(32), progress: "/game/data/view/frame", clones: map[string]*studioFluencyTrial{}, bases: map[string]*studioFluencyBase{}}
	mux := http.NewServeMux()
	mux.Handle("/_fluency/", control)
	mux.Handle("/", app.Handler())
	host := httptest.NewServer(mux)
	defer host.Close()
	command := exec.CommandContext(t.Context(), "node", filepath.Join(root, "sdk/studio/tests/fluency-entry.mjs"))
	command.Dir = root
	command.Env = append(os.Environ(), "STUDIO_FLUENCY_ORIGIN="+host.URL, "STUDIO_FLUENCY_GAME="+project.Meta.Kind(), "STUDIO_FLUENCY_ENTRY_SOURCE="+project.Digest, "STUDIO_FLUENCY_ENTRY_FRAME="+runtime.FrameHash, "STUDIO_FLUENCY_ENTRY_VERSION="+project.Meta.Version, "STUDIO_FLUENCY_ENTRY_CONTROL="+control.token)
	command.Stdout, command.Stderr = os.Stdout, os.Stderr
	if err = command.Run(); err != nil {
		t.Fatal(err)
	}
}
