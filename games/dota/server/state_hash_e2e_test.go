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

func TestPlatformFieldHash(t *testing.T) {
	vm := goja.New()
	if err := installStateHash(vm); err != nil {
		t.Fatal(err)
	}
	value, err := vm.RunString(`(()=>{
 const values=[null,undefined,false,true,0,-0,-1,1,0.5,-2.2,1e-8,1e20,NaN,Infinity,-Infinity,Number.MAX_SAFE_INTEGER,Number.MIN_SAFE_INTEGER,9007199254740992,1e21,"","x","xx","中文","\u0000","\ud800","\udc00","🦁","\ue000","\u2028\u2029"];
 for(let i=0;i<128;i++)values.push(String.fromCharCode(i),"prefix"+String.fromCharCode(i)+"tail");
 const nested=Object.create(null);
 for(let i=values.length-1;i>=0;i--)nested[String(values[i])]=values[i];
 values.push(nested,[1,,false,"零"],{a1:"",a10:"a",A:true,"1":1,"4":4,"42":42,"\x7f":127});
 let checks=0;
 for(const seed of [0,1,0x811c9dc5,0x7fffffff,0xffffffff]){
  for(const value of values){
   let h=seed;
   const add=n=>{h=Math.imul(h^n,16777619);};
   const field=v=>{
    if(Array.isArray(v)){add(91);add(v.length);for(let i=0;i<v.length;i++)field(v[i]);add(93);}
    else if(v!==null&&typeof v==="object"){add(123);for(const k of Object.keys(v).sort()){field(k);field(v[k]);}add(125);}
    else {const s=JSON.stringify(v)??"undefined";add(s.length);for(const c of s)add(c.charCodeAt(0));}
   };
   field(value);
   const actual=dotaHashState(seed,value);
   if(h!==actual)throw Error([seed,checks,JSON.stringify(value),h,actual]);
   checks++;
  }
 }
 let threw=false;
 try{dotaHashState(0,BigInt(1));}catch(e){threw=e instanceof TypeError;}
 if(!threw)throw Error("BigInt exception");
 return checks;
 })()`)
	if err != nil || value.ToInteger() != 1440 {
		t.Fatal(value, err)
	}
}

func BenchmarkPlatformFieldHash(b *testing.B) {
	runtime, err := newRuntime()
	if err != nil {
		b.Fatal(err)
	}
	vm := runtime.vm
	run, err := vm.RunString(`(()=>{
 const config=JSON.stringify({playerTeams:[0,0,0,0,0,1,1,1,1,1],selection:"ap",preparationSeconds:60});
 const start=JSON.parse(DotaRules.run("start","",config));
 const state=JSON.parse(DotaRules.run("advance",JSON.stringify(start.state),JSON.stringify({count:1200}))).state;
 if(!state||state.frame!==1200||state.wave!==1)throw Error("missing first wave");
 return ()=>dotaHashState(2166136261,state);
 })()`)
	if err != nil {
		b.Fatal(err)
	}
	call, ok := goja.AssertFunction(run)
	if !ok {
		b.Fatal("missing checksum benchmark")
	}
	before, err := call(goja.Undefined())
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		digest, err := call(goja.Undefined())
		if err != nil || !digest.SameAs(before) {
			b.Fatal(digest, err)
		}
	}
}
