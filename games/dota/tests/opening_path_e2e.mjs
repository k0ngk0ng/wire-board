import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/opening/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const report={passed:false,ruleVersion,cases:[]};
const host=DotaMatch.open(grid,data,"duel",{selection:"ap",playerTeams:[1,0]});
host.advance(300);
for(const [actor,key]of ["sven","sniper"].entries())assert(host.apply({type:"pick",actor,arg:heroes.indexOf(key),sequence:1,frame:301}));
host.advance();
const state=host.checkpoint();
function trial(actor,x,y,blocked=false){
 const match=new DotaMatch(grid,data,"duel");
 match.restore(state);
 const unit=match.hero(actor);
 const start=[unit.x/fixed,unit.y/fixed];
 const target=match.nav.walkable(x,y);
 const cell=match.nav.freeCell((x+8192)>>5,(y+8192)>>5);
 assert.equal(target,!blocked);
 if(!actor&&!blocked)assert(!cell);
 const packet=encodeOperation({actor,type:"move",sequence:2,frame:302,x,y});
 assert(match.apply(decodeOperation(packet)));match.advance();
 assert(unit.route.length>0,"no path to "+x+","+y);
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 for(let i=0;i<140&&unit.order;i++){
  match.advance();peer.advance();
  assert(match.nav.walkable(unit.x/fixed,unit.y/fixed));
  assert.equal(match.checksum(),peer.checksum());
 }
 assert(!unit.order);
 const end=[unit.x/fixed,unit.y/fixed];
 if(!blocked)assert.deepEqual(end,[x,y]);else assert.notDeepEqual(end,[x,y]);
 report.cases.push({actor,start,x,y,target,cell,frames:match.frame-301,end});
}
try{
 for(const x of [5990,5991,5992,5993])trial(0,x,6006,x>5992);
 trial(1,-6240,-6470);
 report.passed=true;
}catch(error){report.error=error.stack;}
await writeFile(new URL("path.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));assert(report.passed);
