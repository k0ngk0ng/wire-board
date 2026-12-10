import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/native-events/",base);await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],scope:"Actual DotaMatch native event stages, watched reentrant damage, real hero/items and unit-scoped direct sight",nativeRuntimeObserved:false};
function fixture(enemy="sniper"){
 const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,0));assert(match.pick(1,heroes.indexOf(enemy)));for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-760,832),{level:16,skills:[0,0,0,enemy==="skeletonKing"?1:0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};
}
function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
try{
 {
  const {match,hero}=fixture();const cached=match.vision.snapshot();assert.equal(cached.updated,match.vision.updated);match.reveal(hero,worldPoint(6000,6000),500,3000,{fly:true});assert.equal(match.vision.updated,-1);assert.equal(match.vision.snapshot().updated,-1);const copy=restore(match);match.advance();copy.advance();assert.equal(match.checksum(),copy.checksum());report.cases.push("invalidated-vision-snapshot-cannot-reuse-an-old-revision");
 }
 {
  const {match,hero,target}=fixture(),neighbor=structuredClone(target);Object.assign(target,worldPoint(6000,6000),{invisible:true});Object.assign(neighbor,worldPoint(6128,6000),{id:match.nextId++,invisible:true});match.units.set(neighbor.id,neighbor);
  target.skillState.directSightReveals=[{source:hero.id,ability:"native-unit",team:0,from:1,until:5}];target.skillState.trueSightReveals=[{source:hero.id,ability:"native-unit",team:0,from:1,until:5}];match.vision.update(match,true);assert(!match.visibleTo(0,target));assert(!match.detectedTo(0,target));
  match.advance();match.vision.update(match,true);assert(match.visibleTo(0,target));assert(!match.visibleTo(0,neighbor));assert.equal(match.vision.stateAt(0,target.x,target.y),2);assert.notEqual(match.vision.stateAt(0,neighbor.x,neighbor.y),2);
  const previous={x:target.x,y:target.y};target.x+=512*256;match.vision.update(match,true);assert(match.visibleTo(0,target));assert.equal(match.vision.stateAt(0,previous.x,previous.y),1);const peer=restore(match);for(let n=0;n<4;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}match.vision.update(match,true);assert(!match.visibleTo(0,target));assert(!match.detectedTo(0,target));assert.equal(match.vision.stateAt(0,target.x,target.y),1);
  target.invisible=true;target.skillState.directSightReveals=[{team:0,until:match.frame+5}];target.skillState.trueSightReveals=[];match.vision.update(match,true);assert(!match.visibleTo(0,target));
  report.cases.push("native-unit-only-direct-sight-follows-target-without-neighbor-radius","direct-sight-detection-start-expiry-explored-fog-and-checkpoint");
 }
 {
  const kit=heroKit("sven"),oldStart=kit.onSpellStart,oldCancel=kit.onCastStart,starts=[];
  try{
   kit.onSpellStart=(match,source,event)=>starts.push({event:structuredClone(event),mana:source.mana,cooldowns:[...source.cooldowns],inventory:structuredClone(source.inventory)});
   const {match,hero,target}=fixture(),mana=hero.mana;assert(match.apply({actor:0,type:"cast",arg:0,target:target.id,sequence:1,frame:1}));match.advance(20);assert.equal(starts.length,1);assert.equal(starts[0].event.kind,"hero");assert.equal(starts[0].event.ability,"A190");assert.equal(starts[0].mana,mana);assert.equal(starts[0].cooldowns[0],0);assert(hero.mana<mana);
   const canceled=fixture();starts.length=0;kit.onCastStart=()=>false;assert(canceled.match.apply({actor:0,type:"cast",arg:0,target:canceled.target.id,sequence:1,frame:1}));canceled.match.advance(20);assert.equal(starts.length,1);assert.equal(canceled.hero.cooldowns[0],0);assert(!canceled.match.events.some(event=>event.kind==="cast"));
   const item=Object.values(data.itemCatalog).find(value=>value.usable&&value.perishable&&value.active?.type==="restore"&&value.active.target==="self");assert(item);const used=fixture();used.hero.inventory[0]=used.match.itemRules.newEntry(item.id,0);used.match.syncInventory(used.hero);starts.length=0;assert(used.match.command({actor:0,type:"use",arg:0}));assert.equal(starts.length,1);assert.equal(starts[0].event.kind,"item");assert.equal(starts[0].event.itemId,item.id);assert(starts[0].inventory[0]);assert(!used.hero.inventory[0]||used.hero.inventory[0].charges<starts[0].inventory[0].charges);assert(!used.match.command({actor:0,type:"use",arg:0}));assert.equal(starts.length,1);
   report.cases.push("hero-spell-start-once-before-resource-cost-including-native-start-cancel","accepted-item-start-before-charges-and-illegal-item-has-no-start");
  }finally{if(oldStart===undefined)delete kit.onSpellStart;else kit.onSpellStart=oldStart;if(oldCancel===undefined)delete kit.onCastStart;else kit.onCastStart=oldCancel;}
 }
 {
  const kit=heroKit("sven"),old=kit.onUnitDeath,seen=[];
  try{
   kit.onUnitDeath=(match,killer,unit,context)=>seen.push({killer:killer?.id??0,target:unit.id,hp:unit.hp,deaths:unit.deaths,credit:context.creditHero});
   for(const mode of ["ordinary","aegis","skeletonKing"]){const {match,hero,target}=fixture(mode==="skeletonKing"?mode:"sniper");if(mode==="aegis"){target.inventory[0]=match.itemRules.newEntry(data.roshan.aegis.itemId,0);match.syncInventory(target);}seen.length=0;match.damage(hero,target,target.hp*2,"pure");assert.equal(seen.length,1,mode);assert.equal(seen[0].hp,0);assert.equal(seen[0].deaths,0);assert.equal(seen[0].credit,hero.id);assert.equal(target.deaths,mode==="ordinary"?1:0);assert.equal(target.deathNotified,true);const peer=restore(match);for(let n=0;n<110;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}if(mode!=="ordinary"){assert(target.hp>0);assert.equal(target.deathNotified,false);}}
   report.cases.push("single-native-death-before-reward-and-aegis-reincarnation-admission","per-life-death-guard-recovery-and-resurrection-reset");
  }finally{if(old===undefined)delete kit.onUnitDeath;else kit.onUnitDeath=old;}
 }
 {
  const kit=heroKit("sven"),oldDamage=kit.onDamage,oldDeath=kit.onUnitDeath,seen=[];
  try{
   kit.onDamage=(match,source,target,amount,type)=>{if(type==="magic")match.damage(source,target,10000,"pure");};kit.onUnitDeath=(match,killer,victim)=>seen.push(victim.id);
   const {match,hero,target}=fixture();target.hp=1000;const hp=hero.hp;match.damage(hero,target,100,"magic");assert.equal(target.deaths,1);assert.equal(hero.kills,1);assert.equal(match.events.filter(event=>event.kind==="death"&&event.target===target.id).length,1);assert.deepEqual(seen,[target.id]);assert.equal(hero.hp,hp);assert.equal(target.deathNotified,true);const peer=restore(match);assert.equal(peer.checksum(),match.checksum());peer.hero(1).deathNotified=false;assert.notEqual(peer.checksum(),match.checksum());report.cases.push("reentrant-watched-lethal-damage-notifies-and-rewards-exactly-once");
  }finally{if(oldDamage===undefined)delete kit.onDamage;else kit.onDamage=oldDamage;if(oldDeath===undefined)delete kit.onUnitDeath;else kit.onUnitDeath=oldDeath;}
 }
 report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
