package studio

import (
	"context"
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCatalogProjects(t *testing.T) {
	folder := os.Getenv("STUDIO_CATALOG")
	if folder == "" {
		t.Skip("requires generated studio catalog")
	}
	archives, e := filepath.Glob(filepath.Join(folder, "*.zip"))
	if e != nil || len(archives) == 0 {
		t.Fatal("missing templates")
	}
	for _, name := range archives {
		raw, e := os.ReadFile(name)
		if e != nil {
			t.Fatal(e)
		}
		project, e := ReadWorkspace(raw)
		if e == nil && project.Meta.SourceOnly {
			if _, err := ReadProject(raw); err == nil {
				t.Fatal("source project admitted to runtime")
			}
		}
		if e != nil {
			t.Errorf("%s: %v", filepath.Base(name), e)
		}
	}
}
func TestIsolatedStudioBuild(t *testing.T) {
	folder := os.Getenv("STUDIO_CATALOG")
	image := os.Getenv("STUDIO_TEST_IMAGE")
	if image == "" || folder == "" {
		t.Skip("requires isolated build host")
	}
	raw, err := os.ReadFile(filepath.Join(folder, "gomoku.zip"))
	if err != nil {
		t.Fatal(err)
	}
	p, err := ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	compiler := Docker{Image: image, Work: t.TempDir()}
	out, err := compiler.Compile(context.Background(), raw)
	if err != nil {
		t.Fatal(err)
	}
	if out.Digest != p.Digest || len(out.Board) == 0 || len(out.Program) == 0 {
		t.Fatal("unbound output")
	}
	runtime, err := Load(context.Background(), p.Meta, out)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	m := runtime.Module
	c := gameapi.Context{Players: 2, Now: time.Unix(1700000000, 0)}
	options, err := m.Configure(2, json.RawMessage("{}"))
	if err != nil {
		t.Fatal(err)
	}
	start, err := m.Start(c, options)
	if err != nil {
		t.Fatal(err)
	}
	c.Actor = start.Attention[0]
	if _, err = m.Apply(c, start, json.RawMessage("{}")); err == nil {
		t.Fatal("malformed action accepted")
	}
	a, err := m.BotAction(c, start)
	if err != nil || len(a) == 0 {
		t.Fatal(err)
	}
	move, err := m.Apply(c, start, a)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = m.View(move, -1); err != nil {
		t.Fatal(err)
	}
	if _, err = m.Apply(c, move, a); err == nil {
		t.Fatal("duplicate accepted")
	}
	proof, err := Probe(context.Background(), runtime)
	if err != nil {
		t.Fatal(err)
	}
	if err = compiler.Render(context.Background(), raw, out, proof); err != nil {
		t.Fatal(err)
	}
	t.Logf("validated %s: %d seats, %d moves", out.Digest, proof.Players, proof.Moves)
}
