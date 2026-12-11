import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {isPaused,isHexed,hexForm,isAttackDisabled}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/validation/shadow-shaman/",import.meta.url);await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Rhasta native cone/Hex/Shackles profiles and ten original ward summons",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {shadowShamanKit:kit}=await import("../shared/hero-kits/shadow-shaman.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{shadowShaman:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=200,y=0){return {id,key:id===1?"shadowShaman":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:1000000,maxMana:2000000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"Orkn":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],movementType:"foot",level:1}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,nextId:100,seed:123456,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],events:[]};Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value,reason="order"){this.endChannel(value,reason);value.order=null;value.windup=null;value.route=[];},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},canCast(value,slot,target){return value.hp>0&&value.skills[slot]>0&&!isPaused(this,value)&&!isHexed(this,value)&&kit.canCast(this,value,slot,target);},random(a,b){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return a+this.seed%(b-a+1);},
   beginChannel(value,fields){if(value.skillState.channel)this.endChannel(value,"order");value.skillState.channel={...fields,begin:this.frame,until:this.frame+ticks(fields.durationMs)};value.order=null;value.windup=null;return true;},endChannel(value,reason){const channel=value.skillState.channel;if(!channel)return false;delete value.skillState.channel;kit.onSpellEndCast?.(this,value,{...channel,reason,completed:reason==="completed"});return true;},
   spawnSummoned(owner,definition,point,options){const value=unit(this.nextId++,owner.team,"summoned",...point);Object.assign(value,{key:definition.id,definition,ownerActor:owner.actor??owner.team,ownerHeroId:owner.id,hp:definition.hp*100,maxHp:definition.hp*100,mana:(definition.mana??0)*100,maxMana:(definition.maxMana??0)*100,expires:this.frame+ticks(options.durationMs),ability:options.ability,controllable:options.controllable,skills:[0,0,0,0],idleAggro:true,order:{type:"hold"},radius:definition.collision});this.units.set(value.id,value);return value;},
   damage(source,victim,raw,type){if(victim.hp<=0||victim.invulnerable||type==="magic"&&victim.magicImmune)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type});if(victim.hp<=0)kit.onUnitDeath?.(this,source,victim);return amount;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;for(const value of this.players)if(value?.skillState.channel?.until<=this.frame)this.endChannel(value,"completed");for(const value of this.players)if(value?.key==="shadowShaman")kit.onTick(this,value);for(const value of this.units.values())if(value.kind==="summoned"&&value.expires<=this.frame&&value.hp>0){value.hp=0;value.removeAt=this.frame+ticks(value.definition.deathMs);}for(const value of this.units.values())if(value.kind==="summoned"&&(value.removeAt??Number.MAX_SAFE_INTEGER)<=this.frame)this.units.delete(value.id);}},snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,events:this.events});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target=0,point={x:0,y:0}){kit.onCast(match,hero,{arg:slot,target:target?.id??target,...point},match.rank(hero,slot));if(!hero.skillState.channel)kit.onSpellEndCast?.(match,hero,{ability:data.heroes.shadowShaman.abilities[slot],slot,reason:"completed",completed:true});}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 function summons(match){return [...match.units.values()].filter(value=>value.kind==="summoned");}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];const victims=[target];for(let id=3;id<12;id++){const value=unit(id,1,"hero",250,id-3);match.units.set(id,value);victims.push(value);}cast(match,hero,0,target);assert.equal(victims.filter(value=>value.hp<value.maxHp).length,rank*2-1);assert(victims.filter(value=>value.hp<value.maxHp).every(value=>value.maxHp-value.hp===[140,200,260,320][rank-1]*75));assert(kit.visuals(match,hero).some(value=>value.type==="ETHE"));assert(kit.visuals(match,hero).some(value=>value.model?.endsWith("forkedlightningorange.mdx")));replay(match,15);
 }
 report.cases.push("four-rank-native-anfl-primary-plus-one-three-five-seven-source-damage-and-original-orange-lightning");
 {
  const {match,hero,target}=fixture();hero.skills=[4,0,0,0];target.x=500*256;const edge=unit(3,1,"hero",700,300),outside=unit(4,1,"hero",700,300),behind=unit(5,1,"hero",0),ally=unit(6,0,"hero",400),mechanical=unit(7,1,"creep",400),immune=unit(8,1,"hero",400);outside.y++;behind.x=-1;mechanical.definition.unitTypes=["mechanical"];immune.magicImmune=true;for(const value of [edge,outside,behind,ally,mechanical,immune])match.units.set(value.id,value);cast(match,hero,0,target);assert.equal(edge.maxHp-edge.hp,24000);for(const value of [outside,behind,ally,mechanical,immune])assert.equal(value.hp,value.maxHp);
  report.cases.push("declared-source200-700-300-cone-fixed-end-edge-adjacent-behind-and-native-target-immunity-profile");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1,target);assert(isHexed(match,target));assert(isAttackDisabled(match,target));assert.equal(hexForm(match,target).id,"nech");assert.equal(hexForm(match,target).moveSpeed,100);assert.equal(target.mana,1000000);replay(match,[25,40,55,70][rank-1]);assert(!isHexed(match,target));assert.equal(hero.skillState.shadowShaman.hexes.length,0);
 }
 report.cases.push("four-rank-original-nech100-voodoo-native-buff-identity-preservation-and-duration");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];target.windup={type:"attack",at:10};cast(match,hero,2,target);assert(hero.skillState.channel);assert(isPaused(match,target));assert.equal(target.windup,null);assert.equal(target.stunUntil,0);assert(kit.audioLoops(match,hero).length);assert(kit.visuals(match,hero).some(value=>value.type==="LEAS"));assert(kit.visuals(match,hero).some(value=>value.model?.endsWith("aerialshacklestarget.mdx")&&value.attachment==="chest,mount"));replay(match,[55,70,85,100][rank-1]);assert.equal(target.maxHp-target.hp,[8250,10500,12750,15000][rank-1]);assert(!isPaused(match,target));assert.equal(hero.skillState.channel,undefined);assert.equal(hero.skillState.shadowShaman.watchers.length,0);assert.equal(kit.audioLoops(match,hero).length,0);
 }
 report.cases.push("four-rank-native40dps-full-duration-integer-step-profile-full-target-disable-channel-original-leas-buff-loop-and-release");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];cast(match,hero,2,target);replay(match,4);const hp=target.hp;match.endChannel(hero,"order");replay(match,10);assert.equal(target.hp,hp);assert(!isPaused(match,target));assert.equal(kit.audioLoops(match,hero).length,0);assert.equal(hero.skillState.shadowShaman.watchers.length,0);
  report.cases.push("shackles-order-interruption-stops-damage-and-releases-only-own-pause-buff-lightning-loop");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];cast(match,hero,2,target);delete hero.skillState.channel;hero.order={type:"attack",target:target.id};replay(match,55);assert(!isPaused(match,target));assert.equal(hero.skillState.shadowShaman.watchers.length,1);replay(match,14);assert.equal(hero.order.type,"attack");replay(match,1);assert.equal(hero.order,null);assert.equal(hero.skillState.shadowShaman.watchers.length,0);assert.equal(match.events.filter(value=>value.kind==="shacklesGuardStop").length,1);
  report.cases.push("missing-native-endcast-independent-target-expiry-and-exact3500ms-watchdog750ms-late-caster-stop");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];cast(match,hero,2,target);kit.onSpellEndCast(match,target,{ability:"unrelated"});assert.equal(hero.skillState.shadowShaman.watchers.length,1);kit.onSpellEndCast(match,hero,{ability:"unrelated"});assert.equal(hero.skillState.shadowShaman.watchers.length,0);assert(hero.skillState.channel);assert(isPaused(match,target));replay(match,56);
  report.cases.push("yv5-watcher-owner-specific-but-any-owner-spell-endcast-not-only-shackles");
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:data.abilities.A00H.scepter.itemIds[0]}];cast(match,hero,3);const wards=summons(match),ids=(scepter?["o01C","o01D","o01E"]:["osp4","o008","o009"]);assert.equal(wards.length,10);assert(wards.every(value=>value.key===ids[rank-1]&&value.ownerActor===0&&value.ownerHeroId===hero.id&&value.controllable&&value.expires===(scepter?900:800)));assert.deepEqual(wards.map(value=>[value.x,value.y]),data.abilities.A00H.layoutOffsets.map(([x,y])=>[x*256,y*256]));assert(wards.every(value=>value.definition.weaponType==="msplash"&&value.definition.nativeAbilityIds.includes("ACmi")));replay(match,2);const before=match.snapshot();kit.visuals(match,hero);kit.audioLoops(match,hero);assert.equal(match.snapshot(),before);
 }
 report.cases.push("six-base-scepter-original-ten-native-ward-types65-layout-owner-control-40-or45-second-captured-lifetime");
 {
  const {match,hero}=fixture();hero.skills=[0,0,0,1];cast(match,hero,3);const old=summons(match).map(value=>value.id);match.advance();hero.inventory=[{id:data.abilities.A00H.scepter.itemIds[0]}];hero.skills[3]=3;cast(match,hero,3);assert.equal(summons(match).length,20);assert(old.every(id=>match.units.get(id).key==="osp4"&&match.units.get(id).expires===800));hero.hp=0;hero.inventory=[];match.frame=799;replay(match,1);assert(old.every(id=>match.units.get(id).hp===0));assert(summons(match).filter(value=>value.hp>0).every(value=>value.key==="o01E"));replay(match,20);assert(old.every(id=>!match.units.has(id)));assert.equal(summons(match).length,10);
  report.cases.push("yy5-recast-keeps-old-group-captured-types-caster-death-independent-lifetimes-and-native-death-body-removal");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,1,0],2],[[0,0,0,1],3]]){const {match,hero,target}=fixture();hero.skills=skills;assert.equal(kit.aiOrder(match,hero,target).arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);const before=match.snapshot();kit.visuals(match,hero);kit.audioLoops(match,hero);assert.equal(match.snapshot(),before);}
 report.cases.push("all-four-source-ai-targets-visible-human-admission-and-pure-original-visual-audio-queries");report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
