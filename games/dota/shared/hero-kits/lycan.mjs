import {fixed,distance}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyPause,removePause,isHexed}from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isWardUnit}from "../spell-protection.mjs";
import {rollNativeCritical}from "../native-critical.mjs";

function ability(match,slot){
 return match.data.abilities[match.data.heroes.lycan.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.lycan??={sequence:0,wolves:[],effects:[],recipients:[],feral:null,howl:null,form:null,tint:null};
}

function mark(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function within(a,b,radius){
 const x=a.x-b.x,y=a.y-b.y;
 return x*x+y*y<=(radius*fixed)**2;
}

function burst(match,hero,point,art,slot){
 const current=state(hero);
 current.effects.push({
  serial:++current.sequence,slot,model:art.model,sequence:art.sequence,target:point.id??0,attachment:art.attachment,
  begin:match.frame,until:match.frame+ticks(art.modelDurationMs),x:point.x,y:point.y,
 });
}

function proxy(match,owner,definition,durationMs=0){
 const unit=match.spawnSummoned(owner,match.data.summonedUnits[definition.proxy],[0,0],{
  ability:definition.id,controllable:false,durationMs,timedLifeBuff:definition.timedBuff,
 });
 unit.hidden=true;unit.pathingDisabled=true;unit.invulnerable=true;unit.idleAggro=false;
 return unit;
}

function summonPoint(match,hero,wolf,rank,index){
 const guest={radius:wolf.collision},step=wolf.collision*2;
 for(let radius=hero.radius+step;radius<=rank.aoe;radius+=step){
  for(let n=0;n<16;n++){
   const angle=hero.facing/1000+Math.PI*(index-0.5+n/8);
   const x=hero.x+Math.round(Math.cos(angle)*radius*fixed),y=hero.y+Math.round(Math.sin(angle)*radius*fixed);
   if(match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
  }
 }
 return [hero.x/fixed,hero.y/fixed];
}

function hideWolf(match,wolf,definition){
 if(!hasUnitAbility(match,wolf,definition.invisibility.id))return;
 wolf.skillState??={};
 const fade=wolf.skillState.lycanFade??={};
 fade.at=match.frame+ticks(definition.invisibility.fadeMs);
 wolf.skillState.invisibility=(wolf.skillState.invisibility??[]).filter(entry=>entry.ability!==definition.invisibility.id);
}

function summon(match,hero,rank){
 const current=state(hero),definition=ability(match,0),unit=match.data.summonedUnits[rank.wolf];
 for(const id of current.wolves)match.killNoReward(hero,match.units.get(id),"wolves-replaced");
 current.wolves=[];
 for(let n=0;n<rank.count;n++){
  const location=summonPoint(match,hero,unit,rank,n);
  const wolf=match.spawnSummoned(hero,unit,location,{ability:definition.id,controllable:true,durationMs:rank.durationMs,timedLifeBuff:definition.buff.id});
  wolf.facing=hero.facing;
  current.wolves.push(wolf.id);
  hideWolf(match,wolf,definition);
  burst(match,hero,wolf,definition.effect,0);
 }
 match.unitBodies.invalidate();
}

function revealOnAttack(match,source){
 if(source.kind!=="summoned"||!source.skillState?.lycanFade)return;
 hideWolf(match,source,ability(match,0));
}

function updateWolves(match,current){
 current.wolves=current.wolves.filter(id=>match.units.get(id)?.hp>0);
 for(const id of current.wolves){
  const wolf=match.units.get(id),fade=wolf.skillState?.lycanFade;
  if(!fade||!fade.at||fade.at>match.frame)continue;
  const stealth=ability(match,0).invisibility;
  if(!hasUnitAbility(match,wolf,stealth.id))continue;
  wolf.skillState.invisibility.push({source:id,ability:stealth.id,enabled:true,until:wolf.expires});
  fade.at=0;
 }
}

function critical(match,source,target,hit,slot){
 if(source.hp<=0||target.hp<=0||source.team===target.team||target.kind==="structure"||isWardUnit(match,target)||hit.secondary||isHexed(match,source))return;
 const strike=ability(match,0).critical;
 if(!hasUnitAbility(match,source,strike.id)||!rollNativeCritical(match,source,{ability:strike.id,chanceBasisPoints:strike.chanceBasisPoints}))return;
 const baseAmount=hit.amount;
 hit.amount=Math.floor(baseAmount*strike.multiplierBasisPoints/10000);
 hit.critical=strike.multiplierBasisPoints;
 if(strike.neverMiss)hit.neverMiss=true;
 match.emit("critical",{source:source.id,target:target.id,skill:slot,baseAmount,amount:hit.amount,multiplierBasisPoints:strike.multiplierBasisPoints});
}

function beginHowl(match,hero,rank){
 const current=state(hero),definition=ability(match,1);
 if(current.howl)for(const id of current.howl.proxies)match.killNoReward(null,match.units.get(id),"howl-refresh");
 const proxies=[];
 for(const owner of match.players.filter(value=>value?.team===hero.team).slice(0,definition.teamSize)){
  const unit=proxy(match,owner,definition,definition.durationMs);
  mark(unit,rank.heroAura);mark(unit,rank.unitAura);
  proxies.push(unit.id);
 }
 current.howl={rank:rank.rank,begin:match.frame,until:match.frame+ticks(definition.durationMs),proxies};
 burst(match,hero,hero,definition.effect,1);
}

function learnFeral(match,hero){
 const current=state(hero),definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 if(!current.feral){
  const unit=proxy(match,hero,definition);
  current.feral={unit:unit.id,next:match.frame+ticks(definition.periodMs)};
 }
 const unit=match.units.get(current.feral.unit);
 for(const level of definition.levels)remove(unit,level.damageAura);
 mark(unit,rank.damageAura);
}

function buffs(match,hero,unit,current){
 const actor=unit.actor??unit.ownerActor;
 const active=[];
 if(unit.hp<=0||unit.team!==hero.team||!Number.isSafeInteger(actor)||!match.hero(actor)||isLocustUnit(match,unit))return active;
 const add=(ability,buff,kind,value,until=Number.MAX_SAFE_INTEGER)=>active.push({ability,buff,kind,value,until});
 const howl=current.howl;
 if(howl&&howl.until>match.frame){
  const definition=ability(match,1),rank=definition.levels[howl.rank-1];
  const source=howl.proxies.find(id=>match.units.get(id)?.ownerActor===actor);
  if(source&&match.units.get(source).hp>0)add(definition.id,definition.buff.id,"flat",unit.kind==="hero"?rank.heroDamage:rank.unitDamage,howl.until);
 }
 if(actor!==hero.actor)return active;
 if(current.feral){
  const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1],source=match.units.get(current.feral.unit);
  if(hero.hp>0&&within(hero,unit,rank.aoe))add(definition.id,definition.buff.id,"attack",rank.attackBasisPoints);
  if(source?.hp>0&&within(source,unit,rank.damageRadius))add(rank.damageAura,rank.damageBuff,"percent",rank.damageBasisPoints);
 }
 if(current.form?.until>match.frame){
  const definition=ability(match,3);
  add(definition.speedAura,definition.speedBuff,"move",definition.moveBasisPoints,current.form.until);
 }
 return active;
}

function updateBonuses(hero,unit,active){
 const previous=unit.skillState?.lycanBonuses??[];
 if(!previous.length&&!active.length)return;
 if(previous.length===active.length&&active.every((entry,i)=>previous[i].ability===entry.ability&&previous[i].value===entry.value&&previous[i].until===entry.until))return;
 for(const entry of previous)remove(unit,entry.buff);
 unit.skillState??={};
 for(const collection of ["attackBonuses","attackPercentBonuses","speedBonuses"]){
  const values=unit.skillState[collection];
  if(values)unit.skillState[collection]=values.filter(value=>value.source!==hero.id||!previous.some(entry=>entry.ability===value.ability));
 }
 if(!active.length){delete unit.skillState.lycanBonuses;return;}
 unit.skillState.lycanBonuses=active;
 for(const entry of active){
  mark(unit,entry.buff);
  const bonus={source:hero.id,ability:entry.ability,buff:entry.buff,until:entry.until};
  if(entry.kind==="flat"){
   unit.skillState.attackBonuses??=[];
   unit.skillState.attackBonuses.push({...bonus,damageHundredths:entry.value*100});
  }else if(entry.kind==="percent"){
   unit.skillState.attackPercentBonuses??=[];
   unit.skillState.attackPercentBonuses.push({...bonus,damageBasisPoints:entry.value});
  }else{
   unit.skillState.speedBonuses??=[];
   unit.skillState.speedBonuses.push({...bonus,moveBasisPoints:entry.kind==="move"?entry.value:0,attackBasisPoints:entry.kind==="attack"?entry.value:0});
  }
 }
}

function syncAuras(match,hero,current){
 if(!current.feral&&!current.form&&!current.howl&&!current.recipients.length)return;
 const recipients=[];
 for(const unit of match.units.values()){
  if(unit.team!==hero.team||unit.kind!=="hero"&&unit.kind!=="summoned")continue;
  const active=buffs(match,hero,unit,current);
  updateBonuses(hero,unit,active);
  if(active.length)recipients.push(unit.id);
 }
 current.recipients=recipients;
}

function beginShape(match,hero,rank){
 const definition=ability(match,3),current=state(hero);
 const unit=proxy(match,hero,definition,rank.durationMs);
 mark(unit,definition.speedAura);
 const token=`lycan:${hero.id}:shape:${++current.sequence}`;
 const until=match.frame+ticks(rank.durationMs);
 current.form={
  token,unit:unit.id,start:match.frame+ticks(definition.startMs),morph:match.frame+ticks(rank.morphMs),
  until,returnAt:until+ticks(definition.returnMs),active:false,entering:true,returning:false,
 };
 current.tint={from:match.frame+ticks(definition.tintPeriodMs),until:match.frame+ticks((Math.floor(rank.durationMs/1000)+1)*definition.tintDivisor*definition.tintPeriodMs)};
 mark(hero,definition.buff.id);
 applyPause(match,hero,{source:hero.id,ability:definition.id,token});
}

function shapeEffects(match,hero,definition){
 for(const art of definition.effects)burst(match,hero,hero,art,3);
}

function finishShape(match,hero,current){
 const definition=ability(match,3),entry=current.form;
 current.form=null;
 remove(hero,definition.buff.id);
 removePause(match,hero,entry.token);
 hero.radius=match.data.heroes.lycan.collision;
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 if(hero.hp>0)shapeEffects(match,hero,definition);
 else{
  match.killNoReward(null,match.units.get(entry.unit),"shape-death");
  current.tint=null;
 }
}

function advanceShape(match,hero,current){
 const definition=ability(match,3),entry=current.form;
 if(entry.entering&&match.frame>=entry.start){
  entry.entering=false;
  shapeEffects(match,hero,definition);
 }
 if(!entry.active&&match.frame>=entry.morph){
  entry.active=true;
  removePause(match,hero,entry.token);
  hero.radius=definition.form.collision;
  match.unitBodies.invalidate();
  match.vision.updated=-1;
 }
 if(!entry.returning&&match.frame>=entry.until){
  entry.returning=true;
  match.clearOrder(hero,"shapeshift-return");
  applyPause(match,hero,{source:hero.id,ability:definition.id,token:entry.token});
 }
 if(match.frame>=entry.returnAt)finishShape(match,hero,current);
}

export const lycanKit={
 target(slot){return slot===2?"passive":"none";},
 canCast(match,hero,slot,target){
  return !target&&(slot===0||slot===1||slot===3&&!hero.skillState?.lycan?.form);
 },
 onLearn(match,hero,slot){
  if(slot===2&&!hero.illusion&&!hero.isIllusion){
   learnFeral(match,hero);
   syncAuras(match,hero,state(hero));
  }
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)summon(match,hero,rank);
  if(order.arg===1)beginHowl(match,hero,rank);
  if(order.arg===3)beginShape(match,hero,rank);
  syncAuras(match,hero,state(hero));
 },
 onAttackStart(match,source){revealOnAttack(match,source);},
 onAttackRoll(match,hero,target,hit){
  if(hero.skillState?.lycan?.form?.active)critical(match,hero,target,hit,3);
 },
 onOwnedAttackRoll(match,hero,source,target,hit){
  if(source.ability!==ability(match,0).id||source.ownerHeroId!==hero.id)return;
  critical(match,source,target,hit,0);
 },
 unitDefinition(match,hero,base){
  const current=hero.skillState?.lycan;
  if(!current)return base;
  const definition=ability(match,3),form=definition.form;
  if(current.form?.active)return {...base,...form,baseAttackPointMs:form.attackPointMs,baseAttackTimeMs:form.attackTimeMs};
  return current.tint&&match.frame>=current.tint.from?{...base,vertexColor:definition.tint}:base;
 },
 modifyStats(match,hero,stats){
  const current=hero.skillState?.lycan,form=current?.form;
  if(!form?.active||form.until<=match.frame)return stats;
  const definition=ability(match,3);
  if(definition.blockedKeys.some(key=>(hero.skillState.nativeIntegers?.[key]??hero.nativeIntegers?.[key])===1))return stats;
  return {...stats,speed:Math.max(stats.speed,definition.speed)};
 },
 presentation(match,hero){
  const tint=hero.skillState?.lycan?.tint,definition=ability(match,3);
  return {opacityByte:tint&&match.frame>=tint.from&&match.frame<tint.until?definition.opacityByte:definition.restoredOpacity};
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.lycan;
   if(!current)continue;
   if(victim.id===hero.id&&current.form)finishShape(match,hero,current);
   if(victim.kind==="summoned"&&victim.ability===ability(match,0).id&&victim.ownerHeroId===hero.id){
    const art=ability(match,0).buff.effect;
    burst(match,hero,{x:victim.x,y:victim.y},art,0);
    if(victim.skillState?.lycanFade)victim.skillState.invisibility=(victim.skillState.invisibility??[]).filter(value=>value.ability!==ability(match,0).invisibility.id);
   }
   if(victim.team===hero.team)syncAuras(match,hero,current);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.lycan;
  if(!current)return;
  if(current.howl?.until<=match.frame)current.howl=null;
  if(current.feral?.next<=match.frame){
   const proxy=match.units.get(current.feral.unit);
   current.feral.next+=ticks(ability(match,2).periodMs);
   if(hero.hp>0&&proxy?.hp>0){proxy.x=hero.x;proxy.y=hero.y;}
  }
  if(current.form)advanceShape(match,hero,current);
  if(current.wolves.length)updateWolves(match,current);
  syncAuras(match,hero,current);
  current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor??hero.team,current=hero.skillState?.lycan;
  if(!current?.wolves.length&&match.canCast(hero,0))return {actor,type:"cast",arg:0};
  if(!current?.howl&&match.canCast(hero,1))return {actor,type:"cast",arg:1};
  if(distance(hero,target)<=match.sight(hero)&&match.canCast(hero,3))return {actor,type:"cast",arg:3};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.lycan,result=[];
  if(!current)return result;
  for(const entry of current.effects){
   const target=match.units.get(entry.target),ground=!target||target.hp<=0;
   result.push({
    kind:ground?"ground":"attachment",key:`lycan:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:target.id,skill:entry.slot,
    model:entry.model,attachment:entry.attachment,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0,
   });
  }
  if(current.howl){
   const art=ability(match,1).buff;
   const born=current.howl.begin+ticks(art.nativeSequences.birth.durationMs),sustained=match.frame>=born;
   for(const id of current.recipients){
    const target=match.units.get(id);
    if(!target?.hp||!hasUnitAbility(match,target,art.id))continue;
    result.push({
     kind:"attachment",key:`lycan:${hero.id}:howl:${current.howl.begin}:${id}:${sustained?"stand":"birth"}`,source:hero.id,target:id,skill:1,
     model:art.model,attachment:art.attachment||"origin",sequence:sustained?"stand":"birth",begin:sustained?born:current.howl.begin,
     loop:sustained,until:current.howl.until,deathOnRemove:sustained,
    });
   }
  }
  return result;
 },
};
