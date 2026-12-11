import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/life-phase/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual normalized DotaMatch damage/life extension stages with explicit synthetic protection callbacks, not native Grave acceptance",nativeRuntimeObserved:false,cases:[]};await writeFile(new URL("match.json",out),JSON.stringify(report));
const ownerKit=heroKit("sven"),victimKit=heroKit("sniper"),saved={pre:ownerKit.onBeforeLifeDamage,post:ownerKit.onDamage,modify:victimKit.modifyIncomingDamage};
try{
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"sven"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const owner=match.hero(0),victim=match.hero(1),source=match.spawnSummoned(victim,data.creeps.scourge.melee,[-560,832],{controllable:false});source.idleAggro=false;Object.assign(owner,worldPoint(-960,832),{idleAggro:false,order:{type:"hold"}});Object.assign(victim,worldPoint(-760,832),{team:0,hp:10000,maxHp:10000,idleAggro:false,order:{type:"hold"}});return {match,owner,victim,source};}
 {
  const {match,victim,source}=fixture(),events=[];victimKit.modifyIncomingDamage=(match,source,target,amount)=>Math.floor(amount/2);let context;
  ownerKit.onBeforeLifeDamage=(match,attacker,target,amount,type,record)=>{events.push({stage:"pre",amount,hp:target.hp,type});context=record;assert(Object.isFrozen(record));assert.equal(record.hpBefore,10000);assert.equal(record.maxHp,10000);assert.equal(record.frame,match.frame);return 0;};
  ownerKit.onDamage=(match,attacker,target,amount,type,record)=>{events.push({stage:"post",amount,hp:target.hp,type});assert.notEqual(record,context);assert(Object.isFrozen(record));assert.deepEqual(record,{...context,settlementHpBefore:10000});};const amount=match.damage(source,victim,1000,"magic");assert.equal(amount,375);assert.deepEqual(events,[{stage:"pre",amount:375,hp:10000,type:"magic"},{stage:"post",amount:375,hp:9625,type:"magic"}]);report.cases.push("all-owner-pre-life-keeps-original-hp-and-post-life-adds-final-settlement-in-a-separate-frozen-value-context");
 }
 victimKit.modifyIncomingDamage=saved.modify;
 {
  const {match,owner,victim,source}=fixture();owner.hp=0;owner.respawn=100000;victim.hp=1000;let seen=0;
  ownerKit.onBeforeLifeDamage=(match,attacker,target,amount)=>{if(target!==victim)return;seen++;target.hp=Math.min(target.maxHp,target.hp+amount);};ownerKit.onDamage=(match,attacker,target,amount,type,context)=>{assert.equal(amount,2000);target.hp=Math.max(100,context.hpBefore-amount);};const result=match.damage(source,victim,2000,"pure");assert.equal(seen,1);assert.equal(result,2000);assert.equal(victim.hp,100);assert(!victim.deathNotified);assert(!match.events.some(event=>event.kind==="death"&&event.target===victim.id));report.cases.push("dead-owner-hook-can-pad-another-allied-hero-before-life-application-with-full-damage-and-no-premature-death");
 }
 {
  const {match,victim,source}=fixture(),events=[];let nested=false;
  ownerKit.onBeforeLifeDamage=(match,attacker,target,amount,type,context)=>{events.push(["pre",amount,context.hpBefore]);if(!nested){nested=true;match.damage(source,victim,200,"pure");}};ownerKit.onDamage=(match,attacker,target,amount,type,context)=>events.push(["post",amount,context.hpBefore,target.hp]);assert.equal(match.damage(source,victim,100,"pure"),100);assert.equal(victim.hp,9700);assert.deepEqual(events,[["pre",100,10000],["pre",200,10000],["post",200,10000,9800],["post",100,10000,9700]]);report.cases.push("nested-pre-life-damage-keeps-two-contexts-and-ordered-pre-post-notifications");
 }
 {
  const {match,victim,source}=fixture();let entered=false;ownerKit.onBeforeLifeDamage=(match,attacker,target)=>{if(!entered){entered=true;match.damage(source,target,target.hp*2,"pure");}};ownerKit.onDamage=()=>{};match.damage(source,victim,100,"pure");assert.equal(victim.hp,0);assert.equal(match.events.filter(event=>event.kind==="death"&&event.target===victim.id).length,1);report.cases.push("nested-lethal-life-stage-retains-one-real-death-notification");
 }
 {
  const {match,victim,source}=fixture();let pre=0,post=0;ownerKit.onBeforeLifeDamage=()=>pre++;ownerKit.onDamage=()=>post++;victim.invulnerable=true;assert.equal(match.damage(source,victim,100,"physical"),0);victim.invulnerable=false;victim.magicImmune=true;assert.equal(match.damage(source,victim,100,"magic"),0);assert.equal(pre,0);assert.equal(post,0);victim.magicImmune=false;assert(match.executeUnit(source,victim));assert.equal(pre,1);assert.equal(post,1);const other=match.spawnSummoned(match.hero(0),data.creeps.sentinel.melee,[-800,1000],{controllable:false});assert(match.killNoReward(null,other,"life-probe"));assert.equal(pre,1);assert.equal(post,1);report.cases.push("rejected-immune-or-invulnerable-damage-has-no-stage-execute-still-has-stages-and-killunit-has-none");
 }
 {
  const {match,victim,source}=fixture();ownerKit.onBeforeLifeDamage=(match,attacker,target)=>target.hp=1.5;ownerKit.onDamage=()=>{};assert.throws(()=>match.damage(source,victim,100,"pure"),/life phase.*integer/i);report.cases.push("life-stage-refuses-fractional-health-before-applying-normalized-damage");
 }
 {
  const {match,victim,source}=fixture();ownerKit.onBeforeLifeDamage=(match,attacker,target)=>{target.skillState??={};target.skillState.lifeProbe=(target.skillState.lifeProbe??0)+1;};ownerKit.onDamage=()=>{};const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let count=0;count<20;count++){assert.equal(match.damage(source,victim,100,"pure"),peer.damage(peer.units.get(source.id),peer.hero(1),100,"pure"));match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}report.cases.push("actual-health-hook-state-and-twenty-damage-events-survive-checkpoint-replay");
 }
 report.passed=true;
}finally{for(const [kit,key,value]of [[ownerKit,"onBeforeLifeDamage",saved.pre],[ownerKit,"onDamage",saved.post],[victimKit,"modifyIncomingDamage",saved.modify]])if(value===undefined)delete kit[key];else kit[key]=value;await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
