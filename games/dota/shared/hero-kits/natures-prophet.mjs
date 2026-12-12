import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,captureSpellBlock}from "../spell-protection.mjs";
import {isPaused,isHexed}from "../status.mjs";
import {updateNativeChains,nativeChainVisuals}from "../native-chain.mjs";

const minimum=-8192*fixed,maximum=8192*fixed-1;

function state(hero){hero.skillState??={};return hero.skillState.naturesProphet??={sequence:0,sprouts:[],effects:[],teleport:null};}
function ability(match,slot){return match.data.abilities[match.data.heroes.naturesProphet.abilities[slot]];}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function classified(match,unit,kind){return Boolean(unit[kind]||unit.kind===kind||match.blueprint(unit).unitTypes?.includes(kind));}
function treeReady(match){return ["createTemporary","livingTrees","killTree"].every(name=>typeof match.destructibles?.[name]==="function");}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function nativeLevel(match,hero,id){const explicit=hero.skillState?.nativeAbilityLevels?.[id]??hero.nativeAbilityLevels?.[id];if(Number.isSafeInteger(explicit))return explicit;if(hero.removedNativeAbilities?.includes(id))return 0;const definition=ability(match,3),enhanced=upgraded(match,hero);return id===(enhanced?definition.scepter.ability:definition.id)?hero.skills[3]:0;}
function bounded(point){return Number.isSafeInteger(point.x)&&Number.isSafeInteger(point.y)&&point.x>=minimum&&point.x<=maximum&&point.y>=minimum&&point.y<=maximum;}
function nativeTreesReady(match){return treeReady(match)&&typeof match.destructibles.queryNativeCircle==="function";}
function treeCandidates(match,point,radius){if(!nativeTreesReady(match))return [];return match.destructibles.queryNativeCircle(point,radius*fixed,{targetMask:64,alive:true});}
function scriptVictim(match,hero,target){const definition=ability(match,0);return target.hp>0&&!target.removed&&target.team!==hero.team&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,"Aloc")&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.allowedAncientTypes.includes(match.blueprint(target).id));}
function sproutTarget(match,hero,target){return Boolean(target&&target.hp>0&&!target.removed&&!target.invulnerable&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,"Aloc")&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target));}
function wrathTarget(match,hero,target){return Boolean(target&&target.hp>0&&!target.removed&&target.team!==hero.team&&!target.invulnerable&&!classified(match,target,"structure")&&!classified(match,target,"ancient")&&!hasUnitAbility(match,target,"Aloc")&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target));}
function helpDisabled(match,target){const actor=target.ownerActor??target.actor;return Number.isSafeInteger(actor)&&typeof match.isHelpDisabled==="function"&&match.isHelpDisabled(actor);}

function disableHelpError(match,hero,target){
 const error=ability(match,0).disableHelpError,text=error.nativeText,prefix=text.prefix.slice(2);match.emit("prophetDisableHelp",{source:hero.id,target:target.id,skill:0,...error});match.emit("interfaceError",{source:hero.id,target:hero.id,skill:0,text:error.text,lifetimeMs:text.durationMs,color:[0,2,4,6].map(index=>Number.parseInt(prefix.slice(index,index+2),16)),nativePositionHundredths:[text.xBasisPoints/100,text.yBasisPoints/100],audienceActor:hero.actor});match.emit("skillSound",{source:hero.id,target:hero.id,skill:0,key:error.sound,global:true,audienceActor:hero.actor});
}

function sprout(match,hero,order,rank){
 if(!treeReady(match))throw Error("Prophet requires unified livingTrees/killTree temporary and static original trees");
 const target=match.units.get(order.target);if(target&&target.team!==hero.team&&captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),definition=ability(match,0),point=target?{x:target.x,y:target.y}:worldPoint(order.x,order.y),victims=[...match.units.values()].filter(value=>scriptVictim(match,hero,value)&&within(point,value,definition.recenterRadius)),entry={serial:++current.sequence,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(rank.durationMs),trees:[],rejected:0};
 match.reveals.push({source:hero.id,ability:definition.id,serial:entry.serial,team:hero.team,x:point.x,y:point.y,radius:definition.revealRadius,fly:true,from:match.frame,until:entry.until});
 for(let ordinal=definition.ring.firstOrdinal;ordinal<definition.ring.firstOrdinal+definition.ring.count;ordinal++){
  const angle=ordinal*definition.ring.angleStepMilliDegrees*Math.PI/180000,x=point.x+Math.round(Math.cos(angle)*definition.ring.radius*fixed),y=point.y+Math.round(Math.sin(angle)*definition.ring.radius*fixed),facingMilliDegrees=match.random(0,definition.facingMaximumMilliDegrees);
  if(!bounded({x,y})){entry.rejected++;continue;}const created=match.destructibles.createTemporary(definition.tree,{source:hero.id,x,y,facingMilliDegrees,scaleBasisPoints:definition.tree.scaleBasisPoints,variation:definition.tree.variation,durationMs:rank.durationMs}),id=typeof created==="object"?created.id:created;if(!Number.isSafeInteger(id))throw Error("Original Sprout tree requires a checkpointed integer identity");entry.trees.push({id,x,y,facingMilliDegrees,deadAt:null});
 }
 for(const victim of victims){victim.x=point.x;victim.y=point.y;}
 current.sprouts.push(entry);match.unitBodies?.invalidate();if(match.vision){match.vision.updated=-1;match.vision.cached=null;}match.emit("prophetSprout",{source:hero.id,target:target?.id??0,skill:0,rank:rank.rank,serial:entry.serial,trees:entry.trees.map(value=>value.id),rejected:entry.rejected,until:entry.until,x:point.x,y:point.y});
}

function teleportEffect(match,hero,point){
 const current=state(hero),art=ability(match,1).effect,sequence=art.nativeSequences.death?"death":art.sequence,durationMs=art.nativeSequences[sequence].durationMs;
 const teleport=ability(match,1),indicator=teleport.minimapIndicator;
 if(indicator){
  current.pings??=[];
  current.pings.push({x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(teleport.allyPingMs+indicator.nativeSequences.death.durationMs)});
  if(current.pings.length>16)current.pings.shift();
 }
 for(const position of [{x:hero.x,y:hero.y},point])current.effects.push({serial:++current.sequence,slot:1,x:position.x,y:position.y,art,sequence,begin:match.frame,until:match.frame+ticks(durationMs)});
 match.emit("prophetTeleportStart",{source:hero.id,skill:1,x:point.x,y:point.y,allyPingMs:ability(match,1).allyPingMs});
}

function teleport(match,hero,order,rank){
 const point=worldPoint(order.x,order.y),dx=point.x-hero.x,dy=point.y-hero.y,distance=Math.round(Math.hypot(dx,dy)),length=Math.max(rank.minimumRange*fixed,Math.min(rank.maximumRange*fixed,distance));let x,y;
 if(distance===0){x=hero.x+Math.round(Math.cos((hero.facing??0)/1000)*length);y=hero.y+Math.round(Math.sin((hero.facing??0)/1000)*length);}else{x=hero.x+Math.round(dx*length/distance);y=hero.y+Math.round(dy*length/distance);}
 state(hero).teleport=null;match.disjoint(hero);const moved=match.transport(hero,x,y);match.emit("prophetTeleport",{source:hero.id,skill:1,rank:rank.rank,moved,x:hero.x,y:hero.y});
}

function forceOfNature(match,hero,order,rank){
 if(!nativeTreesReady(match))throw Error("Prophet Force of Nature requires unified native circle and per-tree KillDestructable");const definition=ability(match,2),point=worldPoint(order.x,order.y),trees=treeCandidates(match,point,rank.aoe),killed=[],summons=[];
 for(const tree of trees)if(tree.nativeClass!=="CGhostImage"&&match.destructibles.killTree(tree.id,{source:hero.id}))killed.push(tree.id);
 for(let index=0;index<Math.min(rank.maximumTreants,trees.length);index++){const summon=match.spawnSummoned(hero,definition.treant,[point.x/fixed,point.y/fixed],{durationMs:rank.durationMs,timedLifeBuff:definition.timedLifeBuff,ability:definition.id,controllable:true});summon.facing=Math.round(definition.creationFacingMilliDegrees*Math.PI/180000);summons.push(summon.id);}
 match.emit("prophetForceOfNature",{source:hero.id,skill:2,rank:rank.rank,trees:trees.map(value=>value.id),killed,summons,x:point.x,y:point.y,profile:definition.simulationProfile.conversion});
}

function wrath(match,hero,order){
 if(typeof match.castNativeChain!=="function")throw Error("Prophet Wrath requires the bounded fresh-proxy native chain service");
 const definition=ability(match,3),normalRank=nativeLevel(match,hero,definition.id),enhanced=normalRank===0,rank=normalRank||nativeLevel(match,hero,definition.scepter.ability),nativeId=enhanced?definition.scepter.nativeAbility:definition.nativeAbility,levels=enhanced?definition.scepter.levels:definition.levels,level=levels[rank-1];if(!level)return;
 let target=match.units.get(order.target);if(!target){const point=worldPoint(order.x,order.y),origin=worldPoint(...definition.scriptSearchOrigin);target=[...match.units.values()].filter(value=>scriptVictim(match,hero,value)&&within(origin,value,definition.scriptSearchRadius)&&match.visibleTo(hero.team,value)).sort((a,b)=>squared(point,a)-squared(point,b)||a.id-b.id)[0];}if(!target)return;
 const proxy=match.spawnSummoned(hero,definition.proxy,[hero.x/fixed,hero.y/fixed],{controllable:false,ability:nativeId});proxy.idleAggro=false;proxy.order={type:"hold"};proxy.nativeAbilities??=[];if(!proxy.nativeAbilities.includes(nativeId))proxy.nativeAbilities.push(nativeId);proxy.skillState.nativeAbilityLevels={...proxy.skillState.nativeAbilityLevels,[nativeId]:rank};
 const accepted=match.castNativeChain({source:proxy,target,ability:nativeId,rank,level:{...level},definition:match.data.abilities[nativeId],creditHero:hero.id,carrier:enhanced?definition.scepter.ability:definition.id,projectile:definition.projectile,lightning:definition.lightning})===true;
 match.emit("prophetWrath",{source:hero.id,target:target.id,skill:3,proxy:proxy.id,ability:nativeId,rank,scepter:enhanced,accepted});
}

export const naturesProphetKit={
 target(slot){return ["unit-or-point","point","point","unit-or-point"][slot];},
 canCast(match,hero,slot,target){return slot===0?treeReady(match)&&(!target||sproutTarget(match,hero,target)):slot===1?true:slot===2?nativeTreesReady(match):slot===3?typeof match.castNativeChain==="function"&&(!target||wrathTarget(match,hero,target)):false;},
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank?.rank)return rank;
  const definition=ability(match,3);
  return upgraded(match,hero)?{...rank,...definition.scepter.levels[rank.rank-1],nativeAbility:definition.scepter.ability,nativeRank:rank.rank,scepter:true}:{...rank,nativeAbility:definition.id,nativeRank:rank.rank};
 },
 onCastStart(match,hero,order,rank){
  const target=match.units.get(order.target);
  if(order.arg===0){if(!treeReady(match)||target&&!sproutTarget(match,hero,target))return false;if(target&&target.team===hero.team&&helpDisabled(match,target)){disableHelpError(match,hero,target);return false;}return target?true:bounded(worldPoint(order.x,order.y));}
  if(order.arg===1){const point=worldPoint(order.x,order.y);if(!bounded(point)||match.vision.stateAt(hero.team,point.x,point.y)===0)return false;state(hero).teleport={x:point.x,y:point.y,begin:match.frame,rank:rank.rank};teleportEffect(match,hero,point);return true;}
  if(order.arg===2)return nativeTreesReady(match)&&treeCandidates(match,worldPoint(order.x,order.y),rank.aoe).length>0;
  return order.arg===3&&typeof match.castNativeChain==="function";
 },
 onCast(match,hero,order,rank){if(order.arg===0)sprout(match,hero,order,rank);else if(order.arg===1)teleport(match,hero,order,rank);else if(order.arg===2)forceOfNature(match,hero,order,rank);else if(order.arg===3)wrath(match,hero,order);},
 onSpellEndCast(match,caster,event){if(caster.key==="naturesProphet"&&event.slot===1&&caster.skillState?.naturesProphet)caster.skillState.naturesProphet.teleport=null;},
 onTick(match,hero){
  const chains=hero.skillState?.nativeChains;
  if(chains&&(chains.casts.length||chains.effects.length))updateNativeChains(match,hero.id);
  const current=hero.skillState?.naturesProphet;
  if(!current)return;
  if(current.sprouts.length){
   current.sprouts=current.sprouts.filter(value=>value.until>match.frame);
   for(const entry of current.sprouts)for(const tree of entry.trees)if(tree.deadAt===null&&!match.destructibles.alive(tree.id))tree.deadAt=match.frame;
   match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.ability!==ability(match,0).id||value.until>match.frame);
  }
  if(current.effects.length)current.effects=current.effects.filter(value=>value.until>match.frame);
  if(current.pings?.length)current.pings=current.pings.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(hero.hp<=0||hero.windup||hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero)||!target||target.hp<=0||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&wrathTarget(match,hero,target)&&match.canCast(hero,3,target))return {actor:hero.actor,type:"cast",arg:3,target:target.id};
  if(hero.skills[0]&&sproutTarget(match,hero,target)&&within(hero,target,match.rank(hero,0).castRange)&&match.canCast(hero,0,target))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
  if(hero.skills[2]&&match.canCast(hero,2)){const rank=match.rank(hero,2),tree=treeCandidates(match,target,rank.aoe).find(value=>within(hero,value,rank.castRange)&&match.vision.stateAt(hero.team,value.x,value.y)===2);if(tree)return {actor:hero.actor,type:"groundCast",arg:2,x:Math.round(tree.x/fixed),y:Math.round(tree.y/fixed)};}
  if(hero.skills[1]&&!within(hero,target,match.blueprint(hero).range??600)&&match.canCast(hero,1)&&match.vision.stateAt(hero.team,target.x,target.y)>0)return {actor:hero.actor,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 presentation(){return {opacityByte:255};},
 visuals(match,hero){
  const current=hero.skillState?.naturesProphet,result=nativeChainVisuals(match,hero.id);if(!current)return result;
  for(const entry of current.effects)if(entry.until>match.frame)result.push({kind:"ground",key:`naturesProphet:${hero.id}:effect:${entry.serial}`,source:hero.id,target:0,skill:entry.slot,model:entry.art.model,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});
  return result;
 },
};
