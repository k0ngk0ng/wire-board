import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {updateSpells}from "../shared/spells.mjs";
import {weaponSplash}from "../shared/summoned-units.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const output=new URL("../../../.local/dota/validation/dragon-knight/",import.meta.url);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Dragon Knight original ANbf/AHtb/AUau/AEme callback profiles and checkpointed JASS damage watches",cases:[],nativeRuntimeObserved:false,releaseReady:false};await writeFile(new URL("hooks.json",output),JSON.stringify(report));
try{
 const {dragonKnightKit:kit}=await import("../shared/hero-kits/dragon-knight.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",output))),data={...prepared,heroes:{dragonKnight:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"dragonKnight":"fixture",team,kind,...worldPoint(x,y),hp:1000000,maxHp:1000000,mana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,disjointGeneration:0,definition:{id:id===1?"Hlgr":"fixture",model:"human.mdx",portrait:"human_portrait.mdx",moveSpeed:290,range:128,baseAttackTimeMs:1700,baseAttackPointMs:500,attackProjectileSpeed:0,attackType:"hero",weaponType:"normal",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],armorType:kind==="structure"?"fort":"hero",attributesLevel1:{STR:19,AGI:19,INT:15}}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],events:[]};
  Object.assign(match,{
   blueprint(value){return value.key==="dragonKnight"?kit.unitDefinition(this,value,value.definition):value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];},
   rank(value,slot,requested){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[(requested??value.skills[slot])-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type){if(!victim||victim.hp<=0||victim.invulnerable||type==="magic"&&victim.magicImmune)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type});kit.onDamage(this,source,victim,amount,type);return amount;},
   impact(hit){const source=this.units.get(hit.source),victim=this.units.get(hit.target);if(!source||!victim||hit.disjointable&&hit.targetGeneration!==(victim.disjointGeneration??0))return;kit.onImpact(this,source,victim,hit,this.rank(source,hit.skill,hit.rank));},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;for(const owner of this.players)if(owner.key==="dragonKnight")kit.onTick(this,owner);updateSpells(this);const due=this.effects.filter(value=>value.at<=this.frame);this.effects=this.effects.filter(value=>value.at>this.frame);for(const hit of due)this.impact(hit);}},
   snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,events:this.events});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function learn(match,hero){for(let slot=0;slot<4;slot++)if(hero.skills[slot]){const desired=hero.skills[slot];hero.skills[slot]=1;kit.onLearn(match,hero,slot);hero.skills[slot]=desired;if(desired>1)kit.onLearn(match,hero,slot);}}
 function cast(match,hero,slot,target,point){const rank=match.rank(hero,slot);kit.onCast(match,hero,{arg:slot,target:target?.id??0,x:point?.[0]??0,y:point?.[1]??0},rank);}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 {
  const {match,hero}=fixture();hero.skills=[0,1,0,0];learn(match,hero);assert(hasUnitAbility(match,hero,"A0AR"));assert.equal(hero.skillState.nativeAbilityLevels.A0AR,1);hero.skills[1]=4;kit.onLearn(match,hero,1);assert.equal(hero.skillState.nativeAbilityLevels.A0AR,4);const before=match.snapshot();assert.deepEqual(Object.keys(kit.abilityPresentation(match,hero,1)).sort(),["description","icon","name"]);assert.equal(match.snapshot(),before);
  report.cases.push("hidden-native-tail-ability-added-on-first-real-learn-and-retained-through-upgrades");
 }
 {
  const {match,hero}=fixture();hero.skills=[1,0,0,0];cast(match,hero,0,null,[500,0]);const flight=kit.visuals(match,hero).find(value=>value.kind==="projectile");assert.equal(flight.sequence,data.abilities.A03F.projectile.sequence);assert.equal(flight.loop,false);assert.equal(data.abilities.A03F.projectile.nativeSequences.stand,undefined);replay(match,10);const release=kit.visuals(match,hero).find(value=>value.kind==="projectile");assert.equal(release.sequence,"death");assert.equal(release.loop,false);
  report.cases.push("original-fire-missile-without-stand-plays-one-birth-then-one-death-sequence");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.x=500*256;const outside=unit(3,1,"hero",500),edge=unit(4,1,"hero",500),immune=unit(5,1),ally=unit(6,0),structure=unit(7,1,"structure"),mechanical=unit(8,1,"creep",100),ward=unit(9,1,"creep",100);ward.ward=true;edge.y=250*256;outside.y=250*256+1;immune.magicImmune=true;mechanical.mechanical=true;for(const value of [outside,edge,immune,ally,structure,mechanical,ward])match.units.set(value.id,value);cast(match,hero,0,null,[500,0]);assert.equal(target.hp,target.maxHp);hero.hp=0;replay(match,12);assert.equal(target.maxHp-target.hp,[6750,12750,18000,22500][rank-1]);assert.equal(edge.hp,target.hp);assert.equal(mechanical.maxHp-mechanical.hp,[9000,17000,24000,30000][rank-1]);for(const value of [outside,immune,ally,structure,ward])assert.equal(value.hp,value.maxHp);assert.equal(match.events.filter(value=>value.kind==="damage"&&value.target===target.id).length,1);
 }
 report.cases.push("four-rank-fire-fixed256-widening-endpoint-boundaries-filters-captured-flight-caster-death-and-replay");
 for(let rank=1;rank<=4;rank++)for(const form of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,form?1:0];learn(match,hero);if(form)cast(match,hero,3);const definition=match.rank(hero,1);assert.equal(definition.castRange,form?400:150);assert.equal(definition.mana,100);target.x=definition.castRange*256;cast(match,hero,1,target);assert.equal(target.hp,target.maxHp);hero.skills[1]=1;replay(match,2);assert.equal(target.maxHp-target.hp,rank*1875);assert.equal(target.stunUntil,1+ticks([2500,2750,3000,3250][rank-1]));assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A2AI.stunBuff.model));assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A2AI.effect.model&&value.attachment===(form?"head":"origin")));
 }
 report.cases.push("all-eight-tail-native-ranks-two-ranges9999-flight-captured-damage-duration-and-defend-attachment");
 for(const mode of ["block","immune","mechanical","ally","structure","disjoint"]){
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];learn(match,hero);if(mode==="block")target.buffs=["B0BI"];if(mode==="immune")target.magicImmune=true;if(mode==="mechanical")target.mechanical=true;if(mode==="ally")target.team=0;if(mode==="structure")target.kind="structure";if(["mechanical","ally","structure"].includes(mode)){assert.equal(kit.canCast(match,hero,1,target),false);continue;}cast(match,hero,1,target);if(mode==="disjoint")target.disjointGeneration++;match.advance(3);assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,0);
 }
 report.cases.push("tail-spell-block-magic-immunity-organic-team-structure-and-native-disjoint-profiles");
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=fixture();hero.skills=[0,0,rank,0];learn(match,hero);const base={hpRegen:82,armor100:366},before=JSON.stringify(base),stats=kit.modifyStats(match,hero,base);assert.equal(stats.hpRegen,82+[200,300,400,500][rank-1]);assert.equal(stats.armor100,366+rank*300);assert.equal(JSON.stringify(base),before);
 }
 report.cases.push("blood-native-flat-self-regeneration-tooltip-armor-profile-pure-stats-and-no-attribute-replacement");
 for(let rank=1;rank<=3;rank++){
  const {match,hero}=fixture();hero.skills=[0,1,0,rank];learn(match,hero);const base=JSON.stringify(hero.definition),before=match.snapshot();assert.equal(kit.unitDefinition(match,hero,hero.definition).id,"Hlgr");assert.equal(match.snapshot(),before);cast(match,hero,3);const form=match.blueprint(hero);assert.equal(form.id,["H00F","H00E","H00G"][rank-1]);assert.equal(form.range,500);assert.equal(form.moveSpeed,315);assert.equal(form.baseAttackTimeMs,1700);assert.deepEqual(form.attributesLevel1,{STR:19,AGI:19,INT:15});assert.equal(match.rank(hero,1).castRange,400);assert.equal(JSON.stringify(hero.definition),base);const snapshot=match.snapshot();kit.unitDefinition(match,hero,hero.definition);kit.visuals(match,hero);assert.equal(match.snapshot(),snapshot);replay(match,1199);assert.equal(match.blueprint(hero).id,form.id);replay(match,1);assert.equal(match.blueprint(hero).id,"Hlgr");assert.equal(match.rank(hero,1).castRange,150);cast(match,hero,3);hero.hp=0;kit.onUnitDeath(match,null,hero);assert.equal(match.blueprint(hero).id,"Hlgr");
 }
 report.cases.push("three-forms-pure-merged-definitions-original-model-weapon-attributes60seconds-death-and-checkpoints");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];learn(match,hero);cast(match,hero,3);kit.onAttackStart(match,hero,target);match.damage(hero,target,0,"pure");assert.equal(hero.skillState.dragonKnight.watches.length,0);assert.equal(hero.skillState.dragonKnight.corrosions.length,1);assert.equal(target.skillState.dragonKnightCorrosion.untilUs,5000000);hero.hp=0;replay(match,19);assert.equal(target.hp,target.maxHp);replay(match,1);assert.equal(target.maxHp-target.hp,1500);replay(match,80);assert.equal(target.maxHp-target.hp,7500);assert.equal(hero.skillState.dragonKnight.corrosions.length,0);
  report.cases.push("registered-green-attack-start-zero-damage-watch-five-20raw-nonlethal-magic-ticks-survive-caster-death");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,2];learn(match,hero);cast(match,hero,3);kit.onAttackStart(match,hero,target);match.advance(49);match.damage(hero,target,0,"pure");assert.equal(hero.skillState.dragonKnight.corrosions.length,1);match.advance(11);kit.onAttackStart(match,hero,target);match.damage(hero,target,0,"pure");const current=hero.skillState.dragonKnight.corrosions[0];assert.equal(current.nextUs,3450000);assert.equal(target.skillState.dragonKnightCorrosion.untilUs,8000000);replay(match,100);assert.equal(hero.skillState.dragonKnight.corrosions.length,1);replay(match,9);assert.equal(hero.skillState.dragonKnight.corrosions.length,0);
  report.cases.push("damage-watch2450ms-last-frame-profile-and-target-key805-refresh-retains-one-second-phase");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];learn(match,hero);cast(match,hero,3);kit.onAttackStart(match,hero,target);match.advance(50);match.damage(hero,target,0,"pure");assert.equal(hero.skillState.dragonKnight.corrosions.length,0);kit.onAttackStart(match,hero,target);match.damage(hero,target,0,"pure");target.hp=1500;replay(match,20);assert.equal(target.hp,150);target.hp=1;replay(match,20);assert.equal(target.hp,1);
  report.cases.push("watch2500ms-expiry-and-eh3-low-life-divisor-minus-two-nonnegative-profile");
 }
 for(const rank of [1,2,3]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];learn(match,hero);cast(match,hero,3);const edge=unit(3,1,"creep",200),outside=unit(4,1,"creep",351),mechanical=unit(5,1,"creep",150);mechanical.mechanical=true;for(const value of [edge,outside,mechanical])match.units.set(value.id,value);target.x=100*256;kit.onAttackHit(match,hero,target,{amount:10000,miss:false},10000);if(rank===3){assert.equal(target.skillState.slows[0].moveBasisPoints,3000);assert.equal(target.skillState.slows[0].attackBasisPoints,2000);assert.equal(edge.skillState.slows[0].until,60);assert.equal(mechanical.skillState.slows?.length??0,0);replay(match,60);assert.equal(target.skillState.slows.length,0);}else assert.equal(target.skillState.slows?.length??0,0);if(rank>1){const hp=edge.hp;weaponSplash(match,hero,target,{amount:10000,miss:false});assert.equal(hp-edge.hp,10000);assert.equal(outside.hp,outside.maxHp);}else assert.equal(match.blueprint(hero).splash,null);
 }
 report.cases.push("green-no-splash-red-blue-native-weapon-radii-and-blue-only-misc30move20ias-three-second-organic-frost");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,3];learn(match,hero);cast(match,hero,3);const other=unit(3,0,"hero",0);other.key="dragonKnight";other.skills=[0,0,0,2];match.players.push(other);match.units.set(3,other);learn(match,other);cast(match,other,3);kit.onAttackStart(match,hero,target);match.damage(hero,target,0,"pure");match.advance(10);kit.onAttackStart(match,other,target);match.damage(other,target,0,"pure");assert.equal(hero.skillState.dragonKnight.corrosions.length,1);assert.equal(other.skillState.dragonKnight.corrosions.length,0);assert.equal(target.skillState.dragonKnightCorrosion.source,hero.id);replay(match,100);assert.equal(hero.skillState.dragonKnight.corrosions.length,1);replay(match,9);assert.equal(hero.skillState.dragonKnight.corrosions.length,1);replay(match,1);assert.equal(hero.skillState.dragonKnight.corrosions.length,0);
  report.cases.push("two-dragon-owners-original-target-key805-refresh-keeps-first-timer-source-and-replay");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){const {match,hero,target}=fixture();hero.skills=skills;learn(match,hero);const order=kit.aiOrder(match,hero,target);assert.equal(order.arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);}
 report.cases.push("all-active-ai-command-types-native-visibility-and-pure-presentation");report.passed=true;
}finally{await writeFile(new URL("hooks.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
