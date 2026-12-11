import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {isOrganicUnit,hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.vengefulSpirit??={sequence:0,waves:[],waveBuffs:[],stuns:[],swaps:[],flagResets:[],pathingResets:[],effects:[],auraNext:null,auraMembers:[],auraOwners:[],deathRegistered:false,deathMonitors:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.vengefulSpirit.abilities[slot]];}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function ordinaryVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!isMagicImmune(match,target));}

function effect(match,hero,target,slot,art,until=null,point=null){
 if(!art?.model)return 0;
 const current=state(hero),sequence=until===null&&art.nativeSequences.death?"death":art.sequence,position=target??point;
 const entry={serial:++current.sequence,target:target?.id??0,slot,art,sequence,begin:match.frame,until:until??match.frame+ticks(art.nativeSequences[sequence].durationMs),sustained:until!==null,releaseAt:null,x:position.x,y:position.y};
 current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence,durationMs:(entry.until-match.frame)*50,persistent:true,phase:"vengeOriginal",x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});return entry.serial;
}

function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function extendEffect(hero,serial,until){const entry=state(hero).effects.find(value=>value.serial===serial&&value.releaseAt===null);if(!entry)return false;entry.until=until;return true;}

function waveVictim(match,hero,target,definition){return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.allowedAncientTypes.includes(unitType(match,target)));}

function howlArmor(match,hero,target,rank){
 const current=state(hero),definition=ability(match,1).armor,until=match.frame+ticks(definition.durationMs);
 target.skillState??={};target.skillState.armorBonuses??=[];target.skillState.armorBonuses=target.skillState.armorBonuses.filter(value=>value.stackGroup!==definition.buff.id);target.skillState.armorBonuses.push({source:hero.id,ability:definition.ability,buff:definition.buff.id,stackGroup:definition.buff.id,armorHundredths:rank.armorHundredths,until});
 let record=current.waveBuffs.find(value=>value.target===target.id);
 if(!record){record={target:target.id,until,effect:effect(match,hero,target,1,definition.buff,until)};current.waveBuffs.push(record);}
 else{record.until=until;if(!extendEffect(hero,record.effect,until))record.effect=effect(match,hero,target,1,definition.buff,until);}
}

function advanceWave(match,hero,wave){
 const definition=ability(match,1);wave.count++;wave.next+=ticks(definition.periodMs);
 if(wave.count>definition.centers){wave.complete=true;return;}
 const point={x:wave.x,y:wave.y};
 for(const target of match.units.values())if(!wave.hit.includes(target.id)&&waveVictim(match,hero,target,definition)&&within(point,target,definition.damageRadius)){
  wave.hit.push(target.id);const ethereal=definition.etherealAbilities.some(id=>hasUnitAbility(match,target,id));
  if(!ethereal||!isMagicImmune(match,target))match.damage(hero,target,wave.rank.damage*100,ethereal?"magic":"pure",ethereal?definition.etherealDamageProfile:definition.nativeDamageProfile);
 }
 for(const target of match.units.values())if(target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isMagicImmune(match,target)&&!hasUnitAbility(match,target,"Aloc")&&within(point,target,definition.armor.radius))howlArmor(match,hero,target,wave.rank);
 effect(match,hero,null,1,definition.effect,null,point);
 if(wave.count%definition.vision.everyNthTick===0){
  const proxy=definition.visionProxy,dummy={id:match.nextId++,key:proxy.id,kind:"proxy",team:hero.team,ownerActor:hero.actor??hero.team,...point,hp:proxy.hp*100,maxHp:proxy.hp*100,abilities:[...proxy.nativeAbilityIds],skillState:{},definition:proxy};
  match.killNoReward(null,dummy,"venge-wave-death-vision");match.reveal(hero,point,proxy.sight.day,definition.vision.fogFlashMs,{ability:definition.id,fly:proxy.fly,trueSightRadius:0});
 }
 const bounds=definition.clip.simulationInitialPlayableArea,margin=definition.clip.margin;
 wave.x=Math.max((bounds[0]+margin)*fixed,Math.min((bounds[2]-margin)*fixed,wave.x+wave.dx));wave.y=Math.max((bounds[1]+margin)*fixed,Math.min((bounds[3]-margin)*fixed,wave.y+wave.dy));
}

function beginWave(match,hero,order,rank){
 const definition=ability(match,1),point=worldPoint(order.x,order.y),dx=point.x-hero.x,dy=point.y-hero.y,distance=Math.hypot(dx,dy),step=definition.stepDistance*fixed;
 state(hero).waves.push({x:hero.x,y:hero.y,dx:distance?Math.round(dx*step/distance):step,dy:distance?Math.round(dy*step/distance):0,count:0,next:match.frame+ticks(definition.periodMs),hit:[],rank:{...rank}});
}

function auraRecipient(match,owner,target){return target.hp>0&&target.team===owner.team&&!["structure","proxy"].includes(target.kind)&&!hasUnitAbility(match,target,"Aloc");}

function syncAuraEffects(match,hero,field,records,art,until){
 const current=state(hero),previous=current[field];
 for(const record of records){const old=previous.find(value=>value.key===record.key);record.effect=old&&extendEffect(hero,old.effect,until)?old.effect:effect(match,hero,match.units.get(record.target),2,art,until);}
 for(const old of previous)if(!records.some(value=>value.key===old.key))releaseEffect(match,hero,old.effect);
 current[field]=records;
}

function refreshAuras(match,hero){
 const current=state(hero),definition=ability(match,2),until=match.frame+ticks(definition.simulationProfile.refreshMs+definition.simulationProfile.lingerMs)+1,owners=[],members=[];
 for(const target of match.units.values())if(target.skillState?.attackPercentBonuses)target.skillState.attackPercentBonuses=target.skillState.attackPercentBonuses.filter(value=>value.vengeOwner!==hero.id);
 for(const owner of match.units.values()){
  if(owner.hp<=0)continue;
  const sources=[];
  if(owner.key==="vengefulSpirit"&&owner.skills?.[2]&&(!owner.illusion||definition.illusionsBestowAuras)){const rank=definition.levels[owner.skills[2]-1];sources.push({ability:definition.id,damageBasisPoints:rank.damageBasisPoints,radius:rank.aoe,negative:false});}
  for(const carrier of owner.skillState?.vengeDeathAuras??[])if(carrier.source===hero.id){const rank=definition.deathAura.levels[carrier.rank-1];sources.push({ability:rank.ability,damageBasisPoints:rank.damageBasisPoints,radius:rank.radius,negative:true});}
  for(const source of sources){
   owners.push({key:`owner:${owner.id}:${source.ability}`,target:owner.id,negative:source.negative,carrier:owner.id});
   for(const target of match.units.values())if(auraRecipient(match,owner,target)&&within(owner,target,source.radius)){
    target.skillState??={};target.skillState.attackPercentBonuses??=[];target.skillState.attackPercentBonuses.push({source:owner.id,ability:source.ability,buff:definition.buff.id,stackGroup:definition.buff.id,damageBasisPoints:source.damageBasisPoints,until,vengeOwner:hero.id,negative:source.negative});
    members.push({key:`member:${owner.id}:${target.id}:${source.ability}`,target:target.id,negative:source.negative,carrier:owner.id,damageBasisPoints:source.damageBasisPoints});
   }
  }
 }
 const selected=new Map();for(const member of members){const old=selected.get(member.target);if(!old||Math.abs(member.damageBasisPoints)>Math.abs(old.damageBasisPoints))selected.set(member.target,member);}
 syncAuraEffects(match,hero,"auraMembers",[...selected.values()],definition.buff,until);syncAuraEffects(match,hero,"auraOwners",owners,definition.ownerEffect,until);
}

function clearNegativeAura(match,hero,carrier){
 if(!carrier)return;
 carrier.skillState??={};carrier.skillState.vengeDeathAuras=[];
 for(const target of match.units.values())if(target.skillState?.attackPercentBonuses)target.skillState.attackPercentBonuses=target.skillState.attackPercentBonuses.filter(value=>!value.negative||value.source!==carrier.id);
 const current=state(hero);
 for(const field of ["auraMembers","auraOwners"]){for(const record of current[field])if(record.negative&&record.carrier===carrier.id)releaseEffect(match,hero,record.effect);current[field]=current[field].filter(value=>!value.negative||value.carrier!==carrier.id);}
}

function resolveKiller(match,killer){
 if(!killer||killer.kind==="hero"||!hasUnitAbility(match,killer,ability(match,2).deathAura.ownerMarker))return killer;
 const actor=killer.ownerActor??killer.actor??killer.team;return Number.isInteger(actor)&&match.players[actor]?match.players[actor]:killer;
}

function beginSwap(match,hero,target){
 const current=state(hero),definition=ability(match,3),begin=match.frame,until=begin+ticks(definition.lightning.scriptDurationMs),record={serial:++current.sequence,target:target.id,x:hero.x,y:hero.y,tx:target.x,ty:target.y,at:begin+definition.simulationZeroTimerFrames,begin,until,complete:false};
 current.swaps.push(record);match.killTreesInSquare(record.x,record.y,definition.treeSquareRadius);match.killTreesInSquare(record.tx,record.ty,definition.treeSquareRadius);
}

function advanceSwap(match,hero,swap){
 const current=state(hero),definition=ability(match,3),target=match.units.get(swap.target);effect(match,hero,hero,3,definition.effect);if(target)effect(match,hero,target,3,definition.effect);else effect(match,hero,null,3,definition.effect,null,{x:swap.tx,y:swap.ty});
 match.transport(hero,swap.tx,swap.ty,{sourceFunction:"ON4",nativeProfile:definition.simulationTransportProfile});
 if(target){
  target.skillState??={};target.skillState.nativeIntegers??={};target.skillState.nativeIntegers[definition.targetFlag.key]=1;current.flagResets.push({target:target.id,key:definition.targetFlag.key,at:match.frame+ticks(definition.targetFlag.durationMs)});
  match.transport(target,swap.x,swap.y,{sourceFunction:"ON4",nativeProfile:definition.simulationTransportProfile});
  if(definition.pathingBypass.regions.some(rect=>target.x>=rect[0]*fixed&&target.x<=rect[2]*fixed&&target.y>=rect[1]*fixed&&target.y<=rect[3]*fixed)){target.pathingDisabled=true;current.pathingResets.push({target:target.id,at:match.frame+ticks(definition.pathingBypass.durationMs)});}
 }
 swap.complete=true;
}

export const vengefulSpiritKit={
 target(slot){return slot===1?"point":slot===2?"passive":"unit";},
 canCast(match,hero,slot,target){
  if(slot===1)return true;
  if(slot===2)return false;
  if(slot===0)return ordinaryVictim(match,hero,target)&&match.visibleTo(hero.team,target);
  return Boolean(target&&target!==hero&&target.hp>0&&target.kind!=="structure"&&!target.invulnerable&&!classified(match,target,"mechanical")&&!classified(match,target,"ancient")&&(target.kind==="hero"||upgraded(match,hero))&&match.visibleTo(hero.team,target));
 },
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onLearn(match,hero,slot){if(slot!==2)return;const current=state(hero);current.auraNext=match.frame;if(hero.skills[2]===1&&!hero.illusion)current.deathRegistered=true;},
 onCastStart(match,hero,order){
  if(order.arg===0)effect(match,hero,hero,0,ability(match,0).casterEffect);
  if(order.arg===3&&!match.nav.walkable(hero.x/fixed,hero.y/fixed)){
   const error=ability(match,3).castStartError;match.clearOrder(hero);match.emit("interfaceError",{source:hero.id,target:hero.id,skill:3,text:error.text,lifetimeMs:error.lifetimeMs,color:error.color,nativePositionHundredths:error.nativePositionHundredths,audienceActor:hero.actor??hero.team});match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:error.sound,global:true,audienceActor:hero.actor??hero.team});return false;
  }
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===1){beginWave(match,hero,order,rank);return;}
  const target=match.units.get(order.target);if(!target)return;
  if(order.arg===0)launchSpellProjectile(match,hero,order,rank,{homing:true,speed:ability(match,0).projectileSpeed,stepMs:50,impactSteps:1,blocked:captureSpellBlock(match,hero,target,0)});
  else if(order.arg===3&&!captureSpellBlock(match,hero,target,3))beginSwap(match,hero,target);
 },
 onImpact(match,hero,target,hit,rank){
  if(!hit.blocked&&ordinaryVictim(match,hero,target)){
   if(applyStun(match,target,rank.stunMs,ability(match,0).stunBuff.id)){const until=target.stunUntil;state(hero).stuns.push({target:target.id,until,effect:effect(match,hero,target,0,ability(match,0).stunBuff,until)});}
   match.damage(hero,target,hit.amount,"magic");
  }
  match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   if(hero?.key!=="vengefulSpirit")continue;
   const current=state(hero);
   for(const monitor of current.deathMonitors)if(monitor.killer===victim.id)clearNegativeAura(match,hero,victim);
   if(hero.id!==victim.id||!current.deathRegistered)continue;
   const target=resolveKiller(match,killer);if(target?.kind!=="hero")continue;
   current.deathMonitors.push({killer:target.id,next:match.frame+ticks(ability(match,2).deathAura.pollMs)});
   const rank=hero.skills[2];if(!rank)continue;
   target.skillState??={};target.skillState.vengeDeathAuras??=[];const container=ability(match,2).deathAura.levels[rank-1].containerAbility;
   if(!target.skillState.vengeDeathAuras.some(value=>value.container===container))target.skillState.vengeDeathAuras.push({source:hero.id,rank,container});
  }
 },
 onTick(match,hero){
  const current=state(hero),definition=ability(match,2);
  for(const monitor of current.deathMonitors)if(monitor.next<=match.frame){monitor.next+=ticks(definition.deathAura.pollMs);if(hero.hp>0)clearNegativeAura(match,hero,match.units.get(monitor.killer));}
  if(current.auraNext===null)current.auraNext=match.frame;
  if(current.auraNext<=match.frame){refreshAuras(match,hero);current.auraNext=match.frame+ticks(definition.simulationProfile.refreshMs);}
  for(const wave of current.waves)if(wave.next<=match.frame)advanceWave(match,hero,wave);current.waves=current.waves.filter(value=>!value.complete);
  for(const swap of current.swaps)if(!swap.complete&&swap.at<=match.frame)advanceSwap(match,hero,swap);current.swaps=current.swaps.filter(value=>value.until>match.frame||!value.complete);
  for(const timer of current.flagResets)if(timer.at<=match.frame){const target=match.units.get(timer.target);if(target?.skillState?.nativeIntegers)target.skillState.nativeIntegers[timer.key]=0;}current.flagResets=current.flagResets.filter(value=>value.at>match.frame);
  for(const timer of current.pathingResets)if(timer.at<=match.frame){const target=match.units.get(timer.target);if(target){target.pathingDisabled=false;target.route=[];target.cursor=0;target.nextPath=match.frame;}}current.pathingResets=current.pathingResets.filter(value=>value.at>match.frame);
  for(const record of current.waveBuffs){const target=match.units.get(record.target);if(!target||target.hp<=0||record.until<=match.frame||!target.skillState?.armorBonuses?.some(value=>value.buff===ability(match,1).armor.buff.id&&value.until>match.frame)){releaseEffect(match,hero,record.effect);record.complete=true;}}current.waveBuffs=current.waveBuffs.filter(value=>!value.complete);
  for(const record of current.stuns){const target=match.units.get(record.target);if(!target||target.hp<=0||record.until<=match.frame||target.stunUntil<=match.frame){releaseEffect(match,hero,record.effect);record.complete=true;}}current.stuns=current.stuns.filter(value=>!value.complete);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(value=>value.until>match.frame);
  match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.ability!==ability(match,1).id||value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[0]&&match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.team,type:"cast",arg:0,target:target.id};
  if(hero.skills[1]&&match.canCast(hero,1)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.team,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(hero.skills[3]&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.team,type:"cast",arg:3,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.vengefulSpirit,result=[];if(!current)return result;
  for(const swap of current.swaps)if(swap.until>match.frame){const definition=ability(match,3).lightning,settings={...definition,color:definition.scriptColorBasisPoints.map(value=>Math.round(value*255/10000)),durationMs:definition.scriptDurationMs};result.push({kind:"lightning",key:`venge:${hero.id}:swap:${swap.serial}`,source:hero.id,target:swap.target,skill:3,type:definition.type,texture:definition.texture,settings,x:swap.x,y:swap.y,tx:swap.tx,ty:swap.ty,sourceHeight:0,targetHeight:0,begin:swap.begin,until:swap.until});}
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;let sequence=entry.sequence,begin=entry.begin,phase="initial",loop=false;
   if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}
   else if(entry.sustained){const birth=ticks(art.nativeSequences.birth?.durationMs??0);if(art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}
   result.push({kind:ground?"ground":"attachment",key:`venge:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});
  }
  return result;
 },
};
