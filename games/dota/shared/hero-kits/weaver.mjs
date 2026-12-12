import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {applyTimedLife} from "../unit-entry.mjs";
import {isInvisible} from "../detection.mjs";
import {stoneSkinDamage} from "../native-damage.mjs";
import {setAbilityCooldown} from "../cooldowns.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";

function ability(match,slot){
 return match.data.abilities[match.data.heroes.weaver.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.weaver??={history:[],swarms:[],attached:[],effects:[],sequence:0,wind:null,pulse:null,extra:null,manaCorrection:null};
}

function within(left,right,radius){
 const dx=right.x-left.x,dy=right.y-left.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}

function grant(unit,id,level=1){
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=level;
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 for(const owner of [unit,unit.skillState]){
  if(!owner)continue;
  for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities","abilityLevels","nativeAbilityLevels"]){
   const values=owner[key];
   if(Array.isArray(values))owner[key]=values.filter(value=>value!==id);
   else if(values&&typeof values==="object")delete values[id];
  }
 }
}

function effect(match,hero,target,slot,art){
 const current=state(hero),sequence=art.nativeSequences.death?"death":art.sequence;
 current.effects.push({serial:++current.sequence,slot,target:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs),sequence});
}

function hiddenFromSwarm(match,hero,target,spell){
 return !match.visibleTo(hero.team,target)&&(isInvisible(match,target)||spell.invisibilityIds.some(id=>hasUnitAbility(match,target,id)));
}

function swarmVictim(match,hero,unit,spell){
 if(unit.hp<=0||unit.team===hero.team||unit.kind==="structure"||unit.removed||isLocustUnit(match,unit)||hasUnitAbility(match,unit,spell.excludeId))return false;
 const definition=match.blueprint(unit);
 if(definition.unitTypes?.includes("structure")||definition.targetTypes?.includes("structure"))return false;
 if((unit.ancient||definition.unitTypes?.includes("ancient"))&&!spell.permittedAncients.includes(definition.id))return false;
 return unit.skillState?.nativeIntegers?.[spell.attachmentKey]!==1&&!hiddenFromSwarm(match,hero,unit,spell);
}

function move(point,flight,bounds){
 point.x=Math.max(bounds[0]*fixed,Math.min(bounds[2]*fixed,point.x+flight.dx));
 point.y=Math.max(bounds[1]*fixed,Math.min(bounds[3]*fixed,point.y+flight.dy));
}

function launchSwarm(match,hero,order,rank){
 const spell=ability(match,0),angle=Math.atan2(order.y*fixed-hero.y,order.x*fixed-hero.x);
 const flight={x:hero.x,y:hero.y,dx:Math.round(spell.step*fixed*Math.cos(angle)),dy:Math.round(spell.step*fixed*Math.sin(angle)),nextMs:match.frame*50+spell.periodMs,steps:0,units:[]};
 const definition=match.data.summonedUnits[rank.parasite];
 for(let i=0;i<spell.count;i++){
  const xy=[hero.x/fixed+match.random(-spell.spread,spell.spread),hero.y/fixed+match.random(-spell.spread,spell.spread)];
  const unit=match.spawnSummoned(hero,definition,xy,{ability:spell.id,controllable:false});
  unit.invulnerable=true;
  unit.idleAggro=false;
  unit.facing=Math.round(angle*1000);
  flight.units.push(unit.id);
 }
 state(hero).swarms.push(flight);
}

function removeParasite(match,hero,entry,spell){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),unit=match.units.get(entry.unit);
 if(target){
  remove(target,spell.armorId);
  target.skillState.nativeIntegers[spell.attachmentKey]=2;
  if(target.skillState.armorBonuses)target.skillState.armorBonuses=target.skillState.armorBonuses.filter(bonus=>bonus.source!==entry.unit||bonus.ability!==spell.armorId);
 }
 state(hero).attached=state(hero).attached.filter(item=>item!==entry);
 if(unit?.hp>0)match.killNoReward(hero,unit,"swarm-end");
}

function follow(match,hero,entry,spell){
 const unit=match.units.get(entry.unit),target=match.units.get(entry.target);
 if(!unit?.hp||!target?.hp||hiddenFromSwarm(match,hero,target,spell)){
  removeParasite(match,hero,entry,spell);
  return;
 }
 unit.x=target.x-spell.offset*fixed;
 unit.y=target.y-spell.offset*fixed;
 if(entry.evaluations%spell.orderPeriod===0)match.forceAttack(unit,target);
}

function latch(match,hero,unit,target,spell){
 grant(target,spell.armorId);
 target.skillState.nativeIntegers??={};
 target.skillState.nativeIntegers[spell.attachmentKey]=1;
 unit.invulnerable=false;
 unit.removedNativeAbilities=[...(unit.removedNativeAbilities??[]),spell.invulnerableId];
 const entry={unit:unit.id,target:target.id,evaluations:0,rank:1,nextMs:match.frame*50+spell.followMs};
 state(hero).attached.push(entry);
 follow(match,hero,entry,spell);
 const rank=spell.levels[hero.skills[0]-1];
 applyTimedLife(match,unit,rank.lifetimeMs,spell.lifeBuff);
 match.emit("weaverLatch",{source:hero.id,unit:unit.id,target:target.id,skill:0,until:unit.expires});
}

function moveSwarm(match,hero,flight,spell){
 flight.nextMs+=spell.periodMs;
 flight.steps++;
 if(flight.steps>spell.steps){
  for(const id of flight.units)match.killNoReward(hero,match.units.get(id),"swarm-flight-expired");
  flight.units=[];
  return;
 }
 move(flight,flight,spell.mapBounds);
 const targets=[...match.units.values()].filter(unit=>within(flight,unit,spell.radius)&&swarmVictim(match,hero,unit,spell)).sort((a,b)=>a.id-b.id);
 flight.units=flight.units.filter(id=>{
  const unit=match.units.get(id);
  if(!unit?.hp)return false;
  move(unit,flight,spell.mapBounds);
  const victim=targets.shift();
  if(!victim)return true;
  latch(match,hero,unit,victim,spell);
  return false;
 });
}

function swarmTick(match,hero,current){
 if(!current.attached.length&&!current.swarms.length)return;
 const spell=ability(match,0),now=match.frame*50;
 for(const entry of current.attached){
  if(entry.done||entry.nextMs>now)continue;
  entry.nextMs+=spell.followMs;
  entry.evaluations++;
  follow(match,hero,entry,spell);
 }
 for(const flight of current.swarms)while(flight.units.length&&flight.nextMs<=now)moveSwarm(match,hero,flight,spell);
 current.swarms=current.swarms.filter(flight=>flight.units.length);
}

function strike(match,hero,unit,target,entry,spell){
 entry.rank=Math.min(spell.armorRanks.length,entry.rank+1);
 grant(target,spell.armorId,entry.rank);
 const bonuses=target.skillState.armorBonuses??=[];
 target.skillState.armorBonuses=bonuses.filter(bonus=>bonus.ability!==spell.armorId);
 target.skillState.armorBonuses.push({source:unit.id,ability:spell.armorId,armorHundredths:spell.armorRanks[entry.rank-1],until:unit.expires,dispellable:false});
 effect(match,hero,target,0,spell.strike);
}

function endWind(match,hero){
 const current=state(hero),wind=current.wind;
 if(!wind)return;
 const spell=ability(match,1),values=hero.skillState;
 remove(hero,spell.buff.id);
 values.invisibility=values.invisibility.filter(row=>row.source!==hero.id||row.ability!==spell.id);
 values.speedBonuses=values.speedBonuses.filter(row=>row.source!==hero.id||row.ability!==spell.id);
 if(wind.ownsPhasing&&values.unitCollisionPhasingUntil===wind.until){
  if(wind.previousUntil>match.frame)values.unitCollisionPhasingUntil=wind.previousUntil;
  else delete values.unitCollisionPhasingUntil;
 }
 current.wind=null;
 match.unitBodies.invalidate();
}

function breakWind(match,hero){
 if(hero.key==="weaver"&&hero.skillState?.weaver?.wind?.fadeAt<=match.frame)endWind(match,hero);
}

function castWind(match,hero,rank){
 const spell=ability(match,1),current=state(hero),until=match.frame+ticks(rank.durationMs);
 endWind(match,hero);
 grant(hero,spell.buff.id);
 grant(hero,spell.pulseId,rank.rank);
 current.wind={fadeAt:match.frame+ticks(rank.fadeMs),until};
 current.pulse={rank:rank.rank,nextMs:match.frame*50+rank.pulseMs,pollAt:match.frame+ticks(spell.pollMs),hit:[]};
 hero.skillState.invisibility??=[];
 hero.skillState.invisibility.push({source:hero.id,ability:spell.id,enabled:false,until});
 hero.skillState.speedBonuses??=[];
 hero.skillState.speedBonuses.push({source:hero.id,buff:spell.buff.id,ability:spell.id,moveBasisPoints:rank.speedBasisPoints,until});
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:1,key:"weaverWindWalk"});
}

function launchPulse(match,hero,target,spell,rank){
 const projectile=spell.projectile;
 match.effects.push({kind:"spell",source:hero.id,target:target.id,skill:1,rank:rank.rank,ability:spell.pulseId,projectile,amount:rank.damageHundredths,x:hero.x,y:hero.y,begin:match.frame,at:match.frame+1,homing:projectile.homing,speed:projectile.speed,stepMs:50,travelMs:0});
}

function windTick(match,hero,current){
 const wind=current.wind,pulse=current.pulse;
 if(!wind&&!pulse&&!current.marks?.length)return;
 const spell=ability(match,1);
 if(wind){
  if(hero.hp<=0||match.frame>=wind.until||!hasUnitAbility(match,hero,spell.buff.id))endWind(match,hero);
  else if(match.frame>=wind.fadeAt&&!wind.faded){
   const entry=hero.skillState.invisibility.find(value=>value.source===hero.id&&value.ability===spell.id);
   if(entry)entry.enabled=true;
   wind.faded=true;
   wind.previousUntil=hero.skillState.unitCollisionPhasingUntil??0;
   wind.ownsPhasing=wind.previousUntil<wind.until;
   if(wind.ownsPhasing)hero.skillState.unitCollisionPhasingUntil=wind.until;
   match.unitBodies.invalidate();
  }
 }
 if(current.marks)current.marks=current.marks.filter(mark=>{
  const target=match.units.get(mark.target);
  if(target?.hp>0&&match.frame<mark.until)return true;
  if(target)remove(target,spell.marker.id);
  return false;
 });
 if(!pulse)return;
 if(hero.hp<=0||pulse.pollAt<=match.frame&&!hasUnitAbility(match,hero,spell.buff.id)){
  remove(hero,spell.pulseId);
  current.pulse=null;
  return;
 }
 if(match.frame>=pulse.pollAt)pulse.pollAt+=ticks(spell.pollMs);
 const rank=spell.levels[pulse.rank-1];
 while(pulse.nextMs<=match.frame*50){
  pulse.nextMs+=rank.pulseMs;
  for(const target of match.units.values()){
   if(target.team===hero.team||target.hp<=0||target.kind==="structure"||target.invulnerable||pulse.hit.includes(target.id)||!within(hero,target,rank.radius))continue;
   if(!isOrganicUnit(match,target)||isLocustUnit(match,target)||isMagicImmune(match,target)||hasUnitAbility(match,target,spell.marker.id))continue;
   pulse.hit.push(target.id);
   launchPulse(match,hero,target,spell,rank);
  }
 }
}

function updateHistory(match,hero,current){
 const spell=ability(match,3);
 if(current.manaCorrection?.at<=match.frame){
  hero.mana=Math.min(hero.maxMana,current.manaCorrection.mana);
  current.manaCorrection=null;
 }
 current.nextSample??=match.started+ticks(spell.intervalMs);
 if(match.frame<current.nextSample)return;
 current.nextSample+=ticks(spell.intervalMs);
 current.history.push({x:hero.x,y:hero.y,hp:hero.hp,mana:hero.mana});
 if(current.history.length>spell.historySlots)current.history.shift();
}

function cleanse(hero,spell){
 const removed=new Set(spell.removeAbilities),values=hero.skillState;
 for(const field of ["slows","armorBonuses","attackBonuses","attackPercentBonuses","disarms","roots","hexes","sleeps","silences"]){
  if(!values[field])continue;
  values[field]=values[field].filter(row=>{
   if(removed.has(row.buff)||removed.has(row.ability))return false;
   if(!row.buff||row.dispellable===false||row.positive===true)return true;
   if(field==="armorBonuses"&&row.armorHundredths>=0||field==="attackBonuses"&&row.damageHundredths>=0||field==="attackPercentBonuses"&&row.damageBasisPoints>=0)return true;
   removed.add(row.buff);
   return false;
  });
 }
 if(removed.has(hero.stunBuff)){hero.stunUntil=0;hero.stunBuffUntil=0;delete hero.stunBuff;}
 if(removed.has(hero.sleepBuff)){hero.sleepUntil=0;delete hero.sleepBuff;}
 hero.slowUntil=0;
 hero.attackSlowUntil=0;
 for(const id of removed)remove(hero,id);
}

function savedState(match,hero){
 const spell=ability(match,3),current=state(hero);
 if(current.history.length<spell.historySlots||hero.hp<=spell.minimumLife)return null;
 const saved=current.history[spell.recordSlot-1];
 return saved.hp>spell.minimumLife?saved:null;
}

function timeLapse(match,hero){
 const spell=ability(match,3),saved=savedState(match,hero);
 if(!saved)return;
 effect(match,hero,hero,3,spell.effect);
 match.forcePosition(hero,saved.x,saved.y);
 hero.hp=Math.min(hero.maxHp,saved.hp);
 hero.mana=Math.min(hero.maxMana,Math.max(spell.minimumMana,saved.mana));
 cleanse(hero,spell);
 state(hero).manaCorrection={at:match.frame+Math.max(1,ticks(spell.manaDelayMs)),mana:hero.mana};
 match.emit("weaverTimeLapse",{source:hero.id,skill:3,x:hero.x,y:hero.y});
}

function geminate(match,hero,target,hit){
 const current=state(hero),spell=ability(match,2);
 if(current.releasing){
  const variant=spell.variants[current.releasing-1];
  hit.projectile=variant.projectile;
  hit.weaverGeminate={rank:current.releasing,ability:variant.id};
  return;
 }
 if(!hero.skills[2]||hero.illusion||hero.isIllusion||hero.order?.type!=="attack"||hero.order.target!==target.id||hero.cooldowns[2]>match.frame||hit.secondary||hit.attackAbility)return;
 const rank=spell.levels[hero.skills[2]-1];
 if(!within(hero,target,rank.castRange))return;
 setAbilityCooldown(hero,2,match.frame,match.frame+ticks(rank.cooldownMs));
 current.extra={at:match.frame+1,rank:rank.rank,target:target.id};
}

function extraAttack(match,hero,current){
 const extra=current.extra;
 if(!extra||match.frame<extra.at)return;
 current.extra=null;
 const target=match.units.get(extra.target);
 if(hero.hp<=0||!target||!match.visibleTo(hero.team,target))return;
 current.releasing=extra.rank;
 try{
  if(match.launchAttack(hero,target))match.emit("weaverGeminate",{source:hero.id,target:target.id,rank:extra.rank,skill:2});
 }finally{
  delete current.releasing;
 }
}

function retreat(match,hero){
 const saved=savedState(match,hero);
 if(saved&&saved.hp>hero.hp&&match.canCast(hero,3))return {actor:hero.actor,type:"cast",arg:3};
 if(match.canCast(hero,1))return {actor:hero.actor,type:"cast",arg:1};
 return null;
}

export const weaverKit={
 target(slot){return ["point","none","passive","none"][slot];},
 canCast(match,hero,slot){return slot===0||slot===1||slot===3;},
 onAttackStart:breakWind,
 onSpellStart:breakWind,
 onAttackRoll:geminate,
 onCast(match,hero,order,rank){
  if(order.arg===0)launchSwarm(match,hero,order,rank);
  if(order.arg===1)castWind(match,hero,rank);
  if(order.arg===3)timeLapse(match,hero);
 },
 onImpact(match,hero,target,hit){
  if(hit.skill!==1||!target?.hp||target.invulnerable||isMagicImmune(match,target))return;
  const spell=ability(match,1),current=state(hero);
  grant(target,spell.marker.id);
  current.marks??=[];
  current.marks.push({target:target.id,until:match.frame+ticks(spell.levels[hit.rank-1].markerMs)});
  match.damage(hero,target,hit.amount,"magic",{origin:"script",attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_MAGIC",attack:false,ranged:true});
 },
 modifySummonDamage(match,hero,source,target,amount,type,options){
  const spell=ability(match,0);
  if(target.ability!==spell.id||amount<=0||options.origin!=="weapon"||!options.attack)return amount;
  const block=spell.damageBlock[source.kind==="hero"?"hero":"other"];
  return stoneSkinDamage(amount,block.reduction,block.minimum);
 },
 onDamage(match,source,target){
  for(const hero of match.players){
   if(hero?.key!=="weaver")continue;
   for(const entry of hero.skillState.weaver?.attached??[]){
    if(entry.target!==target.id)continue;
    entry.evaluations++;
    if(entry.unit===source?.id)strike(match,hero,source,target,entry,ability(match,0));
   }
  }
 },
 onUnitDeath(match,killer,target){
  for(const hero of match.players){
   if(hero?.key!=="weaver")continue;
   const current=hero.skillState?.weaver;
   if(!current)continue;
   if(target===hero){
    endWind(match,hero);
    current.extra=null;
    current.pulse=null;
    remove(hero,ability(match,1).pulseId);
   }
   for(const entry of current.attached)if(entry.target===target.id||entry.unit===target.id)removeParasite(match,hero,entry,ability(match,0));
  }
 },
 onTick(match,hero){
  const current=state(hero);
  if(!hero.illusion&&!hero.isIllusion)updateHistory(match,hero,current);
  swarmTick(match,hero,current);
  windTick(match,hero,current);
  extraAttack(match,hero,current);
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(hero.hp*3<hero.maxHp)return retreat(match,hero);
  if(!target||!match.visibleTo(hero.team,target)||target.team===hero.team)return null;
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,1)&&within(hero,target,match.rank(hero,1).radius))return {actor:hero.actor,type:"cast",arg:1};
  return null;
 },
 retreatAiOrder:retreat,
 visuals(match,hero){
  return (hero.skillState?.weaver?.effects??[]).map(entry=>{
   const target=entry.slot===0?match.units.get(entry.target):null;
   const spell=ability(match,entry.slot),art=entry.slot===0?spell.strike:spell.effect;
   return {kind:target?"attachment":"ground",key:"weaver:"+hero.id+":"+entry.serial,source:hero.id,target:target?.id??0,x:entry.x,y:entry.y,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,allowDead:true};
  });
 },
};
