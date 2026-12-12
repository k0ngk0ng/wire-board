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

type sightProfile struct {
	Name      string `json:"name"`
	Expected  string `json:"expected,omitempty"`
	JSRestore int64  `json:"jsRestoreNs"`
	GoRestore int64  `json:"goRestoreNs"`
	JSRanges  int64  `json:"jsRangesNs"`
	GoRanges  int64  `json:"goRangesNs"`
	Cache     int64  `json:"cacheNs"`
	Mask      string `json:"maskSha256"`
	Ranges    string `json:"rangesSha256"`
	State     string `json:"metadata"`
}

type sightReplay struct {
	Name      string `json:"name"`
	Checksum  string `json:"checksum"`
	Advanced  string `json:"advanced"`
	Bytes     int    `json:"bytes"`
	Parse     int64  `json:"parseNs"`
	Serialize int64  `json:"serializeNs"`
	Single    int64  `json:"embeddedOneNs"`
	Four      int64  `json:"embeddedFourNs"`
	Decode    int64  `json:"decodeNs"`
}

func sightMedian(count int, run func()) int64 {
	times := make([]int64, count)
	for index := range times {
		start := time.Now()
		run()
		times[index] = time.Since(start).Nanoseconds()
	}
	slices.Sort(times)
	return times[count/2]
}

func TestNativeSightCodec(t *testing.T) {
	dir := filepath.Join("..", "..", "..", ".local", "dota", "validation", "sight-codec")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	input, err := json.Marshal(map[string]string{"rules": initialRuleData, "grid": initialPathing})
	if err != nil {
		t.Fatal(err)
	}
	command := exec.Command("node", "../tests/native_sight_codec_cases.mjs")
	command.Stdin = bytes.NewReader(input)
	var stderr bytes.Buffer
	command.Stderr = &stderr
	raw, err := command.Output()
	if err != nil {
		t.Fatalf("%v: %s", err, &stderr)
	}
	var fixture struct {
		Script  string
		Samples []struct {
			Name     string
			State    json.RawMessage
			Checksum string
			Advanced string
		}
	}
	if err = json.Unmarshal(raw, &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.Samples) < 4 {
		t.Fatal("missing original map scenes")
	}
	var runtime *ruleRuntime
	cold := sightMedian(1, func() {
		runtime, err = newRuntime()
		if err != nil {
			t.Fatal(err)
		}
	})
	var slot runtimeSlot
	warm := sightMedian(21, func() {
		if !slot.put(runtime) || slot.take() != runtime {
			t.Fatal("warm runtime identity changed")
		}
	})
	vm := runtime.vm
	if err = vm.Set("codecInput", string(raw)); err != nil {
		t.Fatal(err)
	}
	result, err := vm.RunString(fixture.Script + "\nSightCodec.prepare(codecInput)")
	if err != nil {
		t.Fatal(err)
	}
	probe := result.ToObject(vm)
	functions := map[string]goja.Callable{}
	for _, name := range []string{"enable", "select", "restore", "encode", "cached", "inspect", "serialize", "parseState", "stringifyState"} {
		call, ok := goja.AssertFunction(probe.Get(name))
		if !ok {
			t.Fatal("missing codec probe", name)
		}
		functions[name] = call
	}
	invoke := func(name string, args ...goja.Value) goja.Value {
		value, err := functions[name](goja.Undefined(), args...)
		if err != nil {
			t.Fatal(name, err)
		}
		return value
	}
	var profiles []sightProfile
	if err = json.Unmarshal([]byte(probe.Get("cases").String()), &profiles); err != nil {
		t.Fatal(err)
	}
	backing := probe.Get("backing").Export().([]byte)
	if len(backing) != 4*(65536+2) || len(profiles) < 30 {
		t.Fatal("incomplete sight fixture")
	}
	replay := make([]sightReplay, len(fixture.Samples))
	report := map[string]any{"identity": rulesIdentity, "cases": profiles, "replay": replay, "coldNs": cold, "warmNs": warm}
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
	for index, sample := range fixture.Samples {
		row := &replay[index]
		row.Name, row.Checksum, row.Advanced = sample.Name, sample.Checksum, sample.Advanced
		row.Bytes = len(sample.State)
		id := vm.ToValue(index)
		row.Parse = sightMedian(5, func() { invoke("parseState", id) })
		row.Serialize = sightMedian(5, func() { invoke("stringifyState") })
		state := vm.ToValue(string(sample.State))
		var encoded []byte
		run := func(count int) int64 {
			args := vm.ToValue(fmt.Sprintf(`{"count":%d}`, count))
			return sightMedian(3, func() {
				next, err := runtime.run(goja.Undefined(), vm.ToValue("advance"), state, args)
				if err != nil {
					t.Fatal(sample.Name, err)
				}
				encoded = []byte(next.String())
			})
		}
		row.Single = run(1)
		row.Four = run(4)
		row.Decode = sightMedian(5, func() {
			var decoded ruleResult
			if err := json.Unmarshal(encoded, &decoded); err != nil || decoded.Checksum != sample.Advanced {
				t.Fatal(sample.Name, err, decoded.Checksum, sample.Advanced)
			}
		})
		t.Logf("%s %dB JS parse %v stringify %v embedded 1f %v 4f %v decode %v", row.Name, row.Bytes, time.Duration(row.Parse), time.Duration(row.Serialize), time.Duration(row.Single), time.Duration(row.Four), time.Duration(row.Decode))
	}
	calls := map[string]int{}
	for _, native := range []bool{false, true} {
		if native {
			for _, name := range []string{"dotaVisionRanges", "dotaVisionInstall"} {
				fn := vm.Get(name)
				if fn == nil {
					t.Fatal("missing native sight function", name)
				}
				real := fn.Export().(func(goja.FunctionCall) goja.Value)
				if err = vm.Set(name, func(call goja.FunctionCall) goja.Value { calls[name]++; return real(call) }); err != nil {
					t.Fatal(err)
				}
			}
		}
		invoke("enable", vm.ToValue(native))
		for index := range profiles {
			row := &profiles[index]
			invoke("select", vm.ToValue(index))
			trials := 1
			if index < len(replay) {
				trials = 7
			}
			restored := sightMedian(trials, func() {
				if status := invoke("restore").String(); status != row.Expected {
					t.Fatalf("%s restore %q, expected %q", row.Name, status, row.Expected)
				}
			})
			state := invoke("inspect").String()
			for i := 0; i < 4; i++ {
				offset := i * (65536 + 2)
				if backing[offset] != 93 || backing[offset+65537] != 93 {
					t.Fatal(row.Name, "overran view", i)
				}
			}
			mask := fmt.Sprintf("%x", sha256.Sum256(backing))
			ranges := sightMedian(trials, func() { invoke("encode") })
			cache := sightMedian(trials, func() {
				if !invoke("cached").ToBoolean() {
					t.Fatal(row.Name, "missed snapshot cache")
				}
			})
			encoded := fmt.Sprintf("%x", sha256.Sum256([]byte(invoke("serialize").String())))
			if mask != fmt.Sprintf("%x", sha256.Sum256(backing)) {
				t.Fatal(row.Name, "encoding modified the source mask")
			}
			if !native {
				row.JSRestore, row.JSRanges = restored, ranges
				row.Mask, row.Ranges, row.State = mask, encoded, state
			} else {
				row.GoRestore, row.GoRanges, row.Cache = restored, ranges, cache
				if row.Mask != mask || row.Ranges != encoded || row.State != state {
					t.Fatal(row.Name, "different restore, cache or ranges", row.Mask, mask, row.Ranges, encoded, row.State, state)
				}
				if trials > 1 {
					t.Logf("%s restore %v -> %v, ranges %v -> %v", row.Name, time.Duration(row.JSRestore), time.Duration(restored), time.Duration(row.JSRanges), time.Duration(ranges))
				}
			}
		}
	}
	report["calls"] = calls
	for _, name := range []string{"dotaVisionRanges", "dotaVisionInstall"} {
		if calls[name] < 4*len(replay) {
			t.Fatal("native hook was bypassed", name)
		}
	}
}
