import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,isWardUnit,captureSpellBlock} from "../spell-protection.mjs";
import {isHexed,isPaused} from "../status.mjs";
import {isSleeping} from "../control-effects.mjs";
import {isSilenced} from "../silence.mjs";

const now=match=>match.frame*50000;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.huskar.abilities[slot]];
const upgraded=(match,hero)=>hero.inventory.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id));
const illusion=unit=>Boolean(unit.illusion||unit.isIllusion);
const distanceSquared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const inRange=(a,b,radius)=>distanceSquared(a,b)<=(radius*fixed)**2;

function state(hero){
 hero.skillState??={};
 return hero.skillState.huskar??={serial:0,heals:[],spears:[],slows:[],effects:[],blood:null,charge:null,autocast:false};
}

function nativeAbility(unit,id,active){
 unit.nativeAbilities??=[];
 if(!active)unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 else if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
}

function buff(unit,id,active){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!active)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
 else if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function effect(match,hero,target,slot,art,persistent=true){
 const current=state(hero),serial=++current.serial;
 const until=persistent?null:match.frame+ticks(art.modelDurationMs);
 current.effects.push({serial,slot,target:target.id,art,begin:match.frame,until,release:null,x:target.x,y:target.y});
 match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,durationMs:art.modelDurationMs});
 return serial;
}

function release(match,hero,serial){
 const entry=state(hero).effects.find(active=>active.serial===serial);
 if(!entry||entry.release!==null)return;
 entry.release=match.frame;
 entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);
}

function visual(match,hero,entry){
 const target=match.units.get(entry.target);
 const art=entry.art,phases=art.nativeSequences;
 const stand=Object.keys(phases).find(key=>key.startsWith("stand"));
 let begin=entry.begin,sequence=art.sequence,loop=false;
 if(entry.release!==null){
  begin=entry.release;
  sequence="death";
 }else if(entry.until===null&&stand){
  const onset=entry.begin+ticks(phases.birth?.durationMs??0);
  if(match.frame>=onset){begin=onset;sequence=stand;loop=true;}
 }
 const properties=target===hero?match.blueprint(hero).attachmentProperties??[]:[];
 const attachment=[art.attachment,...properties.filter(value=>!art.attachment.split(" ").includes(value))].join(" ");
 return {kind:target?"attachment":"ground",key:"huskar:"+hero.id+":"+entry.serial+":"+sequence,
  source:hero.id,target:target?.id??0,skill:entry.slot,model:art.model,attachment,
  sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,allowDead:true};
}

function canTarget(match,hero,target){
 return Boolean(target&&target.hp>0&&!target.invulnerable&&target.kind!=="structure"&&!isLocustUnit(match,target)&&!isWardUnit(match,target)&&match.visibleTo(hero.team,target));
}

function spearTarget(match,hero,target){
 return Boolean(target&&target.hp>0&&target.team!==hero.team&&!target.invulnerable&&target.kind!=="structure"&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&!isLocustUnit(match,target));
}

function vitality(match,hero,target,rank){
 const definition=ability(match,0),current=state(hero);
 const serial=effect(match,hero,target,0,definition.effect);
 nativeAbility(target,definition.marker,true);
 target.skillState??={};
 target.skillState.nativeAbilityLevels??={};
 target.skillState.nativeAbilityLevels[definition.marker]=rank.rank;
 buff(target,definition.buff.id,true);
 current.heals.push({serial,target:target.id,rank:rank.rank,nextUs:now(match)+definition.periodUs,evaluations:0,remainder:0});
}

function updateVitality(match,hero,entry){
 const definition=ability(match,0),level=definition.levels[entry.rank-1];
 const target=match.units.get(entry.target);
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  entry.evaluations++;
  if(entry.evaluations>definition.evaluations||!target){
   if(target){
    nativeAbility(target,definition.marker,false);
    delete target.skillState.nativeAbilityLevels[definition.marker];
    buff(target,definition.buff.id,false);
   }
   release(match,hero,entry.serial);
   return false;
  }
  if(target.hp<=0)continue;
  const primary=target.kind==="hero"?match.stats(target)[match.blueprint(target).primary]??0:0;
  const lowLife=target.hp*10000<=target.maxHp*definition.thresholdBasisPoints;
  const basis=lowLife?level.lowBasisPoints:level.highBasisPoints;
  const numerator=entry.remainder+definition.baseHundredths*10000+primary*100*basis;
  const denominator=10000*definition.ticksPerSecond;
  const amount=Math.floor(numerator/denominator),previous=target.hp;
  target.hp=Math.min(target.hp+amount,target.maxHp);
  entry.remainder=target.hp===target.maxHp?0:numerator%denominator;
  match.emit("huskarHeal",{source:hero.id,target:target.id,skill:0,sourceAtUs:due,amount:target.hp-previous,primary,lowLife});
 }
 return true;
}

function startSpear(match,hero,target){
 const definition=ability(match,1);
 buff(target,definition.marker,true);
 if(!hasUnitAbility(match,target,definition.marker))return;
 const hp=hero.hp;
 if(hero.hp>0)hero.hp=Math.max(definition.minimumHundredths,hero.hp-definition.costHundredths);
 buff(target,definition.marker,false);
 const serial=effect(match,hero,target,1,definition.effect);
 state(hero).spears.push({serial,target:target.id,nextUs:now(match)+definition.periodUs,evaluations:0});
 match.emit("huskarSpearHit",{source:hero.id,target:target.id,skill:1,paid:hp-hero.hp,serial});
}

function updateSpear(match,hero,entry){
 const definition=ability(match,1);
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs,target=match.units.get(entry.target);
  entry.nextUs+=definition.periodUs;
  entry.evaluations++;
  if(!target||target.hp<=0||entry.evaluations>definition.evaluations){
   release(match,hero,entry.serial);
   return false;
  }
  const rank=hero.skills[1],raw=definition.levels[rank-1]?.tickHundredths??0;
  const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
  match.emit("huskarBurn",{source:hero.id,target:target.id,skill:1,sourceAtUs:due,rank,raw,amount,serial:entry.serial});
 }
 return true;
}

function updateBlood(match,hero,entry){
 if(!entry||entry.nextUs>now(match))return;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 entry.nextUs+=definition.periodUs;
 if(!rank||hero.hp<=0)return;
 const percent=Math.trunc(hero.hp*100/hero.maxHp);
 const stacks=hasUnitAbility(match,hero,definition.disabledBuff)?0:Math.max(definition.minimum,Math.min(definition.maximum,Math.floor((100-percent)/definition.stepPercent)));
 if(entry.rank!==rank.rank||entry.stacks!==stacks){
  const speed=rank.speedPerStack*stacks;
  for(const bit of definition.speedBits)nativeAbility(hero,bit.id,Boolean(speed&bit.value));
  const index=Math.floor(rank.resistancePerStack*stacks/definition.bookDivisor);
  const prior=definition.books[entry.book-1],selected=definition.books[index-1];
  if(prior){nativeAbility(hero,prior.id,false);nativeAbility(hero,prior.child,false);}
  if(selected){nativeAbility(hero,selected.id,true);nativeAbility(hero,selected.child,true);}
  hero.skillState.speedBonuses=(hero.skillState.speedBonuses??[]).filter(value=>value.ability!==definition.id);
  if(speed)hero.skillState.speedBonuses.push({source:hero.id,ability:definition.id,attackBasisPoints:speed*100,until:Number.MAX_SAFE_INTEGER});
  entry.stacks=stacks;entry.book=index;entry.rank=rank.rank;
 }
 if(percent<definition.lowLifePercent){
  if(!entry.effects.length)entry.effects=definition.effects.map(art=>effect(match,hero,hero,2,art));
 }else if(entry.effects.length){
  for(const serial of entry.effects)release(match,hero,serial);
  entry.effects=[];
 }
}

function startCharge(match,hero,target){
 if(captureSpellBlock(match,hero,target,3))return;
 const definition=ability(match,3);
 const effects=definition.chargeEffects.map(art=>effect(match,hero,hero,3,art));
 const added=definition.immunity.filter(id=>!hasUnitAbility(match,hero,id));
 for(const id of added)nativeAbility(hero,id,true);
 state(hero).charge={target:target.id,last:{x:target.x,y:target.y},effects,added,nextUs:now(match)+definition.periodUs,idleAggro:hero.idleAggro};
 hero.idleAggro=false;
 hero.pathingDisabled=true;
 hero.skillState.nativeTimeScaleMilli=definition.timeScaleMilli;
 const sequence=definition.chargeAnimation.replace(/\balternate\b\s*/ig,"").trim();
 hero.animationOverride={ability:definition.id,sequence,begin:match.frame,until:Number.MAX_SAFE_INTEGER,loop:true};
 match.unitBodies.invalidate();
}

function endCharge(match,hero,entry){
 for(const id of entry.added)nativeAbility(hero,id,false);
 for(const serial of entry.effects)release(match,hero,serial);
 hero.pathingDisabled=false;
 hero.idleAggro=entry.idleAggro;
 hero.skillState.nativeTimeScaleMilli=1000;
 if(hero.animationOverride?.ability===ability(match,3).id)delete hero.animationOverride;
 state(hero).charge=null;
 match.unitBodies.invalidate();
}

function chargeInterrupted(match,hero,definition){
 return hero.hp<=0||definition.interruptBuffs.some(id=>hasUnitAbility(match,hero,id)||hero.stunUntil>match.frame&&hero.stunBuff===id)||
  definition.interruptIntegers.some(key=>(hero.skillState.nativeIntegers?.[key]??hero.nativeIntegers?.[key])===1);
}

function slowTarget(match,hero,target,definition,rank){
 const {slow,proxy}=definition;
 const unit=match.spawnSummoned(hero,proxy,[target.x/fixed,target.y/fixed],{controllable:false,ability:slow.ability});
 unit.idleAggro=false;
 nativeAbility(unit,slow.ability,true);
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels={[slow.ability]:rank.rank};
 if(target.invulnerable||isMagicImmune(match,target))return;
 const current=state(hero);
 for(const previous of current.slows)if(previous.target===target.id)release(match,hero,previous.serial);
 current.slows=current.slows.filter(entry=>entry.target!==target.id);
 buff(target,slow.buff.id,true);
 const until=match.frame+ticks(rank.slowMs);
 target.skillState.slows=(target.skillState.slows??[]).filter(entry=>entry.buff!==slow.buff.id);
 target.skillState.slows.push({source:hero.id,ability:slow.ability,buff:slow.buff.id,stackGroup:slow.buff.id,moveBasisPoints:rank.slowBasisPoints,until});
 current.slows.push({target:target.id,serial:effect(match,hero,target,3,slow.buff),until});
}

function leapImpact(match,hero,target,due){
 const definition=ability(match,3),rank=definition.levels[hero.skills[3]-1];
 const targetBasis=upgraded(match,hero)?definition.scepter.targetBasisPoints:definition.targetBasisPoints;
 if(match.canAttack(hero,target,true)){
  match.clearOrder(hero);
  hero.order={type:"attack",target:target.id};
 }
 slowTarget(match,hero,target,definition,rank);
 const selfRaw=Math.floor(hero.hp*definition.selfBasisPoints/10000);
 const selfDamage=match.damage(hero,hero,selfRaw,"magic",definition.damageProfile);
 const targetRaw=Math.floor(target.hp*targetBasis/10000);
 const targetDamage=match.damage(hero,target,targetRaw,"magic",definition.damageProfile);
 effect(match,hero,hero,3,definition.casterEffect,false);
 effect(match,hero,target,3,definition.targetEffect,false);
 match.emit("huskarImpact",{source:hero.id,target:target.id,skill:3,sourceAtUs:due,selfRaw,selfDamage,targetRaw,targetDamage});
}

function updateCharge(match,hero){
 const entry=state(hero).charge;
 if(!entry)return;
 const definition=ability(match,3),target=match.units.get(entry.target);
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  if(!target||chargeInterrupted(match,hero,definition)||distanceSquared(target,entry.last)>(definition.displacementLimit*fixed)**2){
   endCharge(match,hero,entry);
   return;
  }
  if(distanceSquared(hero,target)<(definition.impactDistance*fixed)**2){
   endCharge(match,hero,entry);
   if(target.hp>0)leapImpact(match,hero,target,due);
   return;
  }
  const direction=Math.atan2(target.y-hero.y,target.x-hero.x),step=definition.stepDistance*fixed;
  entry.last={x:target.x,y:target.y};
  hero.pathingDisabled=true;
  match.forcePosition(hero,hero.x+Math.round(step*Math.cos(direction)),hero.y+Math.round(step*Math.sin(direction)));
  hero.facing=Math.round(direction*1000);
 }
}

export const huskarKit={
 target(slot){return slot===2?"passive":"unit";},
 canCast(match,hero,slot,target){
  if(!canTarget(match,hero,target)||hero.skillState?.huskar?.charge)return false;
  if(slot===0)return hero.team===target.team&&!target.ancient&&!match.blueprint(target).unitTypes?.includes("ancient")&&!isMagicImmune(match,target);
  if(slot===1)return spearTarget(match,hero,target);
  return slot===3&&target.team!==hero.team&&isOrganicUnit(match,target);
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank?.rank||!upgraded(match,hero))return rank;
  const id=ability(match,3).scepter.ability;
  return {...rank,...match.data.abilities[id].levels[rank.rank-1],nativeAbility:id,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot===3&&upgraded(match,hero)){
   const upgradedSpell=match.data.abilities[ability(match,3).scepter.ability];
   return {icon:upgradedSpell.icon,name:ability(match,3).name,description:upgradedSpell.description};
  }
  if(slot===1){
   const turn=ability(match,1).autocast;
   return {icon:hero.skillState?.huskar?.autocast?turn.deactivateIcon:turn.activateIcon};
  }
 },
 onLearn(match,hero,slot){
  if(hero.skills[slot]!==1||illusion(hero))return;
  if(slot===1)state(hero).autocast=ability(match,1).autocast.defaultEnabled;
  if(slot===2)state(hero).blood={nextUs:now(match)+ability(match,2).periodUs,stacks:0,book:0,rank:0,effects:[]};
 },
 attackAbility(match,hero,slot){return slot===1?{spellStart:true,spellEffect:true}:null;},
 autocastState(match,hero,slot){return slot===1?{enabled:Boolean(hero.skillState?.huskar?.autocast)}:null;},
 onAutocastOrder(match,hero,slot,enabled){if(slot!==1)return false;state(hero).autocast=enabled;return true;},
 onAttackRoll(match,hero,target,hit){
  const manual=hit.attackAbility?.command===1&&hit.attackAbility.manual;
  if(!hero.skills[1]||hit.secondary||illusion(hero)||!spearTarget(match,hero,target)||!manual&&(!hero.skillState?.huskar?.autocast||isSilenced(match,hero)))return;
  hit.huskarSpear={manual:Boolean(manual)};
  hit.projectile=ability(match,1).projectile;
 },
 onBeforeAttackDamage(match,hero,target,hit){
  if(hit.huskarSpear&&!hit.secondary&&hero.skills[1]&&spearTarget(match,hero,target))startSpear(match,hero,target);
 },
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target);
  if(order.arg===0)vitality(match,hero,target,rank);
  if(order.arg===3)startCharge(match,hero,target);
 },
 modifyIncomingDamage(match,source,target,amount,type){
  const index=target.skillState?.huskar?.blood?.book;
  if(!index||type!=="magic")return amount;
  return Math.floor(amount*ability(match,2).books[index-1].takenBasisPoints/10000);
 },
 onUnitDeath(match,killer,victim){
  const entry=victim.skillState?.huskar?.charge;
  if(entry)endCharge(match,victim,entry);
 },
 onTick(match,hero){
  const current=hero.skillState?.huskar;
  if(!current)return;
  if(current.heals.length)current.heals=current.heals.filter(entry=>updateVitality(match,hero,entry));
  if(current.spears.length)current.spears=current.spears.filter(entry=>updateSpear(match,hero,entry));
  updateBlood(match,hero,current.blood);
  updateCharge(match,hero);
  if(current.slows.length)current.slows=current.slows.filter(entry=>{
   const target=match.units.get(entry.target),id=ability(match,3).slow.buff.id;
   if(target&&target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,id))return true;
   if(target){
    buff(target,id,false);
    target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==id);
   }
   release(match,hero,entry.serial);
   return false;
  });
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until===null||entry.until>match.frame;
  });
 },
 visuals(match,hero){return (hero.skillState?.huskar?.effects??[]).filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));},
 aiOrder(match,hero,target){
  if(hero.skillState?.huskar?.charge||isHexed(match,hero)||isPaused(match,hero)||isSleeping(match,hero)||isSilenced(match,hero))return null;
  if(hero.hp*2<=hero.maxHp&&match.canCast(hero,0,hero))return {type:"cast",arg:0,target:hero.id};
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.hp*2>hero.maxHp&&target.kind==="hero"&&match.canCast(hero,3,target)&&inRange(hero,target,match.rank(hero,3).castRange))return {type:"cast",arg:3,target:target.id};
  if(match.canAutocast(hero,1)){
   const desired=hero.hp>ability(match,1).costHundredths*3;
   if(desired!==Boolean(hero.skillState?.huskar?.autocast))return {type:desired?"autocastOn":"autocastOff",arg:1};
  }
  return null;
 },
};
