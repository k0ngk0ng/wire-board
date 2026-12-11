import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,isPaused,isHexed}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyGlobalEntry,applyTimedLife,updateUnitEntry}from "../unit-entry.mjs";

function state(hero){hero.skillState??={};const current=hero.skillState.earthshaker??={sequence:0,effects:[],proxies:[],fissures:[],totems:[],attackWatches:[],aftershockPending:null,sharedEchoInitialDamageHundredths:0};current.runeRepairs??=[];current.runeProxies??=[];return current;}
function ability(match,slot){return match.data.abilities[match.data.heroes.earthshaker.abilities[slot]];}
function owners(match){return match.players.filter(value=>value?.key==="earthshaker").sort((a,b)=>a.id-b.id);}
function shared(match,hero){return state(owners(match)[0]??hero);}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy<=(radius*fixed)**2;}
function classified(match,unit,type){return Boolean(unit[type]||unit.kind===type||match.blueprint(unit).unitTypes?.includes(type));}
function heroClass(match,unit){const definition=match.blueprint(unit);return unit.kind==="hero"||unit.hero===true||definition.unitTypes?.includes("hero")||["STR","AGI","INT"].includes(definition.primary);}
function ground(match,unit){const types=match.blueprint(unit).targetTypes??[];return !types.includes("air")||types.includes("ground");}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function basicTarget(match,hero,target,definition){return target.hp>0&&!target.removed&&target.team!==hero.team&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,definition.excludedMarker);}
function fissureTarget(match,hero,target){const definition=ability(match,0);return basicTarget(match,hero,target,definition)&&(!classified(match,target,"ancient")||definition.ancientExceptions.includes(match.blueprint(target).id));}
function nativeMagicTarget(match,target){return target.hp>0&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target);}
function actor(unit){return unit.ownerActor??unit.actor??null;}

function effect(match,hero,target,slot,art,durationMs=null,point=null,options={}){
 if(!art?.model)return 0;const current=state(hero),position=point??target,entry={serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,art,begin:match.frame,until:durationMs===0?Number.MAX_SAFE_INTEGER:match.frame+ticks(durationMs??art.modelDurationMs),releaseAt:null,sustained:durationMs!==null,scale:options.scale??1,height:options.height??0};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,durationMs:(entry.until-match.frame)*50,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed),phase:"earthshakerOriginal"});return entry.serial;
}
function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}

function createProxy(match,hero,owner,point,definition=ability(match,0).stunProxy){
 const current=state(hero),unit={id:match.nextId++,kind:"proxy",key:definition.id,team:owner.team,ownerActor:actor(owner),ownerHeroId:owner.ownerHeroId??(owner.kind==="hero"?owner.id:0),owner:owner.ownerHeroId??(owner.kind==="hero"?owner.id:0),playerColor:owner.playerColor??(owner.team===0?0:6),x:point.x,y:point.y,hp:definition.hp*100,maxHp:definition.hp*100,definition,abilities:[...definition.nativeAbilityIds],skillState:{},expires:0};applyGlobalEntry(match,unit);current.proxies.push({unit,expired:false});return unit;
}
function castProxy(match,hero,owner,point,abilityId,rank){const unit=createProxy(match,hero,owner,point);unit.abilities.push(abilityId);unit.skillState.nativeAbilityLevels={[abilityId]:rank};return unit;}

function fissure(match,hero,order,rank){
 if(typeof match.destructibles?.createTemporary!=="function")throw Error("Earthshaker Fissure requires shared original temporary-destructible pathing");
 const current=state(hero),definition=ability(match,0),destination=worldPoint(order.x,order.y),angle=Math.atan2(destination.y-hero.y,destination.x-hero.x),dx=Math.round(Math.cos(angle)*1000000),dy=Math.round(Math.sin(angle)*1000000),[left,bottom,right,top]=definition.boundsFixed256,margin=definition.clampMargin*fixed,entry={serial:++current.sequence,begin:match.frame,until:match.frame+ticks(definition.durationMs),segments:[]},targets=new Set();
 for(let index=1;index<=definition.segments;index++){
  const point={x:Math.max(left+margin,Math.min(right-margin,hero.x+Math.round(index*definition.spacing*fixed*dx/1000000))),y:Math.max(bottom+margin,Math.min(top-margin,hero.y+Math.round(index*definition.spacing*fixed*dy/1000000)))},facingMilliDegrees=match.random(0,definition.wall.facingMaximumMilliDegrees),variation=match.random(0,definition.wall.variationMaximum),created=match.destructibles.createTemporary(definition.wall,{source:hero.id,x:point.x,y:point.y,facingMilliDegrees,scaleBasisPoints:definition.wall.scaleBasisPoints,variation,durationMs:definition.durationMs}),id=typeof created==="object"?created.id:created;
  if(!Number.isSafeInteger(id))throw Error("Original temporary destructible must return a checkpointed integer identity");entry.segments.push({id,...point,facingMilliDegrees,variation});effect(match,hero,null,0,definition.effect,null,point);
  for(const target of match.units.values())if(fissureTarget(match,hero,target)&&within(point,target,definition.damageRadius))targets.add(target.id);
 }
 current.fissures.push(entry);
 for(const id of [...targets].sort((a,b)=>a-b)){const target=match.units.get(id);if(!target)continue;const proxy=castProxy(match,hero,target,target,definition.stunAbility.id,rank.rank);if(nativeMagicTarget(match,target))applyStun(match,target,rank.stunMs,definition.stunAbility.buff.id);const amount=match.damage(hero,target,rank.damageHundredths,"magic",definition.nativeDamageProfile);match.emit("fissureHit",{source:hero.id,target:target.id,skill:0,rank:rank.rank,stunSource:proxy.id,amount,damageHundredths:rank.damageHundredths});}
 match.emit("fissure",{source:hero.id,skill:0,serial:entry.serial,rank:rank.rank,segments:entry.segments.map(value=>value.id),until:entry.until});
}

function removeTotem(match,unit,reason){
 const definition=ability(match,1);if(typeof match.removeNativeRoar==="function")match.removeNativeRoar(unit,definition.buff.id);else if(hasUnitAbility(match,unit,definition.buff.id))throw Error("Earthshaker requires shared native Roar withdrawal");removeBuff(unit,definition.buff.id);unit.skillState??={};unit.skillState.attackPercentBonuses=unit.skillState.attackPercentBonuses?.filter(value=>value.buff!==definition.buff.id)??[];
 for(const owner of owners(match))for(const entry of state(owner).totems)if(entry.target===unit.id&&!entry.complete){entry.complete=true;releaseEffect(match,owner,entry.effect);match.emit("totemEnd",{source:unit.id,skill:1,reason});}
}
function totem(match,hero,rank){
 if(typeof match.castNativeRoar!=="function"||typeof match.removeNativeRoar!=="function")throw Error("Earthshaker Totem requires shared native Roar service");const definition=ability(match,1);hero.skillState??={};if(hero.skillState.attackPercentBonuses)hero.skillState.attackPercentBonuses=hero.skillState.attackPercentBonuses.filter(value=>value.buff!==definition.buff.id);const result=match.castNativeRoar({source:hero,ability:definition.id,nativeRank:rank.rank,targetMode:"none",sourceAtUs:match.frame*50000});match.emit("enchantTotem",{source:hero.id,skill:1,rank:rank.rank,nativeRoar:result.ok,targets:result.targets,reason:result.reason??null});
}

function aftershock(match,hero){
 const current=state(hero),pending=current.aftershockPending;current.aftershockPending=null;if(!pending||!hero.skills[2])return;const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1],proxy=castProxy(match,hero,hero,hero,definition.nativeAbility,rank.rank),targets=[...match.units.values()].filter(target=>target.hp>0&&target.team!==hero.team&&!classified(match,target,"structure")&&nativeMagicTarget(match,target)&&ground(match,target)&&within(hero,target,definition.radius)),hits=[];
 effect(match,hero,null,2,definition.effect,null,hero);
 for(const target of targets.sort((a,b)=>a.id-b.id)){const amount=match.damage(proxy,target,rank.damageHundredths,"magic",{creditHero:hero.id});applyStun(match,target,rank.stunMs,definition.buff.id);hits.push({target:target.id,amount});}
 match.emit("earthshakerAftershock",{source:hero.id,damageSource:proxy.id,skill:2,triggerAbility:pending.ability,rank:rank.rank,hits});
}

function echoFan(match,hero,proxy,reflector,rank,secondPass){
 const definition=ability(match,3),native=match.data.abilities[definition.nativeEchoAbility];proxy.x=reflector.x;proxy.y=reflector.y;updateUnitEntry(match,proxy);const targets=[...match.units.values()].filter(target=>target.hp>0&&target.team!==hero.team&&!classified(match,target,"structure")&&nativeMagicTarget(match,target)&&ground(match,target)&&within(reflector,target,definition.echoRadius));
 for(const target of targets.sort((a,b)=>a.id-b.id)){const parameters={...native.levels[rank-1],rank,nativeAbility:definition.nativeEchoAbility,nativeRank:rank},shot=launchSpellProjectile(match,hero,{arg:3,target:target.id},parameters,{homing:true,speed:definition.speed,stepMs:50,impactSteps:1,amount:0,disjointable:false}),gap=Math.round(Math.hypot(target.x-reflector.x,target.y-reflector.y));shot.x=reflector.x;shot.y=reflector.y;shot.at=match.frame+Math.max(1,ticks(Math.ceil(gap*1000/(fixed*definition.speed))));shot.earthshakerEcho={proxy:proxy.id,reflector:reflector.id,rank,raw:definition.levels[rank-1].echoDamageHundredths,secondPass};}
 match.emit("earthshakerEchoFan",{source:hero.id,damageSource:proxy.id,reflector:reflector.id,skill:3,rank,ability:definition.nativeEchoAbility,secondPass,targets:targets.map(value=>value.id)});
}

function echo(match,hero,rank){
 const current=state(hero),global=shared(match,hero),definition=ability(match,3);for(const assignment of definition.initialAssignments)if(assignment.conditionRank===rank.rank){global.sharedEchoInitialDamageHundredths=assignment.damageHundredths;break;}
 const raw=global.sharedEchoInitialDamageHundredths,visual=createProxy(match,hero,hero,hero,definition.visualProxy);applyTimedLife(match,visual,definition.visualProxy.durationMs,"BTLF",{source:"F63"});match.reveals.push({source:hero.id,ability:definition.id,team:hero.team,earthshakerProxy:visual.id,x:hero.x,y:hero.y,radius:definition.visualProxy.sight.day,trueSightRadius:0,fly:definition.visualProxy.movementType==="fly",from:match.frame,until:visual.expires});
 const native=castProxy(match,hero,hero,hero,definition.nativeEchoAbility,rank.rank);native.modelScaleBasisPoints=definition.echoProxyScaleBasisPoints;castProxy(match,hero,hero,hero,definition.unusedHalfAbility,rank.rank);
 const targets=[...match.units.values()].filter(target=>basicTarget(match,hero,target,definition)&&within(hero,target,definition.reflectorRadius)).sort((a,b)=>a.id-b.id),scepter=upgraded(match,hero);match.emit("earthshakerEcho",{source:hero.id,skill:3,rank:rank.rank,scepter,initialDamageHundredths:raw,reflectors:targets.map(value=>value.id),damageSource:native.id});
 for(const target of targets){echoFan(match,hero,native,target,rank.rank,false);match.damage(hero,target,raw,"magic",definition.nativeDamageProfile);}
 if(scepter)for(const target of targets)if(heroClass(match,target)||target.illusion||target.isIllusion)echoFan(match,hero,native,target,rank.rank,true);
 current.lastEchoFrame=match.frame;
}

function runePickup(match,unit,context){
 const definition=match.data.abilities.A0DL?.runeRepair;if(!unit||!definition||context?.itemId!==definition.itemId||(match.blueprint(unit).id??unit.key)!==definition.heroId)return false;const controller=owners(match).find(value=>actor(value)===actor(unit))??owners(match)[0]??unit,current=state(controller);if(typeof match.removeNativeRoar==="function")match.removeNativeRoar(unit,definition.removedBuff);removeBuff(unit,definition.removedBuff);current.runeRepairs.push({serial:++current.sequence,target:unit.id,itemId:context.itemId,dropId:context.dropId,createdFrame:match.frame,atUs:match.frame*50000+definition.delayUs});match.emit("earthshakerRunePickup",{source:unit.id,itemId:context.itemId,dropId:context.dropId,removedBuff:definition.removedBuff,nativePowerupConsumptionVerified:false});return true;
}
function runeRepair(match,hero,job){
 const unit=match.units.get(job.target),definition=ability(match,1).runeRepair;job.complete=true;if(!unit)return;if(typeof match.spawnSummoned!=="function")throw Error("Earthshaker Rune repair requires a real original e00E unit");const proxy=match.spawnSummoned(unit,definition.proxy,[unit.x/fixed,unit.y/fixed],{controllable:false,ability:definition.ability});proxy.idleAggro=false;proxy.order={type:"hold"};proxy.abilities??=[];if(!proxy.abilities.includes(definition.ability))proxy.abilities.push(definition.ability);proxy.skillState??={};proxy.skillState.nativeAbilityLevels={...proxy.skillState.nativeAbilityLevels,[definition.ability]:definition.nativeRank};proxy.skillState.nativeOrder=definition.order;state(hero).runeProxies.push(proxy.id);const result=typeof match.castNativeRoar==="function"?match.castNativeRoar({source:proxy,ability:definition.ability,nativeRank:definition.nativeRank,targetMode:"none",sourceAtUs:job.atUs}):null;match.emit("earthshakerRuneRoarIntent",{source:unit.id,proxy:proxy.id,itemId:job.itemId,dropId:job.dropId,ability:definition.ability,nativeRank:definition.nativeRank,order:definition.order,targetMode:"none",sourceAtUs:job.atUs,executed:result?.ok??false,targets:result?.targets??[],nativePowerupConsumptionVerified:false});
}

export const earthshakerKit={
 target(slot){return slot===0?"point":slot===2?"passive":"none";},
 canCast(match,hero,slot){return slot===0?typeof match.destructibles?.createTemporary==="function":slot===1?typeof match.castNativeRoar==="function"&&typeof match.removeNativeRoar==="function"&&match.data.powerups?.abilities?.A0DL?.nativeFields.code==="Aroa":slot===3;},
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],nativeAbility:ability(match,3).scepter.ability,nativeRank:rank.rank,scepter:true}:rank;},
 onSpellEffect(match,caster,context){if(caster.key!=="earthshaker"||!caster.skills[2]||!ability(match,2).triggerAbilityIds.includes(context.ability))return;state(caster).aftershockPending={ability:context.ability,frame:match.frame};},
 onCast(match,hero,order,rank){if(order.arg===0)fissure(match,hero,order,rank);else if(order.arg===1)totem(match,hero,rank);else if(order.arg===3)echo(match,hero,rank);aftershock(match,hero);},
 onAttackStart(match,attacker,target){if(!target||!hasUnitAbility(match,attacker,ability(match,1).buff.id))return;const controller=owners(match)[0];if(!controller)return;state(controller).attackWatches.push({attacker:attacker.id,target:target.id,untilUs:match.frame*50000+ability(match,1).damageWatchUs});},
 onDamage(match,source,target){const controller=owners(match)[0];if(!controller)return;if(state(controller).attackWatches.some(entry=>entry.attacker===source.id&&entry.target===target.id&&entry.untilUs>match.frame*50000))removeTotem(match,source,"own-damage");},
 onImpact(match,hero,target,hit){const entry=hit.earthshakerEcho;if(!entry||target.hp<=0)return;const proxy=state(hero).proxies.find(value=>value.unit.id===entry.proxy)?.unit;if(!proxy)return;const amount=match.damage(proxy,target,entry.raw,"magic",{creditHero:hero.id});match.emit("earthshakerEchoImpact",{source:hero.id,target:target.id,damageSource:proxy.id,skill:3,rank:entry.rank,damageHundredths:entry.raw,amount,secondPass:entry.secondPass});match.emit("impact",{source:hero.id,target:target.id,skill:3,model:hit.projectile.model,scale:hit.projectile.scale,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});},
 onItemPickup(match,unit,context){return runePickup(match,unit,context);},
 onUnitDeath(match,killer,victim){if(hasUnitAbility(match,victim,ability(match,1).buff.id))removeTotem(match,victim,"death");},
 onTick(match,hero){
  const current=state(hero);for(const job of current.runeRepairs)if(job.createdFrame<match.frame&&job.atUs<=match.frame*50000)runeRepair(match,hero,job);current.runeRepairs=current.runeRepairs.filter(value=>!value.complete);current.runeProxies=current.runeProxies.filter(id=>match.units.has(id));for(const entry of current.totems){entry.complete=true;releaseEffect(match,hero,entry.effect);}current.totems=[];current.attackWatches=current.attackWatches.filter(value=>value.untilUs>match.frame*50000);
  for(const entry of current.proxies)if(!entry.expired&&entry.unit.expires&&entry.unit.expires<=match.frame){entry.expired=true;match.killNoReward(null,entry.unit,"earthshaker-proxy-timed-life");match.reveals=match.reveals.filter(value=>value.earthshakerProxy!==entry.unit.id);}current.proxies=current.proxies.filter(value=>!value.expired||match.effects.some(hit=>hit.earthshakerEcho?.proxy===value.unit.id));current.fissures=current.fissures.filter(value=>value.until>match.frame);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){if(hero.hp<=0||hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero)||!target||!match.visibleTo(hero.team,target))return null;const near=[...match.units.values()].filter(value=>value.hp>0&&value.team!==hero.team&&match.visibleTo(hero.team,value)&&within(hero,value,ability(match,3).reflectorRadius));if(hero.skills[3]&&near.length>=2&&match.canCast(hero,3))return {actor:hero.actor,type:"cast",arg:3,target:0};if(hero.skills[1]&&!hasUnitAbility(match,hero,ability(match,1).buff.id)&&within(hero,target,250)&&match.canCast(hero,1))return {actor:hero.actor,type:"cast",arg:1,target:0};if(hero.skills[0]&&within(hero,target,match.rank(hero,0).castRange)&&match.canCast(hero,0))return {actor:hero.actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};return null;},
 visuals(match,hero){
  const current=hero.skillState?.earthshaker,result=[];if(!current)return result;
  for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;let sequence=art.sequence,begin=entry.begin,phase="initial",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}else if(entry.sustained){const birth=ticks(art.nativeSequences.birth?.durationMs??0);if(art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:ground?"ground":"attachment",key:`earthshaker:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until===Number.MAX_SAFE_INTEGER?null:entry.until,x:entry.x,y:entry.y,height:entry.height,scale:entry.scale,allowDead:true});}return result;
 },
};
