import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {DotaMatch} from "../shared/match.mjs";
import {heroes,worldPoint} from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";
import {evasionBasisPoints,rollEvasion} from "../shared/evasion.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/arc-warden/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Timed ACes on actual heroes and buildings with ordinary encoded melee attacks",maxOperationBytes:0,frames:0,cases:[]};
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function send(match,actor,type,fields){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);assert(match.apply(decodeOperation(bytes)));match.advance();
 }
 function fixture(key){
  const match=new DotaMatch(grid,data,"duel");
  send(match,0,"pick",{arg:heroes.indexOf("antiMage")});send(match,1,"pick",{arg:heroes.indexOf(key==="tower"?"sven":key)});
  const source=match.hero(0),target=key==="tower"?match.structures.find(u=>u.team===1&&u.role==="tower"):match.hero(1);
  for(const unit of match.units.values())if(unit!==source&&unit!==target)unit.hp=0;
  match.clearOrder(source);match.clearOrder(target);
  Object.assign(source,worldPoint(-960,832),{idleAggro:false,nextAttack:0});
  Object.assign(target,worldPoint(-860,832),{idleAggro:false,nextAttack:999999,invulnerable:false});
  match.unitBodies.invalidate();match.vision.update(match,true);
  target.skillState??={};
  return {match,source,target};
 }
 function replay(match,frames){
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<frames;n++){match.advance();peer.advance();assert.equal(peer.checksum(),match.checksum());report.frames++;}
 }
 for(const key of ["sven","phantomAssassin","windrunner","tower"]){
  const {match,source,target}=fixture(key);
  const hp=target.hp;
  target.nativeAbilities=["ACes"];
  target.skillState.evasionBonuses=[{source:target.id,ability:"ACes",evasionBasisPoints:10000,until:match.frame+20}];
  assert.equal(evasionBasisPoints(match,target,source,{}),10000);
  const before=match.checksum();assert.equal(evasionBasisPoints(match,target,source,{neverMiss:true}),0);assert.equal(match.checksum(),before);
  send(match,0,"attack",{target:target.id});assert(source.windup);
  replay(match,source.windup.at-match.frame);assert.equal(target.hp,hp);
  assert(match.events.some(e=>e.kind==="miss"&&e.reason==="evasion"&&e.target===target.id));
  send(match,0,"stop",{});source.nextAttack=999999;source.idleAggro=false;
  replay(match,target.skillState.evasionBonuses[0].until-match.frame);assert.equal(evasionBasisPoints(match,target,source,{}),0);
  source.nextAttack=0;send(match,0,"attack",{target:target.id});replay(match,source.windup.at-match.frame);assert(target.hp<hp);
  report.cases.push(key+" real attack miss with ACes and hit at expiry");
 }
 {
  const {match,source,target}=fixture("sniper");
  const make=amount=>({source:target.id,ability:"ACes",evasionBasisPoints:amount,until:match.frame+20});
  target.skillState.evasionBonuses=[make(2500),make(3000)];
  assert.equal(evasionBasisPoints(match,target,source,{}),0);
  target.nativeAbilities=["ACes"];
  assert.equal(evasionBasisPoints(match,target,source,{}),3000);
  target.removedNativeAbilities=["ACes"];assert.equal(evasionBasisPoints(match,target,source,{}),0);
  target.removedNativeAbilities=[];
  target.skillState.evasionBonuses=[make(0)];const before=match.seed;assert.equal(rollEvasion(match,target,0),false);assert.equal(match.seed,before);
  for(const invalid of [{...make(2000),until:1.5},make(-1),make(10001),make(0.5),{...make(1000),ability:""}]){
   target.skillState.evasionBonuses=[invalid];assert.throws(()=>evasionBasisPoints(match,target,source,{}));
  }
  report.cases.push("temporary evasion requires the live ability, numeric bounds, strongest active source and pure zero");
 }
 report.passed=true;
}finally{
 await writeFile(new URL("evasion.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
