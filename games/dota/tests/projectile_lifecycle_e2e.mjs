import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/projectile-lifecycle/",base);await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],scope:"Actual original-map hero/item incoming damage and explicit dodgeable-flight generations; no native runtime calibration",nativeRuntimeObserved:false};
function fixture(enemy="sniper"){
 const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf(enemy==="sven"?"sniper":"sven")));assert(match.pick(1,heroes.indexOf(enemy)));for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-460,832),{level:16,skills:[1,0,0,1],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};
}
function peer(match){const result=new DotaMatch(grid,data,"duel");result.restore(match.checkpoint());return result;}
function cast(match,actor,slot,target){const before=match.eventId;assert(match.apply({actor,type:"cast",arg:slot,target:target.id,sequence:match.sequences[actor]+1,frame:match.frame+1}));for(let n=0;n<100&&!match.events.some(event=>event.n>before&&event.kind==="cast");n++)match.advance();assert(match.events.some(event=>event.n>before&&event.kind==="cast"));for(const unit of match.players){match.clearOrder(unit);unit.idleAggro=false;}}
try{
 {
  const {match,hero,target}=fixture(),item=Object.values(data.itemCatalog).find(value=>value.passives?.some(passive=>passive.type==="magicResistance")),passive=item.passives.find(value=>value.type==="magicResistance"),kit=heroKit(hero.key),old=kit.modifyIncomingDamage,observed=[];
  hero.inventory[0]=match.itemRules.newEntry(item.id,0);hero.inventory[1]=match.itemRules.newEntry(item.id,0);match.syncInventory(hero);match.updateVitals(hero);
  try{
   kit.modifyIncomingDamage=(current,source,victim,amount,type,options)=>{observed.push({source:source.id,target:victim.id,amount,type,hp:victim.hp,tag:options.tag});return type==="magic"?Math.floor(amount*7400/10000):amount;};
   const hp=hero.hp,expected=Math.floor(Math.floor(7500*passive.damageTakenBasisPoints/10000)*7400/10000);assert.equal(match.damage(target,hero,10000,"magic",{tag:7}),expected);assert.equal(hp-hero.hp,expected);assert.equal(observed[0].amount,Math.floor(7500*passive.damageTakenBasisPoints/10000));assert.equal(observed[0].hp,hp);assert.equal(observed[0].tag,7);
   assert.equal(match.damage(target,hero,10000,"physical"),armorDamage(10000,match.stats(hero).armor100));assert.equal(match.damage(target,hero,1000,"pure"),1000);
  }finally{if(old===undefined)delete kit.modifyIncomingDamage;else kit.modifyIncomingDamage=old;}
  report.cases.push("strongest-native-item-resistance-before-incoming-kit-hook-and-hp","physical-pure-unmodified-and-original-damage-options");
 }
 {
  const {match,hero,target}=fixture();assert(match.command({actor:1,type:"attack",target:hero.id}));for(let n=0;n<30&&!match.effects.some(hit=>hit.kind==="attack");n++)match.advance();assert(match.effects.some(hit=>hit.kind==="attack"&&hit.target===hero.id));const hp=hero.hp;match.clearOrder(target);target.idleAggro=false;match.disjoint(hero);assert.equal(hero.disjointGeneration,1);assert(!match.effects.some(hit=>hit.target===hero.id));const restored=peer(match);for(let n=0;n<20;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}assert.equal(hero.hp,hp);assert(!match.events.some(event=>event.kind==="attackImpact"));const changed=peer(match);changed.hero(0).disjointGeneration++;assert.notEqual(changed.checksum(),match.checksum());report.cases.push("real-ranged-attack-flight-disjoint-without-impact-or-damage","generation-checkpoint-and-checksum");
 }
 for(const enemy of ["sven","skeletonKing","vengefulSpirit"]){
  const {match,hero}=fixture(enemy);
  cast(match,1,0,hero);
  const flight=game=>game.effects.find(hit=>hit.kind==="spell"&&hit.target===hero.id);
  assert(flight(match));
  const hp=hero.hp;
  match.disjoint(hero);
  if(enemy==="sven"){
   assert.equal(flight(match).ability,"A190");
   assert.notEqual(flight(match).targetGeneration,hero.disjointGeneration);
   match.advance();
   assert.equal(flight(match).blocked,true);
  }else assert(!flight(match));
  const restored=peer(match);
  for(let n=0;n<30;n++){
   match.advance();
   restored.advance();
   assert.equal(match.checksum(),restored.checksum());
  }
  assert(!flight(match));
  assert.equal(hero.hp,hp);
  assert(hero.stunUntil<=match.frame);
  assert(!match.events.some(event=>event.kind==="impact"&&event.target===hero.id));
  assert(match.events.some(event=>event.kind==="disjoint"&&event.target===hero.id));
 }
 report.cases.push("explicit-original-sven-and-native-ahtb-flight-profiles-disjoint-before-hit");
 {
  const {match,hero,target}=fixture("bountyHunter");cast(match,1,0,hero);assert(target.skillState.bountyHunter.shots.length);const hp=hero.hp;match.disjoint(hero);assert.equal(target.skillState.bountyHunter.shots.length,0);match.advance(20);assert.equal(hero.hp,hp);assert(hero.stunUntil<=match.frame);report.cases.push("native-bounty-ahtb-proxy-flight-uses-the-same-disjoint-generation");
 }
 {
  const {match,hero}=fixture("lich");cast(match,1,3,hero);const hp=hero.hp;assert(match.hero(1).skillState.lich.chains.length);match.disjoint(hero);match.advance(25);assert(hero.hp<hp);report.cases.push("source-script-chain-frost-is-not-discarded-as-native-flight");
 }
 report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
