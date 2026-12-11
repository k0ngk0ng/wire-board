import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import * as status from "../shared/status.mjs";

const base=new URL("../../../.local/dota/validation/lion/",import.meta.url);await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Lion sampled Impale/pause/landing, native Voodoo/Drain/Finger profiles and checkpoints",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {lionKit:kit}=await import("../shared/hero-kits/lion.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{lion:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=200,y=0){return {id,key:id===1?"lion":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:1000000,maxMana:2000000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"UC18":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],movementType:"foot",armorType:"hero",level:1}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,nextId:100,seed:123456,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],events:[],reveals:[],vision:{updated:-1,cached:null}};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.order=null;value.windup=null;value.route=[];},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},canCast(value,slot,target){return value.hp>0&&value.skills[slot]>0&&!status.isHexed?.(this,value)&&kit.canCast(this,value,slot,target);},
   random(minimum,maximum){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return minimum+this.seed%(maximum-minimum+1);},
   beginChannel(value,fields){if(value.skillState.channel)this.endChannel(value,"order");value.skillState.channel={...fields,begin:this.frame,until:this.frame+ticks(fields.durationMs)};return value.skillState.channel;},endChannel(value,reason){const channel=value.skillState.channel;if(!channel)return false;delete value.skillState.channel;kit.onSpellEndCast?.(this,value,{...channel,reason,completed:reason==="completed"});return true;},
   damage(source,victim,raw,type){if(victim.hp<=0||victim.invulnerable||type==="magic"&&victim.magicImmune)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type});if(victim.hp<=0)kit.onUnitDeath?.(this,source,victim);return amount;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;for(const value of this.players)if(value?.skillState.channel?.until<=this.frame)this.endChannel(value,"completed");for(const value of this.players)if(value?.key==="lion")kit.onTick(this,value);}},snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,events:this.events,reveals:this.reveals,vision:this.vision});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target=0,point={x:700,y:0}){kit.onCast(match,hero,{arg:slot,target:target?.id??target,...point},match.rank(hero,slot));}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];cast(match,hero,0);replay(match,1);assert(!status.isPaused(match,target));replay(match,1);assert(status.isPaused(match,target));assert.equal(target.hp,target.maxHp);assert.equal(hero.skillState.lion.lifts[0].evaluations,1);assert.equal(hero.skillState.lion.lifts[0].height,231);replay(match,10);assert(!status.isPaused(match,target));assert.equal(target.maxHp-target.hp,[80,140,200,260][rank-1]*75);assert.equal(target.stunUntil,match.frame+[10,20,30,40][rank-1]);const spikes=hero.skillState.lion.effects.filter(value=>value.art.model.endsWith("impalemisstarget.mdx"));assert.deepEqual(spikes.map(value=>value.x),[200,400,600].map(value=>value*256));assert.equal(hero.skillState.lion.waves.length,0);replay(match,[10,20,30,40][rank-1]);
 }
 report.cases.push("four-rank-source62500us-discrete-wave20ms-pause-height520ms-land-damage-then-native-stun-and-three-spikes");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.x=100*256;target.y=150*256;const outside=unit(3,1,"hero",100,150),ally=unit(4,0,"hero",100),air=unit(5,1,"hero",100),mechanical=unit(6,1,"creep",100),marked=unit(7,1,"hero",100),immune=unit(8,1,"hero",100),guard=unit(9,1,"hero",100),exception=unit(10,1,"creep",100);outside.y++;air.definition.targetTypes=["air"];air.definition.movementType="fly";mechanical.definition.unitTypes=["mechanical"];marked.definition.nativeAbilityIds=["A04R"];immune.magicImmune=true;guard.skillState.nativeIntegers={4253:1};exception.definition.unitTypes=["ancient"];exception.definition.id=data.abilities.A0X5.allowedAncientTypes[0];for(const value of [outside,ally,air,mechanical,marked,immune,guard,exception])match.units.set(value.id,value);cast(match,hero,0);replay(match,2);for(const value of [target,air,mechanical,exception])assert(status.isPaused(match,value));for(const value of [outside,ally,marked,immune,guard])assert(!status.isPaused(match,value));replay(match,10);assert.equal(target.maxHp-target.hp,6000);assert.equal(exception.maxHp-exception.hp,8000);assert.equal(match.events.filter(value=>value.kind==="impaleLand"&&value.target===target.id).length,1);
  report.cases.push("source150-inclusive-adjacent-fixed-radius-ca1-ancient-exception-air-mechanical-team-marker-immunity-and4253-filter");
 }
 for(const illusion of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.skillState.buffs=[data.abilities.A0X5.spellBlockBuffs[0]];target.illusion=illusion;const collateral=unit(3,1,"hero",220);match.units.set(3,collateral);cast(match,hero,0,target);replay(match,12);assert.equal(target.maxHp-target.hp,illusion?6000:0);assert.equal(collateral.maxHp-collateral.hp,6000);
 }
 report.cases.push("unit-aim-real-primary-nni-only-exclusion-illusion-exception-and-unblocked-collateral");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];cast(match,hero,0);replay(match,2);hero.skills[0]=4;hero.hp=0;target.magicImmune=true;replay(match,10);assert(!status.isPaused(match,target));assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,0);assert.equal(match.events.find(value=>value.kind==="impaleLand").damage,80);assert.equal(hero.skillState.lion.lifts.length,0);
  report.cases.push("captured-impale-rank-caster-death-and-current-landing-immunity-do-not-abandon-source-unpause-timer");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.definition.id=data.abilities.A0X5.lift.noFlyUnitTypes[0];target.definition.defaultFlyHeight=40;target.skillState.nativeFlyHeightFixed=42*256;cast(match,hero,0);replay(match,2);assert(status.isPaused(match,target));assert.equal(target.skillState.nativeFlyHeightFixed,42*256);replay(match,10);assert(!status.isPaused(match,target));assert.equal(target.skillState.nativeFlyHeightFixed,42*256);assert.equal(target.maxHp-target.hp,6000);
  report.cases.push("rni-original-four-type-exception-retains-current-height-while-pause-land-damage-stun-continue");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.invulnerable=true;cast(match,hero,0);replay(match,2);assert(status.isPaused(match,target));replay(match,10);assert(!status.isPaused(match,target));assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,0);assert.equal(target.skillState.nativeFlyHeightFixed,0);
  report.cases.push("source-ca1-invulnerable-nonimmune-target-still-pauses-and-unpauses-while-native-damage-stun-fail");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1,target);assert(status.isHexed(match,target));assert(status.isAttackDisabled(match,target));assert.equal(target.hp,target.maxHp);assert.equal(target.mana,1000000);assert.equal(hero.skillState.lion.hexes[0].form.id,"n0NZ");assert(kit.visuals(match,hero).some(value=>value.model.endsWith("polymorphdoneground.mdx")));replay(match,[50,60,70,80][rank-1]);assert(!status.isHexed(match,target));assert.equal(hero.skillState.lion.hexes.length,0);
 }
 report.cases.push("four-rank-native-voodoo-chicken-transform-no-life-mana-replacement-poly-effect-and-expiry");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,target);target.skillState.buffs=[];replay(match,1);assert(!status.isHexed(match,target));target.skillState.buffs=["B0BI"];cast(match,hero,1,target);assert(!status.isHexed(match,target));target.skillState.buffs=[];target.magicImmune=true;cast(match,hero,1,target);assert(!status.isHexed(match,target));
  report.cases.push("hex-purge-native-spell-block-and-immunity-preserve-original-target-identity");
 }
 for(const [movement,kind]of [["fly","air"],["amph","amphibious"],["float","water"]]){const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.definition.movementType=movement;cast(match,hero,1,target);const form=hero.skillState.lion.hexes[0].form;assert(data.abilities.A0MN.forms[kind].some(value=>value.id===form.id));assert.equal(target.id,2);assert.equal(target.key,"fixture");assert.equal(target.kind,"hero");replay(match,51);}
 report.cases.push("native-ply3-ply4-ply5-air-amphibious-water-form-lists-with-original-target-identity-preserved");
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,1,1];target.kind="creep";target.unitLevel=99;assert(kit.canCast(match,hero,1,target));target.unitLevel=100;assert(!kit.canCast(match,hero,1,target));target.kind="hero";assert(kit.canCast(match,hero,1,target));target.team=0;assert(!kit.canCast(match,hero,1,target));assert(kit.canCast(match,hero,0,target));target.team=1;target.maxMana=0;assert(!kit.canCast(match,hero,2,target));
  report.cases.push("native-ply1-level99-inclusive100-rejected-hero-exemption-friendly-impale-aim-and-manapool-drain-admission");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];hero.mana=0;const mana=target.mana,step=[200,400,600,1200][rank-1];cast(match,hero,2,target);assert(hero.skillState.channel);replay(match,1);assert.equal(hero.mana,0);replay(match,1);assert.equal(hero.mana,step);assert.equal(mana-target.mana,step);assert.equal(target.hp,target.maxHp);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="DRAM"));assert(kit.visuals(match,hero).some(value=>value.model?.endsWith("manadraincaster.mdx")&&value.attachment==="chest"));replay(match,98);assert.equal(hero.mana,step*49);assert.equal(mana-target.mana,step*49);assert.equal(hero.skillState.channel,undefined);assert.equal(kit.audioLoops(match,hero).length,0);
 }
 report.cases.push("four-rank-ahdr100ms-mana-only-transfer-original-chest-lightning-loop49-tick-completion-profile-and-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.mana=0;target.mana=99;cast(match,hero,2,target);replay(match,2);assert.equal(target.mana,0);assert.equal(hero.mana,99);match.endChannel(hero,"order");assert.equal(kit.audioLoops(match,hero).length,0);assert.equal(hero.skillState.lion.drains.length,0);
  report.cases.push("partial-target-mana-transfer-no-negative-resource-and-order-interruption-releases-drain");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.mana=hero.maxMana-50;const mana=target.mana;cast(match,hero,2,target);replay(match,2);assert.equal(hero.mana,hero.maxMana);assert.equal(mana-target.mana,50);target.magicImmune=true;replay(match,2);assert.equal(hero.skillState.channel,undefined);assert.equal(kit.audioLoops(match,hero).length,0);assert(!hero.skillState.buffs.includes("Bdcm"));assert(!target.skillState.buffs.includes("Bdtm"));
  report.cases.push("declared-normal-cap-partial-capacity-and-target-immunity-termination-release-native-drain-buffs");
 }
 for(const outside of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.mana=0;cast(match,hero,2,target);target.x=1200*256+Number(outside);replay(match,2);assert.equal(Boolean(hero.skillState.channel),!outside);assert.equal(hero.mana,outside?0:200);
 }
 report.cases.push("native-drain1200-break-range-inclusive-equal-and-adjacent-fixed-boundary");
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:data.abilities.A095.scepter.itemIds[0]}];cast(match,hero,3,target);assert.equal(target.maxHp-target.hp,(scepter?[725,875,1025]:[600,725,850])[rank-1]*75);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="AFOD"));assert(kit.visuals(match,hero).some(value=>value.model?.endsWith("demonboltimpact.mdx")));replay(match,41);
 }
 report.cases.push("six-normal-scepter-finger-damage-original-afod-and-demonbolt-impact-no-modern-kill-stacks");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.inventory=[{id:data.abilities.A095.scepter.itemIds[0]}];const victims=[target];for(let id=3;id<=20;id++){const value=unit(id,1,"creep",200,id-3);match.units.set(id,value);victims.push(value);}cast(match,hero,3,target);assert.equal(victims.filter(value=>value.hp<value.maxHp).length,16);assert.equal(target.maxHp-target.hp,54375);assert(victims.filter(value=>value.kind!=="hero"&&value.hp<value.maxHp).every(value=>value.maxHp-value.hp===72500));assert.equal(new Set(match.events.filter(value=>value.kind==="fingerHit").map(value=>value.target)).size,16);
  report.cases.push("native-scepter16-total-never-repeat-full-source-damage-chain-profile");
 }
 for(const outside of [false,true]){const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.inventory=[{id:data.abilities.A095.scepter.itemIds[0]}];const neighbor=unit(3,1,"hero",400);neighbor.x+=Number(outside);match.units.set(3,neighbor);cast(match,hero,3,target);assert.equal(neighbor.maxHp-neighbor.hp,outside?0:54375);}
 report.cases.push("native-scepter200-inclusive-and-adjacent-fixed-chain-search-boundary");
 for(const scepter of [false,true]){const {match,hero,target}=fixture();hero.skills=[0,0,0,1];if(scepter)hero.inventory=[{id:data.abilities.A095.scepter.itemIds[0]}];target.magicImmune=true;assert.equal(kit.onCastStart(match,hero,{arg:3,target:target.id},match.rank(hero,3)),false);assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="lionMagicImmune"&&value.audienceActor===hero.team));assert(match.events.some(value=>value.kind==="interfaceError"&&value.target===hero.id&&value.audienceActor===hero.team&&value.text===data.abilities.A095.castStartError.text));assert.equal(target.hp,target.maxHp);}
 report.cases.push("sr4-cast-start-immune-error-applies-to-both-original-finger-abilities");
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,1,0],2],[[0,0,0,1],3]]){const {match,hero,target}=fixture();hero.skills=skills;assert.equal(kit.aiOrder(match,hero,target).arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);const before=match.snapshot();kit.visuals(match,hero);kit.audioLoops(match,hero);assert.equal(match.snapshot(),before);}
 report.cases.push("all-four-active-ai-share-human-targets-visible-information-and-pure-visual-audio-queries");report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
