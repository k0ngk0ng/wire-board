import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {applyStun}from "../status.mjs";
import {changeNativeAttributes,nativeAttributeAdjustments}from "../native-attributes.mjs";
import {heroIllusionDefinition,heroIllusionDamage}from "../hero-illusions.mjs";
import {transport}from "../unit-position.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.morphling??={serial:0,wave:null,shots:[],flashes:[],replica:null,automatic:null,lastOrder:0,tint:null,nextTint:0};
}

function ability(match,slot){
 const definition=match.data.heroes.morphling;
 return match.data.abilities[slot<4?definition.abilities[slot]:definition.auxiliaryAbilities.find(entry=>entry.command===slot).abilityId];
}

function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}

function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function tint(match,hero,current){
 const settings=match.data.heroes.morphling.tint;
 if(!current.nextTint)current.nextTint=match.frame+ticks(settings.periodMs);
 if(current.nextTint>match.frame)return;
 current.nextTint+=ticks(settings.periodMs);
 if(hero.hp<=0||current.wave)return;
 const stats=match.stats(hero),percent=Math.max(settings.minimum,Math.min(100,settings.base+settings.perDifference*(stats.AGI-stats.STR)));
 const [low,high]=settings.transparency,noise=(Math.imul(match.frame+hero.id,1664525)+1013904223)>>>0;
 const opacity=Math.floor((100-low-(high-low)*(noise%10000)/10000)*255/100);
 current.tint=Array(3).fill(Math.floor(percent*255/100));hero.skillState.nativeOpacityByte=opacity;
}

function flash(match,hero,slot,point){
 const current=state(hero),art=slot===1?ability(match,slot).impact:ability(match,slot).effect;
 current.flashes.push({serial:++current.serial,slot,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function waveEnd(match,hero){
 const current=hero.skillState?.morphling,entry=current?.wave;
 if(!entry)return;
 current.wave=null;
 hero.skillState.nativeOpacityByte=255;
 hero.skillState.nativeBooleans[ability(match,0).flag]=false;
 hero.invulnerable=false;hero.pathingDisabled=false;
 if(hero.hp>0&&!hero.order)hero.idleAggro=entry.idle;
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function wave(match,hero,order){
 const current=state(hero),spell=ability(match,0),target=order.target?match.units.get(order.target):worldPoint(order.x,order.y);
 const dx=target.x-hero.x,dy=target.y-hero.y,angle=Math.atan2(dy,dx);
 current.wave={x:hero.x,y:hero.y,dx:Math.round(spell.step*fixed*Math.cos(angle)),dy:Math.round(spell.step*fixed*Math.sin(angle)),
  remaining:Math.max(spell.minimumSteps,Math.floor(Math.hypot(dx,dy)/(spell.step*fixed))),nextMs:match.frame*50+spell.periodMs,members:[],idle:hero.idleAggro};
 current.tint=null;hero.skillState.nativeOpacityByte=0;
 hero.skillState.nativeBooleans??={};hero.skillState.nativeBooleans[spell.flag]=true;
 hero.invulnerable=true;hero.pathingDisabled=true;hero.idleAggro=false;
 match.unitBodies.invalidate();match.disjoint(hero);
 match.emit("selectUnit",{source:hero.id,target:hero.id,audienceActor:hero.actor,additive:true});
}

function advanceWave(match,hero,current){
 const spell=ability(match,0),[left,bottom,right,top]=spell.boundsFixed;
 const entry=current.wave;
 while(current.wave===entry&&entry.nextMs<=match.frame*50){
  const rank=spell.levels[hero.skills[0]-1];
  for(const unit of [...match.units.values()]){
   if(unit.hp<=0||unit.team===hero.team||unit.kind==="structure"||entry.members.includes(unit.id)||!within(hero,unit,spell.radius))continue;
   if(hasUnitAbility(match,unit,spell.excludedAbility)||isLocustUnit(match,unit)||match.blueprint(unit).targetTypes?.includes("structure"))continue;
   entry.members.push(unit.id);
   const amount=match.damage(hero,unit,rank.damageHundredths,"magic",spell.damageProfile);
   match.emit("morphlingWaveHit",{source:hero.id,target:unit.id,skill:0,amount,raw:rank.damageHundredths,atMs:entry.nextMs});
  }
  flash(match,hero,0,hero);
  entry.x+=entry.dx;entry.y+=entry.dy;entry.nextMs+=spell.periodMs;
  hero.x=Math.max(left,Math.min(right,entry.x));hero.y=Math.max(bottom,Math.min(top,entry.y));
  match.vision.updated=-1;match.unitBodies.invalidate();
  if(--entry.remaining===0)waveEnd(match,hero);
 }
}

function ratio(numerator,denominator){
 const scale=Math.max(1,denominator)*2;
 return {value:Math.max(0,Math.min(scale,numerator*2-denominator)),scale};
}

function adaptiveStrike(match,hero,target,rank){
 const spell=ability(match,1);
 if(match.blueprint(target).id===spell.excludedType||captureSpellBlock(match,hero,target,1))return;
 const current=state(hero),stats=match.stats(hero),damage=ratio(stats.AGI,stats.STR),control=ratio(stats.STR,stats.AGI);
 const adjusted=spell.minimumDamageBasisPoints*damage.scale+(rank.maximumDamageBasisPoints-spell.minimumDamageBasisPoints)*damage.value;
 const raw=rank.baseHundredths+Math.round(adjusted*stats.AGI/(100*damage.scale));
 const stun=spell.minimumStunMs*control.scale+(rank.maximumStunMs-spell.minimumStunMs)*control.value;
 const tier=spell.tiers.findLast(entry=>entry.minimumMs*control.scale<=stun)??spell.tiers[0];
 const stunMs=target.kind==="hero"?tier.stunMs:tier.unitStunMs;
 const pushFixed=spell.push[0]*fixed+Math.round((spell.push[1]-spell.push[0])*fixed*control.value/control.scale);
 const angle=Math.atan2(target.y-hero.y,target.x-hero.x);
 const x=target.x+Math.round(pushFixed*Math.cos(angle)),y=target.y+Math.round(pushFixed*Math.sin(angle));
 current.shots.push({serial:++current.serial,x:hero.x,y:hero.y,target:target.id,begin:match.frame,facing:Math.round(angle*1000)});
 transport(match,target,x,y);match.killTreesInSquare(x,y,spell.treeSquare);
 const amount=match.damage(hero,target,raw,"magic",spell.damageProfile);
 if(target.hp>0&&!isMagicImmune(match,target))applyStun(match,target,stunMs,spell.stunBuff);
 const hundredths=Math.floor(stun/(control.scale*10));
 const text="+"+Math.floor(raw/100)+" +"+Math.floor(hundredths/100)+"."+String(hundredths%100).padStart(2,"0");
 match.emit("morphlingAdaptiveStrike",{source:hero.id,target:target.id,skill:1,raw,amount,stunMs,pushFixed,tier:tier.rank,text,floatingText:spell.floatingText});
}

function advanceShots(match,hero,current){
 const spell=ability(match,1),step=Math.round(spell.missile.speed*fixed/20);
 for(const shot of current.shots){
  const target=match.units.get(shot.target);
  if(!target||target.hp<=0){shot.done=true;continue;}
  const dx=target.x-shot.x,dy=target.y-shot.y,distance=Math.round(Math.hypot(dx,dy));
  shot.facing=Math.round(Math.atan2(dy,dx)*1000);
  if(distance<=step){
   shot.done=true;flash(match,hero,1,target);
  }else{
   shot.x+=Math.round(step*dx/distance);shot.y+=Math.round(step*dy/distance);
  }
 }
 current.shots=current.shots.filter(shot=>!shot.done);
}

function baseAttribute(match,hero,key){
 const definition=match.data.heroes.morphling;
 return definition.attributesLevel1[key]+Math.floor((hero.level-1)*definition.attributeGainHundredths[key]/100)+nativeAttributeAdjustments(hero)[key];
}

function change(match,hero,agi,str){
 if(!changeNativeAttributes(hero,{AGI:agi,STR:str}))throw Error("Invalid Morph attribute transfer");
 const life=str*match.data.heroes.morphling.hpPerStrength*100;
 hero.maxHp=Math.max(100,hero.maxHp+life);
 if(hero.hp>0)hero.hp=Math.min(hero.maxHp,Math.max(Math.min(100,hero.hp),hero.hp+life));
}

function transfer(match,hero,slot,automatic){
 const definition=ability(match,slot),rank=definition.levels[hero.skills[2]-1],cost=automatic?rank.autoCostHundredths:rank.manualCostHundredths;
 const agility=slot===5,donor=baseAttribute(match,hero,agility?"STR":"AGI");
 if(hero.hp<=0||hero.mana<cost||donor<=definition.donorFloor)return false;
 const amount=agility?definition.transfer:-definition.transfer;
 hero.mana-=cost;change(match,hero,amount,-amount);
 match.emit("morphlingTransfer",{source:hero.id,skill:slot,automatic,manaHundredths:cost,agility:amount,strength:-amount});
 return true;
}

function automaticOrder(match,hero,slot,enabled){
 if(![5,6].includes(slot)||!hero.skills[2]||typeof enabled!=="boolean")return false;
 const current=state(hero),definition=ability(match,slot);
 for(const command of [5,6])remove(hero,ability(match,command).visualAbility);
 current.lastOrder=enabled?definition.orders.on:definition.orders.off;
 current.automatic=null;
 if(enabled){
  const rate=definition.levels[hero.skills[2]-1].transfersPerSecond;
  current.automatic={slot,rate,begin:match.frame,count:0};
  add(hero,definition.visualAbility);
 }
 return true;
}

function advanceMorph(match,hero,entry){
 const elapsed=(match.frame-entry.begin)*entry.rate;
 while(elapsed>=(entry.count+1)*20){
  entry.count++;
  transfer(match,hero,entry.slot,true);
 }
}

function replicate(match,hero,target,rank){
 const current=state(hero),spell=ability(match,3),definition=heroIllusionDefinition(match,target,rank);
 const copy=match.spawnSummoned(hero,definition,[hero.x/fixed,hero.y/fixed],{ability:spell.id,controllable:true,durationMs:rank.durationMs,timedLifeBuff:spell.buff});
 Object.assign(copy,{illusion:true,playerColor:target.playerColor,level:target.level,properName:target.properName,facing:target.facing,hp:target.hp,maxHp:target.maxHp,mana:target.mana,maxMana:target.maxMana});
 copy.skillState.morphlingImage={source:hero.id,incomingBasisPoints:rank.incomingBasisPoints};
 hero.skillState.nativeHandles??={};hero.skillState.nativeHandles[spell.targetKey]=target.id;hero.skillState.nativeHandles[spell.imageKey]=copy.id;
 add(hero,spell.returnAbility);
 current.replica={id:copy.id,next:match.frame+ticks(spell.periodMs),count:Math.floor(rank.durationMs/spell.periodMs)-1};
 match.emit("morphlingReplica",{source:hero.id,target:target.id,skill:3,image:copy.id,rank:rank.rank,until:copy.expires});
}

function endReplica(match,hero){
 const current=hero.skillState?.morphling,entry=current?.replica;
 if(!entry)return;
 current.replica=null;
 const copy=match.units.get(entry.id),spell=ability(match,3);
 remove(hero,spell.returnAbility);
 if(copy){
  flash(match,hero,7,copy);
  match.clearOrder(copy,"removed");match.units.delete(copy.id);match.unitBodies.invalidate();match.vision.updated=-1;
 }
 delete hero.skillState.nativeHandles[spell.imageKey];
}

function moveToReplica(match,hero){
 const current=state(hero),copy=match.units.get(current.replica?.id);
 if(!copy||copy.hp<=0)return;
 const x=copy.x,y=copy.y;
 flash(match,hero,7,hero);
 match.killNoReward(hero,copy,"replicate-return");
 match.forcePosition(hero,x,y);
 match.emit("cameraPan",{source:hero.id,audienceActor:hero.actor,x:Math.round(x/fixed),y:Math.round(y/fixed),minimumDistance:0});
 match.clearOrder(hero);
}

function advanceReplica(match,hero,current){
 const entry=current.replica,copy=match.units.get(entry.id),definition=ability(match,3);
 if(!copy||copy.hp<=0||hero.hp<=0){endReplica(match,hero);return;}
 if(entry.next>match.frame||copy.expires<=match.frame)return;
 entry.next+=ticks(definition.periodMs);entry.count--;
 for(const target of [hero,copy])match.emit("morphlingReplicaTime",{source:hero.id,target:target.id,skill:3,audienceActor:hero.actor,text:String(entry.count),floatingText:definition.countdown});
}

function visuals(match,hero){
 const current=hero.skillState?.morphling,result=[];
 if(!current)return result;
 const prefix="morphling:"+hero.id+":";
 for(const entry of current.flashes){
  const spell=ability(match,entry.slot),art=entry.slot===1?spell.impact:spell.effect;
  result.push({kind:"ground",source:hero.id,target:0,key:prefix+entry.serial,skill:entry.slot,x:entry.x,y:entry.y,begin:entry.begin,until:entry.until,model:art.model,sequence:art.sequence,loop:false});
 }
 for(const shot of current.shots){
  const art=ability(match,1).missile;
  result.push({kind:"projectile",source:hero.id,target:0,key:prefix+shot.serial,skill:1,x:shot.x,y:shot.y,height:65,facingMilliRadians:shot.facing,begin:shot.begin,until:match.frame+1,model:art.model,sequence:art.sequence,loop:false});
 }
 const auto=current.automatic;
 if(auto&&hero.hp>0){
  const art=ability(match,auto.slot).effect,stand=auto.begin+ticks(art.nativeSequences.birth.durationMs),born=match.frame>=stand;
  result.push({kind:"attachment",source:hero.id,target:hero.id,key:prefix+"morph:"+auto.slot+":"+auto.begin+":"+born,skill:auto.slot,x:hero.x,y:hero.y,
   model:art.model,attachment:art.attachment,begin:born?stand:auto.begin,until:Number.MAX_SAFE_INTEGER,sequence:born?"stand":"birth",loop:born,deathOnRemove:born});
 }
 return result;
}

export const morphlingKit={
 target(slot){return ["unit-or-point","unit","none","unit",null,"none","none","none"][slot];},
 unitDefinition(match,hero,base){
  const tint=hero.skillState?.morphling?.tint;
  return tint?{...base,vertexColor:tint}:base;
 },
 abilityAvailable(match,hero,slot){
  const active=Boolean(hero.skillState?.morphling?.replica);
  if(slot===2)return false;
  if(slot===3){
   const spell=ability(match,3),disabled=hero.skillState?.nativeIntegers?.[spell.disableKey]??0;
   return !active&&(disabled===0||disabled===spell.availableValue);
  }
  if(slot===7)return active;
  return true;
 },
 canCast(match,hero,slot,target){
  if(slot===7)return Boolean(hero.skillState?.morphling?.replica);
  if(slot===0&&!target)return true;
  if(!target||target.hp<=0||target.invulnerable||!match.visibleTo(hero.team,target)||isLocustUnit(match,target)||target.kind==="structure")return false;
  if(slot===3)return target!==hero&&(target.kind==="hero"||match.blueprint(target).unitTypes?.includes("hero"))&&(target.ownerActor??target.actor)!==hero.actor;
  return [0,1].includes(slot)&&target.team!==hero.team&&isOrganicUnit(match,target)&&!isMagicImmune(match,target);
 },
 modifySummonDamage(match,hero,source,target,amount,type){
  const record=target.skillState?.morphlingImage;
  return record?heroIllusionDamage(amount,type,record.incomingBasisPoints):amount;
 },
 onLearn(match,hero,slot){
  if(slot!==2||hero.illusion)return;
  const bonus=ability(match,2).levels[hero.skills[2]-1].bonus;
  change(match,hero,bonus,bonus);add(hero,ability(match,6).id);
 },
 autocastState(match,hero,slot){return [5,6].includes(slot)?{enabled:hero.skillState?.morphling?.automatic?.slot===slot}:null;},
 onAutocastOrder:automaticOrder,
 onAbilityOrder(match,hero,slot){
  if(![5,6].includes(slot)||!hero.skills[2])return false;
  if(state(hero).lastOrder!==ability(match,slot).manualExcludedOrder)transfer(match,hero,slot,false);
  return true;
 },
 onSpellEffect(match,caster,event){
  if(caster.key==="morphling"&&caster.skillState?.morphling?.wave&&[ability(match,0).interrupt,0].includes(event.ability))waveEnd(match,caster);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)wave(match,hero,order);
  if(order.arg===1)adaptiveStrike(match,hero,match.units.get(order.target),rank);
  if(order.arg===3)replicate(match,hero,match.units.get(order.target),rank);
  if(order.arg===7)moveToReplica(match,hero);
 },
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   const current=hero?.skillState?.morphling;
   if(!current)continue;
   if(hero===unit)waveEnd(match,hero);
   if(hero===unit||current.replica?.id===unit.id)endReplica(match,hero);
  }
 },
 onTick(match,hero){
  const current=state(hero);
  tint(match,hero,current);
  if(current.automatic)advanceMorph(match,hero,current.automatic);
  if(current.wave)advanceWave(match,hero,current);
  if(current.shots.length)advanceShots(match,hero,current);
  if(current.replica)advanceReplica(match,hero,current);
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||hero.skillState?.morphling?.wave)return null;
  const actor=hero.actor;
  for(const slot of [3,1,0]){
   if(!hero.skills[slot]||!within(hero,target,match.rank(hero,slot).castRange)||!match.canCast(hero,slot,slot?target:undefined))continue;
   return slot?{actor,type:"cast",arg:slot,target:target.id}:{actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  if(hero.skills[2]){
   const command=hero.hp*2<hero.maxHp?6:5,active=hero.skillState?.morphling?.automatic;
   if(active&&(hero.mana<ability(match,active.slot).levels[hero.skills[2]-1].autoCostHundredths||baseAttribute(match,hero,active.slot===5?"STR":"AGI")<=10))return {actor,type:"autocastOff",arg:active.slot};
   if(!active&&baseAttribute(match,hero,command===5?"STR":"AGI")>10&&hero.mana>ability(match,command).levels[hero.skills[2]-1].autoCostHundredths)return {actor,type:"autocastOn",arg:command};
  }
  return null;
 },
 visuals,
};
