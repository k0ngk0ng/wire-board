import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/ability-commands/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Real command/learning/cost/independent-cooldown pipeline with explicit generic Sven plus authenticated X/C ability mappings, not Shadow Fiend readiness",maxOperationBytes:0,cases:[]};await writeFile(new URL("match.json",out),JSON.stringify(report));
const kit=heroKit("sven"),saved=kit.onCast,savedCanCast=kit.canCast;
try{
 const {spellCommands,abilityCommand}=await import("../shared/ability-commands.mjs"),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),source=JSON.parse(await readFile(new URL("source.json",out))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),captured=[];
 kit.onCast=(match,hero,order,rank)=>{captured.push({arg:order.arg,rank:rank.rank,mana:rank.mana});if(order.arg<4)saved?.(match,hero,order,rank);};
 kit.canCast=(match,hero,command,target)=>command>=5?true:savedCanCast(match,hero,command,target);
 function fixture(mapping=source.hero.auxiliaryAbilities){const custom={...data,heroes:{...data.heroes,sven:{...data.heroes.sven,auxiliaryAbilities:structuredClone(mapping)}},abilities:{...data.abilities,...source.abilities}},match=new DotaMatch(grid,custom,"duel");for(const [actor,key]of [[0,"sven"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,0,0,0],points:4,mana:100000,maxMana:200000,idleAggro:false,order:{type:"hold"}});match.hero(1).idleAggro=false;return {match,hero};}
 function send(match,type,fields){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,command){const previous=match.eventId;send(match,"cast",{arg:command,target:0});for(let n=0;n<60;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id);if(event){match.clearOrder(hero);hero.idleAggro=false;return event;}}assert.fail("Declared auxiliary command did not reach real effect");}
 {
  const {match,hero}=fixture();assert.equal(hero.skills.length,4);assert.equal(hero.cooldowns.length,7);assert.deepEqual(spellCommands(match,hero).map(value=>value.command),[0,1,2,3,5,6]);assert.deepEqual(abilityCommand(match,hero,5),source.hero.auxiliaryAbilities[0]);assert.equal(abilityCommand(match,hero,4),null);assert.equal(abilityCommand(match,hero,7),null);const before=match.checksum(),commands=spellCommands(match,hero);commands[4].rankSlot=3;assert.equal(abilityCommand(match,hero,5).rankSlot,0);assert.equal(match.checksum(),before);report.cases.push("four-learned-skills-seven-cooldown-slots-pure-declared-command-map-and-reserved-attribute-rejection");
 }
 {
  const {match,hero}=fixture();hero.cooldowns[0]=100000;const first=cast(match,hero,5);assert.equal(first.skill,5);assert.equal(hero.cooldowns[6],first.frame+200);assert.equal(hero.cooldowns[5],0);assert.equal(hero.cooldowns[0],100000);assert.equal(match.canCast(hero,5),false);assert.equal(match.canCast(hero,6),true);const second=cast(match,hero,6);assert.equal(hero.cooldowns[5],second.frame+200);assert.equal(hero.cooldowns[6],first.frame+200);assert.equal(hero.cooldowns[0],100000);assert.deepEqual(captured.slice(-2),[{arg:5,rank:1,mana:75},{arg:6,rank:1,mana:75}]);assert(hero.mana<100000-14000);report.cases.push("real-original75mana-ten-second-extra-casts-share-learned-rank-and-use-swapped-independent-cooldown-slots");
 }
 {
  const {match,hero}=fixture();cast(match,hero,5);const cooldown=hero.cooldowns[6];send(match,"learn",{arg:0});match.advance();assert.equal(hero.skills[0],2);assert.equal(match.rank(hero,5).rank,2);assert.equal(match.rank(hero,6).rank,2);assert.equal(hero.cooldowns[6],cooldown);assert.equal(hero.skills.length,4);const before=match.checksum(),sequence=match.sequences[0];for(const command of [4,7,65535])assert.equal(match.apply({actor:0,type:"cast",arg:command,sequence:sequence+1,frame:match.frame+1}),false);assert.equal(match.checksum(),before);report.cases.push("ordinary-Z-learning-updates-X-C-ranks-without-cooldown-reset-and-unknown-casts-are-transactional");
 }
 {
  for(const mapping of [[{command:4,abilityId:"A0FH",rankSlot:0,cooldownSlot:5}],[{command:5,abilityId:"A0FH",rankSlot:4,cooldownSlot:5}],[{command:5,abilityId:"A0FH",rankSlot:0,cooldownSlot:-1}],[{command:5,abilityId:"XXXX",rankSlot:0,cooldownSlot:5}],[{command:5,abilityId:"A0FH",rankSlot:0,cooldownSlot:5},{command:5,abilityId:"A0F0",rankSlot:0,cooldownSlot:6}]])assert.throws(()=>fixture(mapping),/ability|command|slot|mapping/i);const {match,hero}=fixture();hero.skills[0]=0;assert.equal(match.canCast(hero,5),false);assert.equal(match.canCast(hero,6),false);report.cases.push("invalid-or-duplicate-mappings-and-unlearned-shared-rank-cannot-create-usable-auxiliary-casts");
 }
 {
  const {match,hero}=fixture();cast(match,hero,5);const peer=new DotaMatch(grid,match.data,"duel");peer.restore(match.checkpoint());for(let n=0;n<220;n++){if(n===0){const bytes=encodeOperation({actor:0,type:"cast",arg:6,sequence:match.sequences[0]+1,frame:match.frame+1,target:0});assert(match.apply(decodeOperation(bytes)));assert(peer.apply(decodeOperation(bytes)));}match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}assert(match.canCast(hero,5));assert(match.canCast(hero,6));report.cases.push("checkpoint-retains-all-cooldown-slots-and220-frames-of-ordinary-extra-command-replay");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{kit.onCast=saved;kit.canCast=savedCanCast;await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
