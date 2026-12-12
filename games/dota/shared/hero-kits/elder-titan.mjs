import {fixed}from "../navigation.mjs";
import {worldPoint,ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {applyDisarm}from "../disarm.mjs";
import {applyPause,removePause,isPaused,isHexed}from "../status.mjs";

const frameUs=50000;
const scale=65536;
const now=match=>match.frame*frameUs;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.elderTitan.abilities[slot]];
const ordered=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const upgraded=(match,hero)=>Boolean(hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id)));
const heroType=(match,unit)=>unit.kind==="hero"||unit.illusion||unit.isIllusion||match.blueprint(unit).unitTypes?.includes("hero");
const owners=match=>match.players.filter(unit=>unit?.key==="elderTitan");

function state(hero){
 hero.skillState??={};
 return hero.skillState.elderTitan??={serial:0,channel:null,sleeps:[],spirit:null,boost:null,aura:null,affected:[],cracks:[],splats:[],slows:[],effects:[]};
}

function direction(from,to){
 const angle=Math.atan2(to.y-from.y,to.x-from.x);
 return {dx:Math.round(Math.cos(angle)*scale),dy:Math.round(Math.sin(angle)*scale),facing:Math.round(angle*1000)};
}

function shift(point,vector,distance){
 return {x:point.x+Math.round(vector.dx*distance/scale),y:point.y+Math.round(vector.dy*distance/scale)};
}

function clip(definition,point){
 const [left,bottom,right,top]=definition.bounds;
 return {x:Math.max(left,Math.min(right,point.x)),y:Math.max(bottom,Math.min(top,point.y))};
}

function integer(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;
}

function native(unit,id,level){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=level;
 unit.nativeAbilities=(unit.nativeAbilities??[]).filter(value=>value!==id);
 if(level)unit.nativeAbilities.push(id);
}

function buff(unit,id,enabled){
 unit.skillState??={};
 unit.skillState.buffs=(unit.skillState.buffs??[]).filter(value=>value!==id);
 if(enabled)unit.skillState.buffs.push(id);
}

function bits(unit,rows,value){
 let amount=0;
 for(const [index,row]of rows.entries()){
  const present=(value>>index)&1;
  native(unit,row.id,present);
  if(present)amount+=row.amount;
 }
 return amount;
}

function modifier(unit,hero,collection,definition,values){
 unit.skillState??={};
 const rows=(unit.skillState[collection]??[]).filter(row=>row.source!==hero.id||row.ability!==definition.id);
 if(values)rows.push({source:hero.id,ability:definition.id,stackGroup:definition.id,...values});
 unit.skillState[collection]=rows;
}

function valid(match,hero,target){
 const definition=ability(match,0);
 if(target.hp<=0||target.team===hero.team||target.kind==="structure"||hasUnitAbility(match,target,definition.excludedMarker)||isLocustUnit(match,target))return false;
 const row=match.blueprint(target);
 return !(target.ancient||row.unitTypes?.includes("ancient"))||definition.ancientExceptions.includes(row.id);
}

function dummy(match,hero,point,id,rank){
 const proxy=match.spawnSummoned(hero,ability(match,0).dummy,[point.x/fixed,point.y/fixed],{ability:id,controllable:false});
 proxy.idleAggro=false;native(proxy,id,rank);
 return proxy;
}

function effect(match,hero,slot,name,point,attachment=null,options={}){
 const current=state(hero),art=ability(match,slot)[name],clip=options.sequence??art.sequence;
 const atUs=options.atUs??now(match);
 const durationMs=options.durationMs??art.nativeSequences[clip].durationMs;
 current.effects.push({serial:++current.serial,slot,name,sequence:clip,attachment,target:attachment?point.id:0,x:point.x,y:point.y,begin:Math.floor(atUs/frameUs),until:Math.ceil((atUs+durationMs*1000)/frameUs)});
}

function endSleep(match,hero,entry,reason){
 if(entry.removed)return;
 entry.removed=true;
 const target=match.units.get(entry.target);
 if(!target)return;
 const id=ability(match,0).sleep.buff.id;
 target.skillState.sleeps=(target.skillState.sleeps??[]).filter(row=>row.source!==hero.id||row.buff!==id);
 buff(target,id,false);
 match.emit("elderTitanWake",{source:hero.id,target:target.id,skill:0,reason});
}

function sleep(match,hero,unit,center,level){
 const definition=ability(match,0),current=state(hero),id=definition.sleep.buff.id;
 if(!within(center,unit,level.sleepRadius)||unit.invulnerable||isMagicImmune(match,unit)||!isOrganicUnit(match,unit)||match.blueprint(unit).targetTypes?.includes("air"))return;
 const duration=heroType(match,unit)?level.sleepMs:level.unitSleepMs;
 const until=match.frame+ticks(duration),watch=match.frame+ticks(definition.wakeDelayMs);
 const existing=current.sleeps.find(entry=>entry.target===unit.id&&!entry.removed);
 if(existing&&existing.until>=until)return;
 if(existing)endSleep(match,hero,existing,"refresh");
 match.clearOrder(unit,"sleep");
 buff(unit,id,true);
 unit.skillState.sleeps??=[];
 unit.skillState.sleeps.push({source:hero.id,ability:definition.id,buff:id,until});
 current.sleeps.push({target:unit.id,x:center.x,y:center.y,begin:match.frame,watch,until,watching:false});
}

function echoCenter(match,hero,point,level,part){
 const definition=ability(match,0),center={x:point.x,y:point.y,part};
 const proxy=dummy(match,hero,center,definition.sleep.ability,level.rank);
 center.proxy=proxy.id;
 effect(match,hero,0,"explosion",center,null,{sequence:"birth",durationMs:definition.explosionMs});
 const hits=[];
 for(const unit of ordered(match)){
  if(!within(center,unit,definition.damageRadius)||!valid(match,hero,unit))continue;
  sleep(match,hero,unit,center,level);
  const raw=level.damageHundredths;
  const physical=part===3?0:match.damage(hero,unit,raw,"physical",definition.physical);
  const magic=part===2?0:match.damage(hero,unit,raw,"magic",definition.magic);
  hits.push({target:unit.id,raw,physical,magic,part});
 }
 return {center,hits};
}

function beginEcho(match,hero){
 const current=state(hero),definition=ability(match,0),image=match.units.get(current.spirit?.id);
 const token="elderTitan:echo:"+hero.id+":"+ ++current.serial;
 current.channel={token,image:image?.id??0,begin:match.frame};
 integer(hero,definition.channelKey,1);
 if(image){
  match.clearOrder(image);applyPause(match,image,{source:hero.id,ability:definition.id,token});
  native(image,"Aloc",1);image.action=definition.animation;image.actionAt=match.frame;
  image.animationOverride={sequence:definition.animation,begin:match.frame,until:Number.MAX_SAFE_INTEGER,loop:true};
 }
}

function endEcho(match,hero,event){
 const current=state(hero),entry=current.channel,definition=ability(match,0);
 if(!entry)return;
 const image=match.units.get(entry.image);
 if(event.completed&&hero.hp>0){
  const level=definition.levels[hero.skills[0]-1],casts=[echoCenter(match,hero,hero,level,image?2:1)];
  if(image)casts.push(echoCenter(match,hero,image,level,3));
  match.emit("elderTitanEcho",{source:hero.id,skill:0,rank:level.rank,centers:casts.map(cast=>cast.center),hits:casts.flatMap(cast=>cast.hits)});
 }
 if(image){
  removePause(match,image,entry.token);
  native(image,"Aloc",current.spirit?.returning?1:0);delete image.animationOverride;image.action="stand";
 }
 integer(hero,definition.channelKey,2);current.channel=null;
}

function watchSleeps(match,hero,current){
 const definition=ability(match,0);
 for(const entry of current.sleeps){
  const unit=match.units.get(entry.target);
  if(!unit||unit.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,unit,definition.sleep.buff.id)||!unit.skillState?.sleeps?.some(value=>value.source===hero.id&&value.buff===definition.sleep.buff.id)){
   endSleep(match,hero,entry,"expired");continue;
  }
  if(match.frame===entry.watch)entry.watching=within(unit,entry,definition.wakeRadius);
 }
 current.sleeps=current.sleeps.filter(entry=>!entry.removed);
}

function damageWake(match,source,target){
 if(!source||source.team===target.team||source.kind!=="hero"&&!(source.kind==="summoned"&&Number.isInteger(source.ownerActor)))return;
 for(const hero of owners(match)){
  const current=hero.skillState?.elderTitan;
  if(!current||current.spiritDamage)continue;
  for(const entry of current.sleeps)if(entry.watching&&!entry.removed&&entry.target===target.id)endSleep(match,hero,entry,"enemy-damage");
 }
}

function sight(match,hero,image){
 const definition=ability(match,1),radius=definition.sight.sight[match.isNight()?"night":"day"];
 let lease=match.reveals.find(value=>value.elderTitan===image.id);
 if(!lease){
  lease=match.reveal(hero,image,radius,200,{ability:definition.id,fly:false});
  lease.elderTitan=image.id;
 }
 if(lease.x!==image.x||lease.y!==image.y){match.vision.updated=-1;match.vision.cached=null;}
 lease.x=image.x;lease.y=image.y;lease.radius=radius;lease.until=match.frame+4;
}

function startSpirit(match,hero,order){
 const current=state(hero),definition=ability(match,1),destination=worldPoint(order.x,order.y),vector=direction(hero,destination);
 const distance=Math.max(definition.distanceMinimum*fixed,Math.round(Math.sqrt(squared(hero,destination))));
 const point=clip(definition,shift(hero,vector,distance));
 const image=match.spawnSummoned(hero,definition.image,[point.x/fixed,point.y/fixed],{ability:definition.id,controllable:true});
 Object.assign(image,{idleAggro:false,pathingDisabled:true,invulnerable:true,facing:vector.facing-Math.round(Math.PI*1000)});
 native(image,"Avul",1);native(image,"Aetl",1);
 if(!hero.skills[0])image.removedNativeAbilities=[definition.spiritStomp];
 if(hero.skills[2])native(image,ability(match,2).auraAbility,1);
 native(hero,definition.recall,1);integer(hero,definition.activeKey,1);
 current.spirit={id:image.id,nextUs:now(match)+definition.periodUs,evaluations:0,returning:false,allowStomp:Boolean(hero.skills[0]),visited:[],damage:0,speed:0,begin:match.frame};
 sight(match,hero,image);
 effect(match,hero,1,"hit",image,"chest");
 match.emit("elderTitanSpirit",{source:hero.id,unit:image.id,skill:1,x:point.x,y:point.y});
}

function finishBoost(match,hero,current){
 const entry=current.boost;
 if(!entry)return;
 const definition=ability(match,1);
 if(entry.speedUntil<=match.frame||hero.hp<=0){
  modifier(hero,hero,"speedBonuses",definition,null);
  buff(hero,definition.speedBuff.id,false);
 }
 if(entry.until<=match.frame||hero.hp<=0){
  modifier(hero,hero,"attackBonuses",definition,null);
  bits(hero,definition.damageBits,0);current.boost=null;
 }
}

function applyBoost(match,hero,entry){
 const definition=ability(match,1),current=state(hero);
 if(!entry.speed&&!entry.damage)return;
 const speedRank=Math.min(entry.speed,definition.speedLevels.length),level=definition.speedLevels[speedRank-1];
 const damage=bits(hero,definition.damageBits,entry.damage);
 const until=match.frame+ticks(definition.attackMs),speedUntil=match.frame+ticks(level.durationMs);
 current.boost={begin:match.frame,until,speedUntil,damage,speedRank};
 const proxy=dummy(match,hero,hero,definition.speed,speedRank);
 modifier(hero,hero,"attackBonuses",definition,{damageHundredths:damage*100,until});
 buff(hero,definition.speedBuff.id,true);
 modifier(hero,hero,"speedBonuses",definition,{buff:definition.speedBuff.id,moveBasisPoints:level.basisPoints,attackBasisPoints:0,until:speedUntil});
 match.emit("elderTitanBoost",{source:hero.id,skill:1,damage,speedRank,until,speedUntil,proxy:proxy.id});
}

function removeSpirit(match,hero,merged){
 const current=state(hero),entry=current.spirit,definition=ability(match,1);
 if(!entry)return;
 const image=match.units.get(entry.id);
 current.spirit=null;
 if(image){
  image.hidden=true;image.controllable=false;
  match.units.delete(image.id);
 }
 native(hero,definition.recall,0);integer(hero,definition.activeKey,2);
 match.reveals=match.reveals.filter(lease=>lease.elderTitan!==entry.id);
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 if(!merged)return;
 for(const attachment of definition.attachments)effect(match,hero,1,"hit",hero,attachment);
 applyBoost(match,hero,entry);
 match.emit("elderTitanReturn",{source:hero.id,unit:entry.id,skill:1,damage:entry.damage,speedRank:Math.min(entry.speed,definition.speedLevels.length),count:entry.visited.length});
}

function recall(match,hero){
 const current=state(hero),entry=current.spirit,image=match.units.get(entry?.id);
 if(!entry||!image||entry.returning)return false;
 entry.returning=true;entry.evaluations++;
 match.clearOrder(image);image.controllable=false;native(image,"Aloc",1);
 match.emit("elderTitanRecall",{source:hero.id,unit:image.id,skill:1});
 return true;
}

function contact(match,hero,image,entry,unit,atUs){
 const current=state(hero),definition=ability(match,1),level=definition.levels[hero.skills[1]-1];
 entry.visited.push(unit.id);
 const real=!unit.illusion&&!unit.isIllusion,enemyHero=heroType(match,unit);
 const bonusDamage=real?(enemyHero?level.heroDamage:level.creepDamage):0;
 entry.damage+=bonusDamage;
 if(real)entry.speed+=enemyHero?definition.heroSpeed:definition.creepSpeed;
 effect(match,hero,1,"hit",unit,"chest");
 current.spiritDamage=true;
 const amount=match.damage(hero,unit,level.damageHundredths,"magic",ability(match,0).magic);
 delete current.spiritDamage;
 match.emit("elderTitanSpiritHit",{source:hero.id,unit:image.id,target:unit.id,skill:1,amount,bonusDamage,atUs});
}

function spiritStep(match,hero,entry,atUs){
 const definition=ability(match,1),image=match.units.get(entry.id);
 if(!image||image.hp<=0||hero.hp<=0){removeSpirit(match,hero,false);return;}
 entry.nextUs+=definition.periodUs;entry.evaluations++;
 if(squared(hero,image)<(definition.arrivalExclusive*fixed)**2){removeSpirit(match,hero,true);return;}
 if(!entry.returning&&entry.evaluations>definition.returnAfter){
  entry.returning=true;match.clearOrder(image);image.controllable=false;native(image,"Aloc",1);
 }
 for(const unit of ordered(match)){
  if(!within(image,unit,definition.radius)||entry.visited.includes(unit.id)||!valid(match,hero,unit))continue;
  contact(match,hero,image,entry,unit,atUs);
  if(!state(hero).spirit)return;
 }
 if(entry.returning&&!state(hero).channel){
  const vector=direction(image,hero),next=clip(definition,shift(image,vector,definition.returnStep*fixed));
  image.x=next.x;image.y=next.y;image.facing=vector.facing;
  image.animationOverride={sequence:"walk",loop:true,begin:entry.begin,until:Number.MAX_SAFE_INTEGER};
  match.unitBodies.invalidate();
 }
 sight(match,hero,image);
}

function ownedAbilities(match,hero,unit){
 const entry=hero?.skillState?.elderTitan?.spirit;
 if(!entry||!unit||unit.id!==entry.id||entry.returning||!unit.controllable||unit.hp<=0||hero.hp<=0||unit.ownerHeroId!==hero.id||unit.ownerActor!==hero.actor||unit.team!==hero.team||isPaused(match,unit)||isHexed(match,unit))return [];
 const definition=ability(match,1),result=[];
 if(entry.allowStomp)result.push({command:0,abilityId:definition.spiritStomp,target:"none",rank:1});
 result.push({command:1,abilityId:definition.recall,target:"none",rank:1});
 return result;
}

function removeOrder(match,hero,unit,entry){
 if(!unit)return;
 const definition=ability(match,2),level=definition.levels[entry.rank-1];
 for(const id of [level.book,level.defense,level.amplify])native(unit,id,0);
 bits(unit,definition.armorBits,0);buff(unit,definition.buff.id,false);
 modifier(unit,hero,"armorBonuses",definition,null);
 modifier(unit,hero,"spellDamageModifiers",definition,null);
}

function applyOrder(match,hero,unit,entry){
 const definition=ability(match,2),rank=hero.skills[2],level=definition.levels[rank-1],blueprint=match.blueprint(unit);
 if(entry&&entry.rank!==rank)removeOrder(match,hero,unit,entry);
 const primary=unit.kind==="hero",base=primary?blueprint.armorBaseHundredths:blueprint.armorHundredths??0;
 const reduction=Math.trunc(base*level.armorReductionBasisPoints/10000);
 const agility=primary?Math.floor(match.stats(unit).AGI*rank/definition.agilityDivisor):0;
 const armorHundredths=bits(unit,definition.armorBits,agility)*100-reduction;
 for(const id of [level.book,level.defense,level.amplify])native(unit,id,1);
 buff(unit,definition.buff.id,true);
 const until=match.frame+ticks(definition.periodMs)+1;
 modifier(unit,hero,"armorBonuses",definition,{armorHundredths,until});
 modifier(unit,hero,"spellDamageModifiers",definition,{damageTakenBasisPoints:level.damageTakenBasisPoints,until});
 return {target:unit.id,rank,begin:entry?.begin??match.frame};
}

function naturalOrder(match,hero,current){
 const definition=ability(match,2),image=match.units.get(current.spirit?.id);
 const previous=new Map(current.affected.map(entry=>[entry.target,entry]));
 current.affected=[];
 current.aura.next=match.frame+ticks(definition.periodMs);
 if(hero.hp>0&&hero.skills[2])for(const target of ordered(match)){
  if(!within(hero,target,definition.radius)&&(!image||!within(image,target,definition.radius)))continue;
  if(!valid(match,hero,target)||definition.exclusions.includes(match.blueprint(target).id))continue;
  current.affected.push(applyOrder(match,hero,target,previous.get(target.id)));
  previous.delete(target.id);
 }
 for(const entry of previous.values())removeOrder(match,hero,match.units.get(entry.target),entry);
}

function earthSplitter(match,hero,order){
 const definition=ability(match,3),current=state(hero),point=worldPoint(order.x,order.y),vector=direction(hero,point);
 hero.facing=vector.facing;
 current.cracks.push({serial:++current.serial,x:hero.x,y:hero.y,...vector,count:0,nextUs:now(match)+definition.periodUs});
}

function warning(match,hero,entry,atUs){
 const current=state(hero),definition=ability(match,3),splat=definition.ubersplat;
 entry.count++;
 const point=shift(entry,entry,entry.count*definition.step*fixed);
 current.splats.push({...point,serial:++current.serial,atUs,untilUs:atUs+splat.birthUs+splat.pauseUs+splat.decayUs});
 match.reveal(hero,point,definition.visionRadius,definition.visionMs,{ability:upgraded(match,hero)?definition.scepter.ability:definition.id,fly:true});
 for(const sign of [-1,1]){
  const angle=Math.atan2(entry.dy,entry.dx)+sign*definition.angleOffset*Math.PI/180;
  const vector={dx:Math.round(Math.cos(angle)*scale),dy:Math.round(Math.sin(angle)*scale)};
  for(const distance of [definition.frontOffset,-definition.rearOffset])effect(match,hero,3,"boulder",shift(point,vector,distance*fixed),null,{sequence:"death",atUs});
  effect(match,hero,3,"boulder",point,null,{sequence:"death",atUs});
 }
 entry.nextUs+=entry.count===definition.count?definition.implosionDelayUs:definition.periodUs;
 match.emit("elderTitanCrack",{source:hero.id,skill:3,...point,count:entry.count,atUs});
}

function endSlow(match,hero,entry){
 if(entry.removed)return;
 entry.removed=true;
 const target=match.units.get(entry.target),definition=ability(match,3);
 if(!target)return;
 modifier(target,hero,"slows",definition,null);buff(target,definition.slowBuff.id,false);
 if(entry.scepter){
  const counter=Math.max(0,(target.skillState.nativeIntegers?.[definition.disarmKey]??1)-1);
  integer(target,definition.disarmKey,counter);
  if(!counter)native(target,definition.disarm,0);
  target.skillState.disarms=(target.skillState.disarms??[]).filter(row=>row.source!==hero.id||row.ability!==definition.disarm);
 }
}

function slow(match,hero,target,level,scepter){
 const current=state(hero),definition=ability(match,3);
 for(const entry of current.slows)if(entry.target===target.id)endSlow(match,hero,entry);
 const until=match.frame+ticks(level.slowMs);
 if(scepter){
  integer(target,definition.disarmKey,(target.skillState?.nativeIntegers?.[definition.disarmKey]??0)+1);
  native(target,definition.disarm,1);
  applyDisarm(match,target,level.disarmMs,"",{source:hero.id,ability:definition.disarm,allowMagicImmune:true,allowInvulnerable:true});
 }
 if(!target.invulnerable){
  buff(target,definition.slowBuff.id,true);
  modifier(target,hero,"slows",definition,{moveBasisPoints:level.slowBasisPoints,attackBasisPoints:0,buff:definition.slowBuff.id,until});
 }
 current.slows.push({serial:++current.serial,target:target.id,begin:match.frame,until,scepter});
}

function implode(match,hero,entry,atUs){
 const definition=ability(match,3),scepter=upgraded(match,hero),variant=scepter?definition.scepter:definition;
 const rank=hero.skills[3],level=variant.levels[rank-1];
 const proxy=dummy(match,hero,entry,variant.slow,rank);
 const group=new Map(),units=ordered(match);
 let end;
 for(let n=0;n<definition.count;n++){
  const point=shift(entry,entry,n*definition.step*fixed);
  end=point;
  effect(match,hero,3,"quake",point,null,{sequence:"stand",durationMs:definition.quakeMs,atUs});
  const delta=definition.impactOffset*fixed;
  for(const [x,y]of [[0,-delta],[0,0],[delta,0]])effect(match,hero,3,"boulder",{x:point.x+x,y:point.y+y},null,{sequence:"death",atUs});
  match.killTreesInSquare(point.x,point.y,definition.treeRadius);
  for(const target of units)if(!group.has(target.id)&&within(point,target,definition.radius)&&valid(match,hero,target))group.set(target.id,target);
 }
 const dx=end.x-entry.x,dy=end.y-entry.y,lengthSquared=dx*dx+dy*dy;
 const hits=[],profiles=ability(match,0);
 for(const unit of group.values()){
  const u=((unit.x-entry.x)*dx+(unit.y-entry.y)*dy)/lengthSquared;
  const x=entry.x+Math.round(dx*u),y=entry.y+Math.round(dy*u);
  const rawPart=Math.floor(unit.maxHp*definition.partBasisPoints/10000);
  if(heroType(match,unit))match.transport(unit,x,y);
  else match.forcePosition(unit,x,y);
  slow(match,hero,unit,level,scepter);
  const magic=match.damage(hero,unit,rawPart,"magic",profiles.magic);
  const physical=match.damage(hero,unit,rawPart,"physical",profiles.physical);
  hits.push({target:unit.id,rawPart,magic,physical,x,y});
 }
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 entry.complete=true;
 match.emit("elderTitanImplosion",{source:hero.id,skill:3,rank,hits,proxy:proxy.id,finalX:end.x,finalY:end.y,atUs,scepter});
}

function timers(match,hero,current){
 const definition=ability(match,3),time=now(match);
 while(true){
  let due=time+1,callback,entry;
  if(current.spirit&&current.spirit.nextUs<due){entry=current.spirit;due=entry.nextUs;callback=spiritStep;}
  for(const crack of current.cracks)if(!crack.complete&&crack.nextUs<due){
   entry=crack;due=crack.nextUs;callback=crack.count<definition.count?warning:implode;
  }
  if(!callback)break;
  callback(match,hero,entry,due);
 }
 if(current.aura&&current.aura.next<=match.frame)naturalOrder(match,hero,current);
 watchSleeps(match,hero,current);finishBoost(match,hero,current);
 for(const entry of current.slows)if(entry.until<=match.frame)endSlow(match,hero,entry);
 current.cracks=current.cracks.filter(entry=>!entry.complete);
 current.splats=current.splats.filter(entry=>entry.untilUs>time);
 current.slows=current.slows.filter(entry=>!entry.removed);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.elderTitan,rows=[];
 if(!current)return rows;
 const key="elderTitan:"+hero.id+":",stomp=ability(match,0),spirit=ability(match,1),aura=ability(match,2),splitter=ability(match,3);
 function attach(label,slot,target,art,begin,until){
  if(!art?.model||!target)return;
  rows.push({kind:"attachment",key:key+label,source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,sequence:"stand",loop:true,begin,until,deathOnRemove:Boolean(art.nativeSequences.stand&&art.nativeSequences.death)});
 }
 if(current.channel&&!current.channel.image){
  const begin=current.channel.begin;
  rows.push({kind:"unit",key:key+current.channel.token,source:hero.id,target:0,skill:0,model:spirit.image.model,x:hero.x,y:hero.y,height:0,sequence:"spell slam",begin,until:null,loop:true,scale:stomp.scaleBasisPoints/10000,facingMilliRadians:hero.facing});
 }
 for(const row of current.sleeps)if(!row.removed)attach("sleep:"+row.target,0,row.target,stomp.sleep.buff,row.begin,row.until);
 if(current.boost)attach("boost",1,hero.id,spirit.weapon,current.boost.begin,current.boost.until);
 if(current.aura&&hero.hp>0){
  attach("aura",2,hero.id,aura.aura,current.aura.begin,null);
  if(current.spirit)attach("spirit-aura",2,current.spirit.id,aura.aura,current.spirit.begin,null);
 }
 for(const row of current.affected)attach("affected:"+row.target,2,row.target,aura.buff,row.begin,null);
 for(const row of current.slows){
  const unit=match.units.get(row.target);
  if(unit&&!row.removed&&hasUnitAbility(match,unit,splitter.slowBuff.id))attach("slow:"+row.serial,3,row.target,splitter.slowBuff,row.begin,row.until);
 }
 for(const row of current.effects){
  const art=ability(match,row.slot)[row.name],explosion=row.name==="explosion";
  rows.push({kind:explosion?"unit":row.target?"attachment":"ground",key:key+"effect:"+row.serial,source:hero.id,target:row.target,skill:row.slot,model:art.model,attachment:row.attachment??"origin",sequence:row.sequence,begin:row.begin,until:row.until,x:row.x,y:row.y,loop:row.name==="quake",deathOnRemove:row.name==="quake",height:explosion?art.defaultFlyHeightFixed/fixed:0,...(explosion?{scale:Number(art.modelScale),timeScaleMilli:stomp.timeScaleMilli}:{})});
 }
 for(const row of current.splats){
  const raw=splitter.ubersplat,age=now(match)-row.atUs,createColor=[...raw.createColor];
  if(age<raw.birthUs)createColor[3]=Math.round(createColor[3]*age/raw.birthUs);
  if(age>raw.birthUs+raw.pauseUs)createColor[3]=Math.round(createColor[3]*(row.untilUs-now(match))/raw.decayUs);
  rows.push({kind:"ubersplat",key:key+"splat:"+row.serial,source:hero.id,skill:3,x:row.x,y:row.y,ubersplat:raw.id,createdAtUs:row.atUs,createColor,forcePaused:raw.forcePaused,noBirthTime:raw.noBirthTime,renderAlways:raw.renderAlways,finishedAtUs:null});
 }
 return rows;
}

export const elderTitanKit={
 target(slot){return ["none","point","passive","point",null,"none"][slot];},
 abilityAvailable(match,hero,slot){
  const image=hero.skillState?.elderTitan?.spirit;
  if(slot===1)return !image;
  if(slot===5)return Boolean(image&&!image.returning);
  return true;
 },
 canCast(match,hero,slot){return slot===0||slot===1||slot===3;},
 modifyRank(match,hero,slot,level){
  if(slot!==3||!level.rank||!upgraded(match,hero))return level;
  const variant=ability(match,3).scepter;
  return {...level,...variant.levels[level.rank-1],scepter:true,nativeAbility:variant.ability,nativeRank:level.rank};
 },
 modifyUnitStats(match,hero,unit,stats){
  if(hero.skillState?.elderTitan?.spirit?.id!==unit.id)return stats;
  return {...stats,speed:match.stats(hero).speed,min:0,max:0,range:0};
 },
 onLearn(match,hero,slot){
  if(slot!==2||hero.skills[2]!==1||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=ability(match,2);
  current.aura={begin:match.frame,next:match.frame+ticks(definition.periodMs)};
  native(hero,definition.auraAbility,1);
 },
 onCastStart(match,hero,order){
  if(order.arg===0)beginEcho(match,hero);
  return true;
 },
 onCast(match,hero,order,level){
  if(order.arg===0)match.beginChannel(hero,{ability:ability(match,0).id,slot:0,durationMs:level.channelMs,animation:ability(match,0).animation});
  if(order.arg===1)startSpirit(match,hero,order);
  if(order.arg===3)earthSplitter(match,hero,order);
 },
 onSpellEndCast(match,unit,event){
  if(unit?.key==="elderTitan"&&event.ability===ability(match,0).id)endEcho(match,unit,event);
 },
 ownedAbilities,
 ownedAbility(match,hero,unit){return ownedAbilities(match,hero,unit)[0]??null;},
 onOwnedAbilityOrder(match,hero,unit,command){
  if(!ownedAbilities(match,hero,unit).some(row=>row.command===command))return false;
  if(command===1)return recall(match,hero);
  if(!match.command({actor:hero.actor,type:"cast",arg:0,target:0}))return false;
  state(hero).spirit.allowStomp=false;
  unit.removedNativeAbilities??=[];unit.removedNativeAbilities.push(ability(match,1).spiritStomp);
  return true;
 },
 onAbilityOrder(match,hero,command){return command===5&&recall(match,hero);},
 onDamage:damageWake,
 onUnitDeath(match,killer,target){
  for(const hero of owners(match)){
   const current=hero.skillState?.elderTitan;
   if(!current)continue;
   if(hero===target||current.spirit?.id===target.id)removeSpirit(match,hero,false);
   if(hero===target){finishBoost(match,hero,current);if(current.aura)naturalOrder(match,hero,current);}
   for(const entry of current.sleeps)if(entry.target===target.id)endSleep(match,hero,entry,"death");
   for(const entry of current.slows)if(entry.target===target.id)endSlow(match,hero,entry);
  }
 },
 onTick(match,hero){if(hero.skillState?.elderTitan)timers(match,hero,hero.skillState.elderTitan);},
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||target.kind==="structure"||!match.visibleTo(hero.team,target))return null;
  const image=match.units.get(hero.skillState?.elderTitan?.spirit?.id);
  if(match.canCast(hero,0)&&(within(hero,target,ability(match,0).damageRadius)||image&&within(image,target,ability(match,0).damageRadius)))return {type:"cast",actor:hero.actor,arg:0};
  for(const slot of [1,3])if(match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return {type:"groundCast",actor:hero.actor,arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 visuals,
};
