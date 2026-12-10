import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),output=new URL("validation/hero-kits/",base);
await mkdir(output,{recursive:true});
const report={passed:false,cases:[],scope:"Common visibility/detection contracts on original map units; no native update-latency/collision-padding observation"};
try{
 const match=new DotaMatch(grid,data,"duel");for(const actor of [0,1]){assert(match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1}));match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const source=match.hero(0),target=match.hero(1);
 Object.assign(source,worldPoint(-960,832),{idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{idleAggro:false,order:{type:"hold"}});match.vision.update(match,true);
 assert(match.visibleTo(0,target));assert.equal(match.isInvisible(target),false);
 target.invisible=true;assert(match.isInvisible(target));assert.equal(match.detectedTo(0,target),false);assert.equal(match.visibleTo(0,target),false);assert(match.visibleTo(1,target));
 source.trueSightRadius=750;assert(match.detectedTo(0,target));assert(match.visibleTo(0,target));
 const x=source.x,y=source.y;target.x=x+750*256;target.y=y;assert(match.detectedTo(0,target));target.x++;assert.equal(match.detectedTo(0,target),false);target.x-=2;assert(match.detectedTo(0,target));
 source.trueSightRadius=0;Object.assign(target,worldPoint(-860,832));
 const at=match.frame;
 match.reveals.push({source:source.id,team:0,...worldPoint(-960,832),radius:750,trueSightRadius:750,from:at+1,until:at+5,fly:true});
 assert.equal(match.detectedTo(0,target),false);match.advance();match.vision.update(match,true);assert(match.detectedTo(0,target));assert(match.visibleTo(0,target));
 const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());assert.equal(match.checksum(),restored.checksum());
 for(const field of ["invisible","trueSightRadius","reveals"]){
  const changed=new DotaMatch(grid,data,"duel");changed.restore(match.checkpoint());
  if(field==="invisible")changed.hero(1).invisible=false;
  else if(field==="reveals")changed.reveals[0].until++;
  else changed.hero(0).trueSightRadius++;
  assert.notEqual(match.checksum(),changed.checksum(),field);
 }
 source.hp=0;restored.hero(0).hp=0;
 for(let n=0;n<3;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());assert(match.detectedTo(0,target));}
 match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());assert.equal(match.detectedTo(0,target),false);assert.equal(match.visibleTo(0,target),false);
 target.invisible=false;Object.assign(target,worldPoint(6000,6000));match.vision.update(match,true);
 assert.equal(match.visibleTo(0,target),false);assert.equal(match.isInvisible(target),false);
  target.invisible=true;match.reveals.push({team:0,x:target.x,y:target.y,radius:0,trueSightRadius:750,until:match.frame+5,fly:true});match.vision.update(match,true);
  assert(match.detectedTo(0,target));assert.equal(match.visibleTo(0,target),false);
  match.reveals=[];match.reveals.push({team:0,x:target.x,y:target.y,radius:750,until:match.frame+5,fly:true});match.vision.update(match,true);
  assert.equal(match.detectedTo(0,target),false);assert.equal(match.visibleTo(0,target),false);target.invisible=false;assert(match.visibleTo(0,target));
 report.passed=true;report.cases=["fog-is-independent-of-invisibility","ordinary-sight-does-not-detect-invisible-enemy","own-invisible-unit-remains-visible","exact-750-radius-fixed-point-neighbors","declared-admission-and-expiration","caster-death-independent-reveal","checkpoint-and-checksum-coverage"];report.checksum=match.checksum();
}finally{await writeFile(new URL("detection.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
