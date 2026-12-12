package dotatest

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/dop251/goja"
)

func TestNativeChecksum(t *testing.T) {
	dir := filepath.Join("..", "..", "..", ".local", "dota", "validation", "sight-codec", "checksum")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	command := exec.Command("node", "native_checksum_e2e.mjs", "--goja")
	var stderr bytes.Buffer
	command.Stderr = &stderr
	raw, err := command.Output()
	if err != nil {
		t.Fatalf("%v: %s", err, &stderr)
	}
	var fixture struct {
		Code    string
		Samples json.RawMessage
		Report  struct {
			Passed     bool   `json:"passed"`
			Patched    bool   `json:"patched"`
			Before     string `json:"before"`
			After      string `json:"after"`
			Frames     int    `json:"frames"`
			Restored   int    `json:"restored"`
			Operations int    `json:"operations"`
			Samples    []struct {
				Name     string `json:"name"`
				Kind     string `json:"kind"`
				Expected string `json:"expected"`
				Seeds    int    `json:"seeds,omitempty"`
				Before   int64  `json:"beforeNs,omitempty"`
				After    int64  `json:"afterNs,omitempty"`
			} `json:"samples"`
		}
	}
	if err = json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	report := &fixture.Report
	if !report.Passed || report.Frames < 150 || report.Restored < 120 || len(report.Samples) < 10 {
		t.Fatal("missing checkpoint replay samples")
	}
	vm := goja.New()
	if err = vm.Set("fixture", string(fixture.Samples)); err != nil {
		t.Fatal(err)
	}
	program, err := vm.RunString("const samples=JSON.parse(fixture);\n" + fixture.Code + "\nprepare;")
	if err != nil {
		t.Fatal(err)
	}
	prepare, ok := goja.AssertFunction(program)
	if !ok {
		t.Fatal("missing checksum runner")
	}
	for index := range report.Samples {
		row := &report.Samples[index]
		value, err := prepare(goja.Undefined(), vm.ToValue(index))
		if err != nil {
			t.Fatal(err)
		}
		checksum, ok := goja.AssertFunction(value)
		if !ok {
			t.Fatal("missing checksum")
		}
		run := func(current bool, seed goja.Value) string {
			result, err := checksum(goja.Undefined(), vm.ToValue(current), seed)
			if err != nil {
				t.Fatal(row.Name, err)
			}
			return result.String()
		}
		for _, current := range []bool{false, true} {
			if actual := run(current, goja.Undefined()); actual != row.Expected {
				t.Fatal(row.Name, current, actual, row.Expected)
			}
		}
		if row.Kind == "bigint" {
			continue
		}
		if row.Kind == "seed" {
			seeds := 0
			for _, base := range []int64{0, 0x811c9d00, 0x80000000, 0xffffff00} {
				for i := range 256 {
					frame := vm.ToValue(base + int64(i))
					if run(false, frame) != run(true, frame) {
						t.Fatal("low-byte mismatch", base, i)
					}
					seeds++
				}
			}
			if seeds != row.Seeds {
				t.Fatal(seeds, row.Seeds)
			}
			continue
		}
		times := [2][]int64{}
		for i := range 18 {
			j := (i + i/2) % 2
			start := time.Now()
			actual := run(j == 1, goja.Undefined())
			elapsed := time.Since(start).Nanoseconds()
			if actual != row.Expected {
				t.Fatal(row.Name, "repeated hash changed", actual)
			}
			times[j] = append(times[j], elapsed)
		}
		for _, samples := range times {
			slices.Sort(samples)
		}
		row.Before, row.After = times[0][4], times[1][4]
		t.Logf("%s %s: %v -> %v", row.Name, row.Expected, time.Duration(row.Before), time.Duration(row.After))
	}
	encoded, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "goja.json"), encoded, 0644); err != nil {
		t.Fatal(err)
	}
}
