import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {applyDisarm}from "./disarm.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isWardUnit}from "./spell-protection.mjs";

function active(match,id){
 return match.data.itemCatalog[id].active;
}

function state(unit){
 unit.skillState??={};
 return unit.skillState.veilItems??={sequence:0,wind:null,ghost:null,slow:null,strike:null,shots:[],effects:[]};
}

function mark(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function integer(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function updateOpacity(unit,current){
 const skill=unit.skillState;
 if(current.ghost||current.wind?.hidden){
  if(skill.nativeOpacityByte===undefined){current.ownsOpacity=true;skill.nativeOpacityByte=127;}
 }else if(current.ownsOpacity){
  if(skill.nativeOpacityByte===127)delete skill.nativeOpacityByte;
  delete current.ownsOpacity;
 }
}

function effect(match,unit,entry,name,attachment,local){
 const current=state(unit),art=active(match,entry.id)[name];
 current.effects.push({serial:++current.sequence,id:entry.id,name,attachment,local,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function endWind(match,unit,current){
 const entry=current.wind;
 if(!entry)return;
 current.wind=null;
 const definition=active(match,entry.id),skill=unit.skillState;
 remove(unit,definition.buff);
 skill.invisibility=(skill.invisibility??[]).filter(value=>value.token!==entry.token);
 updateOpacity(unit,current);
 if(!unit.idleAggro&&entry.idleAggro)unit.idleAggro=true;
 if(definition.kind==="wind"){
  skill.speedBonuses=(skill.speedBonuses??[]).filter(value=>value.token!==entry.token);
  if(entry.ownsPhasing&&skill.unitCollisionPhasingUntil===entry.until){
   if(entry.previousPhasing>match.frame)skill.unitCollisionPhasingUntil=entry.previousPhasing;
   else delete skill.unitCollisionPhasingUntil;
  }
  match.unitBodies.invalidate();
 }else{
  remove(unit,definition.initialBuff);
  if(definition.resistAbility)remove(unit,definition.resistAbility);
  integer(unit,definition.gateKey,2);
 }
}

function conceal(match,unit,entry,definition){
 const skill=unit.skillState;
 entry.hidden=true;
 mark(unit,definition.buff);
 skill.invisibility??=[];
 skill.invisibility.push({source:unit.id,ability:definition.hide??definition.abilityId,buff:definition.buff,until:entry.until,enabled:true,token:entry.token});
 updateOpacity(unit,skill.veilItems);
 if(definition.kind==="wind"){
  entry.previousPhasing=skill.unitCollisionPhasingUntil??0;
  entry.ownsPhasing=entry.previousPhasing<entry.until;
  if(entry.ownsPhasing)skill.unitCollisionPhasingUntil=entry.until;
  match.unitBodies.invalidate();
 }else{
  integer(unit,definition.gateKey,2);
  const proxy=match.spawnSummoned(unit,match.data.summonedUnits[definition.proxy],[unit.x/fixed,unit.y/fixed],{ability:definition.abilityId,controllable:false});
  proxy.idleAggro=false;
  mark(proxy,definition.hide);
  effect(match,unit,entry,"revealEffect",definition.revealEffect.attachment,false);
 }
}

function beginWind(match,unit,id,definition){
 const current=state(unit);
 endWind(match,unit,current);
 const moving=definition.kind==="wind";
 const lifetime=moving?definition.durationMs:definition.limitMs!==undefined?definition.limitMs+definition.pollMs:definition.fadeMs+definition.durationMs;
 const entry={id,token:`veil:${unit.id}:${++current.sequence}`,begin:match.frame,fadeAt:match.frame+ticks(definition.fadeMs),
  until:match.frame+ticks(lifetime),hidden:false,idleAggro:Boolean(unit.idleAggro),x:unit.x,y:unit.y};
 current.wind=entry;
 unit.idleAggro=false;
 if(moving){
  mark(unit,definition.buff);
  unit.skillState.speedBonuses??=[];
  unit.skillState.speedBonuses.push({source:unit.id,token:entry.token,ability:definition.abilityId,buff:definition.buff,until:entry.until,moveBasisPoints:definition.moveBasisPoints});
  const sound=Object.keys(match.data.explicitSounds).find(key=>match.data.explicitSounds[key]?.source?.label===definition.soundLabel);
  if(sound)match.emit("skillSound",{source:unit.id,target:unit.id,key:sound,global:false,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed)});
 }else{
  entry.holdAt=match.frame+ticks(definition.holdMs);
  mark(unit,definition.initialBuff);
  integer(unit,definition.gateKey,1);
  if(definition.resistAbility)mark(unit,definition.resistAbility);
  for(const point of definition.mounts)effect(match,unit,entry,"fadeEffect",point,true);
 }
}

function windTick(match,unit,current){
 const entry=current.wind,definition=active(match,entry.id);
 const moving=definition.kind==="wind",shifted=unit.x!==entry.x||unit.y!==entry.y;
 if(!unit.hp||entry.until<=match.frame||!moving&&shifted||(entry.hidden||moving)&&!hasUnitAbility(match,unit,definition.buff)){
  endWind(match,unit,current);return;
 }
 if(unit.idleAggro&&unit.order?.type!=="attackMove"&&unit.order?.type!=="patrol"){
  entry.idleAggro=true;
  unit.idleAggro=false;
 }
 if(!moving&&entry.holdAt===match.frame&&(!unit.order||unit.order.type==="stop"))unit.order={type:"hold"};
 if(!entry.hidden&&entry.fadeAt<=match.frame)conceal(match,unit,entry,definition);
}

function onAttackStart(match,source,target){
 const current=source.skillState?.veilItems;
 if(!current)return;
 current.strike=null;
 const entry=current.wind;
 if(!entry)return;
 const definition=active(match,entry.id);
 if(entry.hidden&&definition.kind==="wind"&&source.windup?.type==="attack"&&source.windup.target===target.id&&source.team!==target.team&&target.kind!=="structure"&&!isWardUnit(match,target)){
  current.strike={id:entry.id,target:target.id,at:source.windup.at,bonus:definition.backstab};
 }
 if(entry.hidden)endWind(match,source,current);
}

function onAttackRoll(match,source,target,hit){
 const current=source.skillState?.veilItems;
 if(hit.secondary||!current?.strike)return;
 const strike=current.strike;
 current.strike=null;
 if(strike.target!==target.id||strike.at>match.frame)return;
 hit.amount+=strike.bonus;
 match.emit("lotharStrike",{source:source.id,target:target.id,itemId:strike.id,amount:hit.amount,bonus:strike.bonus});
}

function onSpellEffect(match,unit){
 const current=unit.skillState?.veilItems;
 if(!current)return;
 current.strike=null;
 if(current.wind&&(current.wind.hidden||active(match,current.wind.id).kind==="wind"))endWind(match,unit,current);
}

function endGhost(unit,current){
 const entry=current.ghost;
 if(!entry)return;
 current.ghost=null;
 const skill=unit.skillState;
 updateOpacity(unit,current);
 if(skill.ethereal?.token===entry.token)delete skill.ethereal;
 if(skill.ethereal?.buff!==entry.marker)remove(unit,entry.marker);
 skill.disarms=(skill.disarms??[]).filter(value=>value.ability!==entry.ability||value.source!==entry.source);
}

function endSlow(unit,current){
 const entry=current.slow;
 if(!entry)return;
 current.slow=null;
 remove(unit,entry.book);remove(unit,entry.buff);
 unit.skillState.slows=(unit.skillState.slows??[]).filter(value=>value.token!==entry.token);
}

function ensureGhost(match,target,entry){
 const skill=target.skillState,lease=skill.ethereal;
 if(lease?.token===entry.token&&lease.until===entry.until)return;
 if(lease&&lease.token!==entry.token){
  if(lease.until>match.frame&&hasUnitAbility(match,target,lease.buff))return;
  if(skill.slows)skill.slows=skill.slows.filter(row=>row.token!==lease.token);
 }
 skill.ethereal={source:entry.source,token:entry.token,buff:entry.marker,until:entry.until,damageBasisPoints:active(match,entry.id).damageBasisPoints};
}

function ethereal(match,source,target,id,definition,elapsedMs){
 const current=state(target),prior=current.ghost;
 if(prior&&(prior.until<=match.frame||!hasUnitAbility(match,target,prior.marker)))endGhost(target,current);
 const deadline=match.frame+ticks(elapsedMs);
 const entry=current.ghost??{id,token:`veil:${target.id}:ghost:${++current.sequence}`,source:source.id,ability:definition.abilityId,marker:definition.marker,until:deadline,timers:[]};
 const until=Math.min(entry.until,deadline);
 if(!applyDisarm(match,target,(until-match.frame)*50,entry.marker,{source:entry.source,ability:entry.ability,allowMagicImmune:true}))return;
 entry.until=until;
 entry.timers.push({id,next:match.frame+ticks(definition.pollMs)});
 current.ghost=entry;
 updateOpacity(target,current);
 ensureGhost(match,target,entry);
}

function ghostTick(match,target,current){
 const entry=current.ghost;
 if(!target.hp||entry.until<=match.frame||!hasUnitAbility(match,target,entry.marker)){endGhost(target,current);return;}
 for(const timer of entry.timers){
  if(timer.next>match.frame)continue;
  const definition=active(match,timer.id);
  timer.next+=ticks(definition.pollMs);
  const canceled=(target.skillState.nativeIntegers?.[definition.cancelKey]??target.nativeIntegers?.[definition.cancelKey])===1;
  if(canceled||definition.kind==="ghost"&&isMagicImmune(match,target)){endGhost(target,current);return;}
 }
 ensureGhost(match,target,entry);
}

function launch(match,source,target,event){
 if(source.team!==target.team&&captureSpellBlock(match,source,target,event.slot))return;
 const current=state(source),definition=event.effect;
 const primary=match.blueprint(source).primary;
 const value=match.stats(source)[primary]??0;
 current.shots.push({
  serial:++current.sequence,id:event.itemId,target:target.id,begin:match.frame,nextMs:match.frame*50+definition.stepMs,
  x:source.x,y:source.y,facing:source.facing,raw:Math.max(0,definition.attributeFactor*value+definition.baseDamage)*100,
 });
}

function impact(match,source,target,shot,definition){
 const enemy=source.team!==target.team;
 const duration=(enemy?definition.enemyMs:definition.allyMs)+definition.pollMs;
 ethereal(match,source,target,shot.id,definition,duration);
 if(!enemy)return;
 const current=state(target);
 endSlow(target,current);
 const token=`veil:${target.id}:slow:${++current.sequence}`;
 const until=match.frame+ticks((definition.slowLastPoll+1)*definition.pollMs);
 current.slow={token,until,book:definition.slowBook,buff:definition.slowBuff};
 mark(target,definition.slowBook);mark(target,definition.slowBuff);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:source.id,ability:definition.slowId,token,buff:definition.slowBuff,until,moveBasisPoints:definition.slowBasisPoints});
 const amount=match.damage(source,target,shot.raw,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE",attack:true,ranged:true});
 match.emit("etherBlast",{source:source.id,target:target.id,textTarget:target.id,itemId:shot.id,raw:shot.raw,amount,text:"+"+Math.trunc(shot.raw/100),floatingText:definition.floatingText});
}

function advanceShot(match,source,shot){
 const definition=active(match,shot.id),target=match.units.get(shot.target);
 if(!target?.hp){shot.done=true;return;}
 const dx=target.x-shot.x,dy=target.y-shot.y,angle=Math.atan2(dy,dx);
 const step=Math.round(definition.speed*definition.stepMs*fixed/1000);
 shot.nextMs+=definition.stepMs;
 shot.x+=Math.round(Math.cos(angle)*step);shot.y+=Math.round(Math.sin(angle)*step);shot.facing=Math.round(angle*1000);
 const x=target.x-shot.x,y=target.y-shot.y;
 if(x*x+y*y>step*step)return;
 shot.done=true;
 impact(match,source,target,shot,definition);
}

function canUse(match,source,target,definition,order){
 if(definition.type!=="veil")return false;
 if(!source||source.hp<=0)return false;
 if(definition.kind==="blade"){
  if(order.type!=="useTarget"||!target||target.hp<=0||target.invulnerable||target.hidden||target.kind==="structure"||target.team<0)return false;
  return !isLocustUnit(match,target)&&!isWardUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(source.team,target);
 }
 if(order.type!=="use")return false;
 if(definition.kind==="ghost")return !isMagicImmune(match,source)&&!definition.excludedTypes.includes(match.blueprint(source).id);
 return !definition.gateKey||source.skillState?.nativeIntegers?.[definition.gateKey]!==1;
}

function use(match,source,target,event){
 const definition=event.effect;
 if(definition?.type!=="veil")return false;
 if(definition.kind==="blade")launch(match,source,target,event);
 else if(definition.kind==="ghost")ethereal(match,source,source,event.itemId,definition,definition.durationMs);
 else beginWind(match,source,event.itemId,definition);
 return true;
}

function onTick(match,unit){
 const current=unit.skillState?.veilItems;
 if(!current)return;
 if(current.wind)windTick(match,unit,current);
 if(current.ghost)ghostTick(match,unit,current);
 if(current.slow&&(current.slow.until<=match.frame||!hasUnitAbility(match,unit,current.slow.buff)))endSlow(unit,current);
 if(current.strike&&(unit.windup?.type!=="attack"||unit.windup.at!==current.strike.at||unit.windup.target!==current.strike.target))current.strike=null;
 for(const shot of current.shots)while(!shot.done&&shot.nextMs<=match.frame*50)advanceShot(match,unit,shot);
 current.shots=current.shots.filter(shot=>!shot.done);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(!current.wind&&!current.ghost&&!current.slow&&!current.strike&&!current.shots.length&&!current.effects.length)delete unit.skillState.veilItems;
}

function onDeath(match,killer,unit){
 const current=unit.skillState?.veilItems;
 if(!current)return;
 current.strike=null;
 endWind(match,unit,current);
 endGhost(unit,current);
 endSlow(unit,current);
 current.effects=[];
}

function modifyDamage(match,source,target,amount,type){
 if(type!=="magic"||!amount||target.illusion||target.isIllusion)return amount;
 const wind=target.skillState?.veilItems?.wind;
 const cape=match.data.itemCatalog.I0PM?.active;
 if(!cape?.activeResistance)return amount;
 const casting=wind?.id==="I0PM"&&wind.until>match.frame&&hasUnitAbility(match,target,cape.resistAbility);
 if(!casting&&!target.inventory?.some(entry=>entry?.id==="I0PM"))return amount;
 const resistance=casting?cape.activeResistance:cape.passiveResistance;
 let existing=10000;
 for(const entry of target.inventory??[])if(entry){
  for(const passive of match.data.itemCatalog[entry.id]?.passives??[])if(passive.type==="magicResistance")existing=Math.min(existing,passive.damageTakenBasisPoints);
 }
 const factor=10000-resistance;
 return factor<existing?Math.floor(amount*factor/existing):amount;
}

function visuals(match){
 const result=[];
 for(const unit of match.units.values()){
  const current=unit.skillState?.veilItems;
  if(!current)continue;
  for(const entry of current.effects){
   const definition=active(match,entry.id),art=definition[entry.name];
   result.push({
    kind:"attachment",key:`veil:${unit.id}:effect:${entry.begin}:${entry.serial}`,source:unit.id,target:unit.id,itemId:entry.id,skill:0,
    model:art.model,attachment:entry.attachment,sequence:art.sequence,loop:false,begin:entry.begin,until:entry.until,
    ...(entry.local?{audienceActor:unit.actor??unit.ownerActor}:{}),
   });
  }
  for(const shot of current.shots){
   if(shot.done)continue;
   const art=active(match,shot.id).projectile;
   result.push({
    kind:"projectile",key:`veil:${unit.id}:shot:${shot.begin}:${shot.serial}`,source:unit.id,target:shot.target,itemId:shot.id,skill:0,
    model:art.model,sequence:"stand",loop:true,begin:shot.begin,x:shot.x,y:shot.y,height:art.height,scale:Number(art.scale),facingMilliRadians:shot.facing,
   });
  }
 }
 return result;
}

export const veilItems={use,canUse,onTick,onDeath,onSpellEffect,onAttackStart,onAttackRoll,modifyDamage,visuals};
