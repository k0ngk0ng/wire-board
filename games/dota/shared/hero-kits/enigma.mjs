import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,applyPause,removePause}from "../status.mjs";
import {applyTimedLife}from "../unit-entry.mjs";
import {hasUnitAbility,captureSpellBlock,isMagicImmune,isOrganicUnit,isLocustUnit}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.enigma??={serial:0,malefices:[],splits:[],pulses:[],effects:[],hole:null};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.enigma.abilities[slot]];}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.deathNotified);}
function within(a,b,radius){return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;}
function upgraded(match,hero){return hero.inventory.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id));}
function structure(match,unit){return unit.kind==="structure"||match.blueprint(unit).targetTypes?.includes("structure");}
function ancient(match,unit){return Boolean(unit.ancient||unit.kind==="roshan"||match.blueprint(unit).unitTypes?.includes("ancient"));}
function areaTarget(match,hero,target,definition){
 if(!alive(target)||target.team===hero.team||structure(match,target)||hasUnitAbility(match,target,ability(match,2).marker)||isLocustUnit(match,target))return false;
 return !ancient(match,target)||definition.ancientExceptions.includes(match.blueprint(target).id);
}
function canConvert(match,hero,target){
 if(!alive(target)||target.kind==="hero"||target.illusion||target.invulnerable||structure(match,target)||ancient(match,target)||isLocustUnit(match,target))return false;
 return (target.team===hero.team||!isMagicImmune(match,target))&&match.visibleTo(hero.team,target);
}
function tooStrong(match,target){
 if(target.kind==="creep")return false;
 const definition=ability(match,1);
 return (target.level??definition.highLevels[match.blueprint(target).id]??1)>definition.maxLevel;
}
function error(match,hero,slot,info){
 match.emit("interfaceError",{source:hero.id,target:hero.id,skill:slot,text:info.text,lifetimeMs:info.lifetimeMs,color:info.color,nativePositionHundredths:info.nativePositionHundredths,audienceActor:hero.actor});
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:slot,key:info.sound,global:true,audienceActor:hero.actor});
 return false;
}
function forbidden(match,point){
 const definition=ability(match,3),margin=definition.margin*fixed;
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
 if((point.x<left+margin||point.x>right-margin)&&(point.y<bottom+margin||point.y>top-margin))return true;
 return Object.values(definition.rects).some(([l,b,r,t])=>point.x>=l*fixed&&point.x<=r*fixed&&point.y>=b*fixed&&point.y<=t*fixed);
}
function summon(match,owner,id,point,abilityId,durationMs=0,timedLifeBuff="",controllable=false){
 const unit=match.spawnSummoned(owner,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{durationMs,ability:abilityId,timedLifeBuff,controllable});
 if(controllable)unit.order=null;
 else{unit.idleAggro=false;unit.invulnerable=true;unit.pathingDisabled=true;}
 return unit;
}
function grant(unit,id,rank){
 unit.nativeAbilities??=[];if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.skillState.nativeAbilityLevels[id]=rank;
}
function buff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function maleficeHit(match,hero,target,rank){
 if(!alive(target))return;
 const definition=ability(match,0);
 const proxy=summon(match,target,definition.proxy,target,definition.stunId);
 grant(proxy,definition.stunId,rank.stunRank);
 if(!isMagicImmune(match,target))applyStun(match,target,rank.stunMs,definition.buff);
 const amount=match.damage(hero,target,rank.damage*100,"magic",definition.damageProfile);
 match.emit("enigmaMalefice",{source:hero.id,target:target.id,skill:0,rank:rank.rank,proxy:proxy.id,order:definition.stunOrder,amount,stunMs:rank.stunMs});
}
function malefice(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,0))return;
 const current=state(hero);
 for(const ms of ability(match,0).hitsMs){
  if(ms===0)maleficeHit(match,hero,target,rank);
  else current.malefices.push({target:target.id,rank:rank.rank,at:match.frame+ticks(ms)});
 }
}
function eidolon(match,hero,rank,origin,index,count,generation,durationMs){
 const definition=ability(match,1),data=match.data.summonedUnits[rank.unitId];
 const radius=data.collision*2,angle=2*Math.PI*index/count;
 const point={x:origin.x+Math.round(Math.cos(angle)*radius*fixed),y:origin.y+Math.round(Math.sin(angle)*radius*fixed)};
 const unit=summon(match,hero,rank.unitId,point,definition.summonAbility,durationMs,definition.buff,true);
 unit.skillState.eidolon={rank:rank.rank,hits:0,generation,split:false};
 const current=state(hero);
 current.effects.push({slot:1,serial:++current.serial,fromX:origin.x,fromY:origin.y,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(radius*1000/definition.missile.speed)});
 return unit;
}
function convert(match,hero,target,rank){
 const definition=ability(match,1);
 const proxy=summon(match,hero,definition.proxy,target,definition.summonAbility);
 target.hp=definition.setHp*100;
 for(const packet of definition.packets)match.damage(hero,target,packet.damage*100,packet.mode===2?"physical":"magic",packet.profile);
 grant(proxy,definition.summonAbility,rank.rank);
 const units=[];
 for(let i=0;i<rank.count;i++)units.push(eidolon(match,hero,rank,proxy,i,rank.count,1,rank.durationMs).id);
 match.emit("enigmaConversion",{source:hero.id,target:target.id,skill:1,proxy:proxy.id,order:definition.nativeOrder,units,rank:rank.rank});
}
function countHit(match,hero,source,target,hit){
 const record=source.skillState?.eidolon;
 if(!record||source.ownerHeroId!==hero.id||!alive(source)||record.split||hit.secondary||hit.miss||source.team===target.team||structure(match,target))return;
 const rank=ability(match,1).levels[record.rank-1];
 if(record.generation>=rank.generations)return;
 if(++record.hits===rank.splitHits){
  record.split=true;
  state(hero).splits.push({unit:source.id,at:match.frame+ticks(rank.splitDelayMs)});
 }
}
function split(match,hero,entry){
 const source=match.units.get(entry.unit);
 if(!alive(source)||source.expires<=match.frame)return;
 const record=source.skillState.eidolon,definition=ability(match,1),rank=definition.levels[record.rank-1];
 const duration=(source.expires-match.frame)*50+rank.splitBonusMs;
 source.hp=source.maxHp;
 if(rank.splitBonusMs)applyTimedLife(match,source,duration,definition.buff);
 const child=eidolon(match,hero,rank,source,0,1,record.generation+1,duration);
 if(source.order?.type==="attack")match.forceAttack(child,match.units.get(source.order.target));
 match.emit("enigmaSplit",{source:hero.id,target:source.id,skill:1,unit:child.id,until:child.expires});
}
function pulse(match,hero,point,rank){
 const current=state(hero),definition=ability(match,2),serial=++current.serial;
 const proxy=summon(match,hero,definition.proxy,point,definition.helper,definition.proxyMs,definition.lifeBuff);
 grant(proxy,definition.helper,rank.rank);
 const record={serial,x:point.x,y:point.y,proxy:proxy.id,begin:match.frame,until:proxy.expires,token:"enigma:"+hero.id+":pulse:"+serial,next:match.frame+ticks(definition.periodMs),count:0};
 current.pulses.push(record);
 const changed=[];
 for(const tree of match.destructibles.livingTrees())if(within(point,tree,rank.aoe)){
  const result=match.destructibles.killTreeEntry(tree.id,hero.id);if(result)changed.push(result);
 }
 if(changed.length)match.destructibles.recompose(changed);
 match.emit("skillSound",{source:hero.id,target:0,skill:2,key:definition.sound,token:record.token,loop:true,global:false,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
}
function pulseTick(match,hero,entry){
 const definition=ability(match,2),current=state(hero);
 const basisPoints=definition.levels[hero.skills[2]-1].maxHpBasisPoints,hits=[];
 entry.count++;entry.next+=ticks(definition.periodMs);
 for(const target of [...match.units.values()]){
  if(!within(entry,target,definition.radius)||!areaTarget(match,hero,target,definition))continue;
  const ethereal=definition.etherealMarkers.some(id=>hasUnitAbility(match,target,id));
  const raw=Math.floor(target.maxHp*basisPoints/10000);
  const amount=match.damage(hero,target,raw,ethereal?"magic":"pure",ethereal?definition.ethereal:definition.universal);
  hits.push({target:target.id,amount});
  if(within(entry,target,definition.levels[0].aoe))current.effects.push({slot:2,serial:++current.serial,target:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(definition.targetArt.modelDurationMs)});
 }
 match.emit("enigmaPulse",{source:hero.id,skill:2,serial:entry.serial,count:entry.count,basisPoints,hits});
 if(entry.count===definition.ticks)match.emit("skillSoundStop",{source:hero.id,key:definition.sound,skill:2,token:entry.token});
}
function holeStart(match,hero,point,rank){
 const current=state(hero),definition=ability(match,3),serial=++current.serial;
 const id=rank.nativeAbility??definition.id,cloud=definition.clouds[hero.team];
 match.beginChannel(hero,{ability:id,slot:3,durationMs:rank.durationMs});
 const proxy=summon(match,hero,definition.proxy,point,cloud);
 const center=summon(match,hero,definition.center,point,definition.tidal);
 grant(proxy,cloud,1);grant(center,definition.tidal,rank.rank);
 const shadows=[];
 for(let i=0;i<definition.shadowCount;i++)shadows.push(summon(match,hero,definition.shadow,point,id).id);
 const entry={serial,rank:rank.rank,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(rank.durationMs),token:"enigma:"+hero.id+":hole:"+serial,
  next:match.frame+ticks(definition.periodMs),evaluation:0,center:center.id,proxy:proxy.id,locked:[],shadows};
 current.hole=entry;
 match.emit("enigmaHole",{source:hero.id,skill:3,target:center.id,proxy:proxy.id,shadows,rank:rank.rank,cloud,until:entry.until});
}
function release(match,entry,record){
 const unit=match.units.get(record.id);
 if(!unit)return;
 removePause(match,unit,entry.token);
 const definition=ability(match,3);
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(id=>id!==definition.targetArt.id&&id!==definition.cloudBuff);
}
function holeStep(match,hero,entry){
 const definition=ability(match,3),rank=definition.levels[entry.rank-1];
 entry.evaluation++;entry.next+=ticks(definition.periodMs);
 const damaging=definition.pulseEvals.includes(entry.evaluation),pulse=ability(match,2);
 const bp=damaging&&upgraded(match,hero)&&hero.skills[2]?pulse.levels[hero.skills[2]-1].maxHpBasisPoints:0;
 const current=[],hits=[];
 for(const unit of [...match.units.values()]){
  if(!within(entry,unit,definition.radius)||!areaTarget(match,hero,unit,definition))continue;
  const previous=entry.locked.find(record=>record.id===unit.id);
  if(!previous){
   match.clearOrder(unit,"black-hole");
   applyPause(match,unit,{token:entry.token,source:hero.id,ability:definition.id});
  }
  current.push(previous??{id:unit.id,begin:match.frame});
  const angle=Math.atan2(unit.y-entry.y,unit.x-entry.x);
  unit.facing=Math.round(angle*1000);
  const amount=definition.step*fixed;
  match.forcePosition(unit,unit.x-Math.round(Math.cos(angle)*amount),unit.y-Math.round(Math.sin(angle)*amount));
  const tidal=within(entry,unit,rank.outerRadius)&&isOrganicUnit(match,unit);
  if(tidal)buff(unit,definition.targetArt.id);
  if(within(entry,unit,definition.cloudRadius)&&!ancient(match,unit)&&isOrganicUnit(match,unit))buff(unit,definition.cloudBuff);
  if(!damaging)continue;
  const bonus=bp?match.damage(hero,unit,Math.floor(unit.maxHp*bp/10000),"pure",definition.scepterDamage):0;
  const raw=within(entry,unit,rank.innerRadius)?rank.innerDamage:rank.outerDamage;
  const damage=tidal?match.damage(match.units.get(entry.center),unit,raw*100,"magic",{creditHero:hero.id}):0;
  hits.push({target:unit.id,damage,bonus});
 }
 for(const record of entry.locked)if(!current.includes(record))release(match,entry,record);
 entry.locked=current;
 if(damaging)match.emit("enigmaTidal",{source:hero.id,target:entry.center,skill:3,evaluation:entry.evaluation,hits});
}
function endHole(match,hero,completed){
 const current=hero.skillState?.enigma,entry=current?.hole;
 if(!entry)return;
 current.hole=null;
 const definition=ability(match,3);
 if(completed&&entry.next<=match.frame&&entry.next<=entry.until)holeStep(match,hero,entry);
 for(const record of entry.locked)release(match,entry,record);
 for(const id of entry.shadows)applyTimedLife(match,match.units.get(id),definition.shadowMs,definition.lifeBuff);
 for(const id of [entry.center,entry.proxy])match.killNoReward(null,match.units.get(id),"enigma-channel-end");
 match.emit("enigmaHoleEnd",{source:hero.id,skill:3,completed,count:entry.evaluation});
}
function tick(match,hero){
 const current=hero.skillState?.enigma;
 if(!current)return;
 for(const entry of current.malefices)if(entry.at<=match.frame)maleficeHit(match,hero,match.units.get(entry.target),ability(match,0).levels[entry.rank-1]);
 current.malefices=current.malefices.filter(entry=>entry.at>match.frame);
 for(const entry of current.splits)if(entry.at<=match.frame)split(match,hero,entry);
 current.splits=current.splits.filter(entry=>entry.at>match.frame);
 for(const entry of current.pulses)if(entry.next<=match.frame)pulseTick(match,hero,entry);
 current.pulses=current.pulses.filter(entry=>entry.count<ability(match,2).ticks);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
 const active=current.hole;
 if(active&&active.next<=match.frame){
  if(active.evaluation>=ability(match,3).fallbackEvals){match.endChannel(hero,"timeout");return;}
  holeStep(match,hero,active);
 }
}
function visuals(match,hero){
 const current=hero.skillState?.enigma,result=[];
 if(!current)return result;
 for(const entry of current.effects){
  const key="enigma:"+hero.id+":effect:"+entry.serial;
  if(entry.slot===1){
   const art=ability(match,1).missile,elapsed=match.frame-entry.begin,span=entry.until-entry.begin;
   const dx=entry.x-entry.fromX,dy=entry.y-entry.fromY;
   const height=Math.round(Math.hypot(dx,dy)/fixed*art.arcBasisPoints*4*elapsed*(span-elapsed)/(10000*span*span));
   result.push({kind:"projectile",key,source:hero.id,target:0,skill:1,model:art.model,sequence:"stand",loop:true,begin:entry.begin,until:entry.until,
    x:entry.fromX+Math.round(dx*elapsed/span),y:entry.fromY+Math.round(dy*elapsed/span),height,facingMilliRadians:Math.round(Math.atan2(dy,dx)*1000)});
  }else{
   const art=ability(match,2).targetArt;
   result.push({kind:"attachment",key,source:hero.id,target:entry.target,skill:2,model:art.model,sequence:art.sequence,attachment:art.attachment,loop:false,begin:entry.begin,until:entry.until});
  }
 }
 for(const entry of current.pulses){
  const art=ability(match,2).effect;
  result.push({kind:"ground",key:"enigma:"+hero.id+":pulse:"+entry.serial,source:hero.id,target:0,skill:2,model:art.model,sequence:art.sequence,loop:true,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y});
 }
 const active=current.hole;
 if(active){
  const definition=ability(match,3),art=definition.targetArt;
  result.push({kind:"ground",key:active.token,source:hero.id,target:0,skill:3,model:definition.centerArt.model,sequence:"stand",loop:true,begin:active.begin,until:active.until,x:active.x,y:active.y});
  for(const record of active.locked){
   const target=match.units.get(record.id);
   if(alive(target)&&hasUnitAbility(match,target,art.id))result.push({kind:"attachment",key:active.token+":"+target.id,source:hero.id,target:target.id,skill:3,model:art.model,sequence:"stand",attachment:art.attachment,loop:true,begin:record.begin,until:active.until,deathOnRemove:true});
  }
 }
 return result;
}
function aiOrder(match,hero,target){
 if(!target||!match.visibleTo(hero.team,target))return null;
 const cast=arg=>({actor:hero.actor,type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 if(match.canCast(hero,1,target)&&!tooStrong(match,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.actor,type:"cast",arg:1,target:target.id};
 if(target.kind!=="structure"){
  for(const arg of [3,2])if(match.canCast(hero,arg)&&within(hero,target,match.rank(hero,arg).castRange)&&(arg!==3||!forbidden(match,target)))return cast(arg);
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
 }
 if(hero.skills[1]){
  const unit=match.enemies(hero,match.rank(hero,1).castRange,false).find(candidate=>match.canCast(hero,1,candidate)&&!tooStrong(match,candidate));
  if(unit)return {actor:hero.actor,type:"cast",arg:1,target:unit.id};
 }
 return null;
}
export const enigmaKit={
 target(slot){return ["unit","unit","point","point"][slot];},
 canCast(match,hero,slot,target){
  if(slot===0)return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target));
  if(slot===1)return canConvert(match,hero,target);
  return slot===2||slot===3;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank,scepter:true};
 },
 onCastStart(match,hero,order){
  if(order.arg===1&&tooStrong(match,match.units.get(order.target)))return error(match,hero,1,ability(match,1).error);
  if(order.arg===3&&forbidden(match,worldPoint(order.x,order.y)))return error(match,hero,3,ability(match,3).error);
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)malefice(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)convert(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)pulse(match,hero,worldPoint(order.x,order.y),rank);
  if(order.arg===3)holeStart(match,hero,worldPoint(order.x,order.y),rank);
 },
 onSpellEndCast(match,caster,event){if(caster.key==="enigma"&&event.slot===3)endHole(match,caster,event.completed);},
 onAllyAttackHit:countHit,
 onTick:tick,
 audioLoops(match,hero){return (hero.skillState?.enigma?.pulses??[]).map(entry=>({token:entry.token,key:ability(match,2).sound,source:hero.id,global:false,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)}));},
 visuals,
 aiOrder
};
