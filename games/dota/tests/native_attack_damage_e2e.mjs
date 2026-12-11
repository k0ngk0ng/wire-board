import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {weaponSplash}from "../shared/summoned-units.mjs";
import {nativeAttackData,installNativeAttackFixture}from "./native_attack_fixture.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/combat-framework/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual DotaMatch basic attack zero-floor profile, native attack-type aliases and original splash target-word aliases; native minimum-damage semantics remain unobserved",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("native-attack-damage.json",out),JSON.stringify(report));
const restoreHooks=installNativeAttackFixture();
try{
 const original=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(){const data=nativeAttackData(original),match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"sniper"],[1,"sven"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},skillState:{nativeAttackFixture:{melee:true}}});Object.assign(target,worldPoint(-860,832),{skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},hp:1000000,maxHp:1000000});match.vision.update(match,true);return {match,hero,target};}
 for(const raw of [-101,-100,-1,0,1,99,100,101]){
  const {match,hero,target}=fixture(),hp=target.hp;hero.skillState.nativeAttackFixture.rawDamageHundredths=raw;const armor=match.stats(target).armor100,hit=match.launchAttack(hero,target),amount=Math.max(0,raw);assert.equal(hit.amount,amount);assert.equal(hp-target.hp,armorDamage(amount,armor));const peer=new DotaMatch(grid,match.data,"duel");peer.restore(match.checkpoint());assert.equal(match.checksum(),peer.checksum());assert.throws(()=>match.damage(hero,target,-1,"physical"),/damage|nonnegative|negative|integer/i);
 }
 report.cases.push("basic-attack-only-negative101-negative100-negative1-zero-positive1-99-100-101-hundredths-zero-floor-with-general-damage-rejection-retained");
 {
  const {match,hero}=fixture(),fort=match.structures.find(unit=>unit.team===1&&match.blueprint(unit).armorType==="fort");assert(fort);fort.invulnerable=false;fort.hp=fort.maxHp=1000000;Object.assign(match.buildings[fort.defIndex],{armorHundredths:0,armor:0});assert.equal(match.stats(fort).armor100,0);
  for(const [attackType,factor]of [["ATTACK_TYPE_HERO",50],["ATTACK_TYPE_MELEE",70],["ATTACK_TYPE_PIERCE",35],["ATTACK_TYPE_SIEGE",150],["ATTACK_TYPE_MAGIC",35],["ATTACK_TYPE_CHAOS",40]])for(const raw of [1,99,100,101]){const hp=fort.hp,settled=match.damage(hero,fort,raw,"physical",{attackType});assert.equal(settled,Math.round(raw*factor/100),attackType+":"+raw);assert.equal(hp-fort.hp,settled);}
  const hp=fort.hp;assert.equal(match.damage(hero,fort,100,"physical",{attackType:"ATTACK_TYPE_NORMAL"}),100);assert.equal(hp-fort.hp,100);report.cases.push("native-hero-melee-pierce-siege-magic-chaos-fortified-factors-exact-and-adjacent-hundredths-preserve-separate-unobserved-normal-spells-profile");
 }
 for(const [alias,team]of [["enemy",1],["enemies",1],["ally",0],["allies",0],["friend",0],["friends",0],["friendly",0]]){
  const {match,hero,target}=fixture(),definition=match.data.heroes.sniper;hero.skillState.nativeAttackFixture.melee=false;definition.weaponType="msplash";definition.splash={targetTypes:[alias,"ground"],radii:[100,200,300],factorsBasisPoints:[10000,5000,2500]};
  const victim=match.spawnSummoned(team===0?hero:target,match.data.creeps.scourge.melee,[-810,832],{controllable:false});victim.idleAggro=false;const opposite=match.spawnSummoned(team===0?target:hero,match.data.creeps.scourge.melee,[-810,850],{controllable:false});opposite.idleAggro=false;const hp=victim.hp,other=opposite.hp;weaponSplash(match,hero,target,{kind:"attack",amount:1000,miss:false});assert(victim.hp<hp,alias);assert.equal(opposite.hp,other,alias);assert.equal(definition.splash.targetTypes[0],alias);report.cases.push("splash-original-target-alias-"+alias+"-preserves-source-and-faction");
 }
 report.passed=true;
}finally{restoreHooks();await writeFile(new URL("native-attack-damage.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
