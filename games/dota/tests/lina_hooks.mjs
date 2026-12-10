import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {updateSpells}from "../shared/spells.mjs";

const base=new URL("../../../.local/dota/validation/lina/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Lina callbacks with explicit AOsh geometry, ANin clock, Ablo grouping and AOcl timing profiles",cases:[],nativeRuntimeObserved:false};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {linaKit:kit}=await import("../shared/hero-kits/lina.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{lina:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"lina":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"H004":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"]}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],reveals:[],events:[],deaths:[]};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return team===value.team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];value.nextPath=0;},
   rank(value,slot,requested){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[(requested??value.skills[slot])-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type,options){if(!victim||victim.hp<=0||victim.invulnerable)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type,options});return amount;},
   impact(hit){const source=this.units.get(hit.source),victim=this.units.get(hit.target);if(source&&victim)kit.onImpact(this,source,victim,hit,this.rank(source,hit.skill,hit.rank));},
   killNoReward(source,victim,reason){victim.hp=0;this.deaths.push({killer:source?.id??null,victim:victim.id,definition:victim.definition,reason});},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);updateSpells(this);const due=this.effects.filter(value=>value.at<=this.frame);this.effects=this.effects.filter(value=>value.at>this.frame);for(const hit of due)this.impact(hit);}},
   snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,reveals:this.reveals,events:this.events,deaths:this.deaths});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target,point){const rank=match.rank(hero,slot),order={arg:slot,target:target?.id??0,x:point?.[0]??0,y:point?.[1]??0};if(kit.onCastStart(match,hero,order,rank)===false)return false;kit.onSpellEffect(match,hero,{kind:"hero",slot,target:target?.id??0,ability:rank.scepter?"A09Z":data.heroes.lina.abilities[slot]});kit.onCast(match,hero,order,rank);return true;}
 function soulSpell(match,hero,ability="A01F"){kit.onSpellEffect(match,hero,{kind:"hero",ability,slot:0,target:0});}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.x=600*256;const far=unit(3,1,"hero",1000),outside=unit(4,1,"hero",1001),immune=unit(5,1,"hero",100),mechanical=unit(6,1,"creep",100),ally=unit(7,0,"creep",100);immune.magicImmune=true;mechanical.definition.unitTypes=["mechanical"];
  for(const value of [far,outside,immune,mechanical,ally])match.units.set(value.id,value);cast(match,hero,0,null,[800,0]);assert.equal(target.hp,target.maxHp);match.advance(3);assert.equal(target.hp,target.maxHp);const replay=fixture(match.snapshot()).match;hero.skills[0]=4;replay.players[0].skills[0]=4;hero.hp=0;replay.players[0].hp=0;match.advance(30);replay.advance(30);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.maxHp-target.hp,[110,180,250,320][rank-1]*75);assert.equal(far.maxHp-far.hp,[110,180,250,320][rank-1]*75);for(const value of [outside,immune,mechanical,ally])assert.equal(value.hp,value.maxHp);assert.equal(match.events.filter(value=>value.kind==="damage"&&value.target===target.id).length,1);
 }
 report.cases.push("four-rank-declared-aosh-swept-width-profile-travel-single-hit-filters-captured-rank-and-caster-death-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.x=600*256;target.hidden=true;target.invisible=true;cast(match,hero,0,null,[800,0]);match.advance(4);target.x=400*256;match.advance(30);assert.equal(target.maxHp-target.hp,8250);assert(kit.visuals(match,hero).every(value=>value.model!==data.abilities.A01F.projectile.model));
  report.cases.push("moving-hidden-invisible-dragon-victim-keeps-profile-hit-once-and-original-projectile-release");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];target.x=225*256;const outside=unit(3,1,"hero",226),air=unit(4,1,"hero",20),mechanical=unit(5,1,"hero",20),immune=unit(6,1,"hero",20);air.definition.targetTypes=["air"];mechanical.definition.unitTypes=["mechanical"];immune.magicImmune=true;for(const value of [outside,air,mechanical,immune])match.units.set(value.id,value);
  cast(match,hero,1,null,[0,0]);hero.hp=0;match.advance(9);assert.equal(target.hp,target.maxHp);const replay=fixture(match.snapshot()).match;match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.maxHp-target.hp,[120,160,200,240][rank-1]*75);assert.equal(target.stunUntil,110+ticks([1600,1900,2200,2500][rank-1]));for(const value of [outside,air,mechanical,immune])assert.equal(value.hp,value.maxHp);match.advance(40);assert.equal(match.deaths.length,1);assert.equal(match.deaths[0].killer,null);assert.equal(match.deaths[0].definition.id,"e00T");assert.equal(match.reveals.length,0);assert(kit.visuals(match,hero).some(value=>value.kind==="ground"&&value.model===data.abilities.A027.effect.model));
 }
 report.cases.push("four-rank-lsa500ms-ground225-boundaries-stun-caster-death-and-two-second-null-killer-infernal");
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=rank;
  for(let stack=1;stack<=4;stack++){soulSpell(match,hero);const active=hero.skillState.lina.soulBuffs;assert.equal(active.length,1);assert.equal(active[0].stack,Math.min(stack,3));const stage=data.abilities.A18X.ranks[rank-1].stages[Math.min(stack,3)-1];assert(hero.skillState.buffs.includes(stage.buff.id));assert.equal(hero.skillState.speedBonuses[0].attackBasisPoints,stage.attackBasisPoints);assert.equal(hero.skillState.speedBonuses[0].moveBasisPoints,stage.moveBasisPoints);}
  const hands=kit.visuals(match,hero).filter(value=>value.model===data.abilities.A18X.ranks[rank-1].stages[2].buff.model&&value.sequence!=="death");assert.deepEqual(hands.map(value=>value.attachment).sort(),["hand,left","hand,right"]);match.advance(199);assert.equal(hero.skillState.lina.soulBuffs.length,1);const replay=fixture(match.snapshot()).match;match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());assert.equal(hero.skillState.lina.soulBuffs.length,0);assert.equal(hero.skillState.speedBonuses.length,0);
 }
 report.cases.push("four-rank-twelve-native-bloodlust-graph-stages-cap-refresh-ten-second-expiry-dual-hands-and-replay");
 {
  const {match,hero}=fixture();hero.skills=[0,0,1,0];hero.illusion=true;kit.onLearn(match,hero,2);soulSpell(match,hero);assert.equal(hero.skillState.lina.soulBuffs.length,0);hero.illusion=false;kit.onLearn(match,hero,2);soulSpell(match,hero,"fixture-item");assert.equal(hero.skillState.lina.soulBuffs.length,0);soulSpell(match,hero);hero.skillState.buffs=[];hero.skillState.speedBonuses=[];match.advance();assert.equal(hero.skillState.lina.soulBuffs.length,0);soulSpell(match,hero);assert.equal(hero.skillState.lina.soulBuffs[0].stack,1);
  soulSpell(match,hero);soulSpell(match,hero);const old=hero.skillState.lina.soulBuffs[0].buff;hero.skills[2]=2;kit.onLearn(match,hero,2);assert.equal(hero.skillState.lina.soulBuffs[0].buff,old);soulSpell(match,hero);assert.equal(hero.skillState.lina.soulBuffs.length,2);assert(hero.skillState.lina.soulBuffs.some(value=>value.rank===1&&value.stack===3));assert(hero.skillState.lina.soulBuffs.some(value=>value.rank===2&&value.stack===1));
  report.cases.push("real-first-learn-four-id-filter-purge-restart-and-explicit-unmatched-rank-marker-profile");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];target.x=300*256;if(scepter)hero.inventory=[{id:"I0AY"}];const raw=JSON.stringify(data.abilities.A01P.levels[rank-1]);cast(match,hero,3,target);assert.equal(target.maxHp-target.hp,scepter?[450,675,950][rank-1]*100:0);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="CLPB"&&value.settings.width===50));if(scepter)hero.inventory=[];else hero.inventory=[{id:"I0AY"}];const replay=fixture(match.snapshot()).match;match.advance(20);replay.advance(20);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.maxHp-target.hp,[450,675,950][rank-1]*(scepter?100:75));assert.equal(JSON.stringify(data.abilities.A01P.levels[rank-1]),raw);
 }
 report.cases.push("three-rank-normal-flight-vs-immediate-scepter-p6i7-no-double-damage-and-midflight-item-change-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,1];kit.onLearn(match,hero,2);target.buffs=["B014"];assert(kit.canCast(match,hero,3,target));assert.equal(cast(match,hero,3,target),false);assert.equal(hero.skillState.lina.soulBuffs.length,0);assert(match.events.some(value=>value.kind==="interfaceError"&&value.lifetimeMs===2000&&value.audienceActor===0));hero.inventory=[{id:"I0AY"}];assert(cast(match,hero,3,target));assert.equal(target.maxHp-target.hp,45000);assert.equal(hero.skillState.lina.soulBuffs.length,1);
  target.buffs=["B0BI"];const hp=target.hp;cast(match,hero,3,target);match.advance(20);assert.equal(target.hp,hp);assert.equal(hero.skillState.lina.soulBuffs[0].stack,2);assert(match.events.some(value=>value.kind==="spellBlock"));
  report.cases.push("normal-only-rki-start-cancel-owner-error-and-scepter-immune-vs-nni-with-accepted-spell-soul-proc");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.inventory=[{id:"I0AY"}];target.abilities=["Aetl"];cast(match,hero,3,target);assert.equal(target.maxHp-target.hp,33750);const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  report.cases.push("source-p6i7-ethereal-magic-branch-and-pure-original-effect-query");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture();hero.skills=skills;const order=kit.aiOrder(match,hero,target);assert.equal(order.arg,slot);assert.equal(order.type,slot===3?"cast":"groundCast");target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);
 }
 report.cases.push("all-active-ai-orders-use-visibility-and-legal-native-target-modes");
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
