package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func fluencyE2EReplayEvent(t *testing.T, name, variant string) FluencyEvent {
	t.Helper()
	event := FluencyEvent{AtUS: 200000, Kind: "keyboard", Trusted: true}
	fluencyTrialFixture("fluency-e2e-replay/"+name+"/"+variant, &event, false)
	event.Trial.Automated = []bool{false, true}
	if name == "trial-disabled" {
		disabled := false
		event.Trial.Frames[12].Enabled = &disabled
	} else if name == "trial-recovery" {
		event.Trial.Recoveries = []int64{event.AtUS + 200000}
	} else {
		t.Fatal("unknown readiness replay fixture", name)
	}
	switch variant {
	case "valid-early-response":
	case "missing-response-with-early-pixelus":
		for index := range event.Trial.Frames {
			event.Trial.Frames[index].Pixel = event.Before
		}
		event.Trial.After = append([]byte{}, event.Trial.Before...)
	case "after-png-mismatch":
		event.Trial.After = append([]byte{}, event.Trial.Before...)
	case "early-and-late-fault":
		if name == "trial-disabled" {
			disabled := false
			event.Trial.Frames[0].Enabled = &disabled
		} else {
			event.Trial.Recoveries = []int64{event.AtUS + 1, event.AtUS + 200000}
		}
	case "world-initial-mismatch":
		origin := int64(1)
		event.Trial.ControlInitialFrame = &origin
	case "world-missing-end":
		event.Trial.ControlWorld = event.Trial.ControlWorld[:13]
	case "world-missing-start":
		event.Trial.World = event.Trial.World[2:]
	case "world-backward":
		event.Trial.ControlWorld[8].Frame = 1
	case "world-time-backward":
		event.Trial.World[8].AtUS = event.Trial.World[7].AtUS
	case "frame-time-gap":
		event.Trial.Frames = append(event.Trial.Frames[:2], event.Trial.Frames[6:]...)
	case "initial-recovery-in-window":
		event.Trial.InitialRecoveries = []int64{event.AtUS + 1}
	default:
		t.Fatal("unknown readiness replay variant", variant)
	}
	return event
}

func TestFluencyE2ENegativeReplay(t *testing.T) {
	for _, name := range []string{"trial-disabled", "trial-recovery"} {
		for _, variant := range []string{
			"valid-early-response",
			"missing-response-with-early-pixelus",
			"after-png-mismatch",
			"early-and-late-fault",
			"world-initial-mismatch",
			"world-missing-end",
			"world-missing-start",
			"world-backward",
			"world-time-backward",
			"frame-time-gap",
			"initial-recovery-in-window",
		} {
			t.Run(name+"/"+variant, func(t *testing.T) {
				event := fluencyE2EReplayEvent(t, name, variant)
				before, err := json.Marshal(event.Trial)
				if err != nil {
					t.Fatal(err)
				}
				failure, runErr := fluencyE2ENegative(event, 0, 2, name)
				after, err := json.Marshal(event.Trial)
				if err != nil {
					t.Fatal(err)
				}
				if !bytes.Equal(before, after) {
					t.Fatal("normalizing readiness evidence rewrote the original trial")
				}
				if variant == "valid-early-response" {
					if runErr != nil || !strings.HasPrefix(failure, "fluency.readiness ") {
						t.Fatal("valid early response with a later fault was rejected", failure, runErr)
					}
					return
				}
				if runErr == nil {
					t.Fatal("invalid readiness evidence was accepted", failure)
				}
			})
		}
	}
}

func fluencyE2EReplayReceipt(out Output) map[string]string {
	return map[string]string{
		"source":    out.Digest,
		"toolchain": out.Toolchain,
		"identity":  out.Identity(),
		"program":   Digest(out.Program),
		"browser":   Digest(out.Browser),
		"board":     Digest(out.Board),
		"style":     Digest(out.Style),
	}
}

func TestFluencyE2EReceiptReplay(t *testing.T) {
	raw := []byte("sealed replay source archive")
	source := Digest(raw)
	image := "sha256:" + strings.Repeat("c", 64)
	out := Output{Digest: source, Toolchain: image, Program: []byte("replay rules"), Browser: []byte("replay browser rules"), Board: []byte("replay board"), Style: []byte("replay style")}
	if err := fluencyE2EReceipt(raw, out, source, image, fluencyE2EReplayReceipt(out)); err != nil {
		t.Fatal("valid receipt was rejected", err)
	}
	for _, field := range []string{"source", "toolchain", "identity", "program", "browser", "board", "style"} {
		for _, mutation := range []string{"missing", "changed"} {
			t.Run(field+"/"+mutation, func(t *testing.T) {
				receipt := fluencyE2EReplayReceipt(out)
				if mutation == "missing" {
					delete(receipt, field)
				} else {
					receipt[field] += "-changed"
				}
				if err := fluencyE2EReceipt(raw, out, source, image, receipt); err == nil {
					t.Fatal("detached receipt was accepted", field, mutation)
				}
			})
		}
	}
	for _, variant := range []string{"missing-receipt", "raw-source", "expected-source", "expected-image", "output-source", "output-image", "output-board"} {
		t.Run(variant, func(t *testing.T) {
			candidateRaw, candidateOut, candidateSource, candidateImage := raw, out, source, image
			receipt := fluencyE2EReplayReceipt(out)
			switch variant {
			case "missing-receipt":
				receipt = nil
			case "raw-source":
				candidateRaw = append(append([]byte{}, raw...), '!')
			case "expected-source":
				candidateSource = Digest([]byte("another source"))
			case "expected-image":
				candidateImage = "sha256:" + strings.Repeat("d", 64)
			case "output-source":
				candidateOut.Digest = Digest([]byte("another source"))
			case "output-image":
				candidateOut.Toolchain = "sha256:" + strings.Repeat("d", 64)
			case "output-board":
				candidateOut.Board = []byte("modified replay board")
			}
			if err := fluencyE2EReceipt(candidateRaw, candidateOut, candidateSource, candidateImage, receipt); err == nil {
				t.Fatal("changed artifact was accepted", variant)
			}
		})
	}
}

func TestFluencyE2ELimitsReplay(t *testing.T) {
	for _, name := range []string{"normal", "broken-input", "idle-phase", "unstable-response", "trial-disabled", "trial-recovery", "unknown", "", "compile", "normal-shadow"} {
		t.Run(name, func(t *testing.T) {
			var want time.Duration
			if name == "normal" {
				want = 150 * time.Second
			} else if name == "broken-input" || name == "idle-phase" || name == "unstable-response" || name == "trial-disabled" || name == "trial-recovery" {
				want = 30 * time.Second
			}
			if got := fluencyE2ELimit(name); got != want {
				t.Fatal("measurement deadline changed", name, got, want)
			}
		})
	}
}

func fluencyE2EReplayNegativeReport(t *testing.T, base *FluencyReport, name string) *FluencyReport {
	t.Helper()
	event := FluencyEvent{AtUS: 200000, Kind: "keyboard", Trusted: true}
	switch name {
	case "broken-input", "idle-phase":
		fluencyTrialFixture("fluency-e2e-check/"+name, &event, true)
	case "unstable-response":
		fluencyTrialFixture("fluency-e2e-check/"+name, &event, false)
		for index := 4; index < len(event.Trial.Control); index++ {
			event.Trial.Control[index].Pixel = event.Trial.Frames[4].Pixel
		}
		event.Trial.ControlAfter = append([]byte{}, event.Trial.After...)
	case "trial-disabled", "trial-recovery":
		event = fluencyE2EReplayEvent(t, name, "valid-early-response")
	default:
		t.Fatal("unknown negative check fixture", name)
	}
	event.Trial.Automated = []bool{false, true}
	report := *base
	row := base.Cases[0]
	row.Events = []FluencyEvent{event}
	row.Negative = nil
	report.Cases = []FluencyCase{row}
	report.Samples = report.SampleDigest()
	return &report
}

func TestFluencyE2ECheckNormalReplay(t *testing.T) {
	project, out, report := fluencyFixture()
	if err := fluencyE2ECheck(project, out, report, "normal", nil, nil); err != nil {
		t.Fatal("complete normal report was rejected", err)
	}
	for _, variant := range []string{"missing-row", "missing-event", "wrong-binding"} {
		t.Run(variant, func(t *testing.T) {
			candidate := cloneFluency(report)
			switch variant {
			case "missing-row":
				candidate.Cases = candidate.Cases[:5]
			case "missing-event":
				candidate.Cases[0].Events = candidate.Cases[0].Events[:29]
			case "wrong-binding":
				candidate.Identity = Digest([]byte("detached normal report"))
			}
			candidate.Samples = candidate.SampleDigest()
			if err := fluencyE2ECheck(project, out, candidate, "normal", nil, nil); err == nil {
				t.Fatal("incomplete or detached normal report was accepted", variant)
			}
		})
	}
}

func TestFluencyE2ECheckNegativeReplay(t *testing.T) {
	project, out, base := fluencyFixture()
	for _, name := range []string{"broken-input", "idle-phase", "unstable-response", "trial-disabled", "trial-recovery"} {
		t.Run(name, func(t *testing.T) {
			report := fluencyE2EReplayNegativeReport(t, base, name)
			runErr := errors.New("build.fluency isolated browser helper failed")
			if err := fluencyE2ECheck(project, out, report, name, runErr, nil); err != nil {
				t.Fatal("complete expected native rejection was rejected", name, err)
			}
			for _, variant := range []string{
				"run-unrelated",
				"run-timeout",
				"run-timeout-chinese",
				"run-handshake",
				"run-handshake-chinese",
				"run-deadline",
				"run-cancelled",
				"context-deadline",
				"context-cancelled",
				"no-report",
				"no-trial",
				"no-native-events",
				"wrong-binding",
				"no-run-error",
			} {
				t.Run(variant, func(t *testing.T) {
					candidate := fluencyE2EReplayNegativeReport(t, base, name)
					candidateRunErr := runErr
					var contextErr error
					switch variant {
					case "run-unrelated":
						candidateRunErr = errors.New("unrelated fixture read failure")
					case "run-timeout":
						candidateRunErr = errors.New("build.fluency timeout")
					case "run-timeout-chinese":
						candidateRunErr = errors.New("build.fluency 验证超时")
					case "run-handshake":
						candidateRunErr = errors.New("build.fluency iframe handshake failed")
					case "run-handshake-chinese":
						candidateRunErr = errors.New("build.fluency 握手失败")
					case "run-deadline":
						candidateRunErr = context.DeadlineExceeded
					case "run-cancelled":
						candidateRunErr = context.Canceled
					case "context-deadline":
						contextErr = context.DeadlineExceeded
					case "context-cancelled":
						contextErr = context.Canceled
					case "no-report":
						candidate = nil
					case "no-trial":
						candidate.Cases[0].Events[0].Trial = nil
					case "no-native-events":
						candidate.Cases[0].Events = nil
					case "wrong-binding":
						candidate.Identity = Digest([]byte("detached negative report"))
					case "no-run-error":
						candidateRunErr = nil
					}
					if candidate != nil {
						candidate.Samples = candidate.SampleDigest()
					}
					if err := fluencyE2ECheck(project, out, candidate, name, candidateRunErr, contextErr); err == nil {
						t.Fatal("infrastructure failure or incomplete native evidence was accepted", name, variant)
					}
				})
			}
		})
	}
}
