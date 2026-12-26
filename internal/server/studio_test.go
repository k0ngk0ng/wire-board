package server

import (
	"encoding/json"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/studio"
	"strings"
	"sync"
	"testing"
)

func TestReviewBinding(t *testing.T) {
	s := &Server{cfg: Config{StudioToken: strings.Repeat("x", 48)}}
	p := &studio.Project{Meta: studio.Spec{Players: []int{2}}, Digest: strings.Repeat("a", 64), Files: map[string][]byte{"studio.json": {1}}}
	out := studio.Output{Digest: p.Digest, Toolchain: "sha256:" + strings.Repeat("a", 64)}
	proof := s.studioProof(p, out, 45, "owner", true)
	if !s.validStudioProof(p, out, proof, "owner", true) {
		t.Fatal("expected trusted submission")
	}
	if s.validStudioProof(p, out, proof, "other", true) || s.validStudioProof(p, out, s.studioProof(p, out, 45, "owner", false), "owner", true) {
		t.Fatal("accepted invalid author or stage")
	}
	for _, key := range []string{"host", "seats", "identity", "moves", "checks", "files", "sha256", "signature", "toolchain", "revision"} {
		var obj map[string]any
		json.Unmarshal(proof, &obj)
		delete(obj, key)
		raw, _ := json.Marshal(obj)
		if s.validStudioProof(p, out, raw, "owner", true) {
			t.Errorf("missing %s", key)
		}
	}
	out.Board = []byte("changed")
	if s.validStudioProof(p, out, proof, "owner", true) {
		t.Fatal("wrong compiled output")
	}
}

func TestStudioConcurrentPublication(t *testing.T) {
	s := &Server{workshop: &workshop{slots: map[string]*studio.Slot{}}, gameNames: map[string]string{}, modules: map[string]gameapi.Module{"old": {ID: "old"}}}
	var group sync.WaitGroup
	group.Add(2)
	go func() {
		defer group.Done()
		for i := 0; i < 3000; i++ {
			if s.moduleSnapshot("old").ID != "old" {
				t.Error("existing module lost")
				return
			}
		}
	}()
	go func() {
		defer group.Done()
		for i := 0; i < 100; i++ {
			m := studio.Spec{ID: "sample", Title: "新作品"}
			s.mu.Lock()
			s.installRuntime(&studio.Runtime{Meta: m, Code: "digest", Module: gameapi.Module{ID: m.Kind()}})
			s.mu.Unlock()
		}
	}()
	group.Wait()
}
