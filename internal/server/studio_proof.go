package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

type studioResult struct {
	Host      string   `json:"host"`
	Revision  int      `json:"revision"`
	Seats     []int    `json:"seats"`
	Moves     int      `json:"moves"`
	Files     int      `json:"files"`
	Digest    string   `json:"sha256"`
	Identity  string   `json:"identity"`
	Toolchain string   `json:"toolchain"`
	Checks    []string `json:"checks"`
	Submitted bool     `json:"submitted"`
	Signature string   `json:"signature"`
	Realtime  bool     `json:"realtime,omitempty"`
}

func (s *Server) studioProof(p *studio.Project, out studio.Output, moves int, owner string, submitted bool) []byte {
	result := studioResult{Host: studio.Format, Revision: 1, Seats: p.Meta.Players, Moves: moves, Files: len(p.Files), Digest: p.Digest, Identity: out.Identity(), Toolchain: out.Toolchain, Submitted: submitted, Realtime: p.Meta.Source == "realtime",
		Checks: []string{"project.layout", "project.api", "project.lint", "bundle.integrity", "build.go", "build.react", "sandbox.limits", "device.play", "host.replay", "room.bots", "room.loading", "room.lifecycle", "room.result"}}
	if submitted {
		result.Checks = append(result.Checks, "bundle.rebuild")
	}
	body, _ := json.Marshal(result)
	mac := hmac.New(sha256.New, []byte(s.cfg.StudioToken))
	mac.Write([]byte("studio.review.v1\x00" + owner + "\x00"))
	mac.Write(body)
	result.Signature = hex.EncodeToString(mac.Sum(nil))
	raw, _ := json.Marshal(result)
	return raw
}

func (s *Server) validStudioProof(p *studio.Project, out studio.Output, raw []byte, owner string, submitted bool) bool {
	var report studioResult
	limit := studio.ProbeTurnLimit(p.Meta.Source == "realtime") * len(p.Meta.Players)
	if len(s.cfg.StudioToken) < 32 || owner == "" || !studio.PinnedImage(out.Toolchain) || json.Unmarshal(raw, &report) != nil || report.Moves < 1 || report.Moves > limit {
		return false
	}
	return hmac.Equal(raw, s.studioProof(p, out, report.Moves, owner, submitted))
}
