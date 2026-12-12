import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {isLocustUnit,isMagicImmune,isOrganicUnit,hasUnitAbility}from "../spell-protection.mjs";
import {heroIllusionDefinition,heroIllusionDamage}from "../hero-illusions.mjs";
import {transport}from "../unit-position.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.terrorblade??={serial:0,images:[],flashes:[],bolts:[],form:null,transition:null};
}

function ability(match,slot){
 return match.data.abilities[match.data.heroes.terrorblade.abilities[slot]];
}

function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}

function legal(match,hero,target,slot){
 if(!target||target===hero||target.hp<=0||target.invulnerable||target.kind==="structure"||isLocustUnit(match,target)||!isOrganicUnit(match,target)||!match.visibleTo(hero.team,target))return false;
 const native=match.blueprint(target);
 if(native.unitTypes?.includes("structure")||native.targetTypes?.includes("structure"))return false;
 if(slot===0)return hero.team!==target.team&&!isMagicImmune(match,target);
 return slot===3&&(target.kind==="hero"||native.unitTypes?.includes("hero"))&&(target.team===hero.team||!isMagicImmune(match,target));
}

function art(match,slot,part){
 const spell=ability(match,slot);
 return slot===3?spell[part]:spell.image[part];
}

function flash(match,hero,slot,part,point){
 const current=state(hero),effect=art(match,slot,part);
 current.flashes.push({serial:++current.serial,slot,part,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(effect.modelDurationMs)});
}

function slow(match,hero,target,entry){
 const spell=ability(match,0);
 if(spell.excludedTypes.includes(match.blueprint(target).id))return;
 entry.slow=true;
 for(const id of [spell.slowBook,spell.markerAbility,spell.slowAbility,spell.buff.id])add(target,id);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:spell.slowAbility,buff:spell.buff.id,token:entry.token,stackGroup:spell.buff.id,
  until:entry.until,moveBasisPoints:spell.moveSlowBasisPoints,attackBasisPoints:spell.attackSlowBasisPoints});
}

function removeSlow(match,target,entry){
 if(!entry.slow||!target)return;
 entry.slow=false;
 const spell=ability(match,0);
 target.skillState.slows=(target.skillState.slows??[]).filter(modifier=>modifier.token!==entry.token);
 if(!target.skillState.slows.some(modifier=>modifier.buff===spell.buff.id&&modifier.until>match.frame)){
  for(const id of [spell.slowBook,spell.markerAbility,spell.slowAbility,spell.buff.id])remove(target,id);
 }
}

function conjurePoint(match,hero){
 const radius=hero.radius*2+12,guest={...hero,id:match.nextId};
 for(let i=0;i<8;i++){
  const angle=hero.facing/1000+Math.PI/2+i*Math.PI/4;
  const x=hero.x+Math.round(Math.cos(angle)*radius*fixed),y=hero.y+Math.round(Math.sin(angle)*radius*fixed);
  if(match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
 }
 return [hero.x/fixed,hero.y/fixed];
}

function mirror(match,hero,target,slot,rank){
 const current=state(hero),spell=ability(match,slot),profile=spell.image,serial=++current.serial;
 const native=match.blueprint(target),heroType=target.kind==="hero"||native.unitTypes?.includes("hero");
 const definition=heroIllusionDefinition(match,target,rank),durationMs=heroType?rank.durationMs:rank.unitDurationMs;
 if(!heroType)definition.unitTypes=[...(native.unitTypes??[])];
 if(slot===0){
  definition.nativeAbilityIds=[...new Set([...(definition.nativeAbilityIds??[]),spell.locust])];
  definition.moveSpeed=spell.speed;
 }
 const point=slot===0?[target.x/fixed,target.y/fixed]:conjurePoint(match,hero);
 const copy=match.spawnSummoned(hero,definition,point,{ability:profile.id,controllable:slot===1,durationMs,timedLifeBuff:profile.buff});
 Object.assign(copy,{illusion:true,hp:target.hp,maxHp:target.maxHp,mana:target.mana,maxMana:target.maxMana,level:target.level,properName:target.properName,facing:target.facing});
 copy.skillState.terrorbladeImage={slot,source:hero.id,heroType:Boolean(heroType),incomingBasisPoints:rank.incomingBasisPoints};
 const entry={serial,token:"terrorblade:"+hero.id+":"+serial,slot,id:copy.id,target:target.id,begin:match.frame,until:copy.expires};
 current.images.push(entry);
 if(slot===0){
  transport(match,copy,target.x+spell.offset[0]*fixed,target.y+spell.offset[1]*fixed);
  copy.skillState.nativeOpacityByte=spell.opacityByte;copy.order={type:"attack",target:target.id};copy.idleAggro=false;
  entry.next=match.frame+ticks(spell.periodMs);
  slow(match,hero,target,entry);
  match.emit("skillSound",{source:hero.id,target:target.id,skill:0,key:spell.soundKey,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 }
 flash(match,hero,slot,"effect",target);
 match.emit("terrorbladeImage",{source:hero.id,target:target.id,skill:slot,image:copy.id,ability:profile.id,rank:rank.rank,until:entry.until});
}

function endImage(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),copy=match.units.get(entry.id);
 if(entry.slot===0)removeSlow(match,target,entry);
 if(!copy)return;
 flash(match,hero,entry.slot,"death",copy);
 if(copy.hp>0)match.killNoReward(hero,copy,"reflection-target-death");
}

function advanceImages(match,hero,current){
 const reflect=ability(match,0);
 for(const entry of current.images){
  if(entry.done)continue;
  const copy=match.units.get(entry.id),target=match.units.get(entry.target);
  if(!copy||copy.hp<=0||entry.slot===0&&(!target||target.hp<=0)){endImage(match,hero,entry);continue;}
  if(entry.slot!==0)continue;
  if(entry.slow&&(!hasUnitAbility(match,target,reflect.buff.id)||entry.until<=match.frame))removeSlow(match,target,entry);
  if(match.frame<entry.next)continue;
  entry.next+=ticks(reflect.periodMs);
  if(copy.order?.type!=="attack"||copy.order.target!==target.id){
   match.clearOrder(copy);copy.order={type:"attack",target:target.id};
  }
  if(isMagicImmune(match,target))removeSlow(match,target,entry);
 }
 current.images=current.images.filter(entry=>!entry.done);
}

function transition(match,hero,reverse){
 const current=state(hero),spell=ability(match,2),until=match.frame+ticks(reverse?spell.exitMs:spell.enterMs);
 current.transition={reverse,begin:match.frame,until};
 hero.animationOverride={sequence:"morph",begin:match.frame,until,loop:false};
}

function beginMorph(match,hero,rank){
 const current=state(hero),spell=ability(match,2);
 current.form={rank:rank.rank,begin:match.frame,until:match.frame+ticks(rank.durationMs)};
 add(hero,spell.buff.id);
 transition(match,hero,false);
 match.unitBodies.invalidate();
}

function clearTransition(hero,current){
 if(hero.animationOverride?.sequence==="morph"&&hero.animationOverride.begin===current.transition?.begin)delete hero.animationOverride;
 current.transition=null;
}

function endMorph(match,hero,death){
 const current=state(hero);
 current.form=null;remove(hero,ability(match,2).buff.id);
 clearTransition(hero,current);
 if(!death)transition(match,hero,true);
 match.unitBodies.invalidate();
}

function unitDefinition(match,hero,base){
 const current=hero.skillState?.terrorblade;
 if(!current)return base;
 if(current.form){
  const form=ability(match,2).forms[current.form.rank-1];
  return {...base,...form,animationProperties:current.transition?base.animationProperties:form.animationProperties};
 }
 if(current.transition?.reverse)return {...base,animationProperties:["alternate"]};
 return base;
}

function bolt(match,hero,from,to){
 const current=state(hero),spell=ability(match,3);
 current.bolts.push({serial:++current.serial,x:from.x,y:from.y,target:to.id,source:from.id,begin:match.frame,
  facing:Math.round(Math.atan2(to.y-from.y,to.x-from.x)*1000),speed:spell.missile.speed});
}

function sunder(match,hero,target,rank){
 const spell=ability(match,3),casterBefore=hero.hp,targetBefore=target.hp;
 const casterNext=Math.round(hero.maxHp*targetBefore/target.maxHp);
 const targetNext=Math.round(target.maxHp*casterBefore/hero.maxHp);
 hero.hp=Math.max(casterNext,Math.round(hero.maxHp*spell.casterMinimumBasisPoints/10000));
 target.hp=targetNext;
 if(target.hp>spell.targetGuardHundredths&&target.hp*10000<rank.cutoffBasisPoints*target.maxHp)target.hp=Math.round(target.maxHp*rank.replacementBasisPoints/10000);
 bolt(match,hero,target,hero);bolt(match,hero,hero,target);
 match.emit("terrorbladeSunder",{source:hero.id,target:target.id,skill:3,rank:rank.rank,casterBefore,targetBefore,casterAfter:hero.hp,targetAfter:target.hp});
}

function advanceBolts(match,hero,current){
 const spell=ability(match,3);
 for(const entry of current.bolts){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0){entry.done=true;continue;}
  const dx=target.x-entry.x,dy=target.y-entry.y,distance=Math.round(Math.hypot(dx,dy)),step=Math.round(entry.speed*fixed/20);
  entry.facing=Math.round(Math.atan2(dy,dx)*1000);
  if(distance<=step){
   entry.done=true;
   flash(match,hero,3,"impact",target);
   if(!target.invulnerable&&!isMagicImmune(match,target))applyStun(match,target,spell.stunMs,spell.stunBuff);
  }else{
   entry.x+=Math.round(dx*step/distance);entry.y+=Math.round(dy*step/distance);
  }
 }
 current.bolts=current.bolts.filter(entry=>!entry.done);
}

function visuals(match,hero){
 const current=hero.skillState?.terrorblade,result=[];
 if(!current)return result;
 const prefix="terrorblade:"+hero.id+":",definition=ability(match,0);
 for(const entry of current.flashes){
  const effect=art(match,entry.slot,entry.part);
  result.push({kind:"ground",key:prefix+entry.serial,skill:entry.slot,source:hero.id,target:0,model:effect.model,sequence:effect.sequence,loop:false,x:entry.x,y:entry.y,begin:entry.begin,until:entry.until});
 }
 for(const entry of current.images){
  if(entry.done||!entry.slow)continue;
  const target=match.units.get(entry.target);
  if(!target?.hp)continue;
  const effects=[[definition.marker,definition.marker.attachment],...definition.attachments.map(point=>[definition.buff,point])];
  for(const [index,[effect,attachment]]of effects.entries()){
   const stand=entry.begin+ticks(effect.nativeSequences.birth.durationMs),born=match.frame>=stand;
   result.push({kind:"attachment",key:prefix+entry.serial+":"+index+":"+born,source:hero.id,target:target.id,skill:0,model:effect.model,
    sequence:born?"stand":"birth",loop:born,deathOnRemove:born,attachment,begin:born?stand:entry.begin,until:entry.until,x:target.x,y:target.y});
  }
 }
 for(const entry of current.bolts){
  const spell=ability(match,3);
  result.push({kind:"projectile",key:prefix+entry.serial,source:entry.source,target:0,skill:3,x:entry.x,y:entry.y,height:60,facingMilliRadians:entry.facing,
   model:spell.missile.model,sequence:spell.missile.sequence,loop:true,begin:entry.begin,until:match.frame+1});
 }
 return result;
}

export const terrorbladeKit={
 target(slot){return ["unit","none","none","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===1)return true;
  if(slot===2)return !hero.skillState?.terrorblade?.form;
  return legal(match,hero,target,slot);
 },
 unitDefinition,
 modifySummonDamage(match,hero,source,target,amount,type){
  const image=target.skillState?.terrorbladeImage;
  if(!image)return amount;
  return image.heroType?heroIllusionDamage(amount,type,image.incomingBasisPoints):Math.floor(amount*image.incomingBasisPoints/10000);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)mirror(match,hero,match.units.get(order.target),0,rank);
  if(order.arg===1)mirror(match,hero,hero,1,rank);
  if(order.arg===2)beginMorph(match,hero,rank);
  if(order.arg===3)sunder(match,hero,match.units.get(order.target),rank);
 },
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   const current=hero?.skillState?.terrorblade;if(!current)continue;
   if(hero===unit&&(current.form||current.transition))endMorph(match,hero,true);
   for(const entry of current.images)if(entry.id===unit.id||entry.slot===0&&entry.target===unit.id)endImage(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.terrorblade;
  if(!current)return;
  if(current.transition?.until<=match.frame)clearTransition(hero,current);
  if(current.form&&(current.form.until<=match.frame||!hasUnitAbility(match,hero,ability(match,2).buff.id)))endMorph(match,hero,hero.hp<=0);
  if(current.images.length)advanceImages(match,hero,current);
  if(current.bolts.length)advanceBolts(match,hero,current);
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor;
  if(hero.skills[3]&&hero.hp*2<=hero.maxHp&&target.hp*hero.maxHp>hero.hp*target.maxHp&&within(hero,target,match.rank(hero,3).castRange)&&match.canCast(hero,3,target))return {actor,type:"cast",arg:3,target:target.id};
  if(hero.skills[0]&&within(hero,target,match.rank(hero,0).castRange)&&match.canCast(hero,0,target))return {actor,type:"cast",arg:0,target:target.id};
  for(const slot of [2,1])if(hero.skills[slot]&&match.canCast(hero,slot)&&within(hero,target,ability(match,2).forms[0].range))return {actor,type:"cast",arg:slot,target:0};
  return null;
 },
 visuals,
};
