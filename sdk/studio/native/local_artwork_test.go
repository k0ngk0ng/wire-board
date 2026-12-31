package main

import (
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestLocalArtworkNeverLeavesStudio(t *testing.T) {
	e := &engine{}
	p := &studio.Project{Meta: studio.Spec{ID: "demo", Artwork: map[string]studio.Artwork{"sprite.png": {License: "LicenseRef-Local-Only"}}}}
	if _, err := e.review(p, p, 1); err == nil || !strings.Contains(err.Error(), "仅限本机") {
		t.Fatalf("review should report local restriction: %v", err)
	}
	for _, operation := range []string{"verifyOnline", "submit"} {
		if _, err := e.upload(request{Op: operation}, p, p, []byte{1}); err == nil || !strings.Contains(err.Error(), "仅限本机") {
			t.Fatalf("%s failed to enforce local restriction: %v", operation, err)
		}
	}
}
