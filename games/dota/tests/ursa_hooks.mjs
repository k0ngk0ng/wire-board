import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/ursa/",import.meta.url);await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived classic Ursa native objects and exact O24/O54/OF4 watch/bit/timer profiles",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {ursaKit:kit}=await import("../shared/hero-kits/ursa.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{ursa:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"ursa":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"Huth":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],armorType:"hero"}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],events:[]};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.order=null;value.windup=null;value.route=[];},rank(value,slot){return data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];},canCast(value,slot){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot);},
   damage(source,target,raw,type){if(target.hp<=0||target.invulnerable)return 0;const amount=type==="magic"&&target.kind==="hero"?Math.floor(raw*75/100):raw;target.hp=Math.max(0,target.hp-amount);kit.onDamage(this,source,target,amount,type);this.emit("damage",{source:source.id,target:target.id,amount,type});if(target.hp<=0)kit.onUnitDeath(this,source,target);return amount;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);}},snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,events:this.events});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot){kit.onSpellEffect(match,hero,{kind:"hero",slot,target:0,ability:data.heroes.ursa.abilities[slot]});kit.onCast(match,hero,{arg:slot,target:0},match.rank(hero,slot));}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 function bonus(hero,group){return hero.skillState.attackBonuses?.find(value=>value.ability===group)?.damageHundredths??0;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.x=385*256;const outside=unit(3,1,"hero",385),air=unit(4,1,"hero",100),mechanical=unit(5,1,"creep",100),immune=unit(6,1,"hero",100),ally=unit(7,0,"hero",100);outside.x++;air.definition.targetTypes=["air"];mechanical.definition.unitTypes=["mechanical"];immune.magicImmune=true;for(const value of [outside,air,mechanical,immune,ally])match.units.set(value.id,value);cast(match,hero,0);assert.equal(target.maxHp-target.hp,[90,140,190,240][rank-1]*75);assert.equal(target.skillState.slows[0].moveBasisPoints,[2500,3500,4500,5500][rank-1]);assert.equal(target.skillState.slows[0].attackSlowBasisPoints??target.skillState.slows[0].attackBasisPoints,0);for(const value of [outside,air,mechanical,immune,ally])assert.equal(value.hp,value.maxHp);replay(match,80);assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("four-rank-native-earthshock385-inclusive-adjacent-fixed-boundary-ground-organic-team-immunity-and-slow-expiry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1);assert.equal(hero.skillState.speedBonuses[0].attackBasisPoints,40000);assert(kit.visuals(match,hero).some(value=>value.model.endsWith("headhunterweaponsleft.mdx")&&value.attachment==="overhead"));for(let n=1;n<=rank+2;n++){kit.onAttackStart(match,hero,n%2?target:unit(3,0,"structure"));assert.equal(hero.skillState.ursa.overpowers.length,n===rank+2?0:1);}assert.equal(hero.skillState.speedBonuses.length,0);replay(match,4);
 }
 report.cases.push("four-rank-overpower-original-native-hidden-effect400ias-any-target-start-count-three-to-six");
 for(const reason of ["death","dispel","timer"]){const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1);if(reason==="death")kit.onUnitDeath(match,target,hero);else if(reason==="dispel")kit.onSpellEffect(match,target,{ability:data.abilities.A1P9.dispelAbilities[0],target:hero.id,kind:"item"});else{replay(match,299);assert.equal(hero.skillState.ursa.overpowers.length,1);replay(match,1);}assert.equal(hero.skillState.ursa.overpowers.length,0);assert.equal(hero.skillState.speedBonuses.length,0);}
 report.cases.push("overpower-source-owner-death-e31-purge-and-exact-fifteen-second-cleanup");
 for(const delay of [20,21]){const {match,hero}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1);match.advance(delay);hero.skills[1]=4;cast(match,hero,1);assert.equal(hero.skillState.ursa.overpowers.length,delay===20?2:1);assert.equal(hero.skillState.speedBonuses[0].attackBasisPoints,40000);}
 report.cases.push("o24-strict-greater-one-second-recast-detaches-old-watcher-without-removing-shared-abilities");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=rank;kit.onAttackStart(match,hero,target);match.damage(hero,target,10000,"physical");assert.equal(target.skillState.ursaFury.count,2);assert.equal(bonus(hero,"G41"),[1500,2000,2500,3000][rank-1]);replay(match,7);assert.equal(bonus(hero,"G41"),0);kit.onAttackStart(match,hero,target);assert.equal(bonus(hero,"G41"),[3000,4000,5000,6000][rank-1]);match.damage(hero,target,10000,"physical");assert.equal(target.skillState.ursaFury.count,3);replay(match,7);assert.equal(bonus(hero,"G41"),0);
 }
 report.cases.push("four-rank-fury-first-post-damage-two-count-and-subsequent-attacked-current-rank-cs-bonus-timers");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);kit.onAttackStart(match,hero,target);kit.onAttackStart(match,hero,target);assert.equal(hero.skillState.ursa.furyWatches.length,1);match.damage(unit(3,0),target,0,"pure");assert.equal(target.skillState.ursaFury,undefined);match.damage(hero,target,0,"pure");assert.equal(target.skillState.ursaFury.count,2);match.advance(4);kit.onAttackStart(match,hero,target);assert.equal(bonus(hero,"G41"),3000);replay(match,3);assert.equal(bonus(hero,"G41"),0);replay(match,4);assert.equal(bonus(hero,"G41"),0);kit.onAttackStart(match,hero,target);match.advance(20);match.damage(hero,target,10000,"physical");assert.equal(target.skillState.ursaFury.count,2);
  report.cases.push("source4274-guard-zero-damage-source-qualification-old310ms-reset-overwrites-new-bonus-and-one-second-watch-expiry");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);kit.onAttackStart(match,hero,target);match.damage(hero,target,1,"pure");replay(match,300);assert.equal(target.skillState.ursaFury.count,2);replay(match,20);assert.equal(target.skillState.ursaFury.count,0);kit.onAttackStart(match,hero,target);match.damage(hero,target,1,"pure");kit.onUnitDeath(match,target,hero);assert.equal(target.skillState.ursaFury.count,2);kit.onUnitDeath(match,hero,target);assert.equal(target.skillState.ursaFury.count,0);
  report.cases.push("fury-strict-fifteen-second-plus-next-poll-expiry-caster-death-preserves-target-and-widget-death-clears-it");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);kit.onAttackStart(match,hero,target);match.damage(hero,target,1,"pure");target.skillState.ursaFury.count=99;hero.skills[2]=4;match.advance(4);kit.onAttackStart(match,hero,target);assert.equal(bonus(hero,"G41"),50000);const other=unit(3,1);match.units.set(3,other);match.advance(4);kit.onAttackStart(match,hero,other);match.damage(hero,other,1,"pure");assert.equal(other.skillState.ursaFury.count,2);assert.equal(target.skillState.ursaFury.count,99);
  report.cases.push("fury-current-learned-step-cap500-and-independent-target-wounds");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];hero.hp=100000;cast(match,hero,3);assert.equal(bonus(hero,"G21"),0);match.advance(4);kit.onAttackStart(match,hero,target);assert.equal(bonus(hero,"G21"),0);replay(match,1);assert.equal(bonus(hero,"G21"),[4900,6000,7000][rank-1]);hero.hp=50000;kit.onSpellEffect(match,target,{ability:"unrelated",target:0,kind:"hero"});assert.equal(bonus(hero,"G21"),[2400,3000,3500][rank-1]);const hands=kit.visuals(match,hero).filter(value=>value.model.endsWith("bloodlusttarget.mdx")&&value.sequence!=="death");assert.deepEqual(hands.map(value=>value.attachment).sort(),["hand,left","hand,right"]);replay(match,300);assert.equal(bonus(hero,"G21"),0);
 }
 report.cases.push("three-rank-enrage-source250ms-not-attack-start-current-life-f32-r2i-any-spell-refresh-original-dual-hands-and-expiry");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];cast(match,hero,3);for(const [hp,expected]of [[1024000,51100],[1026000,0],[1028000,100]]){hero.hp=hp;kit.onSpellEffect(match,target,{ability:"unrelated",target:0,kind:"hero"});assert.equal(bonus(hero,"G21"),expected);}kit.onSpellEffect(match,target,{ability:data.abilities.A1P9.dispelAbilities[0],target:hero.id,kind:"item"});assert.equal(bonus(hero,"G21"),0);assert(!hero.skillState.buffs.includes("B02H"));
  report.cases.push("g21-original-nine-bit511-512-513-wrap-and-e31-buff-removal");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,1];kit.onLearn(match,hero,2);hero.hp=100000;cast(match,hero,3);match.advance(5);kit.onAttackStart(match,hero,target);match.damage(hero,target,1,"pure");assert.equal(bonus(hero,"G21"),4900);assert.equal(bonus(hero,"G41"),1500);replay(match,7);assert.equal(bonus(hero,"G41"),0);assert.equal(bonus(hero,"G21"),4900);const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  report.cases.push("native-bs-and-cs-independent-bit-groups-and-pure-original-visual-queries");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){const {match,hero,target}=fixture();hero.skills=skills;assert.equal(kit.aiOrder(match,hero,target).arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);}
 report.cases.push("all-three-active-ai-slots-share-human-target-admission-and-visible-information");report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
