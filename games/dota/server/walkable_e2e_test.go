package dota

import (
	"bytes"
	"path/filepath"
	"testing"

	"github.com/dop251/goja"
)

func TestPlatformWalkable(t *testing.T) {
	report := map[string]any{}
	defer platformFrameReport(t, "walkable", report)
	grid, err := inflateSource(initialPathing)
	if err != nil {
		t.Fatal(err)
	}
	vm := goja.New()
	if err = installRoutes(vm); err != nil {
		t.Fatal(err)
	}
	if err = vm.Set("sourceGrid", vm.NewArrayBuffer(grid)); err != nil {
		t.Fatal(err)
	}
	script := readRouteFile(t, filepath.Join("..", "shared", "movement.mjs"))
	source := string(bytes.ReplaceAll(script, []byte("export "), nil))
	result, err := vm.RunScript("movement.mjs", source+`
 (function(){
  const nav=new DotaMovement(new Uint8Array(sourceGrid));
  let probes=0,calls=0,seed=683;
  const random=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  function check(px,py){
   DotaMovement.nativeWalkable=null;
   const expected=nav.walkable(px/256,py/256);
   DotaMovement.nativeWalkable=(cells,x,y)=>{calls++;return dotaWalkable(cells,x,y);};
   const actual=nav.walkable(px/256,py/256);
   if(actual!==expected)throw Error([px,py,expected,actual]);
   probes++;
   return actual;
  }
  for(let i=0;i<4096;i++)check((random()>>>10)-2097152,(random()>>>10)-2097152);
  nav.cells.fill(0);
  for(const d of [-1,0,1]){
   for(const edge of [-8168*256,8168*256]){
    check(edge+d,0);
    check(0,edge+d);
   }
  }
  for(const mask of [2,0,4,6,0]){
   nav.cells[256*512+256]=mask;
   for(const d of [-1,0,1]){
    const ok=check(-24*256+d,0);
    if(ok!==(!(mask&2)||d<=0))throw Error([mask,d,ok]);
    check(16*256,(32+24)*256+d);
   }
  }
  if(calls!==probes)throw Error("Native walkable skipped "+calls+"/"+probes);
  for(const args of [[new Uint8Array(1),0,0],[nav.cells,Infinity,0],[nav.cells,0,0.5],[nav.cells,"0",0]]){
   let caught=false;
   try{dotaWalkable(...args);}catch(e){caught=e instanceof TypeError;}
   if(!caught)throw Error("invalid grid or coordinates");
  }
  return probes;
 })()`)
	if err != nil {
		t.Fatal(err)
	}
	report["positions"] = result.ToInteger()
	if result.ToInteger() != 4138 {
		t.Fatal("unexpected probe count", result)
	}
}
