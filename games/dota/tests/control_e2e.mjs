import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/control/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Real DotaMatch forced attacks, explicit native buff purge and ordinary execution/death pipeline",cases:[],nativeRuntimeObserved:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {tauntTarget,forceAttack,isSleeping,wakeUp,executeUnit}=await import("../shared/control-effects.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(key="sven"){
  const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf(key)));assert(match.pick(1,heroes.indexOf("sniper")));
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[0,0,0,key==="skeletonKing"?1:0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-700,832),{idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};
 }
 {
  const {match,hero,target}=fixture();target.windup={type:"attack",target:hero.id,at:20};target.order={type:"attack",target:hero.id};target.route=[4,5];target.cursor=1;target.nextAttack=40;const before=JSON.stringify(target);
  assert(forceAttack(match,target,hero));assert.equal(JSON.stringify(target),before);
  target.order={type:"hold"};assert(forceAttack(match,target,hero));assert.equal(target.windup,null);assert.deepEqual(target.order,{type:"attack",target:hero.id});assert.equal(target.nextAttack,40);
  const at=match.frame;for(let n=0;n<200&&hero.hp===hero.maxHp;n++)match.advance();assert(hero.hp<hero.maxHp);assert(match.frame>at);
  report.cases.push("real-forced-chase-attack-and-same-target-windup-route-cooldown-preservation");
 }
 {
  const {match,hero,target}=fixture();target.stunUntil=80;target.stunBuff="BSTN";target.sleepUntil=60;target.skillState={sleeps:[{buff:"Bslp",until:60}],buffs:["Bslp","B0DO"],sentinel:{kept:true}};target.buffs=["Bslp","BSTN"];
  assert(isSleeping(match,target));assert(wakeUp(match,target));assert(!isSleeping(match,target));assert.equal(target.stunUntil,80);assert.equal(target.stunBuff,"BSTN");assert.deepEqual(target.skillState.buffs,["B0DO"]);assert.deepEqual(target.buffs,["BSTN"]);assert(target.skillState.sentinel.kept);
  target.skillState.taunts=[{source:hero.id,ability:"A0I6",until:100}];assert.equal(tauntTarget(match,target,{type:"move"}),hero);assert.equal(tauntTarget(match,target,{type:"learn"}),null);assert.equal(tauntTarget(match,target,{type:"buy"}),null);hero.hp=0;assert.equal(tauntTarget(match,target,{type:"stop"}),null);
  report.cases.push("sleep-only-wakeup-and-active-taunt-source-shopping-learning-exemptions");
 }
 {
  const {match,hero,target}=fixture();target.hp=target.maxHp=20000000000;target.abilities=["Aetl","A0I5","A04R"];target.nativeAbilities={Aetl:1,A0I5:1};target.buffs=["B0DO","B03P"];target.stunUntil=100;target.stunBuff="BSTN";target.skillState={buffs:["B0DO"],slows:[{buff:"B0DO",until:100,moveBasisPoints:1200}],armorBonuses:[{ability:"A0I5",stackGroup:"A0I5",armorHundredths:4000,until:100}],attackBonuses:[{buff:"B0FV",until:100,damageHundredths:100}],speedBonuses:[{buff:"B0FV",until:100,moveBasisPoints:4000}],sentinel:{kept:true}};
  const hp=target.hp;assert(executeUnit(match,hero,target,{purge:true,removeAbilities:["Aetl"],nativeDamageProfile:{damage:1,attackType:"ATTACK_TYPE_MELEE",damageType:"DAMAGE_TYPE_NORMAL"}}));assert(hp-target.hp>0&&hp-target.hp<=100);assert(target.hp>0);assert.deepEqual(target.abilities,["A0I5","A04R"]);assert.deepEqual(target.nativeAbilities,{A0I5:1});assert.deepEqual(target.buffs,[]);assert.equal(target.stunUntil,0);assert.equal(target.skillState.armorBonuses.length,1);assert.equal(target.skillState.slows.length,0);assert.equal(target.skillState.speedBonuses.length,0);assert.equal(target.skillState.attackBonuses.length,0);assert(target.skillState.sentinel.kept);
  assert.equal(hp-target.hp,armorDamage(75,match.stats(target).armor100));
  report.cases.push("explicit-buff-purge-preserves-nonbuff-abilities-and-execution-uses-normal-damage");
 }
 {
  const {match,hero,target}=fixture(),blueprint=match.blueprint(target),original=blueprint.nativeAbilityIds;
  blueprint.nativeAbilityIds=[...(original??[]),"Aetl"];target.hp=target.maxHp=20000000000;assert(hasUnitAbility(match,target,"Aetl"));executeUnit(match,hero,target,{removeAbilities:["Aetl"],nativeDamageProfile:{damage:1}});assert(!hasUnitAbility(match,target,"Aetl"));assert(blueprint.nativeAbilityIds.includes("Aetl"));assert.deepEqual(target.removedNativeAbilities,["Aetl"]);
  const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());assert.equal(match.checksum(),restored.checksum());restored.hero(1).removedNativeAbilities=[];assert.notEqual(match.checksum(),restored.checksum());target.abilities=["Aetl"];assert(hasUnitAbility(match,target,"Aetl"));blueprint.nativeAbilityIds=original;
  report.cases.push("explicit-blueprint-ability-removal-is-checkpointed-without-shared-data-mutation-and-allows-reapplication");
 }
 for(const resurrection of ["ordinary","aegis","skeletonKing"]){
  const {match,hero,target}=fixture(resurrection==="skeletonKing"?"skeletonKing":"sven");
  if(resurrection==="aegis"){const item=Object.values(data.itemCatalog).find(value=>value.active?.type==="aegis");assert(item);hero.inventory[0]=match.itemRules.newEntry(item.id,0);match.syncInventory(hero);}
  const deaths=hero.deaths,kills=target.kills;assert(executeUnit(match,target,hero,{purge:true,removeAbilities:["Aetl"],nativeDamageProfile:{damage:100000000,attackType:"ATTACK_TYPE_MELEE",damageType:"DAMAGE_TYPE_NORMAL"}}));assert.equal(hero.hp,0);
  if(resurrection==="ordinary"){assert.equal(hero.deaths,deaths+1);assert.equal(target.kills,kills+1);}else{assert.equal(hero.deaths,deaths);assert.equal(target.kills,kills);assert(hero.respawn>match.frame);}
  const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());for(let n=0;n<100;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}
 }
 report.cases.push("ordinary-kill-rewards-aegis-and-original-reincarnation-remain-in-death-pipeline-replay");
 report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
