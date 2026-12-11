import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/dazzle/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual original Dazzle commands, allied non-Dazzle Grave life flow, fixed-group Weave and deterministic replay",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("dazzle"),"Register authenticated Dazzle before actual-match cases");const {dazzleKit:kit}=await import("../shared/hero-kits/dazzle.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/dazzle/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1],second="axe"){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"dazzle"],[1,second]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"},gold:0});Object.assign(target,worldPoint(origin[0]+200,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"},gold:0});match.updateVitals(hero);match.updateVitals(target);hero.hp=hero.maxHp=2000000;target.hp=target.maxHp=2000000;hero.mana=1000000;hero.maxMana=1000000;match.vision.update(match,true);return {match,hero,target,origin};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target=0,point=null){const previous=match.eventId;send(match,point?"groundCast":"cast",point?{arg:slot,x:point[0],y:point[1]}:{arg:slot,target:target?.id??target});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Dazzle spell must reach effect");}
 function replay(match,count,events=[]){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());let previous=match.eventId;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());events.push(...match.events.filter(value=>value.n>previous));previous=match.eventId;}return peer;}
 function level(target,id){return target.skillState?.nativeAbilityLevels?.[id]??0;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,at=cast(match,hero,0,target),events=[...match.events];assert.equal(mana-hero.mana,[100,115,130,145][rank-1]*100);assert.equal(hero.cooldowns[0],at+ticks([15000,13000,11000,9000][rank-1]));const armor=match.stats(target).armor100;replay(match,170,events);const damage=events.filter(value=>value.kind==="poisonTouchDamage"),raw=[1400,2000,2600,3200][rank-1];assert.equal(damage.length,6);assert.deepEqual(damage.map(value=>value.execution),[3,4,5,6,7,8]);assert(damage.every(value=>value.damageSource!==hero.id&&value.amount===armorDamage(raw,armor)));assert.equal(hero.skillState.dazzle.poisons.length,0);assert(!hasUnitAbility(match,target,"A0OW"));report.ranks.push({poisonTouchRank:rank,castFrame:at,damageExecutions:damage.length,cooldownMs:[15000,13000,11000,9000][rank-1]});
 }
 report.cases.push("four-rank-real-poison1300homing-staged-slows-six-physical-proxy-damage-events-object-cooldown-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);target.team=0;target.hp=1000;const mana=hero.mana,at=cast(match,hero,1,target);assert.equal(mana-hero.mana,[140,130,120,110][rank-1]*100);assert.equal(hero.cooldowns[1],at+ticks([60000,45000,30000,15000][rank-1]));assert.equal(match.damage(hero,target,2000,"pure"),2000);replay(match,1);assert(target.hp>=100&&target.hp<1000);assert.equal(target.deathNotified,false);assert.equal(target.skillState.nativeReals[243],0);replay(match,99);assert.equal(target.skillState.nativeIntegers[2485],2);assert(!hasUnitAbility(match,target,"A21I"));report.ranks.push({shallowGraveRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-grave-on-allied-axe-full-event-damage-deferred-minimum-life-original-cost-cooldown-and-expiry");
 {
  const {match,hero,target}=fixture([0,1,0,0]);target.team=0;target.hp=1000;cast(match,hero,1,target);for(const amount of [200,1000,800])assert.equal(match.damage(hero,target,amount,"pure"),amount);hero.hp=0;target.skillState.buffs=[];replay(match,1);assert(target.hp>=100&&target.hp<1000);assert.equal(target.skillState.nativeReals[243],0);const observed=target.hp;assert.equal(match.damage(target,target,5000,"pure"),5000);replay(match,1);assert(target.hp>=100&&target.hp<=observed+100);report.cases.push("actual-grave-shared-same-frame-full-damage-pending-state-checkpoint-caster-death-and-no-buff-guard");
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);target.team=0;cast(match,hero,1,target);target.hp=1000;target.maxHp=5000;const before=match.eventId;assert.equal(match.damage(hero,target,5000,"pure"),5000);assert.equal(target.hp,0);assert.equal(target.deathNotified,true);replay(match,1);assert.equal(target.hp,0);assert.equal(target.skillState.nativeReals[243],0);assert.equal(match.events.filter(value=>value.n>before&&value.kind==="death"&&value.target===target.id).length,1);report.cases.push("actual-grave-declared-maximum-life-padding-profile-does-not-promise-huge-damage-survival-or-deferred-revival");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);target.team=0;hero.hp-=20000;target.hp-=20000;const before=hero.hp,mana=hero.mana,at=cast(match,hero,2,target),recipients=match.events.filter(value=>value.kind==="shadowWaveRecipient");assert.equal(mana-hero.mana,[80,90,100,110][rank-1]*100);assert.equal(hero.cooldowns[2],at+ticks([12000,10000,8000,6000][rank-1]));assert.deepEqual(recipients.map(value=>value.target),[hero.id,target.id]);assert(hero.hp>=before+[8000,10000,12000,14000][rank-1]);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="SPLK"));replay(match,45);report.ranks.push({shadowWaveRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-wave-always-caster-first-explicit-ally-healing-original-splk-visuals-cost-cooldown-and-replay");
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target,origin}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A10Q.scepter.itemIds[0],0);match.syncInventory(hero);}const mana=hero.mana,baseArmor=match.stats(target).armor100,at=cast(match,hero,3,0,[...origin]);assert.equal(mana-hero.mana,10000);assert.equal(hero.cooldowns[3],at+800);assert.equal(level(target,"A0NU"),1);assert.equal(match.stats(target).armor100,baseArmor-100);assert.equal(kit.visuals(match,hero).filter(value=>value.target===target.id&&value.model?.endsWith("avengermissile.mdx")).length,4);replay(match,460);const rate=(scepter?[125,150,175]:[75,100,125])[rank-1];assert.equal(level(target,"A0NU"),Math.min(40,Math.floor(rate*24/100)));replay(match,20);assert.equal(level(target,"A0NU"),0);assert.equal(match.stats(target).armor100,baseArmor);report.ranks.push({weaveRank:rank,scepter,castFrame:at});
 }
 report.cases.push("six-real-weave-normal-scepter-original-immediate-armor-integer-rate40cap-fixed-group-four-attachments-and24second-cleanup");
 {
  const {match,hero,target,origin}=fixture([0,0,0,1]);cast(match,hero,3,0,[...origin]);match.damage(hero,target,target.hp,"pure");replay(match,480);assert(level(target,"A0NU")>0);Object.assign(target,{hp:10000,deathNotified:false,respawn:0,idleAggro:false,order:{type:"hold"}});replay(match,101);assert(level(target,"A0NU")>0);replay(match,1);assert.equal(level(target,"A0NU"),0);report.cases.push("actual-weave-dead-hero-delayed5100ms-ability-removal-survives-checkpoint-and-revival");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,1,0],2],[[0,0,0,1],3]]){const {match,hero,target}=fixture(skills);if(slot===1||slot===2){target.team=0;target.hp=1000;}const op=computerOrder(match,0);assert.equal(op.arg,slot);assert(op.type==="cast"||op.type==="groundCast");assert(match.apply({...op,sequence:match.sequences[0]+1,frame:match.frame+1}));const before=match.checksum();kit.visuals(match,hero);kit.audioLoops?.(match,hero);assert.equal(match.checksum(),before);}
 report.cases.push("four-real-active-ai-slots-use-human-admission-ally-protection-healing-pure-presentation-and-compact-operations");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
