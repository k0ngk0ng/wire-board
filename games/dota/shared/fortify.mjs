import {activeBattle}from "./opening.mjs";
import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility,isLocustUnit}from "./spell-protection.mjs";

function owner(match,team){
 return match.players.find(hero=>hero?.team===team&&hero.skillState?.fortify)??match.players.find(hero=>hero?.team===team);
}

export function fortifyOffer(match,actor){
 const rules=match.data.rules?.fortify;
 const hidden={visible:false,available:false,reason:"unavailable"};
 if(!rules||!activeBattle(match)||!Number.isSafeInteger(actor)||actor<0||actor>=match.players.length)return hidden;
 const hero=match.hero(actor),team=match.teamOf(actor),profile=rules.teams[team];
 if(!profile||hero?.kind!=="hero"||hero.actor!==actor||hero.team!==team||hero.illusion||hero.isIllusion)return hidden;
 const seat=profile.seats[match.playerTeams.slice(0,actor).filter(value=>value===team).length];
 const seller=match.data.rules.buyback?.sellers?.find(entry=>entry.team===team&&entry.seat===seat&&entry.id===rules.unitId);
 if(!seller||hero.playerColor!==seat)return hidden;
 const current=owner(match,team).skillState?.fortify;
 const remainingFrames=Math.max(0,(current?.cooldownUntil??0)-match.frame);
 const {abilityId,icon,disabledIcon,button,hotkey,name,tip,ubertip}=profile;
 return {
  visible:true,available:!remainingFrames,reason:remainingFrames?"cooldown":null,
  unitId:rules.unitId,seller,x:seller.x,y:seller.y,seat,team,abilityId,icon,disabledIcon,button,hotkey,name,tip,ubertip,
  cooldownBegin:remainingFrames?current.cooldownBegin:0,cooldownUntil:remainingFrames?current.cooldownUntil:0,
  cooldownFrames:ticks(rules.cooldownMs),remainingFrames,
 };
}

function eligible(match,rules,team,unit){
 if(unit.team!==team||unit.hp<=rules.minLifeExclusiveHundredths||unit.sourcePlayerId===rules.excludedOwner)return false;
 if(unit.kind!=="structure"&&unit.kind!=="summoned")return false;
 const definition=match.blueprint(unit),id=definition.type??definition.id;
 if(rules.excludedTypes.includes(id)||unit.kind==="summoned"&&!rules.dynamicStructures.includes(id)||isLocustUnit(match,unit))return false;
 const dx=unit.x-rules.center[0]*fixed,dy=unit.y-rules.center[1]*fixed;
 return dx*dx+dy*dy<=(rules.radius*fixed)**2;
}

function protect(match,rules,unit,source,until){
 const state=unit.skillState??={};
 if(state.fortification)return;
 const added=[];
 for(const id of [rules.armorAbility,rules.resistanceAbility]){
  if(hasUnitAbility(match,unit,id))continue;
  (state.buffs??=[]).push(id);
  added.push(id);
 }
 state.fortification={added,until};
 (state.armorBonuses??=[]).push({ability:rules.armorAbility,source,until,armorHundredths:rules.armorHundredths,fortify:true,dispellable:false});
 (state.spellResistances??=[]).push({ability:rules.resistanceAbility,source,until,damageTakenBasisPoints:rules.damageTakenBasisPoints,fortify:true});
}

function release(unit){
 const state=unit?.skillState,current=state?.fortification;
 if(!current)return;
 if(state.buffs)state.buffs=state.buffs.filter(id=>!current.added.includes(id));
 state.armorBonuses=state.armorBonuses.filter(entry=>!entry.fortify);
 state.spellResistances=state.spellResistances.filter(entry=>!entry.fortify);
 delete state.fortification;
}

export function fortify(match,actor){
 const offer=fortifyOffer(match,actor);
 if(!offer.available)return false;
 const rules=match.data.rules.fortify,team=offer.team,source=match.hero(actor).id;
 const state=owner(match,team).skillState.fortify??={casts:[]};
 state.cooldownBegin=match.frame;
 state.cooldownUntil=match.frame+offer.cooldownFrames;
 const cast={source,serial:match.eventId+1,begin:match.frame,until:match.frame+ticks(rules.durationMs),targets:[]};
 for(const unit of match.units.values()){
  if(!eligible(match,rules,team,unit))continue;
  protect(match,rules,unit,source,cast.until);
  cast.targets.push(unit.id);
 }
 state.casts.push(cast);
 match.emit("fortify",{source,team,actor,ability:offer.abilityId,sellerSeat:offer.seat,until:cast.until,cooldownUntil:state.cooldownUntil});
 return true;
}

export function fortifyDeath(match,unit){
 const rules=match.data.rules?.fortify;
 if(!rules||unit.hp>0||unit.kind!=="structure"&&unit.kind!=="summoned")return;
 release(unit);
 for(const hero of match.players){
  for(const cast of hero?.skillState?.fortify?.casts??[]){
   const index=cast.targets.indexOf(unit.id);
   if(index!==-1)cast.targets.splice(index,1);
  }
 }
 if(unit.kind!=="structure"||unit.role!=="tower"||!rules.teams[unit.team]?.resetTowers.includes(unit.key))return;
 const state=owner(match,unit.team)?.skillState?.fortify;
 if(!state||state.cooldownUntil<=match.frame)return;
 state.cooldownBegin=state.cooldownUntil=0;
 match.emit("fortifyReset",{source:unit.id,team:unit.team});
}

export function updateFortify(match){
 for(const hero of match.players){
  const state=hero?.skillState?.fortify;
  if(!state)continue;
  while(state.casts.length&&state.casts[0].until<=match.frame){
   const cast=state.casts.shift();
   for(const id of cast.targets){
    const unit=match.units.get(id);
    if(unit?.skillState?.fortification?.until===cast.until)release(unit);
   }
  }
  if(!state.casts.length&&state.cooldownUntil<=match.frame)delete hero.skillState.fortify;
 }
}

export function fortifyVisuals(match){
 const result=[],rules=match.data.rules?.fortify;
 if(!rules)return result;
 for(const hero of match.players){
  const state=hero?.skillState?.fortify;
  if(!state?.casts.length)continue;
  const {effect,buildings,abilityId}=rules.teams[hero.team];
  const present=new Set(match.structures.map(unit=>unit.key));
  for(const cast of state.casts){
   if(cast.until<=match.frame)continue;
   const key="fortify:"+hero.team+":"+cast.serial+":";
   const visual={
    source:cast.source,team:hero.team,ability:abilityId,model:effect.model,sequence:effect.sequence,loop:true,
    begin:cast.begin,until:cast.until,deathOnRemove:true,
   };
   for(const id of cast.targets){
    const unit=match.units.get(id);
    if(unit?.hp>0)result.push({...visual,kind:"attachment",key:key+id,target:id,attachment:effect.attachment});
   }
   for(const building of buildings){
    if(present.has(building.id))continue;
    result.push({...visual,kind:"ground",key:key+building.id,target:0,x:building.x*fixed,y:building.y*fixed,height:0,scale:building.scale});
   }
  }
 }
 return result;
}
