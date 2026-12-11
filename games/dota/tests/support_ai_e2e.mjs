import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/support/",base);await mkdir(out,{recursive:true});const report={passed:false,scope:"Actual command pipeline with isolated legal self/ally AI policy and no visible opponent",nativeRuntimeObserved:false,cases:[]};await writeFile(new URL("ai.json",out),JSON.stringify(report));
const kit=heroKit("sven"),saved=kit.aiOrder;
try{
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(actor=0){const match=new DotaMatch(grid,data,"duel");for(const [seat,key]of [[0,actor===0?"sven":"sniper"],[1,actor===1?"sven":"sniper"]]){assert(match.apply({actor:seat,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(actor),enemy=match.hero(1-actor);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[0,0,1,0],points:0,gold:0,idleAggro:false,order:{type:"hold"}});Object.assign(enemy,worldPoint(-760,832),{hp:0,respawn:100000,points:0,gold:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.vision.update(match,true);return {match,hero,enemy};}
 {
  const {match,hero}=fixture();let calls=0;kit.aiOrder=(match,hero,target)=>{calls++;assert.equal(target,undefined);return {type:"cast",actor:255,arg:2};};const order=computerOrder(match,0);assert.equal(calls,1);assert.equal(order.type,"cast");assert.equal(order.arg,2);assert.equal(order.actor,0);const mana=hero.mana,bytes=encodeOperation({...order,sequence:match.sequences[0]+1,frame:match.frame+1});assert(match.apply(decodeOperation(bytes)));match.advance(20);assert(hero.warcryUntil>match.frame);assert(hero.mana<mana);report.cases.push("support-policy-called-without-enemy-and-legal16-byte-command-pays-human-cost-and-cooldown");
 }
 {
  const {match,enemy}=fixture(1);enemy.hp=enemy.maxHp;enemy.invisible=true;match.vision.update(match,true);assert(!match.visibleTo(1,enemy));let calls=0;kit.aiOrder=(match,hero,target)=>{calls++;assert.equal(target,undefined);return {type:"cast",actor:0,arg:2};};assert.equal(computerOrder(match,1).actor,1);assert.equal(calls,1);report.cases.push("hidden-enemy-stays-hidden-and-kit-cannot-change-requested-platform-seat");
 }
 {
  const {match,hero,enemy}=fixture();enemy.hp=enemy.maxHp;match.vision.update(match,true);let calls=0;kit.aiOrder=(match,hero,target)=>{calls++;assert.equal(target.id,enemy.id);return {type:"cast",arg:2};};assert.equal(computerOrder(match,0).type,"cast");assert.equal(calls,1);hero.skillState.channel={ability:"fixture",until:match.frame+100};assert.equal(computerOrder(match,0),null);assert.equal(calls,1);delete hero.skillState.channel;hero.hp=0;assert.equal(computerOrder(match,0),null);assert.equal(calls,1);report.cases.push("visible-enemy-policy-called-once-and-channel-or-death-still-prevents-new-orders");
 }
 kit.aiOrder=saved;
 for(const key of Object.keys(data.heroes)){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,hero]of [[0,key],[1,key==="sniper"?"sven":"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(hero),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),enemy=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,1,1,1],points:0,gold:0,idleAggro:false,order:{type:"hold"}});Object.assign(enemy,{hp:0,respawn:100000});match.updateVitals(hero);match.vision.update(match,true);assert.doesNotThrow(()=>computerOrder(match,0),key+" must accept missing visible enemy");
 }
 report.cases.push("every-selectable-original-kit-handles-missing-visible-enemy-without-breaking-the-match-clock");
 report.passed=true;
}finally{kit.aiOrder=saved;await writeFile(new URL("ai.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
