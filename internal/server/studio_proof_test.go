package server

import (
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func TestStudioProofMoveLimits(t *testing.T) {
	s := &Server{cfg: Config{StudioToken: strings.Repeat("k", 32)}}
	out := studio.Output{Toolchain: "sha256:" + strings.Repeat("a", 64), Digest: strings.Repeat("b", 64)}
	for _, tc := range []struct {
		source       string
		limit        int
		legacyDigest string
	}{
		{"turnbased", 768, "fe7e4acccb1d657bb4efec8afceb5c964f6663e54b1b57643726534149ece38f"},
		{"realtime", 4096, "0e06a3925a641c1b9d7f3ff2b5156a40c5286eb532dec509e96a8555fb09fa33"},
	} {
		t.Run(tc.source, func(t *testing.T) {
			p := &studio.Project{Meta: studio.Spec{Source: tc.source, Players: []int{2, 4}}, Digest: out.Digest}
			old := s.studioProof(p, out, 768, "test", true)
			if sum := studio.Digest(old); sum != tc.legacyDigest || !s.validStudioProof(p, out, old, "test", true) {
				t.Errorf("legacy proof changed or invalid: %s", sum)
			}
			maxMoves := tc.limit * len(p.Meta.Players)
			for _, submitted := range []bool{false, true} {
				for _, moves := range []int{-1, 0, 1, 3000, maxMoves - 1, maxMoves, maxMoves + 1} {
					proof := s.studioProof(p, out, moves, "test", submitted)
					want := moves > 0 && moves <= maxMoves
					if got := s.validStudioProof(p, out, proof, "test", submitted); got != want {
						t.Errorf("submitted=%t moves=%d valid=%t want=%t", submitted, moves, got, want)
					}
					if s.validStudioProof(p, out, proof, "other", submitted) || s.validStudioProof(p, out, proof, "test", !submitted) {
						t.Fatalf("wrong author or review stage accepted at %d moves", moves)
					}
				}
			}
		})
	}
}
