import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,isHexed,isPaused,setFlyHeight}from "../status.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,captureSpellBlock}from "../spell-protection.mjs";

const treesByMap=new WeakMap();
const million=1000000;

function state(hero){
 hero.skillState??={};
 return hero.skillState.beastmaster??={sequence:0,axes:[],auras:[],hawks:[],slows:[],waves:[],effects:[]};
}
function ability(match,slot){return match.data.abilities[slot===5?"A2U5":match.data.heroes.beastmaster.abilities[slot]];}
function upgraded(match,hero){return Boolean(hero.inventory?.some(value=>value&&ability(match,3).scepter.itemIds.includes(value.id)));}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy<=(radius*fixed)**2;}
function buff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeBuff(unit,id){if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);}
function effect(match,hero,target,slot,field="art",ground=false){
 const current=state(hero),art=ability(match,slot)[field],dying=field==="pushArt"&&art.nativeSequences.death;
 const duration=dying?art.nativeSequences.death.durationMs:art.modelDurationMs;
 current.effects.push({slot,field,serial:++current.sequence,target:ground?0:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(duration),dying:Boolean(dying)});
}
function gridForTrees(data,size){
 let grid=treesByMap.get(data);
 if(grid)return grid;
 grid=new Map();
 for(const tree of data.entries){
  const index=Math.floor(tree.x/size)+1024*Math.floor(tree.y/size);
  const bucket=grid.get(index)??[];
  bucket.push(tree);
  grid.set(index,bucket);
 }
 treesByMap.set(data,grid);
 return grid;
}
function cutTrees(match,hero,point,definition){
 const limit=definition.treeHalfSize*fixed,size=2*limit,data=match.data.destructibles;
 if(!data)return;
 const cells=gridForTrees(data,size);
 const cut=tree=>{
  if(Math.abs(tree.x-point.x)<=limit&&Math.abs(tree.y-point.y)<=limit&&definition.treeTypes.includes(tree.type)&&match.destructibles.alive(tree.id))match.destructibles.killTree(tree.id,{source:hero.id});
 };
 for(let y=Math.floor((point.y-limit)/size);y<=Math.floor((point.y+limit)/size);y++)for(let x=Math.floor((point.x-limit)/size);x<=Math.floor((point.x+limit)/size);x++){
  const bucket=cells.get(x+1024*y);
  if(bucket)for(const tree of bucket)cut(tree);
 }
 for(const tree of match.destructibles.temporary.values())if(tree.tree)cut(tree);
}
function controlPoint(start,end,angle,distance){
 const radians=Math.atan2(end.y-start.y,end.x-start.x)+angle;
 return {x:start.x+Math.round(Math.cos(radians)*distance*fixed),y:start.y+Math.round(Math.sin(radians)*distance*fixed)};
}
function mix(a,b,t){return a+Math.round((b-a)*t/million);}
function curve(a,b,c,t){return mix(mix(a,b,t),mix(b,c,t),t);}
function wildAxes(match,hero,order){
 const definition=ability(match,0),current=state(hero),target=match.units.get(order.target)??worldPoint(order.x,order.y);
 const start={x:hero.x,y:hero.y},end={x:target.x,y:target.y};
 for(const angle of definition.anglesRadians){
  const axe=match.spawnSummoned(hero,definition.axe,[hero.x/fixed,hero.y/fixed],{ability:definition.id});
  axe.pathingDisabled=true;
  axe.idleAggro=false;
  axe.facing=Math.round(3*Math.PI*500);
  setFlyHeight(match,axe,definition.height);
  current.axes.push({id:axe.id,start:{...start},end:{...end},control:controlPoint(start,end,angle,definition.controlDistance),angle,parameter:million,returning:false,hit:[],nextMs:match.frame*50+definition.periodMs,complete:false});
 }
}
function hitAxe(match,hero,entry,axe,definition,atMs){
 cutTrees(match,hero,axe,definition);
 const rank=definition.levels[hero.skills[0]-1];
 if(!rank)return;
 for(const target of match.units.values()){
  if(!alive(target)||target.team===hero.team||target.kind==="structure"||!within(axe,target,definition.radius)||entry.hit.includes(target.id)||isLocustUnit(match,target)||hasUnitAbility(match,target,definition.excludedMarker))continue;
  entry.hit.push(target.id);
  const amount=match.damage(hero,target,rank.axeDamage*100,"physical",definition.damageProfile);
  effect(match,hero,target,0);
  match.emit("wildAxeHit",{source:hero.id,target:target.id,skill:0,axe:entry.id,atMs,damageHundredths:rank.axeDamage*100,amount});
 }
}
function stepAxe(match,hero,entry,atMs){
 const definition=ability(match,0),axe=match.units.get(entry.id);
 if(!alive(axe)){entry.complete=true;return;}
 const {start,control,end,parameter}=entry,t=million-parameter;
 const margin=definition.boundaryMargin*fixed,[left,bottom,right,top]=definition.bounds;
 axe.x=Math.min(right-margin,Math.max(left+margin,curve(start.x,control.x,end.x,t)));
 axe.y=Math.min(top-margin,Math.max(bottom+margin,curve(start.y,control.y,end.y,t)));
 hitAxe(match,hero,entry,axe,definition,atMs);
 const length=Math.round(Math.hypot(start.x-end.x,start.y-end.y));
 const scale=Math.max(definition.minimumFactorMillionths,Math.round(length*million/(definition.rangeDivisor*fixed)));
 const increment=Math.round(definition.stepMillionths*million/scale);
 entry.nextMs+=definition.periodMs;
 if(entry.returning){
  entry.parameter+=increment;
  entry.start={x:hero.x,y:hero.y};
  if(parameter>million){
   entry.complete=true;
   match.units.delete(axe.id);
   match.unitBodies.invalidate();
   match.vision.updated=-1;
  }
 }else{
  entry.parameter-=increment;
  if(parameter<0){
   entry.returning=true;
   entry.control=controlPoint(start,end,-entry.angle,definition.controlDistance);
  }
 }
}
function clearAura(match,entry){
 const target=match.units.get(entry.target);
 if(target?.skillState){
  const definition=ability(match,1);
  target.skillState.speedBonuses=(target.skillState.speedBonuses??[]).filter(value=>value.ability!==definition.id||value.source!==entry.source);
  removeBuff(target,definition.buff);
 }
 entry.complete=true;
}
function auraTarget(match,hero,unit,rank){
 return Boolean(rank&&alive(hero)&&alive(unit)&&hero.team===unit.team&&unit.kind!=="structure"&&within(hero,unit,rank.aoe)&&!isLocustUnit(match,unit));
}
function updateAura(match,hero,current){
 const definition=ability(match,1),rank=definition.levels[hero.skills[1]-1];
 for(const entry of current.auras){
  const target=match.units.get(entry.target);
  if(!entry.complete&&(!auraTarget(match,hero,target,rank)||entry.rank!==rank.rank||!hasUnitAbility(match,target,definition.buff)))clearAura(match,entry);
 }
 if(current.auras.length)current.auras=current.auras.filter(value=>!value.complete);
 if(!rank||!alive(hero))return;
 for(const unit of match.units.values()){
  if(!auraTarget(match,hero,unit,rank)||current.auras.some(value=>value.target===unit.id))continue;
  buff(unit,definition.buff);
  unit.skillState.speedBonuses??=[];
  unit.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff:definition.buff,until:Number.MAX_SAFE_INTEGER,attackBasisPoints:rank.attackBasisPoints});
  current.auras.push({serial:++current.sequence,slot:1,source:hero.id,target:unit.id,rank:rank.rank,begin:match.frame,until:Number.MAX_SAFE_INTEGER,complete:false});
 }
}
function callWild(match,hero,slot,rank){
 const definition=ability(match,slot),summon=definition.summons[rank.rank-1],xy=[hero.x/fixed,hero.y/fixed];
 if(slot===2){
  const proxy=match.spawnSummoned(hero,definition.nativeProxy,xy,{ability:definition.id});
  proxy.idleAggro=false;
 }
 effect(match,hero,hero,slot,slot===2?"art":"summonArt",true);
 const animal=match.spawnSummoned(hero,summon,xy,{ability:definition.id,controllable:true,durationMs:definition.lifeMs,timedLifeBuff:definition.lifeBuff});
 animal.facing=Math.round(3*Math.PI*500);
 animal.idleAggro=slot===5;
 if(slot===2&&definition.fadeRanks.includes(rank.rank))state(hero).hawks.push({id:animal.id,x:animal.x,y:animal.y,fadeAt:0,next:match.frame+ticks(definition.stationaryMs),complete:false});
 match.emit("callOfTheWild",{source:hero.id,target:animal.id,skill:slot,rank:rank.rank,unitType:summon.id,until:animal.expires});
}
function checkHawk(match,entry){
 const unit=match.units.get(entry.id),definition=ability(match,2);
 if(!alive(unit)){entry.complete=true;return;}
 if(match.frame<entry.next)return;
 entry.next+=ticks(definition.stationaryMs);
 if(unit.x===entry.x&&unit.y===entry.y){
  if(!hasUnitAbility(match,unit,definition.fadeAbility)){
   buff(unit,definition.fadeAbility);
   entry.fadeAt=match.frame+ticks(definition.fadeMs);
   unit.skillState.invisibility??=[];
   unit.skillState.invisibility.push({ability:definition.fadeAbility,source:unit.id,enabled:false,until:unit.expires});
  }
  if(match.frame>=entry.fadeAt)for(const item of unit.skillState.invisibility)if(item.ability===definition.fadeAbility)item.enabled=true;
 }else{
  removeBuff(unit,definition.fadeAbility);
  if(unit.skillState?.invisibility)unit.skillState.invisibility=unit.skillState.invisibility.filter(value=>value.ability!==definition.fadeAbility);
  entry.fadeAt=0;
 }
 entry.x=unit.x;
 entry.y=unit.y;
}
function clearSlow(match,entry){
 const unit=match.units.get(entry.target);
 if(unit?.skillState){
  unit.skillState.slows=(unit.skillState.slows??[]).filter(value=>value.buff!==entry.buff||value.serial!==entry.serial||value.source!==entry.source);
  removeBuff(unit,entry.buff);
 }
 entry.complete=true;
}
function slow(match,hero,target,slot,rank,source){
 const current=state(hero),definition=ability(match,slot),marker=definition.sideBuff??definition.buff;
 for(const old of current.slows)if(!old.complete&&old.target===target.id&&old.buff===marker)clearSlow(match,old);
 const duration=target.kind==="hero"?rank.slowMs:rank.unitSlowMs??rank.slowMs;
 const entry={serial:++current.sequence,source:source.id,target:target.id,slot,buff:marker,begin:match.frame,until:match.frame+ticks(duration),complete:false};
 current.slows.push(entry);
 buff(target,marker);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:entry.source,serial:entry.serial,ability:rank.poisonAbility??definition.sideAbility,buff:marker,stackGroup:marker,until:entry.until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});
}
function poison(match,hero,source,target,hit){
 if(source.kind!=="summoned"||hit.miss||hit.secondary||!alive(target)||source.team===target.team||target.kind==="structure"||!isOrganicUnit(match,target)||isMagicImmune(match,target))return;
 const definition=ability(match,5),rank=definition.levels[definition.summons.findIndex(unit=>unit.id===source.key)];
 if(rank&&hasUnitAbility(match,source,rank.poisonAbility))slow(match,hero,target,5,rank,source);
}
function clapTarget(match,target){
 return !target.invulnerable&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&!match.blueprint(target).targetTypes?.includes("air");
}
function roar(match,hero,order,rank){
 const current=state(hero),definition=ability(match,3),primary=match.units.get(order.target);
 const blocked=captureSpellBlock(match,hero,primary,3);
 effect(match,hero,hero,3,"casterArt");
 launchSpellProjectile(match,hero,order,rank,{homing:true,disjointable:true,blocked});
 if(blocked)return;
 const angle=Math.atan2(primary.y-hero.y,primary.x-hero.x);
 const direction={x:Math.round(Math.cos(angle)*million),y:Math.round(Math.sin(angle)*million)};
 const entry={x:hero.x,y:hero.y,direction,targets:[],steps:0,nextMs:match.frame*50+definition.stepMs,complete:false};
 const offsets=rank.nativeAbility===definition.scepter.ability?definition.scepter.offsets:definition.offsets;
 const proxies=[];
 for(const offset of offsets){
  const x=hero.x+Math.round(offset*fixed*direction.x/million),y=hero.y+Math.round(offset*fixed*direction.y/million);
  const proxy=match.spawnSummoned(hero,definition.proxy,[x/fixed,y/fixed],{ability:definition.sideAbility,durationMs:definition.lifeMs,timedLifeBuff:definition.lifeBuff});
  proxy.idleAggro=false;
  proxy.pathingDisabled=true;
  proxy.facing=Math.round(angle*1000);
  proxy.skillState.nativeAbilityLevels={[definition.sideAbility]:rank.rank};
  proxies.push(proxy);
 }
 for(const target of match.units.values()){
  if(target.team===hero.team||!alive(target)||target.kind==="structure"||isLocustUnit(match,target))continue;
  const proxy=proxies.find(value=>within(value,target,rank.slowRadius));
  if(proxy&&clapTarget(match,target))slow(match,hero,target,3,rank,proxy);
  if(target===primary||!proxies.some(value=>within(value,target,definition.radius))||hasUnitAbility(match,target,definition.excludedMarker))continue;
  const original=match.blueprint(target);
  if((target.ancient||original.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(original.id))continue;
  entry.targets.push(target.id);
  const amount=match.damage(hero,target,rank.sideDamage*100,"magic",definition.damageProfile);
  match.emit("beastmasterRoarSide",{source:hero.id,target:target.id,skill:3,amount,rank:rank.rank});
 }
 current.waves.push(entry);
}
function push(match,hero,entry){
 const definition=ability(match,3),atMs=entry.nextMs;
 entry.nextMs+=definition.stepMs;
 if(entry.steps>=definition.steps){
  entry.complete=true;
  match.emit("beastmasterPushEnd",{source:hero.id,skill:3,steps:entry.steps,sourceAtMs:atMs});
  return;
 }
 entry.steps++;
 for(const id of entry.targets){
  const target=match.units.get(id);
  if(!alive(target))continue;
  const {direction}=entry,cross=direction.x*(target.y-entry.y)-direction.y*(target.x-entry.x),side=cross<0?-1:1;
  const dx=Math.round(-side*direction.y*definition.pushDistance*fixed/million),dy=Math.round(side*direction.x*definition.pushDistance*fixed/million);
  match.transport(target,target.x+dx,target.y+dy);
  target.facing=Math.round(Math.atan2(-dy,-dx)*1000);
  effect(match,hero,target,3,"pushArt");
 }
}
function visual(match,hero,entry,field=entry.field??"art",sustained=false){
 const art=ability(match,entry.slot)[field],birth=ticks(art.nativeSequences.birth?.durationMs??0);
 const stand=Boolean(sustained&&art.nativeSequences.stand&&match.frame>=entry.begin+birth);
 const sequence=entry.dying?"death":stand?"stand":art.sequence;
 return {kind:entry.target?"attachment":"ground",source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,key:["beastmaster",hero.id,entry.serial,field,sequence].join(":"),x:entry.x,y:entry.y,loop:stand,begin:entry.begin+(stand?birth:0),until:entry.until,deathOnRemove:Boolean(stand&&art.nativeSequences.death)};
}
export const beastmasterKit={
 target(slot){return ["unit-or-point","passive","none","unit",null,"none"][slot];},
 abilityAvailable(match,hero,slot){return slot!==5||Boolean(hero.skills?.[2]&&!illusion(hero));},
 onLearn(match,hero,slot){
  if(slot===1)updateAura(match,hero,state(hero));
  if(slot!==2||illusion(hero))return;
  const id=ability(match,5).id;
  buff(hero,id);
  hero.skillState.nativeAbilityLevels??={};
  hero.skillState.nativeAbilityLevels[id]=hero.skills[2];
  hero.skillState.nativePermanentAbilities??={};
  hero.skillState.nativePermanentAbilities[id]=true;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==3||!upgraded(match,hero))return;
  const native=match.data.abilities[ability(match,slot).scepter.ability];
  return {name:native.name,icon:native.icon,hotkey:native.hotkey,description:native.description};
 },
 canCast(match,hero,slot,target){
  if(slot===2||slot===5)return !target;
  if(slot===0&&!target)return true;
  if(!alive(target)||target.kind==="structure"||target.invulnerable||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  return slot===0||slot===3&&target.team!==hero.team&&isOrganicUnit(match,target);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)wildAxes(match,hero,order);
  if(order.arg===2||order.arg===5)callWild(match,hero,order.arg,rank);
  if(order.arg===3)roar(match,hero,order,rank);
 },
 onImpact(match,hero,target,hit,rank){
  if(hit.skill!==3||hit.blocked||!alive(target)||target.invulnerable)return;
  const definition=ability(match,3);
  applyStun(match,target,rank.durationMs,definition.stunBuff);
  const amount=match.damage(hero,target,rank.damage*100,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_MAGIC",attack:false,ranged:true});
  match.emit("beastmasterRoarPrimary",{source:hero.id,target:target.id,skill:3,amount,rank:rank.rank});
 },
 onAllyAttackHit(match,hero,source,target,hit){poison(match,hero,source,target,hit);},
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   const current=hero?.skillState?.beastmaster;
   if(!current)continue;
   for(const entry of current.slows)if(entry.target===unit.id)clearSlow(match,entry);
   for(const entry of current.auras)if(entry.target===unit.id||unit===hero)clearAura(match,entry);
   for(const entry of current.hawks)if(entry.id===unit.id)entry.complete=true;
  }
 },
 onTick(match,hero){
  const current=state(hero),now=match.frame*50;
  if(hero.skills[1]||current.auras.length)updateAura(match,hero,current);
  for(const entry of current.hawks)if(!entry.complete)checkHawk(match,entry);
  for(const entry of current.slows){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)||match.frame>=entry.until||!hasUnitAbility(match,target,entry.buff)||isMagicImmune(match,target))clearSlow(match,entry);
  }
  for(;;){
   let due=null;
   for(const entry of current.axes)if(!entry.complete&&entry.nextMs<=now&&(!due||entry.nextMs<due.nextMs))due=entry;
   if(!due)break;
   stepAxe(match,hero,due,due.nextMs);
  }
  for(const entry of current.waves)while(!entry.complete&&entry.nextMs<=now)push(match,hero,entry);
  for(const key of ["hawks","slows","axes","waves"])if(current[key].length)current[key]=current[key].filter(value=>!value.complete);
  if(current.effects.length)current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||!alive(target)||hero.windup||isHexed(match,hero)||isPaused(match,hero))return null;
  for(const slot of [3,0])if(match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor:hero.actor,type:"cast",arg:slot,target:target.id};
  for(const slot of [5,2])if(match.canCast(hero,slot))return {actor:hero.actor,type:"cast",arg:slot,target:0};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.beastmaster;
  if(!current)return [];
  const result=current.effects.map(value=>visual(match,hero,value));
  for(const entry of current.slows)if(!entry.complete)result.push(visual(match,hero,entry,"art",true));
  for(const entry of current.auras)if(!entry.complete){
   result.push(visual(match,hero,entry,"art",true));
   if(entry.target===hero.id)result.push(visual(match,hero,entry,"casterArt",true));
  }
  return result;
 }
};
