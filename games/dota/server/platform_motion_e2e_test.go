package dota

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/dop251/goja"
)

func motionReport(t *testing.T, name string, report map[string]any) {
	t.Helper()
	out := filepath.Join("..", "..", "..", ".local", "dota", "validation", "platform-motion")
	if err := os.MkdirAll(out, 0755); err != nil {
		t.Fatal(err)
	}
	report["identity"] = rulesIdentity
	report["passed"] = !t.Failed()
	deadlineWrite(t, out, name+".json", report)
}

func TestPlatformMotion(t *testing.T) {
	report := map[string]any{}
	defer motionReport(t, "native", report)
	runtime, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	vm := runtime.vm
	for _, key := range []string{"dotaStepUnit", "dotaRouteAround"} {
		if _, ok := goja.AssertFunction(vm.Get(key)); !ok {
			t.Fatal("missing platform movement hook", key)
		}
	}
	raw, err := exec.Command("node", "../tests/platform_motion_e2e.mjs", "--goja").Output()
	if err != nil {
		t.Fatal(err)
	}
	var fixtures struct {
		Summary struct {
			Cases                      int
			Pathing, Samples, BodyCode string
		}
		Ranges  []json.RawMessage
		Samples []json.RawMessage
		Code    string
	}
	if err = json.Unmarshal(raw, &fixtures); err != nil {
		t.Fatal(err)
	}
	if fixtures.Summary.Cases != 382 || len(fixtures.Samples) != fixtures.Summary.Cases {
		t.Fatal("missing reference samples")
	}
	grid, err := inflateSource(initialPathing)
	if err != nil || routeDigest(grid) != fixtures.Summary.Pathing {
		t.Fatal("grid", err)
	}
	source := readRouteFile(t, filepath.Join("..", "shared", "unit-bodies.mjs"))
	if routeDigest(source) != fixtures.Summary.BodyCode {
		t.Fatal("stale body reference")
	}
	values := make([]int, len(grid))
	for i, v := range grid {
		values[i] = int(v)
	}
	if err = vm.Set("motionGrid", values); err != nil {
		t.Fatal(err)
	}
	result, err := vm.RunString(fixtures.Code + `
 (()=>{
 const move=dotaStepUnit,route=dotaRouteAround;
 let moves=0,routes=0;
 globalThis.dotaStepUnit=(...args)=>{moves++;return move(...args);};
 globalThis.dotaRouteAround=(...args)=>{routes++;return route(...args);};
 const run=()=>TestMotion.motionSamples(new Uint8Array(motionGrid),TestMotion.PlatformBodies);
 const samples=run();
 const encoded=JSON.stringify(samples);
 if(encoded!==JSON.stringify(run())||encoded!==JSON.stringify(samples))throw Error("motion state escaped its call");
 if(!moves||!routes)throw Error("native hooks never called");
 return JSON.stringify({moves,routes,samples});
 })()`)
	if err != nil {
		t.Fatal(err)
	}
	var actual struct {
		Moves, Routes int
		Samples       []json.RawMessage
	}
	if err = json.Unmarshal([]byte(result.String()), &actual); err != nil {
		t.Fatal(err)
	}
	if len(actual.Samples) != len(fixtures.Samples) || actual.Moves < 3000 || actual.Routes < 600 {
		t.Fatal("missing accelerated coverage", actual.Moves, actual.Routes, len(actual.Samples))
	}
	for i, entry := range fixtures.Samples {
		if !bytes.Equal(entry, actual.Samples[i]) {
			t.Fatalf("different move or path %d\n%.1500s\n%.1500s", i, entry, actual.Samples[i])
		}
	}
	found, err := vm.RunString(`(()=>{
 const fetch=dotaNearbyUnits;
 let calls=0;
 globalThis.dotaNearbyUnits=(...args)=>{calls++;return fetch(...args);};
 const match=TestMotion.withPlatformBodies(Object.create(TestMotion.DotaMatch.prototype));
 const rows=TestMotion.rangeSamples(match.enemies);
 if(calls<200)throw Error("range hook not used");
 return JSON.stringify(rows);
 })()`)
	if err != nil {
		t.Fatal(err)
	}
	var hits []json.RawMessage
	if err = json.Unmarshal([]byte(found.String()), &hits); err != nil || len(hits) != 211 || len(hits) != len(fixtures.Ranges) {
		t.Fatal("range checks", len(hits), err)
	}
	for i, row := range hits {
		if !bytes.Equal(row, fixtures.Ranges[i]) {
			t.Fatalf("target order %d %.220s %.220s", i, row, fixtures.Ranges[i])
		}
	}
	report["targetQueries"] = len(hits)
	report["reference"] = fixtures.Summary
	report["moves"] = actual.Moves
	report["routes"] = actual.Routes
	fixture, grid, path := routeFixture(t)
	if err = vm.Set("motionRouteCases", string(readRouteFile(t, filepath.Join(path, "reference.json")))); err != nil {
		t.Fatal(err)
	}
	if err = vm.Set("routeGrid", vm.NewArrayBuffer(grid)); err != nil {
		t.Fatal(err)
	}
	comparison, err := vm.RunString(`(()=>{
 const grid=new Uint8Array(routeGrid),nav=TestMotion.navigationFor(grid),cells=nav.cells,original=cells.slice();
 let count=0,steps=0,waypoints=0;
 for(const c of JSON.parse(motionRouteCases).cases){
  if(c.reset){
   if(c.grid==="map")cells.set(original);
   else cells.fill(c.grid==="solid"?2:0);
  }
  for(const [i,value]of c.edits)cells[i]=value;
  const call=search=>{
   nav.invalidate();
   TestMotion.DotaMovement.nativeRoute=search;
   const unit={x:c.startX,y:c.startY};
   const path=nav.routeFor(unit,c.x,c.y);
   const saved=JSON.stringify(path);
   if(saved!==JSON.stringify(nav.routeFor(unit,c.x,c.y)))throw Error("unstable route "+c.name);
   return saved;
  };
  const expected=call(()=>c.route);
  const compact=dotaFindWaypoints(cells,c.startX,c.startY,c.x,c.y);
  if(compact.length>c.route.length||compact.length!==0&&JSON.stringify(compact.at(-1))!==JSON.stringify(c.route.at(-1)))throw Error("endpoint "+c.name);
  if(expected!==call(dotaFindWaypoints))throw Error("different path "+c.name);
  if(JSON.stringify(c.route)!==JSON.stringify(dotaFindRoute(cells,c.startX,c.startY,c.x,c.y)))throw Error("raw path changed "+c.name);
  count++;steps+=c.route.length;waypoints+=compact.length;
 }
 return JSON.stringify({count,steps,waypoints});
 })()`)
	if err != nil {
		t.Fatal(err)
	}
	var results struct{ Count, Steps, Waypoints int }
	if err = json.Unmarshal([]byte(comparison.String()), &results); err != nil || results.Count != fixture.Summary.Cases || results.Steps != fixture.Summary.Points || results.Waypoints <= 0 || results.Waypoints >= results.Steps {
		t.Fatal("missing route coverage", results, err)
	}
	report["navigation"] = results
	report["routeSha256"] = fixture.Summary.RoutesSha256
}

func TestPlatformMotionGuards(t *testing.T) {
	runtime, err := newRuntime()
	if err != nil {
		t.Fatal(err)
	}
	result, err := runtime.vm.RunString(`(()=>{
 const grid=new Uint8Array(512*512);
 let rejected=0;
 for(const run of [dotaStepUnit,dotaRouteAround]){
  const valid=[grid,0,0,100,100,24*256,{id:1},false,()=>[],()=>true];
  const before=JSON.stringify(run(...valid));
  for(const [index,bad]of [[0,new Uint8Array(0)],[1,0.5],[2,NaN],[3,Infinity],[4,"1"],[5,-1],[5,2147483647],[6,0],[6,{}],[6,{id:"1"}],[8,5],[9,null]]){
   const args=valid.slice();args[index]=bad;
   try{run(...args);}catch(e){if(e instanceof TypeError||e instanceof RangeError)rejected++;}
  }
  const unit={id:2,x:5,y:2,radius:24};
  const malformed=[{},0,[0],[{}],...[{x:undefined},{x:"1"},{y:0.25},{x:4194305},{y:-4194305},{radius:-1},{radius:Infinity},{radius:"24"},{radius:4097}].map(patch=>[{...unit,...patch}])];
  const query=valid.slice();query[3]=10000;
  for(const objects of malformed){
   query[8]=()=>objects;
   try{run(...query);}catch(e){if(e instanceof TypeError||e instanceof RangeError)rejected++;}
  }
  for(const key of [8,9]){
   query[8]=()=>[unit];
   query[key]=()=>{throw Error("interrupted");};
   try{run(...query);}catch(e){if(e.message==="interrupted")rejected++;}
  }
  if(JSON.stringify(run(...valid))!==before)throw Error("invalid sample changed future output");
 }
 return rejected;
 })()`)
	if err != nil || result.ToInteger() != 54 {
		t.Fatal("motion guard cases", result, err)
	}
}
