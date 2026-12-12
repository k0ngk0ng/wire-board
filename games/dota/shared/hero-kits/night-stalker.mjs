import {distance}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {applyStun}from "../status.mjs";
import {solarTimeAt,setTimeOverride,timeOverrideFor}from "../solar-clock.mjs";
import {applyBlind}from "../blind.mjs";
import {applySilence}from "../silence.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.nightStalker.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.nightStalker??={tracking:false,fearLevel:0,hunterLevel:0,hands:false,shadow:null,serial:0,effects:[]};
}

function daylight(match){
 const {clock}=ability(match,3),phase=solarTimeAt(match),hour=ticks(clock.periodMs)/24;
 return phase>clock.dayAfterHour*hour&&phase<clock.dayBeforeHour*hour;
}

function mutationRegion(match){
 const {clock}=ability(match,3),phase=solarTimeAt(match),hour=ticks(clock.periodMs)/24;
 if(phase<clock.dayAfterHour*hour)return -1;
 if(phase>clock.dayBeforeHour*hour)return 1;
 return 0;
}

function mark(hero,id,present){
 hero.skillState??={};
 hero.skillState.buffs??=[];
 if(present){
  if(!hero.skillState.buffs.includes(id))hero.skillState.buffs.push(id);
 }else hero.skillState.buffs=hero.skillState.buffs.filter(value=>value!==id);
}

function updateHunter(match,hero,day){
 const current=state(hero),definition=ability(match,2);
 current.hunterLevel=hero.skills[2]?(day?5:hero.skills[2]):0;
 hero.skillState.speedBonuses=(hero.skillState.speedBonuses??[]).filter(value=>value.ability!==definition.nativeAbility);
 const active=current.hunterLevel>0&&current.hunterLevel<5&&hero.hp>0;
 mark(hero,definition.buff.id,active);
 if(active){
  const rank=definition.levels[current.hunterLevel-1];
  hero.skillState.speedBonuses.push({source:hero.id,ability:definition.nativeAbility,stackGroup:definition.buff.id,moveBasisPoints:rank.moveBasisPoints,attackBasisPoints:rank.attackBasisPoints,until:Number.MAX_SAFE_INTEGER});
 }
}

function synchronize(match,hero,day){
 if(hero.hp<=0)return;
 const current=state(hero),definition=ability(match,2);
 const hands=!day;
 if(hands!==current.hands)current.handsSince=match.frame;
 current.hands=hands;
 for(const entry of definition.handEffects)mark(hero,entry.id,hands);
 current.fearLevel=hero.skills[1]?(day?5:hero.skills[1]):0;
 updateHunter(match,hero,day);
}

function sightSample(match,hero){
 const current=state(hero),definition=ability(match,2),proxy=definition.sightProxy;
 const active=hero.hp>0&&!daylight(match)&&hero.inventory.some(entry=>entry?.id===definition.scepterItem);
 if(!active&&!current.sightActive)return;
 match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.proxyType!==proxy.id);
 current.sightActive=active;
 if(active)match.reveals.push({source:hero.id,ability:definition.id,proxyType:proxy.id,team:hero.team,x:hero.x,y:hero.y,fly:proxy.movementType==="fly",radius:proxy.sight[match.isNight()?"night":"day"],from:match.frame,until:match.frame+ticks(definition.sightPeriodMs)});
 match.vision.update(match,true);
}

function refreshSightRadius(match,hero){
 if(!state(hero).sightActive)return;
 const proxy=ability(match,2).sightProxy,entry=match.reveals.find(value=>value.source===hero.id&&value.proxyType===proxy.id);
 const radius=proxy.sight[match.isNight()?"night":"day"];
 if(entry&&entry.radius!==radius){
  entry.radius=radius;
  match.vision.update(match,true);
 }
}

function effect(match,hero,slot,target,art,until,buff=""){
 const current=state(hero);
 current.effects.push({serial:++current.serial,slot,target:target.id,art,begin:match.frame,until,buff});
}

function slow(match,hero,target){
 const definition=ability(match,0).slows[daylight(match)?"day":"night"],buff=definition.buff;
 const duration=target.kind==="hero"?definition.heroDurationMs:definition.durationMs,until=match.frame+ticks(duration);
 mark(target,buff.id,true);
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==buff.id);
 target.skillState.slows.push({source:hero.id,ability:definition.id,buff:buff.id,until,moveBasisPoints:definition.moveBasisPoints,attackBasisPoints:definition.attackBasisPoints});
 effect(match,hero,0,target,buff,until,buff.id);
}

function removeEffects(match,hero){
 const current=state(hero);
 current.effects=current.effects.filter(entry=>{
  const target=match.units.get(entry.target);
  if(entry.slot===0&&entry.buff&&target){
   const own=target.skillState?.slows?.find(value=>value.buff===entry.buff&&value.source===hero.id&&value.until===entry.until);
   if(!own)return false;
   if(entry.until<=match.frame||target.hp<=0||!hasUnitAbility(match,target,entry.buff)){
    target.skillState.slows=target.skillState.slows.filter(value=>value!==own);
    mark(target,entry.buff,false);
    return false;
   }
  }
  return entry.until>match.frame&&target?.hp>0&&(!entry.buff||hasUnitAbility(match,target,entry.buff));
 });
}

function validVictim(match,hero,target){
 return Boolean(target&&target.team!==hero.team&&target.hp>0&&target.kind!=="structure"&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc")&&match.visibleTo(hero.team,target));
}

export const nightStalkerKit={
 target(slot){return ["unit","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){return slot===3||(slot===0||slot===1)&&validVictim(match,hero,target);},
 modifyRank(match,hero,slot,rank){
  if(!rank.rank)return rank;
  if(slot===1){
   const variant=ability(match,1).variants[0],level=hero.skillState?.nightStalker?.fearLevel;
   if(!level)return rank;
   return {...variant.levels[level-1],rank:rank.rank,nativeAbility:variant.id,nativeRank:level};
  }
  if(slot===3&&hero.inventory.some(entry=>entry?.id===ability(match,3).scepter.item)){
   const variant=ability(match,3).variants[0];
   return {...variant.levels[rank.rank-1],nativeAbility:variant.id,nativeRank:rank.rank};
  }
  return rank;
 },
 abilityPresentation(match,hero,slot){
  if(slot!==1||!hero.skills[1])return;
  const definition=ability(match,1),variant=definition.variants[0];
  return {icon:variant.icon,hotkey:variant.hotkey,name:variant.name};
 },
 onInventorySync(match,hero){
  if(hero.key!=="nightStalker")return;
  const definition=ability(match,2);
  let replaced=false;
  for(let slot=0;slot<hero.inventory.length;slot++){
   const entry=hero.inventory[slot];
   if(!entry||entry.id===definition.scepterItem||!definition.scepterInputs.includes(entry.id))continue;
   hero.inventory[slot]=null;
   const destination=hero.inventory.indexOf(null);
   hero.inventory[destination]=match.itemRules.newEntry(definition.scepterItem,(match.frame-match.started)*50);
   replaced=true;
  }
  if(replaced)hero.bag=hero.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
 },
 onLearn(match,hero,slot){
  if((slot!==1&&slot!==2)||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=ability(match,2),day=daylight(match);
  if(!current.tracking){
   current.tracking=true;current.nextSync=match.frame+ticks(definition.periodMs);
   current.nextSight=match.frame+ticks(definition.sightPeriodMs);current.region=mutationRegion(match);
  }
  if(slot===1)current.fearLevel=day?5:hero.skills[1];
  else updateHunter(match,hero,day);
 },
 onCastStart(match,hero,order,rank){
  if(order.arg===1&&rank.nativeRank<5)
   state(hero).shadow={x:hero.x,y:hero.y,facing:hero.facing,begin:match.frame};
 },
 onSpellEndCast(match,hero,context){
  if(hero.key==="nightStalker"&&context.ability===ability(match,1).variants[0].id)state(hero).shadow=null;
 },
 onCast(match,hero,order,rank){
  if(order.arg===3){
   const current=state(hero),oldDay=daylight(match);
   setTimeOverride(match,{durationMs:rank.durationMs,hour:0,source:hero.id});
   refreshSightRadius(match,hero);
   if(oldDay&&current.tracking){synchronize(match,hero,false);current.region=mutationRegion(match);}
   return;
  }
  const target=match.units.get(order.target);
  if(!target)return;
  const blocked=captureSpellBlock(match,hero,target,order.arg);
  if(order.arg===0&&!blocked)slow(match,hero,target);
  launchSpellProjectile(match,hero,order,rank,{speed:order.arg===0?ability(match,0).projectileSpeed:ability(match,1).variants[0].projectileSpeed,homing:true,blocked,disjointable:true});
 },
 onImpact(match,hero,target,hit,rank){
  if(hit.blocked||target.hp<=0||target.invulnerable||isMagicImmune(match,target))return;
  if(hit.skill===0){
   const definition=ability(match,0);
   applyStun(match,target,rank.stunMs);
   match.damage(hero,target,hit.amount,"magic");
   effect(match,hero,0,target,definition.effect,match.frame+ticks(definition.effect.modelDurationMs));
  }else if(hit.skill===1){
   const variant=ability(match,1).variants[0],buff=variant.buff,duration=target.kind==="hero"?rank.durationMs:rank.unitDurationMs;
   const options={source:hero.id,ability:variant.id,missBasisPoints:rank.missBasisPoints,stackGroup:buff.id,interruptSpells:true};
   if(!applyBlind(match,target,duration,buff.id,options))throw Error("Crippling Fear blind payload unavailable");
   applySilence(match,target,duration,buff.id,options);
   effect(match,hero,1,target,buff,match.frame+ticks(duration),buff.id);
  }
 },
 onUnitDeath(match,killer,unit){
  if(unit.key==="nightStalker"){
   const current=state(unit);current.shadow=null;
   if(current.tracking)updateHunter(match,unit,daylight(match));
  }
 },
 onTick(match,hero){
  const current=state(hero);
  if(current.tracking){
   const day=daylight(match),definition=ability(match,2),region=mutationRegion(match);
   if(current.nextSync<=match.frame||region!==0&&region!==current.region){
    synchronize(match,hero,day);
    if(current.nextSync<=match.frame)current.nextSync+=ticks(definition.periodMs)*(1+Math.floor((match.frame-current.nextSync)/ticks(definition.periodMs)));
   }
   current.region=region;
   if(current.nextSight<=match.frame){
    sightSample(match,hero);
    current.nextSight+=ticks(definition.sightPeriodMs)*(1+Math.floor((match.frame-current.nextSight)/ticks(definition.sightPeriodMs)));
   }else refreshSightRadius(match,hero);
  }
  removeEffects(match,hero);
 },
 timeOfDay(match,hero){
  return timeOverrideFor(match,hero.id);
 },
 aiOrder(match,hero,target){
  if(!target||!validVictim(match,hero,target))return null;
  for(const slot of [3,1,0]){
   const victim=slot===3?undefined:target;
   if(slot===3&&(!daylight(match)||distance(hero,target)>ability(match,1).variants[0].levels[0].castRange))continue;
   if(hero.skills[slot]&&match.canCast(hero,slot,victim)&&(!victim||distance(hero,target)<=match.rank(hero,slot).castRange))
    return {actor:hero.actor??hero.team,type:"cast",arg:slot,target:victim?.id??0};
  }
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.nightStalker;
  if(!current)return [];
  const result=[];
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   result.push({kind:"attachment",source:hero.id,target:entry.target,key:`night-stalker:${hero.id}:${entry.serial}`,skill:entry.slot,model:entry.art.model,attachment:entry.art.attachment,sequence:entry.art.sequence,loop:Boolean(entry.buff),begin:entry.begin,until:entry.until,deathOnRemove:Boolean(entry.buff)});
  }
  if(hero.hp>0&&current.hands){
   for(const hand of ability(match,2).handEffects)for(const attachment of hand.attachments)
    result.push({kind:"attachment",source:hero.id,target:hero.id,key:`night-stalker:${hero.id}:${hand.id}:${attachment}`,skill:2,model:hand.effect.model,sequence:hand.effect.sequence,loop:true,begin:current.handsSince,attachment});
  }
  if(current.shadow){
   const shadow=ability(match,1).castShadow;
   result.push({kind:"unit",source:hero.id,key:`night-stalker:${hero.id}:fear-shadow`,skill:1,model:shadow.model,sequence:shadow.sequence,begin:current.shadow.begin,scale:Number(shadow.modelScale),vertexColor:[0,0,0],opacityByte:shadow.opacityByte,x:current.shadow.x,y:current.shadow.y,facingMilliRadians:current.shadow.facing,loop:false});
  }
  return result;
 },
};
