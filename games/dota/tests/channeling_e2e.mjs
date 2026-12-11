import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/channeling/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual original-map commands with declared channel timing, roots independent of stun, ENDCAST and global mana stats",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 const {applyRoot,isRooted,isAttackDisabled,applyStun}=await import("../shared/status.mjs");assert.equal(typeof applyRoot,"function");
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"sven"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,1,1,1],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};}
 function send(match,type,fields={}){const actor=fields.actor??0;assert(match.apply({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields}));match.advance();}
 function replay(match,count){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 {
  const {match,hero,target}=fixture();send(match,"attack",{target:target.id});assert.equal(hero.windup.type,"attack");assert(applyRoot(match,hero,500,"B017",{source:target.id,ability:"A04C",disableAttack:true}));assert.equal(hero.windup,null);assert.equal(hero.stunUntil,0);assert(isRooted(match,hero));assert(isAttackDisabled(match,hero));const hp=target.hp;replay(match,5);assert.equal(target.hp,hp);send(match,"move",{x:-600,y:832});const point=[hero.x,hero.y];replay(match,2);assert.deepEqual([hero.x,hero.y],point);replay(match,4);assert(!isRooted(match,hero));assert.notDeepEqual([hero.x,hero.y],point);report.cases.push("root-cancels-attack-windup-and-walk-until-exact-expiry-without-stun-and-route-resumes");
 }
 {
  const {match,hero,target}=fixture();applyRoot(match,hero,5000,"B017",{source:target.id,disableAttack:true});assert(match.canCast(hero,0,target));send(match,"cast",{arg:0,target:target.id});replay(match,12);assert(match.events.some(event=>event.kind==="cast"));hero.skillState.buffs=hero.skillState.buffs.filter(value=>value!=="B017");assert(!isRooted(match,hero));assert(!isAttackDisabled(match,hero));applyRoot(match,hero,1000,"B017",{disableAttack:false});assert(isRooted(match,hero));assert(!isAttackDisabled(match,hero));report.cases.push("root-allows-in-range-spell-native-buff-removal-and-independent-attack-disable");
 }
 const kit=heroKit("sven"),saved={onCast:kit.onCast,onSpellEndCast:kit.onSpellEndCast,onTick:kit.onTick,modifyUnitStats:kit.modifyUnitStats},ends=[],tickChannels=[];
 try{
  kit.onSpellEndCast=(match,caster,context)=>ends.push({caster:caster.id,frame:match.frame,...structuredClone(context)});
  kit.onCast=(match,caster,order)=>{if(order.arg===0)match.beginChannel(caster,{ability:"A190",slot:0,target:order.target,durationMs:1000});};
  kit.onTick=(match,caster)=>{tickChannels.push({frame:match.frame,active:Boolean(caster.skillState.channel)});};
  function channel(){const current=fixture();ends.length=0;tickChannels.length=0;send(current.match,"cast",{arg:0,target:current.target.id});for(let n=0;n<20&&!current.hero.skillState.channel;n++)current.match.advance();assert(current.hero.skillState.channel);assert(current.match.events.some(event=>event.kind==="channelStart"&&event.spellKind==="hero"));assert.equal(ends.length,0);return current;}
  {
   const {match,hero,target}=channel(),until=hero.skillState.channel.until;applyRoot(match,hero,5000,"B017",{source:target.id});assert(hero.skillState.channel);assert.equal(hero.order,null);assert.equal(hero.windup,null);const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());while(match.frame<until){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}assert.equal(ends.filter(event=>event.reason==="completed").length,2);assert(!hero.skillState.channel);assert(tickChannels.filter(value=>value.frame===until).every(value=>!value.active));assert.equal(ends[0].ability,"A190");assert.equal(ends[0].target,target.id);assert(ends[0].completed);assert.equal(ends[0].frame,until);report.cases.push("actual-cast-transfers-to-channel-roots-preserve-it-and-deadline-precedes-kit-tick-with-checkpoint");
  }
  {
   const {match,hero,target}=channel();const mana=hero.mana;assert(!match.command({actor:0,type:"cast",arg:0,target:0}));assert(!match.command({actor:0,type:"use",arg:0}));assert(hero.skillState.channel);assert.equal(hero.mana,mana);assert.equal(ends.length,0);send(match,"stop");assert.equal(ends.length,1);assert.equal(ends[0].reason,"order");assert(!ends[0].completed);assert(!hero.skillState.channel);send(match,"stop");assert.equal(ends.length,1);report.cases.push("illegal-spell-item-do-not-cancel-and-actual-stop-emits-one-original-endcast");
  }
  {
   const {match,hero}=channel();hero.points=0;hero.gold=0;for(let n=0;n<10;n++){assert.equal(computerOrder(match,0),null);match.advance();assert(hero.skillState.channel);}assert.equal(ends.length,0);report.cases.push("actual-computer-fallback-and-active-skills-cannot-cancel-ongoing-channel");
  }
  for(const reason of ["stun","death","item"]){const {match,hero,target}=channel();if(reason==="stun")applyStun(match,hero,1000);else if(reason==="death")match.damage(target,hero,hero.hp*2,"pure");else{const item=Object.values(data.itemCatalog).find(value=>value.usable&&value.perishable&&value.active?.type==="restore"&&value.active.target==="self");hero.inventory[0]=match.itemRules.newEntry(item.id,0);match.syncInventory(hero);assert(match.command({actor:0,type:"use",arg:0}));}assert(!hero.skillState.channel);assert.equal(ends.filter(event=>event.ability==="A190").length,1);assert.equal(ends[0].reason,reason==="item"?"order":reason);if(reason==="item")assert(ends.some(event=>event.kind==="item"));}
  report.cases.push("actual-stun-death-and-accepted-item-interrupt-once-and-item-has-its-own-endcast");
  {
   const {match,hero,target}=fixture();ends.length=0;send(match,"cast",{arg:0,target:target.id});assert(hero.windup);send(match,"stop");assert.equal(ends.length,1);assert.equal(ends[0].ability,"A190");assert(!ends[0].completed);assert.equal(hero.cooldowns[0],0);ends.length=0;send(match,"cast",{arg:2,target:0});replay(match,15);assert(ends.some(event=>event.ability==="A2IS"&&event.completed));report.cases.push("cancelled-real-windup-and-ordinary-effect-completion-have-original-endcast-context");
  }
  {
   kit.modifyUnitStats=(match,owner,unit,stats)=>unit.team===owner.team&&owner.hp>0?{...stats,manaRegen:(stats.manaRegen??0)+150}:stats;const {match,hero,target}=fixture();match.clearOrder(hero);const own=match.stats(hero).manaRegen,enemy=match.stats(target).manaRegen,checksum=match.checksum();assert.equal(match.stats(hero).manaRegen,own);assert.equal(match.checksum(),checksum);assert.equal(data.creeps.sentinel.ranged.mana,500);assert.equal(data.creeps.sentinel.ranged.maxMana,500);const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===0&&unit.role==="ranged");assert(creep);assert.equal(creep.maxMana,50000);assert.equal(creep.mana,50000);Object.assign(creep,{hp:creep.maxHp,mana:0,order:{type:"hold"},idleAggro:false});const expected=(data.creeps.sentinel.ranged.manaRegenHundredths??0)+150;assert.equal(match.stats(creep).manaRegen,expected);match.second();assert.equal(creep.mana,expected);assert(enemy<own);const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());assert.equal(peer.checksum(),match.checksum());report.cases.push("global-kit-flat-mana-stats-are-pure-and-regenerate-a-mana-bearing-allied-creep");
  }
 }finally{for(const [key,value]of Object.entries(saved))if(value===undefined)delete kit[key];else kit[key]=value;}
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
