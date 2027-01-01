package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func studioListingProof(raw []byte) (json.RawMessage, error) {
	var result studioResult
	if json.Unmarshal(raw, &result) != nil {
		return nil, errors.New("审核证明损坏")
	}
	if result.Revision < 2 {
		return raw, nil
	}
	view, err := json.Marshal(map[string]any{"host": result.Host, "revision": result.Revision, "seats": result.Seats, "moves": result.Moves, "files": result.Files, "sha256": result.Digest, "identity": result.Identity, "toolchain": result.Toolchain, "checks": result.Checks, "submitted": result.Submitted, "realtime": result.Realtime, "performance": result.Performance})
	if err != nil || len(view) > 8192 {
		return nil, errors.New("审核摘要超限或损坏")
	}
	return view, nil
}

type studioResult struct {
	Host        string                  `json:"host"`
	Revision    int                     `json:"revision"`
	Seats       []int                   `json:"seats"`
	Moves       int                     `json:"moves"`
	Files       int                     `json:"files"`
	Digest      string                  `json:"sha256"`
	Identity    string                  `json:"identity"`
	Toolchain   string                  `json:"toolchain"`
	Checks      []string                `json:"checks"`
	Submitted   bool                    `json:"submitted"`
	Signature   string                  `json:"signature"`
	Realtime    bool                    `json:"realtime,omitempty"`
	Fluency     *studio.FluencyReport   `json:"fluency,omitempty"`
	Performance []studio.FluencyMetrics `json:"performance,omitempty"`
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
	if report.Revision == 2 {
		return hmac.Equal(raw, s.studioMeasuredProof(p, out, report.Moves, owner, submitted, report.Fluency))
	}
	return report.Revision == 1 && hmac.Equal(raw, s.studioProof(p, out, report.Moves, owner, submitted))
}

func (s *Server) studioMeasuredProof(p *studio.Project, out studio.Output, moves int, owner string, submitted bool, measurement *studio.FluencyReport) []byte {
	if p.Meta.Source != "realtime" && p.Meta.Fluency == nil && measurement == nil {
		return s.studioProof(p, out, moves, owner, submitted)
	}
	if studio.ValidateFluency(p, out, measurement) != nil {
		return nil
	}
	var result studioResult
	if json.Unmarshal(s.studioProof(p, out, moves, owner, submitted), &result) != nil {
		return nil
	}
	result.Revision, result.Signature, result.Realtime, result.Fluency = 2, "", true, measurement
	result.Performance = studio.SummarizeFluency(measurement, p.Meta.Fluency.Hz)
	result.Checks = append(result.Checks, "realtime.fluency")
	body, _ := json.Marshal(result)
	mac := hmac.New(sha256.New, []byte(s.cfg.StudioToken))
	mac.Write([]byte("studio.review.v2\x00" + owner + "\x00"))
	mac.Write(body)
	result.Signature = hex.EncodeToString(mac.Sum(nil))
	raw, _ := json.Marshal(result)
	return raw
}

func (s *Server) validStudioAdmission(p *studio.Project, out studio.Output, raw []byte, owner string, submitted bool) bool {
	if !s.validStudioProof(p, out, raw, owner, submitted) {
		return false
	}
	var report studioResult
	if json.Unmarshal(raw, &report) != nil {
		return false
	}
	if p.Meta.Source == "realtime" || p.Meta.Fluency != nil || report.Realtime {
		return studio.CheckRealtimeAdmission(p.Meta, report.Realtime, &out) == nil && report.Revision == 2 && studio.ValidateFluency(p, out, report.Fluency) == nil
	}
	return true
}
