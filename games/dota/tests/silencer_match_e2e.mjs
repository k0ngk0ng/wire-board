import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {nativeAttributeAdjustments}from "../shared/native-attributes.mjs";
import {isAttackDisabled,isRooted}from "../shared/status.mjs";
import {isSilenced}from "../shared/silence.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/silencer/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual registered Silencer DotaMatch legal compact commands, original four skills, shared consumers and checkpoint replay",cases:[],maxOperationBytes:0,nativeRuntimeObserved:false,releaseReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("silencer"),"Root must register Silencer before actual-match acceptance");const {silencerKit:kit}=await import("../shared/hero-kits/silencer.mjs"),data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("candidate/combat.json",output))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1]){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"silencer"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;const hero=match.hero(0),target=match.hero(1);for(const [value,x]of [[hero,-960],[target,-660]])Object.assign(value,worldPoint(x,832),{level:16,points:0,idleAggro:false,order:{type:"hold"},nextAttack:100000});hero.skills=[...skills];target.skills=[0,0,0,0];if(skills[1]){hero.skills[1]=1;kit.onLearn(match,hero,1);hero.skills[1]=skills[1];}match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){const id=match.eventId;send(match,slot===0?"groundCast":"cast",{arg:slot,target:target?.id??0,x:Math.round((target?.x??hero.x)/256),y:Math.round((target?.y??hero.y)/256)});for(let index=0;index<100;index++){match.advance();const event=match.events.find(value=>value.n>id&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Silencer spell must reach effect");}
 function replay(match,count){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let index=0;index<count;index++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 function replayDamage(match,target,count){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());let damage=0;for(let index=0;index<count;index++){const hp=target.hp,regenerates=(match.frame+1-match.started)%20===0,regen=regenerates?Math.min(target.maxHp-hp,match.stats(target).hpRegen):0;match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());damage+=hp+regen-target.hp;}return damage;}
 {
  const {match,hero}=fixture([0,0,0,0]);hero.points=15;for(const [slot,maximum]of [[0,4],[1,4],[2,4],[3,3]])for(let rank=1;rank<=maximum;rank++){send(match,"learn",{arg:slot});match.advance();assert.equal(hero.skills[slot],rank);}assert.equal(hero.points,0);assert(hero.skillState.silencer.glaivesRegistered);replay(match,2);report.cases.push("actual-original-command-learning-all-fifteen-ranks-real-first-glaive-registration-and-checkpoint");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,at=cast(match,hero,0,target);assert.equal(mana-hero.mana,[7500,9500,11500,13500][rank-1]);assert.equal(hero.cooldowns[0],at+ticks([20000,16000,12000,8000][rank-1]));target.hp=target.maxHp=1000000;target.mana=target.maxMana=1000000;assert.equal(replayDamage(match,target,120),(5+15*rank)*75*6);assert.equal(hero.skillState.silencer.curses.length,1);replay(match,20);assert.equal(hero.skillState.silencer.curses.length,0);
 }
 report.cases.push("four-rank-actual-curse-compact-point-cast-original-cost-cooldown-six-ticks-seventh-cleanup-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);hero.nextAttack=match.frame;const hp=target.hp,mana=hero.mana;cast(match,hero,1,target);const shot=match.effects.find(value=>value.kind==="attack"&&value.source===hero.id);assert(shot?.silencerGlaives);assert.equal(mana-hero.mana,1500);const stats=match.stats(hero);replay(match,30);assert(target.hp<hp);assert(match.events.some(value=>value.kind==="silencerGlaives"&&value.amount===Math.floor(stats.INT*(1000+rank*2000)*100/10000)));assert.equal(hero.skillState.silencer.autocast,false);
 }
 report.cases.push("four-rank-actual-manual-glaives-shared-physical-mana-projectile-current-INT-impact-and-checkpoint");
 for(const mode of ["miss","disjoint"]){
  const {match,hero,target}=fixture([0,1,0,0]);hero.nextAttack=match.frame;const hp=target.hp;cast(match,hero,1,target);const shot=match.effects.find(value=>value.kind==="attack"&&value.source===hero.id);assert(shot?.silencerGlaives);if(mode==="miss")shot.miss=true;else target.disjointGeneration++;replay(match,30);assert.equal(target.hp,hp);assert.equal(match.events.filter(value=>value.kind==="silencerGlaives").length,0);
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);hero.nextAttack=match.frame;const mana=hero.mana;send(match,"autocastOn",{arg:1});match.advance();assert.deepEqual(kit.autocastState(match,hero,1),{enabled:true});assert.equal(hero.mana,mana);send(match,"attack",{target:target.id});for(let index=0;index<80&&!match.effects.some(value=>value.silencerGlaives);index++)match.advance();assert(match.effects.some(value=>value.silencerGlaives));match.clearOrder(hero);replay(match,20);assert(match.events.some(value=>value.kind==="silencerGlaives"));send(match,"autocastOff",{arg:1});match.advance();assert.deepEqual(kit.autocastState(match,hero,1),{enabled:false});report.cases.push("actual-autocast-on-ordinary-attack-release-and-off-with-physical-miss-disjoint-no-bonus-and-replay");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);cast(match,hero,2,target);const hp=target.hp;replay(match,100);assert(isAttackDisabled(match,target),"Independent A2NW disarm common consumer must be integrated");assert.equal(isRooted(match,target),false);assert.equal(target.stunUntil,0);replay(match,1);assert(isSilenced(match,target));assert.equal(hp-target.hp,(100+rank*50)*75);send(match,"move",{actor:1,x:-500,y:832});const x=target.x;replay(match,5);assert(target.x!==x);assert(kit.visuals(match,hero).every(value=>value.model));
 }
 report.cases.push("four-rank-actual-last-word-independent-disarm-movement-preserved-native-silence-magic-damage-tracker-and-replay");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);target.invulnerable=true;target.magicImmune=true;const mana=hero.mana,at=cast(match,hero,3);assert.equal(mana-hero.mana,[25000,37500,50000][rank-1]);assert.equal(hero.cooldowns[3],at+2600);assert(isSilenced(match,target),"Source A0L2 invulnerable ultimate admission must be integrated");replay(match,(rank+3)*20);assert.equal(isSilenced(match,target),false);assert(match.events.some(value=>value.kind==="nativeVolumeGroupReset"));
 }
 report.cases.push("three-rank-actual-global-original-cost-cooldown-immune-invulnerable-silence-duration-independent-audio-reset-and-replay");
 {
  const {match,hero,target}=fixture([2,0,0,1]),scepter=data.abilities.A0L3.scepter.itemIds.find(id=>data.itemCatalog[id]);assert(scepter);hero.inventory[0]=match.itemRules.newEntry(scepter,0);match.syncInventory(hero);match.updateVitals(hero);assert.equal(match.rank(hero,3).nativeAbility,"A2QC");cast(match,hero,3);assert(hero.skillState.silencer.curses.some(value=>value.target===target.id&&value.rank===2));assert(match.events.some(value=>value.kind==="cast"&&value.source===hero.id&&value.ability==="A2QC"));replay(match,20);report.cases.push("actual-scepter-inventory-replacement-native-A2QC-cast-identity-current-curse-rank-before-silence-and-checkpoint");
 }
 {
  const {match,hero,target}=fixture([0,0,0,0]),intelligence=match.stats(target).INT,source=match.stats(hero).INT;match.damage(hero,target,10000000,"pure");assert.equal(nativeAttributeAdjustments(target).INT,-2);assert.equal(match.stats(target).INT,intelligence-2,"Common native base attribute derivation must be integrated");assert.equal(match.stats(hero).INT,source);replay(match,20);assert.equal(nativeAttributeAdjustments(hero).INT,2);assert.equal(match.stats(hero).INT,source+2);assert.equal(match.stats(target).INT,intelligence-2);report.cases.push("actual-dead-arbitrary-victim-base-INT-loss-arrival-only-gain-derived-stats-and-replay");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
