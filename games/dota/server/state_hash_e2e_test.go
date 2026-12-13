package dota

import (
	"encoding/json"
	"os/exec"
	"testing"

	"github.com/dop251/goja"
)

func TestPlatformStateHash(t *testing.T) {
	report := map[string]any{}
	defer platformFrameReport(t, "hash", report)
	command := exec.Command("node", "../tests/native_checksum_e2e.mjs", "--goja")
	raw, err := command.Output()
	if err != nil {
		t.Fatal(err)
	}
	var scenario struct {
		Code    string
		Samples json.RawMessage
		Report  struct {
			Passed  bool
			Samples []struct {
				Name     string
				Kind     string
				Expected string
			}
		}
	}
	if err = json.Unmarshal(raw, &scenario); err != nil || !scenario.Report.Passed || len(scenario.Report.Samples) < 10 {
		t.Fatal("missing checksum samples", err)
	}
	runtime, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	vm := runtime.vm
	if _, ok := goja.AssertFunction(vm.Get("dotaHashState")); !ok {
		t.Fatal("native field hash missing")
	}
	if err = vm.Set("testSamples", string(scenario.Samples)); err != nil {
		t.Fatal(err)
	}
	handle, err := vm.RunString(`
 const samples=JSON.parse(testSamples);
 ` + scenario.Code + `
 const inputs=samples.map(entry=>decorate(JSON.parse(entry.raw),entry.kind));
 (index,seed)=>{
 const state=inputs[index];
 state.nativeStateHash=dotaHashState;
 if(seed!==undefined)state.frame=seed;
 return [variant(Legacy.prototype.checksum,state),variant(Current.prototype.checksum,state)].join("/");
 };`)
	if err != nil {
		t.Fatal(err)
	}
	run, ok := goja.AssertFunction(handle)
	if !ok {
		t.Fatal("checksum runner missing")
	}
	seeds := 0
	for i, sample := range scenario.Report.Samples {
		pair, err := run(goja.Undefined(), vm.ToValue(i))
		if err != nil || pair.String() != sample.Expected+"/"+sample.Expected {
			t.Fatal(sample.Name, sample.Expected, pair, err)
		}
		if sample.Kind == "seed" {
			for _, base := range []int64{0, 0x811c9d00, 0x80000000, 0xffffff00} {
				for low := range 256 {
					pair, err = run(goja.Undefined(), vm.ToValue(i), vm.ToValue(base+int64(low)))
					if err != nil || len(pair.String()) != 17 || pair.String()[:8] != pair.String()[9:] {
						t.Fatal("hash seed", base, low, pair, err)
					}
					seeds++
				}
			}
		}
	}
	if seeds != 1024 {
		t.Fatal("missing seeds", seeds)
	}
	result, err := vm.RunString(`(()=>{
 let calls=0,numeric=0;
 const fields=JSON.parse(samples[0].raw);
 const state=decorate(fields,"live");
 const extra={"\ue000":1,"😀":2,"🦁":3,"01":4,"2":5,empty:"",str:"汉字\n\t\u0000a😀\"\\",values:[null,undefined,true,false,NaN,Infinity,-Infinity,1e-7,1e-6,1e21,-0,9007199254740991]};
 state.drops.push(extra);
 const probe=state.units.values().next().value;
 probe.skills=[true,false,null,undefined,0,-1,32768,-2147483648,2147483647,1.99,-2.75,0x80000000,0xffffffff,NaN,Infinity,-Infinity,1e26];
 state.nativeStateHash=(previous,value,numbers)=>{calls++;if(numbers)numeric++;return dotaHashState(previous,value,numbers);};
 const a=variant(Legacy.prototype.checksum,state),b=variant(Current.prototype.checksum,state);
 if(a!==b||!calls||!numeric||a==="TypeError")throw Error([a,b,calls,numeric]);
 return calls;
 })()`)
	if err != nil {
		t.Fatal(err)
	}
	report["calls"] = result.ToInteger()
	report["seeds"] = seeds
	report["samples"] = len(scenario.Report.Samples)
}
