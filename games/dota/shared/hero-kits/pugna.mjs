import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyDisarm}from "../disarm.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.pugna??={serial:0,banishes:[],refunds:[],wards:[],auras:[],flashes:[],bursts:[],drain:null,blastSound:null};
}

function ability(match,slot){
 return match.data.abilities[match.data.heroes.pugna.abilities[slot]];
}

function owners(match){
 return match.players.filter(hero=>hero?.key==="pugna");
}

function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}

function addBuff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function removeBuff(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function sound(match,source,slot,key,token,point=source){
 match.emit("skillSound",{source:source.id,skill:slot,key,token,loop:Boolean(token),global:false,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
}

function loop(source,key,token){
 return {source:source.id,key,token,global:false,x:Math.round(source.x/fixed),y:Math.round(source.y/fixed)};
}

function burst(match,hero,slot,part,point){
 const current=state(hero),art=ability(match,slot)[part];
 current.bursts.push({serial:++current.serial,slot,part,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function blast(match,hero,order,rank){
 const center=worldPoint(order.x,order.y);
 const targets=[...match.units.values()].filter(unit=>unit.hp>0&&unit.team!==hero.team&&!unit.invulnerable&&!isLocustUnit(match,unit)&&!isWardUnit(match,unit)&&within(center,unit,rank.aoe));
 const total=targets.length*rank.damageHundredths;
 const raw=total>rank.capHundredths?Math.floor(rank.capHundredths/targets.length):rank.damageHundredths;
 for(const target of targets){
  const structure=target.kind==="structure"||match.blueprint(target).targetTypes?.includes("structure");
  const amount=match.damage(hero,target,structure?Math.round(raw*rank.buildingBasisPoints/10000):raw,"magic");
  match.emit("pugnaNetherBlast",{source:hero.id,target:target.id,skill:0,rank:rank.rank,amount,structure:Boolean(structure)});
 }
 burst(match,hero,0,"effect",center);
 for(let i=1;i<rank.shards;i++){
  const angle=2*Math.PI*(i-1)/(rank.shards-1),radius=rank.aoe*fixed*2/3;
  burst(match,hero,0,"effect",{x:center.x+Math.round(radius*Math.cos(angle)),y:center.y+Math.round(radius*Math.sin(angle))});
 }
}

function validTarget(match,hero,target){
 return Boolean(target&&target.hp>0&&!target.invulnerable&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target));
}

function banishTarget(match,hero,target){
 if(!validTarget(match,hero,target))return false;
 const definition=match.blueprint(target);
 if(ability(match,1).exceptions.includes(definition.id))return true;
 return target.kind!=="structure"&&!definition.targetTypes?.includes("structure")&&!isMagicImmune(match,target)&&(isOrganicUnit(match,target)||isWardUnit(match,target));
}

function finishBanish(match,hero,entry){
 if(entry.complete)return;
 entry.complete=true;
 const target=match.units.get(entry.target);
 if(target?.skillState?.ethereal?.token===entry.token){
  delete target.skillState.ethereal;
  removeBuff(target,entry.buff);
  target.skillState.slows=target.skillState.slows?.filter(value=>value.token!==entry.token)??[];
  target.skillState.disarms=target.skillState.disarms?.filter(value=>value.buff!==entry.buff)??[];
  if(entry.exception)target.vertexColor=[255,255,255,255];
 }
 match.emit("skillSoundStop",{source:hero.id,skill:1,key:"pugnaBanishLoop",token:entry.token});
}

function banish(match,hero,target,rank){
 if(!banishTarget(match,hero,target)||captureSpellBlock(match,hero,target,1))return;
 const definition=ability(match,1),buff=definition.buff.id,current=state(hero);
 for(const owner of owners(match))for(const prior of owner.skillState?.pugna?.banishes??[]){
  if(prior.target===target.id)finishBanish(match,owner,prior);
 }
 const serial=++current.serial,token="pugna:"+hero.id+":banish:"+serial,until=match.frame+ticks(rank.durationMs);
 const exception=definition.exceptions.includes(match.blueprint(target).id);
 if(!applyDisarm(match,target,rank.durationMs,buff,{source:hero.id,ability:definition.primaryAbility,allowMagicImmune:exception}))return;
 target.skillState.ethereal={source:hero.id,token,buff,until,damageBasisPoints:definition.damageBasisPoints};
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:definition.primaryAbility,token,buff,stackGroup:buff,until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:0});
 if(exception)target.vertexColor=[...definition.exceptionColor];
 current.banishes.push({serial,token,buff,exception,target:target.id,begin:match.frame,until,complete:false,busy:false});
 sound(match,hero,1,"pugnaBanish");
 sound(match,hero,1,"pugnaBanishLoop",token,target);
 match.emit("pugnaBanish",{source:hero.id,target:target.id,skill:1,ability:definition.primaryAbility,rank:rank.rank,until});
}

function banishDamage(match,source,target,amount){
 if(!amount||!target.skillState?.ethereal)return;
 const lease=target.skillState.ethereal,hero=match.units.get(lease.source);
 if(hero?.key!=="pugna"||lease.until<=match.frame||!hasUnitAbility(match,target,lease.buff))return;
 const current=state(hero),entry=current.banishes.find(value=>value.token===lease.token);
 if(!entry||entry.busy||entry.complete)return;
 const definition=ability(match,1);
 if(hero.team===target.team){
  if(target.hp<=100)return;
  const refund=Math.round(amount*definition.alliedRefundMillionths/1000000),missing=target.maxHp-target.hp;
  if(refund<=missing)target.hp+=refund;
  else{
   const fill=refund>=target.hp?missing:0;
   target.hp+=fill;
   current.refunds.push({target:target.id,at:match.frame+1,amount:refund-fill});
  }
  match.emit("pugnaBanishRefund",{source:hero.id,target:target.id,skill:1,refund});
  return;
 }
 const raw=Math.round(amount*definition.hostileCorrectionMillionths/(100*definition.damageBasisPoints));
 if(!raw)return;
 entry.busy=true;
 try{
  const extra=match.damage(source,target,raw,"magic",{attack:true,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE"});
  match.emit("pugnaBanishCorrection",{source:source.id,target:target.id,skill:1,raw,amount:extra});
 }finally{entry.busy=false;}
}

function summonWard(match,hero,rank){
 const current=state(hero),definition=ability(match,2),unit=match.data.summonedUnits[rank.unit];
 const ward=match.spawnSummoned(hero,unit,[hero.x/fixed,hero.y/fixed],{ability:definition.id,durationMs:rank.durationMs,timedLifeBuff:definition.timedBuff});
 ward.idleAggro=false;
 ward.skillState??={};
 ward.skillState.fixedHitPoints={...definition.fixedHitPoints};
 ward.skillState.nativeAbilityLevels={[definition.flare]:rank.rank,[definition.aura]:rank.rank};
 addBuff(ward,definition.casterBuff.id);
 const serial=++current.serial,token="pugna:"+hero.id+":ward:"+serial;
 current.wards.push({serial,id:ward.id,rank:rank.rank,token,begin:match.frame,until:ward.expires});
 syncAura(match,hero);
 sound(match,ward,2,"pugnaManaFlare",token);
 match.emit("pugnaNetherWard",{source:hero.id,target:ward.id,skill:2,rank:rank.rank,order:definition.orderOn,ownerActor:ward.ownerActor,until:ward.expires});
}

function activeWard(match,entry){
 const unit=match.units.get(entry.id);
 return unit?.hp>0&&entry.until>match.frame?unit:null;
}

function flare(match,caster,event){
 if(!caster||caster.hp<=0||event.kind!=="hero"||!Number.isSafeInteger(event.slot)||isMagicImmune(match,caster)||isLocustUnit(match,caster))return;
 const mana=match.rank(caster,event.slot,event.nativeRank)?.mana??0;
 if(mana<=0)return;
 const definition=ability(match,2);
 for(const owner of owners(match)){
  if(owner.team===caster.team)continue;
  const current=owner.skillState?.pugna;
  for(const entry of current?.wards??[]){
   const ward=activeWard(match,entry),rank=definition.levels[entry.rank-1];
   if(!ward||!within(ward,caster,rank.radius)||!hasUnitAbility(match,ward,definition.casterBuff.id))continue;
   const hero=caster.kind==="hero",factor=hero?rank.heroFlareBasisPoints:rank.unitFlareBasisPoints;
   const raw=Math.min(hero?rank.heroFlareCapHundredths:rank.unitFlareCapHundredths,Math.round(mana*factor/100));
   const amount=match.damage(ward,caster,raw,"magic",{creditHero:owner.id});
   const serial=++current.serial;
   current.flashes.push({serial,source:ward.id,target:caster.id,x:ward.x,y:ward.y,tx:caster.x,ty:caster.y,begin:match.frame,until:match.frame+ticks(definition.lightning.durationMs),bolt:{x:ward.x,y:ward.y}});
   match.emit("pugnaManaFlare",{source:ward.id,target:caster.id,skill:2,owner:owner.id,ability:event.ability,rank:rank.rank,mana,raw,amount});
  }
 }
}

function advanceBolt(match,hero,entry){
 if(!entry.bolt||entry.begin>=match.frame)return;
 const target=match.units.get(entry.target),bolt=entry.bolt;
 if(target){entry.tx=target.x;entry.ty=target.y;}
 const dx=entry.tx-bolt.x,dy=entry.ty-bolt.y,length=Math.round(Math.hypot(dx,dy));
 const step=Math.round(ability(match,2).missile.speed*fixed/20);
 if(length<=step){
  entry.bolt=null;
  burst(match,hero,2,"impact",{x:entry.tx,y:entry.ty});
 }else{
  bolt.x+=Math.round(dx*step/length);
  bolt.y+=Math.round(dy*step/length);
 }
}

function wardFor(match,hero,target){
 if(target.kind!=="hero"||target.hp<=0||hero.team===target.team)return null;
 let strongest=null;
 for(const entry of hero.skillState?.pugna?.wards??[]){
  const ward=activeWard(match,entry);
  if(ward&&(!strongest||entry.rank>strongest.rank)&&within(ward,target,ability(match,2).levels[entry.rank-1].radius))strongest=entry;
 }
 return strongest;
}

function syncAura(match,hero){
 const current=state(hero);
 if(!current.wards.length&&!current.auras.length)return;
 const buff=ability(match,2).auraBuff.id,active=[];
 for(const target of match.players){
  if(!target)continue;
  const entry=wardFor(match,hero,target);
  const previous=current.auras.find(item=>item.target===target.id);
  if(entry){
   addBuff(target,buff);
   active.push({target:target.id,begin:previous?.begin??match.frame,until:entry.until});
  }else if(previous)removeBuff(target,buff);
 }
 current.auras=active;
}

function auraStats(match,hero,target,stats){
 const entry=wardFor(match,hero,target);
 if(!entry)return stats;
 const previous=stats.netherWardManaHundredths??0;
 const strongest=Math.min(previous,ability(match,2).levels[entry.rank-1].manaRegenHundredths);
 return strongest===previous?stats:{...stats,netherWardManaHundredths:strongest,manaRegen:(stats.manaRegen??0)+strongest-previous};
}

function drainTarget(match,hero,target){
 return validTarget(match,hero,target)&&hero.team!==target.team&&target.kind!=="structure"&&isOrganicUnit(match,target)&&!isMagicImmune(match,target);
}

function beginDrain(match,hero,target,rank){
 if(!drainTarget(match,hero,target)||captureSpellBlock(match,hero,target,3))return;
 const definition=ability(match,3),current=state(hero);
 const native=rank.nativeAbility??definition.id;
 if(!match.beginChannel(hero,{ability:native,slot:3,target:target.id,durationMs:rank.durationMs,animation:"spell"}))return;
 const serial=++current.serial,token="pugna:"+hero.id+":drain:"+serial;
 current.drain={serial,target:target.id,token,rank:rank.rank,native,damage:rank.damageHundredths,range:rank.breakRange,period:ticks(rank.periodMs),begin:match.frame,until:match.frame+ticks(rank.durationMs),next:match.frame+ticks(rank.periodMs)};
 addBuff(hero,definition.casterBuff.id);addBuff(target,definition.targetBuff.id);
 sound(match,hero,3,definition.soundKey,token);
}

function drainPulse(match,hero,entry,target){
 const before=hero.hp,overflow=target.kind==="hero"?Math.max(0,entry.damage+before-hero.maxHp):0;
 const amount=match.damage(hero,target,entry.damage,"magic");
 if(hero.hp<=0)return;
 const mana=hero.mana;
 hero.hp=Math.min(hero.maxHp,hero.hp+amount);
 hero.mana=Math.min(hero.maxMana,hero.mana+overflow);
 match.emit("pugnaDrainTick",{source:hero.id,target:target.id,skill:3,ability:entry.native,amount,raw:entry.damage,healed:hero.hp-before,mana:hero.mana-mana});
}

function drainTick(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!drainTarget(match,hero,target)||!within(hero,target,entry.range)||!hasUnitAbility(match,hero,ability(match,3).casterBuff.id)){
  match.endChannel(hero,"invalidated");return;
 }
 while(state(hero).drain===entry&&entry.next<=match.frame&&entry.next<=entry.until){
  entry.next+=entry.period;
  drainPulse(match,hero,entry,target);
 }
}

function finishDrain(match,hero,reason){
 const current=hero.skillState?.pugna,entry=current?.drain;
 if(!entry)return;
 current.drain=null;
 const definition=ability(match,3),target=match.units.get(entry.target);
 if(reason==="completed"&&entry.next===entry.until&&entry.next===match.frame&&drainTarget(match,hero,target)&&within(hero,target,entry.range))drainPulse(match,hero,entry,target);
 removeBuff(hero,definition.casterBuff.id);
 if(!owners(match).some(owner=>owner.skillState?.pugna?.drain?.target===entry.target))removeBuff(target,definition.targetBuff.id);
 match.emit("skillSoundStop",{source:hero.id,skill:3,key:definition.soundKey,token:entry.token,reason});
}

function attachment(hero,target,slot,art,key,begin,until){
 return {kind:"attachment",source:hero.id,target:target.id,skill:slot,key,model:art.model,attachment:art.attachment,begin,until,sequence:art.sequence,loop:true,deathOnRemove:true,x:target.x,y:target.y};
}

function lightning(match,hero,slot,entry,source,target){
 const settings=ability(match,slot).lightning;
 return {kind:"lightning",key:"pugna:"+hero.id+":light:"+entry.serial,source:source.id,target:target.id,skill:slot,type:settings.type,texture:settings.texture,settings,x:source.x,y:source.y,tx:target.x,ty:target.y,sourceHeight:60,targetHeight:60,begin:entry.begin,until:entry.until};
}

function visuals(match,hero){
 const current=hero.skillState?.pugna,result=[];
 if(!current)return result;
 for(const entry of current.bursts){
  const art=ability(match,entry.slot)[entry.part];
  result.push({kind:"ground",key:"pugna:"+hero.id+":burst:"+entry.serial,source:hero.id,target:0,skill:entry.slot,model:art.model,sequence:art.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0});
 }
 for(const entry of current.banishes){
  const target=match.units.get(entry.target);
  if(!entry.complete&&target?.hp>0)result.push(attachment(hero,target,1,ability(match,1).buff,entry.token,entry.begin,entry.until));
 }
 const wardDefinition=ability(match,2);
 for(const entry of current.auras){
  const target=match.units.get(entry.target);
  if(target?.hp>0)result.push(attachment(hero,target,2,wardDefinition.auraBuff,"pugna:"+hero.id+":aura:"+target.id,entry.begin,entry.until));
 }
 for(const entry of current.wards){
  const ward=activeWard(match,entry);
  if(ward)result.push(attachment(hero,ward,2,wardDefinition.casterBuff,entry.token,entry.begin,entry.until));
 }
 for(const entry of current.flashes){
  const source=match.units.get(entry.source)??{id:entry.source,x:entry.x,y:entry.y};
  const target=match.units.get(entry.target)??{id:entry.target,x:entry.tx,y:entry.ty};
  result.push(lightning(match,hero,2,entry,source,target));
  if(entry.bolt){
   const {x,y}=entry.bolt,art=wardDefinition.missile;
   result.push({kind:"projectile",source:hero.id,target:0,key:"pugna:"+hero.id+":missile:"+entry.serial,skill:2,model:art.model,sequence:art.sequence,loop:false,x,y,height:90,begin:entry.begin,until:entry.until,facingMilliRadians:Math.round(Math.atan2(entry.ty-y,entry.tx-x)*1000)});
  }
  if(target.hp>0)result.push(attachment(hero,target,2,wardDefinition.targetBuff,"pugna:"+hero.id+":flare:"+entry.serial,entry.begin,entry.until));
 }
 const drain=current.drain;
 if(drain){
  const target=match.units.get(drain.target),definition=ability(match,3);
  if(target){
   result.push(attachment(hero,hero,3,definition.casterBuff,drain.token+":caster",drain.begin,drain.until));
   result.push(attachment(hero,target,3,definition.targetBuff,drain.token+":target",drain.begin,drain.until));
   result.push(lightning(match,hero,3,drain,hero,target));
  }
 }
 return result;
}

export const pugnaKit={
 target(slot){return ["point","unit","none","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===1)return banishTarget(match,hero,target);
  if(slot===3)return drainTarget(match,hero,target);
  return slot===0||slot===2;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank)return rank;
  const scepter=ability(match,3).scepter;
  return hero.inventory?.some(entry=>entry&&scepter.itemIds.includes(entry.id))?{...scepter.levels[rank.rank-1],nativeAbility:scepter.ability,nativeRank:rank.rank,scepter:true}:rank;
 },
 modifyUnitStats:auraStats,
 onCastStart(match,hero,order){
  if(order.arg!==0)return true;
  const current=state(hero),key=ability(match,0).soundKey,point=worldPoint(order.x,order.y),token="pugna:"+hero.id+":blast:"+(++current.serial);
  current.blastSound={source:hero.id,key,token,global:false,x:order.x,y:order.y};
  sound(match,hero,0,key,token,point);
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)blast(match,hero,order,rank);
  if(order.arg===1)banish(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)summonWard(match,hero,rank);
  if(order.arg===3)beginDrain(match,hero,match.units.get(order.target),rank);
 },
 onSpellEffect:flare,
 onBeforeLifeDamage:banishDamage,
 onSpellEndCast(match,caster,event){
  if(caster?.key!=="pugna"||event.kind!=="hero")return;
  const current=caster.skillState?.pugna;
  if(event.slot===0&&current?.blastSound){
   match.emit("skillSoundStop",{source:caster.id,skill:0,key:current.blastSound.key,token:current.blastSound.token});
   current.blastSound=null;
  }
  if(event.slot===3)finishDrain(match,caster,event.reason);
 },
 onUnitDeath(match,killer,victim){
  for(const hero of owners(match)){
   const current=hero.skillState?.pugna;
   if(!current)continue;
   for(const entry of current.banishes)if(entry.target===victim.id)finishBanish(match,hero,entry);
   if(current.drain&&(current.drain.target===victim.id||hero.id===victim.id)){
    match.endChannel(hero,"death");finishDrain(match,hero,"death");
   }
   for(const entry of current.wards)if(entry.id===victim.id)match.emit("skillSoundStop",{source:victim.id,skill:2,key:"pugnaManaFlare",token:entry.token});
   current.wards=current.wards.filter(entry=>entry.id!==victim.id);
   syncAura(match,hero);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.pugna;
  if(!current)return;
  for(const refund of current.refunds)if(refund.at<=match.frame){
   const target=match.units.get(refund.target);
   if(target?.hp>0)target.hp=Math.min(target.maxHp,target.hp+refund.amount);
  }
  current.refunds=current.refunds.filter(refund=>refund.at>match.frame);
  for(const entry of current.banishes){
   const target=match.units.get(entry.target);
   if(!target||target.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,target,entry.buff))finishBanish(match,hero,entry);
  }
  current.banishes=current.banishes.filter(entry=>!entry.complete);
  current.wards=current.wards.filter(entry=>activeWard(match,entry));
  syncAura(match,hero);
  for(const entry of current.flashes)advanceBolt(match,hero,entry);
  current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
  current.bursts=current.bursts.filter(entry=>entry.until>match.frame);
  if(current.drain)drainTick(match,hero,current.drain);
 },
 aiOrder(match,hero,target){
  if(hero.skillState?.channel||!target||!match.visibleTo(hero.team,target))return null;
  for(const slot of [2,1,0,3]){
   if(!hero.skills[slot]||!match.canCast(hero,slot,slot===1||slot===3?target:undefined))continue;
   const rank=match.rank(hero,slot);
   if(!within(hero,target,slot===2?rank.radius:rank.castRange))continue;
   const actor=hero.ownerActor??hero.actor;
   return slot===0?{actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)}:{actor,type:"cast",arg:slot,target:slot===2?0:target.id};
  }
  return null;
 },
 audioLoops(match,hero){
  const current=hero.skillState?.pugna,result=[];
  if(!current)return result;
  if(current.blastSound)result.push({...current.blastSound});
  for(const entry of current.banishes){
   const target=match.units.get(entry.target);
   if(!entry.complete&&target?.hp>0)result.push(loop(target,"pugnaBanishLoop",entry.token));
  }
  for(const entry of current.wards){
   const ward=activeWard(match,entry);
   if(ward)result.push(loop(ward,"pugnaManaFlare",entry.token));
  }
  if(current.drain)result.push(loop(hero,ability(match,3).soundKey,current.drain.token));
  return result;
 },
 visuals,
};
