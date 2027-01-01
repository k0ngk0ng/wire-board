package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"

	"github.com/k0ngk0ng/wire-board/internal/studio"
)

func measuredStudioFixture() (*studio.Project, studio.Output, *studio.FluencyReport) {
	p := &studio.Project{Digest: strings.Repeat("a", 64), Meta: studio.Spec{Prediction: true, Source: "realtime", Players: []int{2}, Fluency: &studio.FluencyScenario{Revision: 1, Seed: 42, Players: 2, Hz: 60, Canvas: "canvas", Progress: "/game/data/frame", Region: studio.FluencyRegion{Width: 10000, Height: 10000}, ResponseRegion: studio.FluencyRegion{Width: 1000, Height: 1000}, Inputs: []studio.FluencyInput{{Key: "ArrowRight", Touch: "button"}}}}}
	out := studio.Output{Digest: p.Digest, Toolchain: "sha256:" + strings.Repeat("b", 64), Browser: []byte{0, 97, 115, 109, 1, 0, 0, 0}}
	r := &studio.FluencyReport{Revision: 1, Source: p.Digest, Identity: out.Identity(), Toolchain: out.Toolchain, Scenario: p.Meta.Fluency.Digest(), Seed: 42}
	beforeImage := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	afterImage := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	afterImage.SetNRGBA(3, 3, color.NRGBA{R: 255, A: 255})
	var before, after bytes.Buffer
	_ = png.Encode(&before, beforeImage)
	_ = png.Encode(&after, afterImage)
	trial := func(id string, event *studio.FluencyEvent, negative bool) {
		event.Before = studio.Digest(beforeImage.Pix)[:16]
		event.PixelUS = event.AtUS + 16666
		afterPNG, afterHash := after.Bytes(), studio.Digest(afterImage.Pix)[:16]
		if negative {
			event.PixelUS, afterPNG, afterHash = -1, before.Bytes(), event.Before
		}
		origin := int64(0)
		event.Trial = &studio.FluencyTrial{ID: studio.Digest([]byte(id)), State: studio.Digest([]byte(id + "/state")), ControlState: studio.Digest([]byte(id + "/state")), InitialFrame: &origin, ControlInitialFrame: &origin, WatchUS: 300000, Before: before.Bytes(), ControlBefore: before.Bytes(), After: afterPNG, ControlAfter: before.Bytes(), InitialRecoveries: []int64{}, Recoveries: []int64{}, ControlInitialRecoveries: []int64{}, ControlRecoveries: []int64{}}
		for i := int64(0); i <= 18; i++ {
			at := event.AtUS + i*300000/18
			pixel := afterHash
			if i == 0 {
				pixel = event.Before
			}
			ready := true
			event.Trial.Frames = append(event.Trial.Frames, studio.FluencyFrame{AtUS: at, Pixel: pixel, Enabled: &ready})
			event.Trial.Control = append(event.Trial.Control, studio.FluencyFrame{AtUS: at, Pixel: event.Before, Enabled: &ready})
			event.Trial.World = append(event.Trial.World, studio.FluencyWorld{AtUS: at, Frame: i})
			event.Trial.ControlWorld = append(event.Trial.ControlWorld, studio.FluencyWorld{AtUS: at, Frame: i})
		}
	}
	for _, name := range []string{"normal", "delayed", "mixed"} {
		for seat := 0; seat < 2; seat++ {
			c := studio.FluencyCase{Name: name, Seat: seat, Touch: seat == 1, CPURate: 1, Width: 1280, Height: 800, EndUS: 10000000, InitialRecoveries: []int64{}, Recoveries: []int64{}}
			if seat == 1 {
				c.Width, c.Height = 844, 390
			}
			if name == "delayed" || name == "mixed" && seat == 1 {
				c.RTTMS, c.JitterMS = 150, 40
			}
			if name == "mixed" && seat == 1 {
				c.CPURate = 3
			}
			for i := int64(0); i <= 600; i++ {
				ready := true
				c.Frames = append(c.Frames, studio.FluencyFrame{AtUS: i * 10000000 / 600, Pixel: fmt.Sprintf("%016x", i), Enabled: &ready})
				c.World = append(c.World, studio.FluencyWorld{AtUS: i * 10000000 / 600, Frame: i})
			}
			for i := 0; i < 30; i++ {
				at := int64(i*300000 + 200000)
				before := at * 600 / 10000000
				kind := "keyboard"
				if seat == 1 {
					kind = "touch"
				}
				c.Events = append(c.Events, studio.FluencyEvent{AtUS: at, PixelUS: (before + 1) * 10000000 / 600, Before: fmt.Sprintf("%016x", before), Kind: kind, Trusted: true})
				trial(fmt.Sprintf("%s/%d/%d", name, seat, i), &c.Events[len(c.Events)-1], false)
			}
			for i := int64(0); i < 3; i++ {
				kind := "keyboard"
				if seat == 1 {
					kind = "touch"
				}
				event := studio.FluencyEvent{AtUS: i * 5000, PhaseUS: i * 5000, Kind: kind, Trusted: true}
				trial(fmt.Sprintf("%s/%d/negative/%d", name, seat, i), &event, true)
				c.Negative = append(c.Negative, event)
			}
			for i := int64(0); i < 10; i++ {
				c.Network = append(c.Network, studio.FluencyNetwork{AtUS: i * 1000000, RTTUS: int64(c.RTTMS)*1000 + 1000, ACKUS: int64(c.RTTMS)*1000 + 10000, Bytes: 256})
			}
			for _, event := range append(append([]studio.FluencyEvent{}, c.Events...), c.Negative...) {
				event.Trial.Automated = []bool{seat != 0, seat != 1}
			}
			r.Cases = append(r.Cases, c)
		}
	}
	r.Samples = r.SampleDigest()
	return p, out, r
}

func TestStudioMeasuredAdmissionRequiresPrediction(t *testing.T) {
	s := &Server{cfg: Config{StudioToken: strings.Repeat("f", 48)}}
	for _, tc := range []struct {
		name       string
		prediction bool
		browser    []byte
	}{
		{"partial-prediction", false, nil},
		{"missing-browser", true, nil},
		{"invalid-browser", true, []byte("invalid")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, out, report := measuredStudioFixture()
			p.Meta.Prediction, out.Browser = tc.prediction, tc.browser
			report.Identity = out.Identity()
			if err := studio.ValidateFluency(p, out, report); err != nil {
				t.Fatal("measured fixture invalid", err)
			}
			proof := s.studioMeasuredProof(p, out, 3, "author", true, report)
			if !s.validStudioProof(p, out, proof, "author", true) {
				t.Fatal("historical measured proof loading compatibility changed")
			}
			if s.validStudioAdmission(p, out, proof, "author", true) {
				t.Fatal("movement-only measured artifact admitted without shared browser rules")
			}
		})
	}
}

func TestStudioMeasuredProofAdmission(t *testing.T) {
	s := &Server{cfg: Config{StudioToken: strings.Repeat("f", 48)}}
	p, out, report := measuredStudioFixture()
	legacy := s.studioProof(p, out, 3, "author", true)
	if !s.validStudioProof(p, out, legacy, "author", true) {
		t.Fatal("published legacy artifact can no longer load")
	}
	if s.validStudioAdmission(p, out, legacy, "author", true) {
		t.Fatal("legacy loading report admitted a new realtime publication")
	}
	if proof := s.studioMeasuredProof(p, out, 3, "author", true, nil); len(proof) != 0 {
		t.Fatal("unmeasured realtime publication received a proof")
	}
	proof := s.studioMeasuredProof(p, out, 3, "author", true, report)
	if !s.validStudioAdmission(p, out, proof, "author", true) || !s.validStudioProof(p, out, proof, "author", true) {
		t.Fatal("measured publication rejected")
	}
	if s.validStudioAdmission(p, out, proof, "other", true) || s.validStudioAdmission(p, out, proof, "author", false) {
		t.Fatal("measurement detached from author or submission stage")
	}
	for _, key := range []string{"revision", "fluency", "identity", "sha256", "toolchain", "signature"} {
		var v map[string]any
		_ = json.Unmarshal(proof, &v)
		delete(v, key)
		raw, _ := json.Marshal(v)
		if s.validStudioAdmission(p, out, raw, "author", true) {
			t.Fatalf("accepted missing %s", key)
		}
	}
	p.Meta.Fluency.Seed++
	if s.validStudioAdmission(p, out, proof, "author", true) {
		t.Fatal("measurement accepted for another scenario seed")
	}
	p.Meta.Source, p.Meta.Fluency, p.Meta.Prediction = "turnbased", nil, false
	out.Browser = nil
	proof = s.studioMeasuredProof(p, out, 3, "author", true, nil)
	if !s.validStudioAdmission(p, out, proof, "author", true) {
		t.Fatal("turn-based publication unexpectedly requires realtime measurement")
	}
}
