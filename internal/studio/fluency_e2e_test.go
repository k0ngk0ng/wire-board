package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fluencyE2EFixtures() []string {
	return []string{"normal", "broken-input", "idle-phase", "unstable-response", "trial-disabled", "trial-recovery"}
}

func fluencyE2EReceipt(raw []byte, out Output, source, image string, receipt map[string]string) error {
	if Digest(raw) != source || out.Digest != source || out.Toolchain != image || receipt["source"] != source || receipt["toolchain"] != image || receipt["identity"] != out.Identity() || receipt["program"] != Digest(out.Program) || receipt["browser"] != Digest(out.Browser) || receipt["board"] != Digest(out.Board) || receipt["style"] != Digest(out.Style) {
		return fmt.Errorf("fluency.binding compiled fixture no longer matches its successful receipt")
	}
	return nil
}

func fluencyE2ELimit(name string) time.Duration {
	switch name {
	case "normal":
		return 150 * time.Second
	case "broken-input", "idle-phase", "unstable-response", "trial-disabled", "trial-recovery":
		return 30 * time.Second
	default:
		return 0
	}
}

func fluencyE2EReadiness(event FluencyEvent, name string) error {
	trial := event.Trial
	if trial == nil || trial.InitialRecoveries == nil || trial.Recoveries == nil || trial.ControlInitialRecoveries == nil || trial.ControlRecoveries == nil {
		return fmt.Errorf("fluency.readiness missing original recovery audit")
	}
	first := int64(-1)
	for _, frame := range trial.Frames {
		if frame.Enabled == nil {
			return fmt.Errorf("fluency.readiness missing original control audit")
		}
		if first == -1 && frame.AtUS >= event.AtUS && frame.Pixel != event.Before {
			first = frame.AtUS
		}
	}
	if first < event.AtUS || first != event.PixelUS || first-event.AtUS > 100000 {
		return fmt.Errorf("fluency.readiness late fault lacks a measured early pixel response")
	}
	normalized := *trial
	normalized.Frames = append([]FluencyFrame{}, trial.Frames...)
	ready, faults := true, 0
	switch name {
	case "trial-disabled":
		for index, frame := range trial.Frames {
			if !*frame.Enabled {
				if frame.AtUS <= first {
					return fmt.Errorf("fluency.readiness control was disabled before its response")
				}
				faults++
				normalized.Frames[index].Enabled = &ready
			}
		}
	case "trial-recovery":
		for index, at := range trial.Recoveries {
			if at <= first || at > trial.Frames[len(trial.Frames)-1].AtUS || index > 0 && at <= trial.Recoveries[index-1] {
				return fmt.Errorf("fluency.readiness recovery was not strictly after its response")
			}
			faults++
		}
		normalized.Recoveries = []int64{}
	default:
		return fmt.Errorf("fluency.readiness unknown fixture")
	}
	if faults == 0 {
		return fmt.Errorf("fluency.readiness expected late fault is missing")
	}
	checked := event
	checked.Trial = &normalized
	if err := checked.validateTrial(false); err != nil {
		return fmt.Errorf("fluency.readiness unrelated original trial failure: %w", err)
	}
	return nil
}

func fluencyE2EControlMotion(event FluencyEvent) error {
	trial := event.Trial
	before, err := readFluencyImage(trial.Before)
	if err != nil {
		return err
	}
	controlBefore, err := readFluencyImage(trial.ControlBefore)
	if err != nil {
		return err
	}
	after, err := readFluencyImage(trial.After)
	if err != nil {
		return err
	}
	controlAfter, err := readFluencyImage(trial.ControlAfter)
	if err != nil {
		return err
	}
	if before != controlBefore || event.Before != before.digest || before.width != after.width || before.height != after.height || before.width != controlAfter.width || before.height != controlAfter.height {
		return fmt.Errorf("fluency.causal control motion lacks matched original PNG regions")
	}
	first, firstPixel, changed := int64(-1), "", false
	for side, frames := range [][]FluencyFrame{trial.Frames, trial.Control} {
		if len(frames) == 0 || frames[0].Pixel != before.digest {
			return fmt.Errorf("fluency.causal control motion lacks matched initial pixels")
		}
		for _, frame := range frames {
			if !fluencyPixel.MatchString(frame.Pixel) {
				return fmt.Errorf("fluency.causal invalid original pixel hash")
			}
			if side == 0 && first == -1 && frame.AtUS >= event.AtUS && frame.Pixel != before.digest {
				first, firstPixel = frame.AtUS, frame.Pixel
			}
			if side == 1 && frame.Pixel != before.digest {
				changed = true
			}
		}
	}
	if !changed || controlAfter.digest != trial.Control[len(trial.Control)-1].Pixel || first != event.PixelUS || first == -1 && after != before || first != -1 && after.digest != firstPixel {
		return fmt.Errorf("fluency.causal control motion PNGs do not match original sampled pixels")
	}
	normalized := *trial
	normalized.Frames = append([]FluencyFrame{}, trial.Frames...)
	normalized.Control = append([]FluencyFrame{}, trial.Control...)
	for index := range normalized.Frames {
		normalized.Frames[index].Pixel = before.digest
	}
	for index := range normalized.Control {
		normalized.Control[index].Pixel = before.digest
	}
	normalized.After, normalized.ControlAfter = trial.Before, trial.ControlBefore
	checked := event
	checked.PixelUS, checked.Trial = -1, &normalized
	if err := checked.validateTrial(true); err != nil {
		return fmt.Errorf("fluency.causal unrelated original control audit failure: %w", err)
	}
	return nil
}

func fluencyE2ENegative(event FluencyEvent, seat, players int, name string) (string, error) {
	if !event.Trusted || event.PhaseUS != 0 || seat < 0 || seat >= players || event.Trial == nil {
		return "", fmt.Errorf("fluency.causal negative lacks a native trial")
	}
	if err := event.Trial.validateAutomation(seat, players); err != nil {
		return "", err
	}
	err := event.validateTrial(false)
	if err == nil {
		return "", fmt.Errorf("fluency.causal negative native trial unexpectedly passed")
	}
	failure := err.Error()
	inputFailure := failure == "fluency.input 原生输入没有独立可归因的本席像素响应"
	controlFailure := failure == "fluency.causal 对照前像素不同、ROI改变或无输入本席发生了运动" || failure == "fluency.causal 无输入本席像素变化，不能归因于玩家操作"
	switch name {
	case "broken-input":
		if !inputFailure || event.PixelUS != -1 {
			return "", fmt.Errorf("fluency.causal swallowed input failed for an unrelated reason: %s", failure)
		}
		err = event.validateTrial(true)
	case "idle-phase", "unstable-response":
		if name == "idle-phase" && inputFailure && event.PixelUS == -1 {
			err = event.validateTrial(true)
		} else if controlFailure {
			err = fluencyE2EControlMotion(event)
		} else {
			return "", fmt.Errorf("fluency.causal animated control failed for an unrelated reason: %s", failure)
		}
	case "trial-disabled":
		if !strings.HasPrefix(failure, "fluency.readiness 原生输入对照期间控件失能") {
			return "", fmt.Errorf("fluency.readiness disabled control failed for an unrelated reason: %s", failure)
		}
		err = fluencyE2EReadiness(event, name)
	case "trial-recovery":
		if !strings.HasPrefix(failure, "fluency.readiness 原生输入对照期间恢复") {
			return "", fmt.Errorf("fluency.readiness authenticated recovery failed for an unrelated reason: %s", failure)
		}
		err = fluencyE2EReadiness(event, name)
	default:
		return "", fmt.Errorf("fluency.causal unknown negative fixture")
	}
	if err != nil {
		return "", err
	}
	return failure, nil
}

func fluencyE2ECheck(project *Project, out Output, report *FluencyReport, name string, runErr, contextErr error) error {
	if contextErr != nil {
		return fmt.Errorf("fluency.host measurement was cancelled or timed out: %w", contextErr)
	}
	if project == nil || project.Meta.Fluency == nil || report == nil || fluencyE2ELimit(name) == 0 {
		return fmt.Errorf("fluency.samples missing fixture or original measured report")
	}
	if report.Revision != 1 || report.Source != project.Digest || out.Digest != project.Digest || report.Identity != out.Identity() || !PinnedImage(out.Toolchain) || report.Toolchain != out.Toolchain || report.Scenario != project.Meta.Fluency.Digest() || report.Seed != project.Meta.Fluency.Seed || report.Samples != report.SampleDigest() {
		return fmt.Errorf("fluency.binding measured report is detached from its fixture or compiled artifact")
	}
	if name == "normal" {
		if runErr != nil {
			return runErr
		}
		if err := ValidateFluency(project, out, report); err != nil {
			return err
		}
		for _, row := range report.Cases {
			if len(row.Events) != 30 || len(row.Negative) != 3 {
				return fmt.Errorf("fluency.coverage normal fixture requires exactly thirty native trials and three phase guards per row")
			}
		}
		return nil
	}
	if runErr == nil {
		return fmt.Errorf("fluency.causal negative fixture unexpectedly succeeded")
	}
	if !strings.HasPrefix(runErr.Error(), "build.fluency ") {
		return fmt.Errorf("fluency.host negative fixture did not return an actual RunFluency failure: %w", runErr)
	}
	message := strings.ToLower(runErr.Error())
	for _, word := range []string{"timeout", "timed out", "超时", "deadline", "cancel", "取消", "handshake", "握手", "规则未能初始化", "协议不兼容"} {
		if strings.Contains(message, word) {
			return fmt.Errorf("fluency.host infrastructure failure is not an expected native rejection: %w", runErr)
		}
	}
	encoded, err := json.Marshal(report)
	if err != nil || len(encoded) > 8<<20 || len(report.Cases) == 0 || len(report.Cases) > 6 {
		return fmt.Errorf("fluency.samples negative original report is missing or oversized")
	}
	seen := map[string]bool{}
	for index, row := range report.Cases {
		key := fmt.Sprintf("%s/%d", row.Name, row.Seat)
		if seen[key] || row.Name != "normal" && row.Name != "delayed" && row.Name != "mixed" || row.Seat < 0 || row.Seat > 1 || row.Touch != (row.Seat == 1) {
			return fmt.Errorf("fluency.coverage negative report has invalid device or network rows")
		}
		seen[key] = true
		if index < len(report.Cases)-1 {
			if err := row.validate(project.Meta.Fluency); err != nil {
				return err
			}
			continue
		}
		if len(row.Events) != 1 || len(row.Negative) != 0 {
			return fmt.Errorf("fluency.causal negative lacks its single failed native trial")
		}
		kind := "keyboard"
		if row.Touch {
			kind = "touch"
		}
		if row.Events[0].Kind != kind {
			return fmt.Errorf("fluency.input negative lacks its declared native device event")
		}
		_, err := fluencyE2ENegative(row.Events[0], row.Seat, project.Meta.Fluency.Players, name)
		return err
	}
	return fmt.Errorf("fluency.causal negative failed before an original native trial")
}

func fluencyE2ERead(t *testing.T, name string, target any) []byte {
	t.Helper()
	raw, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	if target != nil {
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		var trailing any
		if decoder.Decode(target) != nil || decoder.Decode(&trailing) != io.EOF {
			t.Fatal("fluency.samples invalid fixture JSON", name)
		}
	}
	return raw
}

func fluencyE2EWrite(t *testing.T, name string, value any) {
	t.Helper()
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(filepath.Dir(name), 0700); err == nil {
		err = os.WriteFile(name, append(raw, '\n'), 0600)
	}
	if err != nil {
		t.Fatal(err)
	}
}

func fluencyE2EConfig(t *testing.T) (string, Docker) {
	t.Helper()
	fixture, image := os.Getenv("STUDIO_FLUENCY_FIXTURE"), os.Getenv("STUDIO_TEST_IMAGE")
	if fixture == "" && image == "" {
		t.Skip("set STUDIO_FLUENCY_FIXTURE and STUDIO_TEST_IMAGE for the isolated browser E2E")
	}
	if !filepath.IsAbs(fixture) || !PinnedImage(image) {
		t.Fatal("fluency.binding fixture directory and immutable image are required")
	}
	info, err := os.Stat(fixture)
	if err != nil || !info.IsDir() {
		t.Fatal("fluency.binding fixture directory does not exist")
	}
	work := filepath.Join(fixture, "results", "work")
	if err := os.MkdirAll(work, 0700); err != nil {
		t.Fatal(err)
	}
	return fixture, Docker{Image: image, Work: work}
}

func fluencyE2ECompile(t *testing.T, fixture string, docker Docker, name string) ([]byte, *Project, Output) {
	t.Helper()
	raw := fluencyE2ERead(t, filepath.Join(fixture, name+".zip"), nil)
	project, err := ReadProject(raw)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(fixture, "results", "compiled", name)
	compiled := filepath.Join(dir, "compiled.json")
	if _, err = os.Stat(compiled); err == nil {
		var out Output
		var receipt map[string]string
		fluencyE2ERead(t, compiled, &out)
		fluencyE2ERead(t, filepath.Join(dir, "receipt.json"), &receipt)
		if err := fluencyE2EReceipt(raw, out, project.Digest, docker.Image, receipt); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(raw, fluencyE2ERead(t, filepath.Join(dir, "source.zip"), nil)) {
			t.Fatal("fluency.binding cached source archive differs from its fixture")
		}
		t.Logf("reused successful fixture %s source=%s identity=%s image=%s", name, project.Digest, out.Identity(), docker.Image)
		return raw, project, out
	} else if !os.IsNotExist(err) {
		t.Fatal(err)
	}
	out, err := docker.Compile(t.Context(), raw)
	if err != nil {
		t.Fatal(err)
	}
	if out.Digest != project.Digest || out.Toolchain != docker.Image || len(out.Browser) == 0 {
		t.Fatal("fluency.binding fixture compile is detached from source or image")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "source.zip"), raw, 0600); err != nil {
		t.Fatal(err)
	}
	fluencyE2EWrite(t, compiled, out)
	fluencyE2EWrite(t, filepath.Join(dir, "receipt.json"), map[string]string{"source": out.Digest, "toolchain": docker.Image, "identity": out.Identity(), "program": Digest(out.Program), "browser": Digest(out.Browser), "board": Digest(out.Board), "style": Digest(out.Style)})
	t.Logf("compiled fixture %s source=%s identity=%s image=%s", name, project.Digest, out.Identity(), docker.Image)
	return raw, project, out
}

func TestStudioFluencyCompileFixtures(t *testing.T) {
	fixture, docker := fluencyE2EConfig(t)
	for _, name := range fluencyE2EFixtures() {
		t.Run(name, func(t *testing.T) { fluencyE2ECompile(t, fixture, docker, name) })
	}
}

func TestStudioFluencyRunnerE2E(t *testing.T) {
	fixture, docker := fluencyE2EConfig(t)
	for _, name := range fluencyE2EFixtures() {
		t.Run(name, func(t *testing.T) {
			dir := filepath.Join(fixture, "results", name)
			if err := os.MkdirAll(dir, 0700); err != nil {
				t.Fatal(err)
			}
			for _, stale := range []string{"verified.json", "runner-error.txt"} {
				if err := os.Remove(filepath.Join(dir, stale)); err != nil && !os.IsNotExist(err) {
					t.Fatal(err)
				}
			}
			raw, project, out := fluencyE2ECompile(t, fixture, docker, name)
			ctx, cancel := context.WithTimeout(t.Context(), fluencyE2ELimit(name))
			defer cancel()
			reportRaw, runErr := docker.RunFluency(ctx, raw, out)
			if err := os.WriteFile(filepath.Join(dir, "report.json"), reportRaw, 0600); err != nil {
				t.Fatal(err)
			}
			if runErr != nil {
				if err := os.WriteFile(filepath.Join(dir, "runner-error.txt"), []byte(runErr.Error()), 0600); err != nil {
					t.Fatal(err)
				}
			}
			var report FluencyReport
			fluencyE2ERead(t, filepath.Join(dir, "report.json"), &report)
			if err := fluencyE2ECheck(project, out, &report, name, runErr, ctx.Err()); err != nil {
				t.Fatal(err)
			}
			verified := map[string]any{"passed": true, "source": project.Digest, "identity": out.Identity(), "toolchain": docker.Image, "scenario": report.Scenario, "samples": report.Samples, "rows": len(report.Cases), "measurementLimitSeconds": int64(fluencyE2ELimit(name) / time.Second)}
			if name == "normal" {
				verified["metrics"] = SummarizeFluency(&report, project.Meta.Fluency.Hz)
			} else {
				row := report.Cases[len(report.Cases)-1]
				event := row.Events[0]
				failure, err := fluencyE2ENegative(event, row.Seat, project.Meta.Fluency.Players, name)
				if err != nil {
					t.Fatal(err)
				}
				verified["expectedRejection"], verified["failure"], verified["runnerError"], verified["nativeTrial"] = true, failure, runErr.Error(), event.Trial.ID
				verified["responseUS"], verified["recoveries"] = event.PixelUS-event.AtUS, event.Trial.Recoveries
			}
			fluencyE2EWrite(t, filepath.Join(dir, "verified.json"), verified)
		})
	}
}
