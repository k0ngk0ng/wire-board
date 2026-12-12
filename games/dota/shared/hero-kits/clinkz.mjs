import {distance}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit,hasUnitAbility}from "../spell-protection.mjs";

function ability(match,slot){
 return match.data.abilities[match.data.heroes.clinkz.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.clinkz??={arrows:false,autocast:false,strafe:null,wind:null,pactLife:0,pactDamage:0,pactEnds:[],effects:[],serial:0};
}

function mark(hero,id,active){
 hero.skillState??={};
 hero.skillState.buffs??=[];
 const list=hero.skillState.buffs;
 if(active){if(!list.includes(id))list.push(id);}
 else{
  for(const owner of [hero,hero.skillState])for(const key of ["abilities","nativeAbilities","buffs","nativeBuffs"]){
   const values=owner[key];
   if(Array.isArray(values)&&values.includes(id))owner[key]=values.filter(value=>value!==id);
   else if(values&&!Array.isArray(values)&&typeof values==="object")delete values[id];
  }
 }
}

function speed(hero,definition,rank,until){
 hero.skillState.speedBonuses=(hero.skillState.speedBonuses??[]).filter(entry=>entry.ability!==definition.id);
 if(until)hero.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff:definition.buff.id,until,moveBasisPoints:rank.moveBasisPoints??0,attackBasisPoints:rank.attackBasisPoints??0});
}

function clearWind(match,hero){
 const current=state(hero),old=current.wind;
 if(!old)return;
 const definition=ability(match,2);
 current.wind=null;
 for(const id of [definition.buff.id,ability(match,1).firstLearnRemoves])mark(hero,id,false);
 hero.skillState.invisibility=(hero.skillState.invisibility??[]).filter(entry=>entry.ability!==definition.id||entry.source!==hero.id);
 if(old.ownsPhasing&&hero.skillState.unitCollisionPhasingUntil===old.until){
  if(old.previousPhasingUntil>match.frame)hero.skillState.unitCollisionPhasingUntil=old.previousPhasingUntil;
  else delete hero.skillState.unitCollisionPhasingUntil;
 }
 speed(hero,definition,null,0);
 match.unitBodies.invalidate();
}

function breakConcealment(match,hero){
 if(hero.key==="clinkz"&&hero.skillState?.clinkz?.wind?.fadeAt<=match.frame)clearWind(match,hero);
}

function clearStrafe(match,hero){
 const current=state(hero);
 if(!current.strafe)return;
 const definition=ability(match,0);
 current.strafe=null;mark(hero,definition.buff.id,false);speed(hero,definition,null,0);
 if(definition.buff.nativeSequences.death)effect(match,hero,hero,0,"buff","death");
}

function arrowTarget(match,hero,target){
 return Boolean(target&&target.hp>0&&target.team!==hero.team&&!target.invulnerable&&!isLocustUnit(match,target)&&!isWardUnit(match,target));
}

function pactTarget(match,target){
 if(!target||target.hp<=0||target.kind==="hero"||target.kind==="structure"||target.kind==="roshan"||target.invulnerable||target.ancient)return false;
 const def=match.blueprint(target);
 return !def.unitTypes?.includes("ancient")&&!def.unitTypes?.includes("hero")&&!def.unitTypes?.includes("structure")&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&!isLocustUnit(match,target);
}

function nativeBonus(formula,rank,life){
 const f=Math.fround;
 const coefficient=f(f(formula.baseBasisPoints/10000)+f(f(formula.perRankBasisPoints/10000)*rank));
 return Math.trunc(f(coefficient*f(life/100)));
}

function writeBits(hero,objects,amount){
 let total=0;
 for(const object of objects){
  const active=Math.floor(amount/object.value)%2===1;
  mark(hero,object.id,active);
  if(active)total+=object.value;
 }
 return total;
}

function clearPact(match,hero){
 const definition=ability(match,3),current=state(hero);
 current.pactDamage=writeBits(hero,definition.damageBits,0);
 current.pactLife=writeBits(hero,definition.lifeBits,0);
 mark(hero,definition.marker,false);mark(hero,definition.buff.id,false);
 match.updateVitals(hero,false);
}

function effect(match,hero,target,slot,asset,phase){
 const current=state(hero),art=ability(match,slot)[asset],sequence=phase??art.sequence;
 current.effects.push({serial:++current.serial,target:target.id,x:target.x,y:target.y,slot,asset,sequence,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs)});
}

function pact(match,hero,target,rank){
 const definition=ability(match,3);
 if(!target||hero.hp<=definition.minimumCasterLifeHundredths)return;
 const type=match.blueprint(target);
 if(definition.excludedTypes.includes(type.id??type.type??target.key))return;
 const current=state(hero),life=hero.hp;
 const addedLife=nativeBonus(rank.lifeFormula,rank.rank,target.hp);
 current.pactDamage=writeBits(hero,definition.damageBits,nativeBonus(rank.damageFormula,rank.rank,target.hp));
 current.pactLife=writeBits(hero,definition.lifeBits,addedLife);
 match.updateVitals(hero,false);
 mark(hero,definition.marker,true);mark(hero,definition.buff.id,true);
 effect(match,hero,hero,3,"casterEffect");effect(match,hero,target,3,"targetEffect");
 target.hp=definition.targetLifeHundredths;
 for(const packet of definition.packets){
  match.damage(hero,target,packet.amountHundredths,packet.mode===2?"physical":"magic",{attackType:packet.attackType,damageType:packet.damageType,attack:true,ranged:true});
 }
 hero.hp=Math.min(hero.maxHp,life+addedLife*100);
 effect(match,hero,target,3,"blood");current.pactEnds.push(match.frame+ticks(definition.durationMs));
}

export const clinkzKit={
 target(slot){return ["none","unit","none","unit"][slot];},
 abilityAvailable(match,hero,slot){return slot!==1||Boolean(hero.skillState?.clinkz?.arrows);},
 attackAbility(match,hero,slot){return slot===1?{spellStart:true,spellEffect:true}:null;},
 onLearn(match,hero,slot){
  if(slot!==1||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=ability(match,1),id=definition.castAbility;
  const levels=hero.skillState.nativeAbilityLevels??={};
  const prior=levels[id]??hero.nativeAbilityLevels?.[id]??Number(hasUnitAbility(match,hero,id));
  if(!prior||hero.removedNativeAbilities?.includes(id)){
   mark(hero,id,true);
   if(hero.removedNativeAbilities)hero.removedNativeAbilities=hero.removedNativeAbilities.filter(value=>value!==id);
   if(hasUnitAbility(match,hero,definition.firstLearnRemoves)){
    clearWind(match,hero);mark(hero,definition.firstLearnRemoves,false);
   }
  }
  current.arrows=true;
  levels[id]=hero.skills[slot];
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==1||!rank.rank)return rank;
  const variant=ability(match,1).variants[0];
  return {...variant.levels[rank.rank-1],nativeRank:rank.rank,nativeAbility:variant.id};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==1||!hero.skills[slot])return;
  const definition=ability(match,1),native=definition.variants[0];
  const icon=hero.skillState?.clinkz?.autocast?definition.autocast.deactivateIcon:definition.autocast.activateIcon;
  return {icon,name:native.name,hotkey:native.hotkey,description:definition.description};
 },
 canCast(match,hero,slot,target){
  if(slot===0||slot===2)return true;
  if(!target||!match.visibleTo(hero.team,target))return false;
  return slot===1?arrowTarget(match,hero,target):slot===3&&pactTarget(match,target);
 },
 autocastState(match,hero,slot){return slot===1?{enabled:Boolean(hero.skillState?.clinkz?.autocast)}:null;},
 onAutocastOrder(match,hero,slot,enabled){if(slot!==1)return false;state(hero).autocast=enabled;return true;},
 onAttackRoll(match,hero,target,hit){
  const current=state(hero),manual=hit.attackAbility?.command===1&&hit.attackAbility.manual;
  if(!current.arrows||hit.secondary||!arrowTarget(match,hero,target)||(!manual&&!current.autocast))return;
  const native=ability(match,1).variants[0],rank=native.levels[(manual?hit.attackAbility.rank:hero.skills[1])-1];
  if(!rank)return;
  if(!manual){
   if(hero.mana<rank.mana*100)return;
   hero.mana-=rank.mana*100;
  }
  hit.clinkzArrow={rank:rank.rank,bonusDamage:rank.bonusDamage,manual:Boolean(manual)};
  hit.projectile={model:native.projectile.model,speed:native.projectile.speed,homing:native.projectile.homing};
 },
 onBeforeAttackDamage(match,hero,target,hit){
  if(!hit.secondary&&hit.clinkzArrow)hit.amount+=hit.clinkzArrow.bonusDamage*100;
 },
 onAttackStart(match,hero){breakConcealment(match,hero);},
 onSpellStart(match,hero){breakConcealment(match,hero);},
 onCast(match,hero,order,rank){
  const definition=ability(match,order.arg),current=state(hero),until=match.frame+ticks(rank.durationMs);
  if(order.arg===0){
   current.strafe={begin:match.frame,until};mark(hero,definition.buff.id,true);speed(hero,definition,rank,until);
  }else if(order.arg===2){
   clearWind(match,hero);
   current.wind={fadeAt:match.frame+ticks(rank.fadeMs),until};
   mark(hero,definition.buff.id,true);mark(hero,ability(match,1).firstLearnRemoves,true);speed(hero,definition,rank,until);
   hero.skillState.invisibility??=[];hero.skillState.invisibility.push({ability:definition.id,source:hero.id,enabled:false,until});
   match.emit("skillSound",{source:hero.id,target:hero.id,skill:2,key:"clinkzWindWalk"});
  }else if(order.arg===3)pact(match,hero,match.units.get(order.target),rank);
 },
 modifyStats(match,hero,stats){
  const current=hero.skillState?.clinkz;
  if(current){stats.hp+=current.pactLife*100;stats.min+=current.pactDamage;stats.max+=current.pactDamage;}
  return stats;
 },
 onTick(match,hero){
  const current=hero.skillState?.clinkz;if(!current)return;
  const wind=current.wind;
  if(wind){
   if(wind.until<=match.frame||!hasUnitAbility(match,hero,ability(match,2).buff.id))clearWind(match,hero);
   else if(wind.fadeAt<=match.frame){
    const entry=hero.skillState.invisibility.find(value=>value.ability===ability(match,2).id);
    if(entry&&!entry.enabled){
     entry.enabled=true;
     wind.previousPhasingUntil=hero.skillState.unitCollisionPhasingUntil??0;
     wind.ownsPhasing=wind.previousPhasingUntil<wind.until;
     if(wind.ownsPhasing)hero.skillState.unitCollisionPhasingUntil=wind.until;
     match.unitBodies.invalidate();
    }
   }
  }
  if(current.strafe&&(current.strafe.until<=match.frame||!hasUnitAbility(match,hero,ability(match,0).buff.id)))clearStrafe(match,hero);
  while(current.pactEnds.length&&current.pactEnds[0]<=match.frame){current.pactEnds.shift();clearPact(match,hero);}
  current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 onUnitDeath(match,killer,hero){
  if(hero.key!=="clinkz"||!hero.skillState?.clinkz)return;
  clearStrafe(match,hero);clearWind(match,hero);
  if(state(hero).pactEnds.length){state(hero).pactEnds=[];clearPact(match,hero);}
 },
 aiOrder(match,hero,target){
  const actor=hero.actor??hero.team;
  if(hero.skills[3]){
   const food=[...match.units.values()].filter(unit=>match.canCast(hero,3,unit)&&distance(hero,unit)<=match.rank(hero,3).castRange).sort((a,b)=>b.hp-a.hp||a.id-b.id)[0];
   if(food)return {actor,type:"cast",arg:3,target:food.id};
  }
  if(!target||!match.visibleTo(hero.team,target))return null;
  const gap=distance(hero,target);
  if(match.canCast(hero,2)&&gap>match.stats(hero).range)return {actor,type:"cast",arg:2};
  if(match.canCast(hero,0)&&gap<=match.stats(hero).range)return {actor,type:"cast",arg:0};
  if(match.canCast(hero,1,target)&&gap<=match.rank(hero,1).castRange)return {actor,type:"cast",arg:1,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.clinkz;if(!current)return [];
  const result=[];
  if(current.strafe){
   const art=ability(match,0).buff,begin=current.strafe.begin,birth=ticks(art.nativeSequences.birth?.durationMs??0);
   const sustain=art.nativeSequences.stand&&match.frame>=begin+birth;
   result.push({kind:"attachment",key:`clinkz:${hero.id}:strafe:${begin}:${sustain?"stand":"start"}`,source:hero.id,target:hero.id,skill:0,model:art.model,attachment:art.attachment,sequence:sustain?"stand":art.sequence,loop:Boolean(sustain),begin:sustain?begin+birth:begin,until:current.strafe.until});
  }
  for(const entry of current.effects){
   const ground=!match.units.has(entry.target),art=ability(match,entry.slot)[entry.asset];
   result.push({kind:ground?"ground":"attachment",key:`clinkz:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,allowDead:true});
  }
  return result;
 },
};
