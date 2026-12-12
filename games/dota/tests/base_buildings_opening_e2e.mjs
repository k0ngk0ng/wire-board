import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/base-buildings/",base);
const candidate=process.argv.includes("--candidate");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,nativeRuntimeObserved:false,candidate,scope:"Accelerated Sven and Sniper computer opening with unchanged terrain and ordinary input decisions, comparing active units and structures before base unlocks",operations:0,frames:0,maxOperationBytes:0,samples:[]};
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate){
  const fragment=await readFile(new URL("data.json",out));
  data.structures=[...data.structures.filter(row=>row.role!=="baseBuilding"),...JSON.parse(fragment)];
  data.rules.buildingProtection=JSON.parse(await readFile(new URL("protection.json",out)));
  report.fixtureSha256=sha(fragment);
 }
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid)});
 const structures=data.structures.filter(row=>row.role!=="baseBuilding"),ids=new Set(structures.map(row=>row.id));
 const protection=data.rules.buildingProtection;
 const previous={...data,structures,rules:{...data.rules,buildingProtection:{...protection,initiallyInvulnerable:protection.initiallyInvulnerable.filter(id=>ids.has(id)),onTowerDeath:Object.fromEntries(Object.entries(protection.onTowerDeath).map(([id,targets])=>[id,targets.filter(target=>ids.has(target))]))}}};
 const before=new DotaMatch(grid,previous,"duel"),after=new DotaMatch(grid,data,"duel");
 assert.equal(before.structures.length,38);
 assert.equal(after.structures.length,68);
 function issue(order){
  if(!order)return;
  const bytes=encodeOperation({...order,frame:after.frame+1,sequence:after.sequences[order.actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  for(const match of [before,after])assert(match.apply(decodeOperation(bytes)));
  report.operations++;
 }
 const projection=match=>[...match.units.values()].filter(unit=>unit.role!=="baseBuilding").map(unit=>[
  unit.kind==="structure"?unit.key:unit.id,unit.kind,unit.team,unit.key,unit.hp,unit.mana,unit.x,unit.y,unit.target,unit.nextAttack,unit.action,unit.actionAt,
  unit.order?.type,unit.order?.target,unit.order?.x,unit.order?.y,unit.cursor,unit.level,unit.xp,unit.gold,unit.kills,unit.deaths,unit.invulnerable
 ]);
 const digest=createHash("sha256");
 function step(){
  before.advance();
  after.advance();
  assert.equal(before.seed,after.seed);
  const baseline=JSON.stringify(projection(before)),observed=JSON.stringify(projection(after));
  if(baseline!==observed){
   const first=JSON.parse(baseline),second=JSON.parse(observed);
   const index=first.findIndex((value,i)=>JSON.stringify(value)!==JSON.stringify(second[i]));
   report.firstDifference={frame:after.frame,before:first[index],after:second[index]};
   assert.fail("Original combat state diverged before a base was opened");
  }
  digest.update(observed);
  report.frames++;
  if(after.phase==="playing"&&(after.frame-after.started)%600===0){
   assert.deepEqual(before.nav.cells,after.nav.cells);
   const extraVision=after.vision.visible.map((values,team)=>values.reduce((sum,flag,index)=>sum+Number(flag===1&&!before.vision.visible[team][index]),0));
   report.samples.push({frame:after.frame,wave:after.wave,extraVision,heroes:after.players.map(hero=>({key:hero.key,level:hero.level,x:hero.x,y:hero.y,hp:hero.hp,gold:hero.gold}))});
  }
 }
 for(const [actor,key]of ["sven","sniper"].entries()){
  issue({actor,type:"pick",arg:heroes.indexOf(key)});
  step();
 }
 while(after.frame-after.started<3600){
  if(after.frame%10===0)for(const actor of [0,1]){
   const order=computerOrder(after,actor);
   assert.deepEqual(order,computerOrder(before,actor));
   issue(order);
  }
  step();
 }
 assert(after.structures.filter(unit=>unit.role==="baseBuilding").every(unit=>unit.invulnerable&&unit.hp===unit.maxHp));
 assert(report.samples.length===7&&report.operations>2&&after.wave===7);
 assert.equal(sha(grid),report.pathingSha256);
 Object.assign(report,{passed:true,projectionSha256:digest.digest("hex"),durationSeconds:(after.frame-after.started)/20,finalWave:after.wave});
}finally{
 await writeFile(new URL(candidate?"opening-candidate.json":"opening.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,frames:report.frames,operations:report.operations,maxOperationBytes:report.maxOperationBytes,finalWave:report.finalWave,additionalSight:report.samples.map(sample=>sample.extraVision)}));
