package studio

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestProjectMatrix(t *testing.T) {
	ids := os.Getenv("STUDIO_MATRIX")
	if ids == "" {
		t.Skip("requires template IDs")
	}
	folder := os.Getenv("STUDIO_CATALOG")
	compiler := Docker{Image: os.Getenv("STUDIO_TEST_IMAGE"), Work: t.TempDir()}
	for _, id := range strings.Split(ids, ",") {
		t.Run(id, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join(folder, id+".zip"))
			if err != nil {
				t.Fatal(err)
			}
			p, err := ReadProject(raw)
			if err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithTimeout(context.Background(), 110*time.Second)
			defer cancel()
			out, err := compiler.Compile(ctx, raw)
			if err != nil {
				t.Fatal(err)
			}
			r, err := Load(ctx, p.Meta, out)
			if err != nil {
				t.Fatal(err)
			}
			defer r.Close()
			proof, err := Probe(ctx, r)
			if err != nil {
				t.Fatal(err)
			}
			if err = compiler.Render(ctx, raw, out, proof); err != nil {
				t.Fatal(err)
			}
			summary, _ := json.Marshal(map[string]any{"digest": p.Digest, "build": out.Identity(), "moves": proof.Moves})
			t.Log(string(summary))
		})
	}
}
