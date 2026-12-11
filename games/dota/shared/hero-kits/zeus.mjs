import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {isOrganicUnit,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.zeus??={sequence:0,arcs:[],delayed:[],lightning:[],effects:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.zeus.abilities[slot]];}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){const limit=radius*fixed;return squared(a,b)<=limit*limit;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function hasAbility(match,unit,id){return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.buffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id)||match.blueprint(unit).nativeAbilityIds?.includes(id));}
function immune(match,target){return isMagicImmune(match,target);}
function nativeVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!immune(match,target));}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}

function shortEffect(match,hero,target,slot,art,point){
 if(!art?.model)return;
 const current=state(hero),record={serial:++current.sequence,target:target?.id??0,skill:slot,art,x:target?.x??point.x,y:target?.y??point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)};
 current.effects.push(record);
 match.emit("skillEffect",{source:hero.id,target:record.target,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs:art.modelDurationMs,persistent:true,phase:slot===2?"staticField":"lightningImpact",x:Math.round(record.x/fixed),y:Math.round(record.y/fixed)});
}

function addLightning(match,hero,slot,type,from,target,point,extra={}){
 const current=state(hero),definition=ability(match,slot).lightning[type];
 current.lightning.push({serial:++current.sequence,skill:slot,type,fromId:from.id??0,target:target?.id??0,x:from.x,y:from.y,tx:target?.x??point.x,ty:target?.y??point.y,sourceHeight:from.height??60,targetHeight:target?match.blueprint(target).weaponVisual?.impactZ??60:60,begin:match.frame,until:match.frame+ticks(definition.durationMs),...extra});
}

function addReveal(match,hero,slot,point){
 const definition=ability(match,slot).reveal;
 match.reveals.push({source:hero.id,ability:ability(match,slot).id,team:hero.team,x:point.x,y:point.y,radius:definition.radius,trueSightRadius:definition.trueSightRadius,fly:definition.fly,from:match.frame,until:match.frame+ticks(definition.durationMs)});
}

function staticField(match,hero){
 const rank=hero.skills[2];if(!rank)return;
 const definition=ability(match,2),parameters=definition.levels[rank-1];
 for(const target of match.units.values()){
  if(target.hp<=0||target.team===hero.team||target.kind==="structure"||hasAbility(match,target,definition.excludedMarker)||!within(hero,target,definition.radius))continue;
  const raw=Math.floor(target.hp*parameters.currentHealthBasisPoints/10000);
  if(!definition.simulationBlocksSpellImmunity||!immune(match,target))match.damage(hero,target,raw,"magic");
  shortEffect(match,hero,target,2,definition.effect);
 }
}

function arcEligible(match,hero,target){return nativeVictim(match,hero,target)&&match.visibleTo(hero.team,target);}
function arcDelay(definition,from,to){return Math.max(1,ticks(Math.round(Math.sqrt(squared(from,to))*1000/(fixed*definition.speed))));}

function advanceArc(match,hero,arc){
 const definition=ability(match,0),target=match.units.get(arc.target);
 if(!target||!arcEligible(match,hero,target)){arc.active=false;return;}
 match.damage(hero,target,arc.rank.damage*100,"magic");
 shortEffect(match,hero,target,0,definition.impactEffect);
 const previous=arc.previous?match.units.get(arc.previous):null;
 addLightning(match,hero,0,arc.index===0?"CLPB":"CLSB",previous??{x:arc.proxyX,y:arc.proxyY,height:match.blueprint(hero).weaponVisual?.launchZ??60},target,null,arc.index===0?{proxy:arc.serial}:{});
 match.emit("impact",{source:hero.id,target:target.id,skill:0,arc:arc.serial,index:arc.index,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 arc.visited.push(target.id);arc.index++;
 if(arc.index>=arc.rank.targets){arc.active=false;return;}
 const candidates=[...match.units.values()].filter(value=>!arc.visited.includes(value.id)&&arcEligible(match,hero,value)&&within(target,value,arc.rank.aoe));
 candidates.sort((a,b)=>squared(target,a)-squared(target,b)||a.id-b.id);
 const next=candidates[0];if(!next){arc.active=false;return;}
 arc.previous=target.id;arc.target=next.id;arc.next=match.frame+arcDelay(definition,target,next);
}

function lightningBolt(match,hero,order,rank){
 const definition=ability(match,1);let target=match.units.get(order.target);
 let point=target??worldPoint(order.x??0,order.y??0);
 if(!target){
  const candidates=[...match.units.values()].filter(value=>value.kind==="hero"&&value.hp>0&&value.team!==hero.team&&!immune(match,value)&&!hasAbility(match,value,definition.excludedMarker)&&(!classified(match,value,"ancient")||definition.groundAllowedAncientTypes.includes(unitType(match,value)))&&within(point,value,definition.groundSearchRadius));
  candidates.sort((a,b)=>squared(point,a)-squared(point,b)||a.id-b.id);target=candidates[0];
  if(target)point=target;
 }
 if(target){
  if(!target.invulnerable)applyStun(match,target,definition.stun.durationMs,definition.stun.buff.id);
  state(hero).delayed.push({at:match.frame+ticks(definition.damageDelayMs),target:target.id,amount:rank.damage*100});
 }
 addReveal(match,hero,1,point);
 addLightning(match,hero,1,"CLPB",{x:point.x,y:point.y,height:definition.reveal.height},target,point);
 shortEffect(match,hero,target,1,definition.impactEffect,point);
}

function wrath(match,hero,rank){
 const definition=ability(match,3);
 const targets=[...match.units.values()].filter(target=>target.kind==="hero"&&target.team!==hero.team&&!definition.excludedHeroTypes.includes(unitType(match,target))).map(target=>({target,invisible:match.isInvisible(target)&&!match.detectedTo(hero.team,target)}));
 for(const {target,invisible}of targets){
  const point={x:target.x,y:target.y};addReveal(match,hero,3,point);
  if(!nativeVictim(match,hero,target)||definition.simulationRequiresExistingDetection&&invisible)continue;
  addLightning(match,hero,3,"CLPB",{...point,height:definition.reveal.height},target,point);
  shortEffect(match,hero,target,3,definition.impactEffect);
  match.damage(hero,target,rank.damage*100,"magic");
  match.emit("impact",{source:hero.id,target:target.id,skill:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 }
}

export const zeusKit={
 target(slot){return slot===0?"unit":slot===1?"unit-or-point":slot===2?"passive":"none";},
 canCast(match,hero,slot,target){
  if(slot===3)return true;
  if(slot===1&&!target)return true;
  return (slot===0||slot===1)&&Boolean(nativeVictim(match,hero,target)&&match.visibleTo(hero.team,target));
 },
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onCast(match,hero,order,rank){
  if(![0,1,3].includes(order.arg))return;
  staticField(match,hero);
  if(order.arg===0){
   const target=match.units.get(order.target);if(!target)return;
   const current=state(hero),definition=ability(match,0),nativeRange=Number(definition.nativeDamageFields["Rng"+rank.rank]);
   current.arcs.push({serial:++current.sequence,rank:{...rank},target:target.id,previous:0,index:0,visited:[],active:within(hero,target,nativeRange),proxyX:hero.x,proxyY:hero.y,followUntil:match.frame+ticks(definition.proxy.followMs),until:match.frame+ticks(definition.proxy.lifetimeMs),next:match.frame+arcDelay(definition,hero,target)});
  }else if(order.arg===1){if(!order.target||!captureSpellBlock(match,hero,match.units.get(order.target),order.arg))lightningBolt(match,hero,order,rank);}
  else wrath(match,hero,rank);
 },
 onTick(match,hero){
  const current=state(hero);
  for(const pending of current.delayed)if(pending.at<=match.frame){
   const target=match.units.get(pending.target);
   if(target&&target.hp>0&&!immune(match,target))match.damage(hero,target,pending.amount,"magic");
   if(target)match.emit("impact",{source:hero.id,target:target.id,skill:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  }
  current.delayed=current.delayed.filter(pending=>pending.at>match.frame);
  for(const arc of current.arcs){
   if(match.frame<=arc.followUntil){arc.proxyX=hero.x;arc.proxyY=hero.y;}
   if(arc.active&&arc.next<=match.frame)advanceArc(match,hero,arc);
  }
  current.arcs=current.arcs.filter(arc=>arc.until>match.frame);
  for(const bolt of current.lightning){
   const proxy=current.arcs.find(arc=>arc.serial===bolt.proxy),from=match.units.get(bolt.fromId),target=match.units.get(bolt.target);
   if(proxy){bolt.x=proxy.proxyX;bolt.y=proxy.proxyY;}else if(from){bolt.x=from.x;bolt.y=from.y;}
   if(target){bolt.tx=target.x;bolt.ty=target.y;}
  }
  current.lightning=current.lightning.filter(bolt=>bolt.until>match.frame);
  for(const effect of current.effects){const target=match.units.get(effect.target);if(target){effect.x=target.x;effect.y=target.y;}}
  current.effects=current.effects.filter(effect=>effect.until>match.frame);
  match.reveals=match.reveals.filter(reveal=>reveal.source!==hero.id||!["A2WQ","A29G"].includes(reveal.ability)||reveal.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&target.kind==="hero"&&target.hp<=match.rank(hero,3).damage*75&&match.canCast(hero,3))return {actor:hero.team,type:"cast",arg:3};
  for(const slot of [1,0])if(hero.skills[slot]&&match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor:hero.team,type:"cast",arg:slot,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.zeus,result=[];if(!current)return result;
  for(const bolt of current.lightning){
   if(bolt.until<=match.frame)continue;
   const settings=ability(match,bolt.skill).lightning[bolt.type];
   result.push({kind:"lightning",key:`zeus:${hero.id}:lightning:${bolt.serial}`,source:hero.id,target:bolt.target,skill:bolt.skill,type:bolt.type,texture:settings.texture,settings,x:bolt.x,y:bolt.y,tx:bolt.tx,ty:bolt.ty,sourceHeight:bolt.sourceHeight,targetHeight:bolt.targetHeight,begin:bolt.begin,until:bolt.until});
  }
  for(const effect of current.effects){
   if(effect.until<=match.frame)continue;
   const target=match.units.get(effect.target),ground=!target||target.hp<=0;
   result.push({kind:ground?"ground":"attachment",key:`zeus:${hero.id}:effect:${effect.serial}`,source:hero.id,target:ground?0:effect.target,skill:effect.skill,model:effect.art.model,attachment:effect.art.attachment,sequence:effect.art.sequence,loop:false,begin:effect.begin,until:effect.until,x:effect.x,y:effect.y,height:0,allowDead:true});
  }
  return result;
 },
};
