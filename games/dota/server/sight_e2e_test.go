package dota

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/dop251/goja"
)

func TestNativeSight(t *testing.T) {
	dir := filepath.Join("..", "..", "..", ".local", "dota", "validation", "native-sight")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	input, err := json.Marshal(map[string]string{"rules": initialRuleData, "grid": initialPathing})
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command("node", "../tests/native_sight_cases.mjs")
	command.Stdin = bytes.NewReader(input)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	raw, err := command.Output()
	if err != nil {
		t.Fatalf("%v: %s", err, &stderr)
	}
	var fixture struct {
		Script string
		Cases  []struct {
			Name    string
			Sources []json.RawMessage
		}
	}
	if err = json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.Cases) < 70 {
		t.Fatal("Missing sight samples")
	}
	vm := goja.New()
	if err = vm.Set("sightInput", string(raw)); err != nil {
		t.Fatal(err)
	}
	result, err := vm.RunString(fixture.Script + "\nSightProbe.prepare(sightInput)")
	if err != nil {
		t.Fatal(err)
	}
	probe := result.ToObject(vm)
	reset, resetOK := goja.AssertFunction(probe.Get("reset"))
	run, runOK := goja.AssertFunction(probe.Get("run"))
	if !resetOK || !runOK || vm.Get("dotaReveal") != nil {
		t.Fatal("JavaScript reference requires isolated vision functions and no native hook")
	}
	values := probe.Get("values").Export().([]byte)
	explored := probe.Get("explored").Export().([]byte)
	ground := probe.Get("ground").Export().([]int16)
	blockers := probe.Get("blockers").Export().([]int16)
	if len(values) != 256*256+2 || len(explored) != len(values) {
		t.Fatal("Unexpected original sight dimensions")
	}
	type sample struct {
		Name             string `json:"name"`
		Sources          int    `json:"sources"`
		JavascriptNs     int64  `json:"javascriptNs"`
		NativeNs         int64  `json:"nativeNs"`
		Visible          int    `json:"visible"`
		Explored         int    `json:"explored"`
		values, explored []byte
	}
	samples := make([]sample, len(fixture.Cases))
	report := map[string]any{"identity": rulesIdentity, "fixture": fmt.Sprintf("%x", sha256.Sum256(raw)), "cases": samples, "maskBytes": len(values) - 2}
	defer func() {
		report["passed"] = !t.Failed()
		encoded, err := json.MarshalIndent(report, "", "  ")
		if err != nil {
			t.Error(err)
			return
		}
		if err = os.WriteFile(filepath.Join(dir, "result.json"), encoded, 0644); err != nil {
			t.Error(err)
		}
	}()
	calls := 0
	for _, native := range []bool{false, true} {
		if native {
			if err = installSight(vm); err != nil {
				t.Fatal(err)
			}
			reveal, ok := vm.Get("dotaReveal").Export().(func(goja.FunctionCall) goja.Value)
			if !ok {
				t.Fatal("dotaReveal missing")
			}
			if err = vm.Set("dotaReveal", func(call goja.FunctionCall) goja.Value {
				calls++
				return reveal(call)
			}); err != nil {
				t.Fatal(err)
			}
		}
		for index, entry := range fixture.Cases {
			row := &samples[index]
			row.Name = entry.Name
			row.Sources = len(entry.Sources)
			attempts := 1
			if row.Sources > 60 {
				attempts = 3
			}
			times := make([]int64, attempts)
			for trial := range times {
				if _, err = reset(goja.Undefined(), vm.ToValue(index)); err != nil {
					t.Fatal(entry.Name, err)
				}
				beforeGround, beforeBlockers := slices.Clone(ground), slices.Clone(blockers)
				beforeCalls := calls
				start := time.Now()
				_, err = run(goja.Undefined())
				times[trial] = time.Since(start).Nanoseconds()
				if err != nil {
					t.Fatal(entry.Name, err)
				}
				if native && calls-beforeCalls != row.Sources {
					t.Fatalf("%s called the native hook %d times for %d sources", entry.Name, calls-beforeCalls, row.Sources)
				}
				if !slices.Equal(ground, beforeGround) || !slices.Equal(blockers, beforeBlockers) {
					t.Fatalf("%s mutated sight inputs", entry.Name)
				}
				for _, mask := range [][]byte{values, explored} {
					if mask[0] != 97 || mask[len(mask)-1] != 97 {
						t.Fatalf("%s wrote outside TypedArray", entry.Name)
					}
				}
				if !native && trial == 0 {
					row.values, row.explored = bytes.Clone(values), bytes.Clone(explored)
					row.Visible = bytes.Count(values, []byte{1})
					row.Explored = bytes.Count(explored, []byte{1})
				} else {
					compareSightMask(t, entry.Name, "visible", values, row.values)
					compareSightMask(t, entry.Name, "explored", explored, row.explored)
				}
			}
			slices.Sort(times)
			if native {
				row.NativeNs = times[attempts/2]
				if attempts > 1 {
					t.Logf("%s %d sources: JavaScript %v, Go %v", row.Name, row.Sources, time.Duration(row.JavascriptNs), time.Duration(row.NativeNs))
				}
			} else {
				row.JavascriptNs = times[attempts/2]
			}
		}
	}
	report["nativeCalls"] = calls
}

func compareSightMask(t *testing.T, name, mask string, actual, expected []byte) {
	t.Helper()
	if bytes.Equal(actual, expected) {
		return
	}
	for i, v := range actual {
		if v != expected[i] {
			t.Fatalf("%s %s cell %d: got %d, JavaScript %d", name, mask, i-1, v, expected[i])
		}
	}
	t.Fatalf("%s %s lengths differ", name, mask)
}
