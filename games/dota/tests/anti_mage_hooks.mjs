import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {armorDamage}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/validation/anti-mage/",import.meta.url);await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Anti-Mage boundary, native-role, resistance and original Blink shadow profiles",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {antiMageKit:kit}=await import("../shared/hero-kits/anti-mage.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{antiMage:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"antiMage":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,facing:0,definition:{id:id===1?"Edem":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],armorType:"hero",sight:{day:1800,night:800}}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,started:0,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],reveals:[],events:[],nav:{walkable(){return true;}}};
  Object.assign(match,{
   blueprint(value){return value.definition;},isNight(){return false;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];value.nextPath=0;},
   rank(value,slot){return data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];},canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type,options={}){if(!victim||victim.hp<=0||victim.invulnerable)return 0;let amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):type==="physical"?armorDamage(raw,victim.armor100??0):raw;if(victim.key==="antiMage")amount=kit.modifyIncomingDamage(this,source,victim,amount,type,options);victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type,options});return amount;},
   transport(value,x,y){this.clearOrder(value);value.x=x;value.y=y;return true;},disjoint(value){value.disjointGeneration=(value.disjointGeneration??0)+1;this.emit("disjoint",{target:value.id,generation:value.disjointGeneration});return value.disjointGeneration;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);}},
   snapshot(){return JSON.stringify({frame:this.frame,started:this.started,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,reveals:this.reveals,events:this.events});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target,point){const order={arg:slot,target:target?.id??0,x:point?.[0]??0,y:point?.[1]??0},rank=match.rank(hero,slot);kit.onCastStart?.(match,hero,order,rank);kit.onCast(match,hero,order,rank);}
 function hit(match,hero,target,miss=false){const event={amount:10000,miss};kit.onAttackHit(match,hero,target,event,miss?0:10000);}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.mana=target.maxMana=10000;target.armor100=1000;const hp=target.hp;hit(match,hero,target);assert.equal(target.mana,10000-[2800,4000,5200,6400][rank-1]);assert.equal(hp-target.hp,armorDamage([1680,2400,3120,3840][rank-1],1000));target.mana=1;const before=target.hp;hit(match,hero,target);assert.equal(target.mana,0);assert.equal(before-target.hp,0);hit(match,hero,target);assert.equal(target.hp,before);replay(match,4);
 }
 report.cases.push("four-rank-original-feedback-cap60percent-physical-armor-fractional-mana-and-zero-mana");
 for(const kind of ["miss","ally","structure","immune","invulnerable"]){const {match,hero,target}=fixture();hero.skills=[1,0,0,0];if(kind==="ally")target.team=0;if(kind==="structure")target.kind="structure";if(kind==="immune")target.magicImmune=true;if(kind==="invulnerable")target.invulnerable=true;const mana=target.mana;hit(match,hero,target,kind==="miss");assert.equal(target.mana,mana);}
 report.cases.push("feedback-primary-hit-miss-team-building-immunity-and-invulnerability-admission");
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1,null,[2000,0]);assert.equal(hero.x,[1000,1075,1150,1150][rank-1]*256);assert.equal(hero.y,0);assert.equal(hero.disjointGeneration,1);assert.equal(kit.presentation(match,hero).opacityByte,0);assert.equal(match.reveals[0].radius,1200);assert.equal(match.reveals[0].fly,false);assert.equal(match.reveals[0].x,0);let shadows=kit.visuals(match,hero).filter(value=>value.phase==="blinkShadow");assert.equal(shadows.length,1);assert.equal(shadows[0].kind,"unit");assert.equal(shadows[0].opacityByte,175);assert.equal(shadows[0].timeScaleMilli,500);assert.equal(shadows[0].sequence,"Spell Throw");match.advance();assert.equal(kit.presentation(match,hero).opacityByte,11);assert.equal(kit.visuals(match,hero).find(value=>value.phase==="blinkShadow").opacityByte,171);replay(match,24);assert.equal(kit.presentation(match,hero).opacityByte,255);assert.equal(match.reveals.length,0);assert(kit.visuals(match,hero).every(value=>value.phase!=="blinkShadow"));replay(match,75);assert.equal(hero.skillState.antiMage.shadows.length,0);
 }
 report.cases.push("four-rank-native-blink-ranges-generation-h06k-model30ms-curve50ms-sampling-and-five-second-remove-replay");
 for(const distance of [0,1,199,200,201,1000,1001]){const {match,hero}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,null,[distance,0]);assert.equal(hero.x,Math.max(200,Math.min(1000,distance))*256);assert.equal(hero.y,0);}
 report.cases.push("blink-minimum-maximum-equal-and-adjacent-integer-point-boundaries");
 {
  const {match,hero}=fixture();hero.skills=[0,1,0,0];match.isNight=()=>true;kit.onCastStart(match,hero,{arg:1,x:500,y:0});assert.equal(match.reveals[0].radius,800);assert.equal(kit.presentation(match,hero).opacityByte,255);match.advance(99);assert.equal(match.reveals.length,1);match.advance();assert.equal(match.reveals.length,0);assert.equal(hero.skillState.antiMage.shadows.length,0);
  report.cases.push("native-shadow-night800-start-only-canceled-cast-retains-source-until-five-second-remove");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];const hp=hero.hp;match.damage(target,hero,10000,"magic");assert.equal(hp-hero.hp,Math.floor(7500*[7400,6600,5800,5000][rank-1]/10000));const physical=hero.hp;match.damage(target,hero,10000,"physical");assert.equal(physical-hero.hp,10000);const pure=hero.hp;match.damage(target,hero,10000,"pure");assert.equal(pure-hero.hp,10000);replay(match,4);
 }
 report.cases.push("four-rank-aidd-multiplicative-after-hero-resistance-only-magic-not-counterspell");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];target.maxMana=100000;target.mana=50000;const edge=unit(3,1,"hero",625),outside=unit(4,1,"hero",626),hidden=unit(5,1,"hero",110),noMana=unit(6,1,"creep",120),mechanical=unit(7,1,"creep",130),immune=unit(8,1,"hero",140),ancient=unit(9,1,"creep",150);hidden.hidden=true;hidden.invisible=true;noMana.mana=noMana.maxMana=0;mechanical.definition.unitTypes=["mechanical"];immune.magicImmune=true;ancient.definition.unitTypes=["ancient"];for(const value of [edge,outside,hidden,noMana,mechanical,immune,ancient])match.units.set(value.id,value);cast(match,hero,3,target);assert.equal(target.maxHp-target.hp,[22500,31875,41250][rank-1]);assert.equal(edge.maxHp-edge.hp,[22500,31875,41250][rank-1]);assert.equal(hidden.maxHp-hidden.hp,[22500,31875,41250][rank-1]);for(const value of [noMana,mechanical])assert.equal(value.maxHp-value.hp,[30000,42500,55000][rank-1]);for(const value of [outside,immune,ancient])assert.equal(value.hp,value.maxHp);assert.equal(target.stunUntil,5);assert.equal(edge.stunUntil,0);const damage=match.events.find(value=>value.kind==="damage");assert.equal(damage.options.damageType,"DAMAGE_TYPE_FIRE");target.mana=target.maxMana;replay(match,10);assert.equal(target.maxHp-target.hp,[22500,31875,41250][rank-1]);assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A2WE.scriptEffects[2].model));
 }
 report.cases.push("three-rank-qn2-captured-deficit525-inclusive-c51-hidden-mechanical-no-mana-filters-and-primary-only250ms-stun");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.mana=target.maxMana=0;cast(match,hero,3,target);assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,5);target.stunUntil=0;target.buffs=["B0BI"];cast(match,hero,3,target);assert.equal(target.stunUntil,0);assert(match.events.some(value=>value.kind==="spellBlock"));
  report.cases.push("no-mana-primary-remains-legal-zero-damage-ministun-and-nni-stops-entire-qn2");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.magicImmune=true;target.mana=0;const neighbor=unit(3,1,"hero",150);match.units.set(3,neighbor);assert(kit.canCast(match,hero,3,target));cast(match,hero,3,target);assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,5);assert.equal(neighbor.maxHp-neighbor.hp,45000);
  report.cases.push("immune-primary-keeps-original-target-owned-dd1-stun-and-valid-neighbor-damage-profile");
 }
 for(const [skills,slot,distance]of [[[0,1,0,0],1,800],[[0,0,0,1],3,100]]){const {match,hero,target}=fixture();hero.skills=skills;target.x=distance*256;target.mana=0;assert.equal(kit.aiOrder(match,hero,target).arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);}
 report.cases.push("both-active-native-ai-target-modes-legality-visibility-and-pure-presentation");
 {const {match,hero}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,null,[500,0]);const snapshot=match.snapshot();kit.visuals(match,hero);kit.presentation(match,hero);assert.equal(match.snapshot(),snapshot);}
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
