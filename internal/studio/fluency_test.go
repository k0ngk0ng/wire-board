package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"
)

func fluencyTrialFixture(id string, event *FluencyEvent, negative bool) {
	beforeImage := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	afterImage := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	if !negative {
		afterImage.SetNRGBA(3, 3, color.NRGBA{R: 255, A: 255})
	}
	var before, after bytes.Buffer
	_ = png.Encode(&before, beforeImage)
	_ = png.Encode(&after, afterImage)
	event.Before = Digest(beforeImage.Pix)[:16]
	event.PixelUS = event.AtUS + 16666
	if negative {
		event.PixelUS = -1
	}
	origin := int64(0)
	event.Trial = &FluencyTrial{ID: Digest([]byte(id)), State: Digest([]byte(id + "/state")), ControlState: Digest([]byte(id + "/state")), InitialFrame: &origin, ControlInitialFrame: &origin, WatchUS: 300000, Before: before.Bytes(), ControlBefore: before.Bytes(), After: after.Bytes(), ControlAfter: before.Bytes(), InitialRecoveries: []int64{}, Recoveries: []int64{}, ControlInitialRecoveries: []int64{}, ControlRecoveries: []int64{}}
	for i := int64(0); i <= 18; i++ {
		at := event.AtUS + i*300000/18
		pixel := Digest(afterImage.Pix)[:16]
		if i == 0 {
			pixel = event.Before
		}
		ready := true
		event.Trial.Frames = append(event.Trial.Frames, FluencyFrame{AtUS: at, Pixel: pixel, Enabled: &ready})
		event.Trial.Control = append(event.Trial.Control, FluencyFrame{AtUS: at, Pixel: event.Before, Enabled: &ready})
		event.Trial.World = append(event.Trial.World, FluencyWorld{AtUS: at, Frame: i})
		event.Trial.ControlWorld = append(event.Trial.ControlWorld, FluencyWorld{AtUS: at, Frame: i})
	}
}

func fluencyOriginFixture(t *testing.T, event *FluencyEvent, initial any, control any) {
	t.Helper()
	raw, err := json.Marshal(event.Trial)
	if err != nil {
		t.Fatal(err)
	}
	var body map[string]json.RawMessage
	if err = json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	for key, value := range map[string]any{"initialFrame": initial, "controlInitialFrame": control} {
		if value == "missing" {
			delete(body, key)
		} else {
			body[key], _ = json.Marshal(value)
		}
	}
	raw, _ = json.Marshal(body)
	var trial FluencyTrial
	if err = json.Unmarshal(raw, &trial); err != nil {
		t.Fatal(err)
	}
	event.Trial = &trial
}

func TestFluencyTrialBindsCloneOriginInsteadOfArrivalPhase(t *testing.T) {
	for _, initial := range []int64{0, 12} {
		event := FluencyEvent{AtUS: 200000}
		fluencyTrialFixture("origin-phase", &event, false)
		fluencyOriginFixture(t, &event, initial, initial)
		for i := range event.Trial.World {
			event.Trial.World[i].Frame += initial + 15
			event.Trial.ControlWorld[i].Frame += initial + 18
		}
		if err := event.validateTrial(false); err != nil {
			t.Fatal("independent valid snapshot arrival phases rejected", err)
		}
	}
}

func TestFluencyTrialRejectsMissingOrDifferentCloneOrigin(t *testing.T) {
	for _, values := range [][2]any{{"missing", "missing"}, {nil, 0}, {0, nil}, {-1, -1}, {0, 1}, {1, 0}, {1, 1}} {
		t.Run(fmt.Sprint(values), func(t *testing.T) {
			event := FluencyEvent{AtUS: 200000}
			fluencyTrialFixture("origin-invalid", &event, false)
			fluencyOriginFixture(t, &event, values[0], values[1])
			if err := event.validateTrial(false); err == nil {
				t.Fatal("unbound or future clone origin accepted", values)
			}
		})
	}
}

func TestFluencyTrialOriginRejectsNonintegerEncoding(t *testing.T) {
	for _, value := range []any{0.5, "0", true, []int{0}} {
		event := FluencyEvent{AtUS: 200000}
		fluencyTrialFixture("origin-encoding", &event, false)
		raw, _ := json.Marshal(event.Trial)
		var body map[string]json.RawMessage
		_ = json.Unmarshal(raw, &body)
		body["initialFrame"], _ = json.Marshal(value)
		body["controlInitialFrame"], _ = json.Marshal(value)
		raw, _ = json.Marshal(body)
		var trial FluencyTrial
		if json.Unmarshal(raw, &trial) == nil {
			t.Fatal("noninteger origin encoding accepted", value)
		}
	}
}

func TestFluencyOriginKeepsWorldAndPixelFailures(t *testing.T) {
	for _, variant := range []string{"stopped", "backward", "time", "tail", "disabled", "recovery", "state", "control-pixels"} {
		t.Run(variant, func(t *testing.T) {
			event := FluencyEvent{AtUS: 200000}
			fluencyTrialFixture("origin-failure", &event, false)
			fluencyOriginFixture(t, &event, 0, 0)
			switch variant {
			case "stopped":
				for i := range event.Trial.ControlWorld {
					event.Trial.ControlWorld[i].Frame = 0
				}
			case "backward":
				event.Trial.World[3].Frame = 0
			case "time":
				event.Trial.ControlWorld[0].AtUS = event.AtUS - 25001
			case "tail":
				event.Trial.World = event.Trial.World[:len(event.Trial.World)-1]
			case "disabled":
				value := false
				event.Trial.Frames[2].Enabled = &value
			case "recovery":
				event.Trial.Recoveries = []int64{event.AtUS + 50000}
			case "state":
				event.Trial.ControlState = Digest([]byte("other"))
			case "control-pixels":
				event.Trial.Control[2].Pixel = "0000000000000001"
			}
			if err := event.validateTrial(false); err == nil {
				t.Fatal("original failure was bypassed", variant)
			}
		})
	}
}

func TestFluencyRunnerArchiveBinding(t *testing.T) {
	d := Docker{Image: "sha256:" + strings.Repeat("a", 64)}
	for _, out := range []Output{{Digest: "wrong", Toolchain: d.Image}, {Digest: Digest([]byte("source")), Toolchain: "sha256:" + strings.Repeat("b", 64)}} {
		if _, err := d.RunFluency(context.Background(), []byte("source"), out); err == nil || !strings.Contains(err.Error(), "fluency.binding") {
			t.Fatal("detached source reached the browser sandbox", err)
		}
	}
}

func fluencyFixture() (*Project, Output, *FluencyReport) {
	p := &Project{Digest: strings.Repeat("a", 64), Meta: Spec{Source: "realtime", Players: []int{2}, Fluency: &FluencyScenario{Revision: 1, Seed: 42, Players: 2, Hz: 60, Canvas: "canvas", Progress: "/game/data/frame", Region: FluencyRegion{X: 1000, Y: 1000, Width: 8000, Height: 8000}, ResponseRegion: FluencyRegion{Width: 1000, Height: 1000}, Inputs: []FluencyInput{{Key: "ArrowRight", Touch: "[aria-label=右]"}}}}}
	out := Output{Digest: p.Digest, Toolchain: "sha256:" + strings.Repeat("b", 64), Program: []byte("rules"), Board: []byte("board")}
	r := &FluencyReport{Revision: 1, Source: p.Digest, Identity: out.Identity(), Toolchain: out.Toolchain, Scenario: p.Meta.Fluency.Digest(), Seed: 42}
	for _, name := range []string{"normal", "delayed", "mixed"} {
		for seat := 0; seat < 2; seat++ {
			c := FluencyCase{Name: name, Seat: seat, Touch: seat == 1, RTTMS: 0, JitterMS: 0, CPURate: 1, Width: 1280, Height: 800, StartUS: 0, EndUS: 10000000, InitialRecoveries: []int64{}, Recoveries: []int64{}}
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
				c.Frames = append(c.Frames, FluencyFrame{AtUS: i * 10000000 / 600, Pixel: fmt.Sprintf("%016x", i), Enabled: &ready})
				c.World = append(c.World, FluencyWorld{AtUS: i * 10000000 / 600, Frame: i})
			}
			for i := 0; i < 30; i++ {
				at := int64(i*300000 + 200000)
				before := at * 600 / 10000000
				kind := "keyboard"
				if seat == 1 {
					kind = "touch"
				}
				c.Events = append(c.Events, FluencyEvent{AtUS: at, PixelUS: (before + 1) * 10000000 / 600, Before: fmt.Sprintf("%016x", before), Kind: kind, Trusted: true})
				fluencyTrialFixture(fmt.Sprintf("%s/%d/%d", name, seat, i), &c.Events[len(c.Events)-1], false)
			}
			for i := int64(0); i < 3; i++ {
				kind := "keyboard"
				if seat == 1 {
					kind = "touch"
				}
				event := FluencyEvent{AtUS: i * 5000, PhaseUS: i * 5000, Kind: kind, Trusted: true}
				fluencyTrialFixture(fmt.Sprintf("%s/%d/negative/%d", name, seat, i), &event, true)
				c.Negative = append(c.Negative, event)
			}
			for i := int64(0); i < 10; i++ {
				c.Network = append(c.Network, FluencyNetwork{AtUS: i * 1000000, RTTUS: int64(c.RTTMS)*1000 + 1000, ACKUS: int64(c.RTTMS)*1000 + 10000, Bytes: 256})
			}
			for _, event := range append(append([]FluencyEvent{}, c.Events...), c.Negative...) {
				event.Trial.Automated = []bool{seat != 0, seat != 1}
			}
			r.Cases = append(r.Cases, c)
		}
	}
	r.Samples = r.SampleDigest()
	return p, out, r
}

func cloneFluency(r *FluencyReport) *FluencyReport {
	raw, _ := json.Marshal(r)
	var v FluencyReport
	_ = json.Unmarshal(raw, &v)
	return &v
}

func TestFluencyEvidenceGate(t *testing.T) {
	p, out, report := fluencyFixture()
	if err := ValidateFluency(p, out, report); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		edit func(*FluencyReport)
	}{
		{"revision", func(r *FluencyReport) { r.Revision = 2 }},
		{"source", func(r *FluencyReport) { r.Source = strings.Repeat("c", 64) }},
		{"identity", func(r *FluencyReport) { r.Identity = strings.Repeat("c", 64) }},
		{"toolchain", func(r *FluencyReport) { r.Toolchain = "latest" }},
		{"scenario", func(r *FluencyReport) { r.Scenario = strings.Repeat("c", 64) }},
		{"seed", func(r *FluencyReport) { r.Seed++ }},
		{"digest", func(r *FluencyReport) { r.Samples = strings.Repeat("c", 64) }},
		{"coverage", func(r *FluencyReport) { r.Cases = r.Cases[:5] }},
		{"duplicate", func(r *FluencyReport) { r.Cases[1] = r.Cases[0] }},
		{"slow-profile", func(r *FluencyReport) { r.Cases[5].CPURate = 1 }},
		{"jitter-profile", func(r *FluencyReport) { r.Cases[3].JitterMS = 0 }},
		{"duration", func(r *FluencyReport) { r.Cases[0].EndUS = 9999999 }},
		{"events", func(r *FluencyReport) { r.Cases[0].Events = r.Cases[0].Events[:29] }},
		{"trusted", func(r *FluencyReport) { r.Cases[0].Events[0].Trusted = false }},
		{"native-kind", func(r *FluencyReport) { r.Cases[1].Events[0].Kind = "keyboard" }},
		{"pixel-proof", func(r *FluencyReport) { r.Cases[0].Events[0].Before = "0000000000000000" }},
		{"response", func(r *FluencyReport) { r.Cases[0].Events[0].PixelUS += 100001 }},
		{"trial-missing", func(r *FluencyReport) { r.Cases[0].Events[0].Trial = nil }},
		{"trial-reused", func(r *FluencyReport) { r.Cases[0].Events[1].Trial.ID = r.Cases[0].Events[0].Trial.ID }},
		{"trial-state", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.ControlState = strings.Repeat("c", 64) }},
		{"trial-roles-missing", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.Automated = nil }},
		{"trial-roles-length", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.Automated = []bool{false} }},
		{"trial-roles-target", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.Automated = []bool{true, true} }},
		{"trial-roles-opponent", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.Automated = []bool{false, false} }},
		{"negative-roles-opponent", func(r *FluencyReport) { r.Cases[0].Negative[0].Trial.Automated = []bool{false, false} }},
		{"trial-png", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.After = []byte("passed") }},
		{"trial-control-moving", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.Control[3].Pixel = "0000000000000000" }},
		{"trial-control-frozen", func(r *FluencyReport) {
			for i := range r.Cases[0].Events[0].Trial.ControlWorld {
				r.Cases[0].Events[0].Trial.ControlWorld[i].Frame = 0
			}
		}},
		{"trial-watch", func(r *FluencyReport) { r.Cases[0].Events[0].Trial.WatchUS = 1000 }},
		{"phase-guard-missing", func(r *FluencyReport) { r.Cases[0].Negative = nil }},
		{"phase-guard-response", func(r *FluencyReport) { r.Cases[0].Negative[0].PixelUS = 1000 }},
		{"phase-guard-phase", func(r *FluencyReport) { r.Cases[0].Negative[1].PhaseUS = 0 }},
		{"world-stopped", func(r *FluencyReport) {
			for i := range r.Cases[0].World {
				r.Cases[0].World[i].Frame = 0
			}
		}},
		{"world-backward", func(r *FluencyReport) { r.Cases[0].World[300].Frame = 1 }},
		{"raf-gap", func(r *FluencyReport) { r.Cases[0].Frames = r.Cases[0].Frames[:100] }},
		{"pixel-static", func(r *FluencyReport) {
			for i := range r.Cases[0].Frames {
				r.Cases[0].Frames[i].Pixel = "0000000000000000"
			}
		}},
		{"frame-order", func(r *FluencyReport) { r.Cases[0].Frames[10].AtUS = r.Cases[0].Frames[9].AtUS }},
		{"pixel-hash", func(r *FluencyReport) { r.Cases[0].Frames[10].Pixel = "passed" }},
		{"network-missing", func(r *FluencyReport) { r.Cases[0].Network = nil }},
		{"network-negative", func(r *FluencyReport) { r.Cases[0].Network[0].Bytes = -1 }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := cloneFluency(report)
			tc.edit(r)
			if tc.name != "digest" {
				r.Samples = r.SampleDigest()
			}
			if err := ValidateFluency(p, out, r); err == nil {
				t.Fatal("unmeasured or failing evidence accepted")
			}
		})
	}
	if ValidateFluency(p, out, nil) == nil {
		t.Fatal("missing evidence accepted")
	}
}

func TestFluencyScenarioAdmission(t *testing.T) {
	p, _, _ := fluencyFixture()
	if err := p.Meta.Fluency.Validate(p.Meta); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		edit func(*FluencyScenario)
	}{
		{"revision", func(s *FluencyScenario) { s.Revision = 2 }},
		{"seed", func(s *FluencyScenario) { s.Seed = -1 }},
		{"players", func(s *FluencyScenario) { s.Players = 1 }},
		{"hz-zero", func(s *FluencyScenario) { s.Hz = 0 }},
		{"hz-high", func(s *FluencyScenario) { s.Hz = 241 }},
		{"canvas", func(s *FluencyScenario) { s.Canvas = "" }},
		{"progress", func(s *FluencyScenario) { s.Progress = "frame" }},
		{"region", func(s *FluencyScenario) { s.Region.Width = 10001 }},
		{"response-region", func(s *FluencyScenario) { s.ResponseRegion.Width = 0 }},
		{"inputs", func(s *FluencyScenario) { s.Inputs = nil }},
		{"key", func(s *FluencyScenario) { s.Inputs[0].Key = "" }},
		{"touch", func(s *FluencyScenario) { s.Inputs[0].Touch = "" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw, _ := json.Marshal(p.Meta.Fluency)
			var s FluencyScenario
			_ = json.Unmarshal(raw, &s)
			tc.edit(&s)
			if s.Validate(p.Meta) == nil {
				t.Fatal("invalid declared scenario accepted")
			}
		})
	}
}

func TestFluencySummaryUsesRawSamples(t *testing.T) {
	_, _, report := fluencyFixture()
	rows := SummarizeFluency(report, 60)
	if len(rows) != 6 || rows[0].ResponseP95US != 16666 || rows[0].ResponseP99US != 16666 || rows[0].ResponseMaxUS != 16666 || rows[0].RAFP95US != 16667 || rows[0].VisiblePerSecondMilli != 60000 || rows[0].VisibleIntervalP95US != 16667 || rows[0].WorldPermille != 1000 || rows[2].RTTP50US != 151000 {
		t.Fatalf("raw samples were not summarized accurately: %+v", rows)
	}
}

func TestFluencyPerSeatRegionsAndReadiness(t *testing.T) {
	p, out, report := fluencyFixture()
	s := p.Meta.Fluency
	legacyDigest := s.Digest()
	for _, seat := range []int{0, 1} {
		region, err := s.ResponseRegionForSeat(seat)
		if err != nil || region != s.ResponseRegion {
			t.Fatal("legacy single region stopped working", seat, region, err)
		}
	}
	for _, seat := range []int{-1, 2} {
		if _, err := s.ResponseRegionForSeat(seat); err == nil {
			t.Fatal("unconfigured seat accepted", seat)
		}
	}
	serialized, _ := json.Marshal(s)
	if bytes.Contains(serialized, []byte("responseRegions")) || bytes.Contains(serialized, []byte("readyPath")) {
		t.Fatal("optional metadata changed legacy scenario digest")
	}
	s.ResponseRegions = []FluencyRegion{{X: 2000, Y: 3000, Width: 1500, Height: 2000}, {X: 6375, Y: 3000, Width: 1500, Height: 2000}}
	s.ResponseRegion = FluencyRegion{}
	s.ReadyPath = "/game/data/view/canInput"
	if s.Validate(p.Meta) != nil || s.Digest() == legacyDigest {
		t.Fatal("per-seat metadata was rejected or excluded from binding")
	}
	for seat, want := range s.ResponseRegions {
		got, err := s.ResponseRegionForSeat(seat)
		if err != nil || got != want {
			t.Fatal("wrong case seat selected", seat, got, want, err)
		}
	}
	if ValidateFluency(p, out, report) == nil {
		t.Fatal("old report accepted changed scenario contract")
	}
	report.Scenario = s.Digest()
	if err := ValidateFluency(p, out, report); err != nil {
		t.Fatal(err)
	}
	s.ResponseRegions[1].X++
	if ValidateFluency(p, out, report) == nil {
		t.Fatal("case slot replacement was detached from signed scenario")
	}
	for _, edit := range []func(*FluencyScenario){
		func(v *FluencyScenario) { v.ResponseRegions = v.ResponseRegions[:1] },
		func(v *FluencyScenario) { v.ResponseRegions = append(v.ResponseRegions, v.ResponseRegions[0]) },
		func(v *FluencyScenario) { v.ResponseRegions[1].X = -1 },
		func(v *FluencyScenario) { v.ResponseRegions[1].Y = -1 },
		func(v *FluencyScenario) { v.ResponseRegions[1].Width = 0 },
		func(v *FluencyScenario) { v.ResponseRegions[1].Height = 10001 },
		func(v *FluencyScenario) { v.ResponseRegions[1].X = 10000 },
		func(v *FluencyScenario) { v.ResponseRegions = nil; v.ResponseRegion = FluencyRegion{} },
		func(v *FluencyScenario) { v.ReadyPath = "game/data/view/canInput" },
		func(v *FluencyScenario) { v.ReadyPath = "/api/rooms" },
		func(v *FluencyScenario) { v.ReadyPath = "/game/data/" + strings.Repeat("x", 150) },
		func(v *FluencyScenario) { v.ReadyPath = "/game/data/view/can\x00Input" },
		func(v *FluencyScenario) { v.ReadyPath = "/game/data/view/can\nInput" },
	} {
		raw, _ := json.Marshal(s)
		var candidate FluencyScenario
		_ = json.Unmarshal(raw, &candidate)
		edit(&candidate)
		if candidate.Validate(p.Meta) == nil {
			t.Fatal("invalid slot or readiness declaration accepted")
		}
	}
	s.ResponseRegions = []FluencyRegion{}
	s.ResponseRegion = FluencyRegion{Width: 1000, Height: 1000}
	s.ReadyPath = ""
	if s.Validate(p.Meta) != nil {
		t.Fatal("empty optional regions must preserve single-region fallback")
	}
}
