import {fixed}from "../navigation.mjs";
import {worldPoint,ticks}from "../simulation-units.mjs";
import {isMagicImmune,isOrganicUnit,isLocustUnit,hasUnitAbility,captureSpellBlock}from "../spell-protection.mjs";
import {isHexed,isPaused,applyPause,removePause,applyStun,setFlyHeight,defaultFlyHeight}from "../status.mjs";
import {applyBlind}from "../blind.mjs";
import {uniformDraw}from "../evasion.mjs";
import {rollNativeCritical,nativeCriticalCoefficient}from "../native-critical.mjs";
import {isSilenced}from "../silence.mjs";

const ability=(match,slot)=>match.data.abilities[match.data.heroes.brewmaster.abilities[slot]];
const owners=match=>match.players.filter(hero=>hero?.key==="brewmaster");
const ordered=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const ground=(match,unit)=>!match.blueprint(unit).targetTypes?.includes("air")||match.blueprint(unit).targetTypes?.includes("ground");
const resistant=(match,unit)=>unit.kind==="hero"||unit.illusion||unit.isIllusion||hasUnitAbility(match,unit,"ACrk");
const upgraded=(match,hero)=>hero.inventory.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id));

function state(hero){
 hero.skillState??={};
 return hero.skillState.brewmaster??={serial:0,slows:[],shots:[],effects:[],brawler:null,split:null,cyclones:[],casts:[]};
}

function native(unit,id,rank){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=rank;
 unit.nativeAbilities=(unit.nativeAbilities??[]).filter(key=>key!==id);
 if(rank)unit.nativeAbilities.push(id);
}

function buff(unit,id,enabled){
 unit.skillState??={};unit.skillState.buffs=(unit.skillState.buffs??[]).filter(value=>value!==id);
 if(enabled)unit.skillState.buffs.push(id);
}

function hostile(match,source,unit){
 return Boolean(unit&&unit.hp>0&&unit.team!==source.team&&!unit.invulnerable&&unit.kind!=="structure"&&!isMagicImmune(match,unit)&&!isLocustUnit(match,unit)&&isOrganicUnit(match,unit));
}

function burst(match,hero,id,name,point,target=0,clip){
 const current=state(hero),art=match.data.abilities[id][name],sequence=clip??art.sequence;
 current.effects.push({serial:++current.serial,id,name,sequence,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs),target,x:point.x,y:point.y});
}

function sound(match,source,definition,loop=false){
 match.emit("skillSound",{source:source.id,target:source.id,skill:3,key:definition.sound,loop,global:false,x:Math.round(source.x/fixed),y:Math.round(source.y/fixed)});
}

function endSlow(match,entry){
 if(entry.removed)return;
 entry.removed=true;
 const target=match.units.get(entry.target);
 if(!target)return;
 const definition=match.data.abilities[entry.ability];
 for(const field of ["slows","blinds"])if(target.skillState?.[field])target.skillState[field]=target.skillState[field].filter(row=>row.source!==entry.source||row.ability!==entry.ability);
 buff(target,definition.buff.id,false);
}

function slow(match,hero,source,target,definition,level){
 const current=state(hero),id=definition.buff.id;
 for(const entry of current.slows)if(entry.target===target.id&&entry.ability===definition.id)endSlow(match,entry);
 const duration=resistant(match,target)?level.durationMs:level.unitDurationMs;
 const until=match.frame+ticks(duration);
 buff(target,id,true);
 target.skillState.slows??=[];
 target.skillState.slows.push({ability:definition.id,source:source.id,buff:id,stackGroup:id,moveBasisPoints:level.moveSlowBasisPoints,attackBasisPoints:level.attackSlowBasisPoints??0,until});
 if(level.missBasisPoints)applyBlind(match,target,duration,id,{source:source.id,ability:definition.id,missBasisPoints:level.missBasisPoints});
 current.slows.push({serial:++current.serial,target:target.id,ability:definition.id,source:source.id,begin:match.frame,until});
}

function clap(match,hero,source,level){
 const definition=ability(match,0),hits=[];
 burst(match,hero,definition.id,"effect",source);
 for(const unit of ordered(match)){
  if(!within(source,unit,level.aoe)||!hostile(match,source,unit)||!ground(match,unit))continue;
  slow(match,hero,source,unit,definition,level);
  const amount=match.damage(source,unit,level.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
  hits.push({target:unit.id,amount});
 }
 match.emit("brewmasterClap",{source:source.id,skill:0,owner:hero.id,rank:level.rank,hits});
}

function shoot(match,hero,source,target,definition,level){
 const current=state(hero),serial=++current.serial,token="brewmaster:shot:"+hero.id+":"+serial;
 const slot=definition.id===ability(match,1).id?1:3;
 const shot={serial,token,source:source.id,target:target.id,slot,ability:definition.id,rank:level.rank,x:source.x,y:source.y,begin:match.frame,
  distance:Math.round(Math.sqrt(squared(source,target))),generation:target.disjointGeneration??0,blocked:captureSpellBlock(match,source,target,slot)};
 match.retainScriptUnit(source.id,token);current.shots.push(shot);
}

function impact(match,hero,shot,source,target){
 const definition=match.data.abilities[shot.ability],level=definition.levels[shot.rank-1];
 burst(match,hero,definition.id,"projectile",target,0,"death");
 if(shot.blocked||!hostile(match,source,target))return;
 if(shot.slot===1){
  const hits=[];
  for(const unit of ordered(match))if(within(target,unit,level.aoe)&&hostile(match,source,unit)){
   slow(match,hero,source,unit,definition,level);hits.push(unit.id);
  }
  match.emit("brewmasterHaze",{source:source.id,target:target.id,skill:1,rank:level.rank,hits});
 }else{
  const duration=resistant(match,target)?level.durationMs:level.unitDurationMs;
  applyStun(match,target,duration,definition.buff.id);
  const amount=match.damage(source,target,level.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
  match.emit("brewmasterBoulder",{source:source.id,target:target.id,skill:3,duration,amount});
 }
}

function moveShot(match,hero,shot){
 const target=match.units.get(shot.target),source=match.units.get(shot.source);
 if(!target||!source||target.hp<=0||(target.disjointGeneration??0)!==shot.generation)shot.complete=true;
 else{
  const dx=target.x-shot.x,dy=target.y-shot.y,distance=Math.hypot(dx,dy);
  const step=match.data.abilities[shot.ability].projectile.speed*fixed/20;
  if(distance<=step){shot.complete=true;impact(match,hero,shot,source,target);}
  else{shot.x+=Math.round(dx*step/distance);shot.y+=Math.round(dy*step/distance);}
 }
 if(shot.complete)match.releaseScriptUnit(shot.source,shot.token);
}

function ready(match,hero,brawler,enabled){
 if(brawler.ready===enabled)return;
 const definition=ability(match,2);
 brawler.ready=enabled;brawler.watch=[];brawler.changed=match.frame;
 for(const id of [definition.book,definition.forcedAbility,definition.marker])native(hero,id,Number(enabled));
 match.emit("brewmasterBrawler",{source:hero.id,skill:2,ready:enabled});
}

function pollBrawler(match,hero,brawler){
 const definition=ability(match,2),rank=hero.skills[2];
 brawler.watch=brawler.watch.filter(row=>row.until>match.frame);
 if(!rank||hero.hp<=0||brawler.ready)return;
 if(match.frame>brawler.lastAttack+ticks(definition.levels[rank-1].idleMs))ready(match,hero,brawler,true);
}

function attackStart(match,source,target){
 for(const hero of owners(match)){
  const brawler=hero.skillState?.brewmaster?.brawler;
  if(!brawler)continue;
  if(hero===source){
   brawler.lastAttack=match.frame;
   if(brawler.ready&&target.team!==source.team)brawler.watch.push({target:target.id,until:match.frame+ticks(ability(match,2).watchMs)});
  }
  pollBrawler(match,hero,brawler);
 }
}

function critical(match,source,target,hit,rank,forced){
 if(!rank||hit.secondary||target.team===source.team||target.kind==="structure"||target.hp<=0||isLocustUnit(match,target)||isHexed(match,source))return;
 const definition=ability(match,2),level=definition.levels[rank-1];
 if(!forced&&(!isOrganicUnit(match,target)||!rollNativeCritical(match,source,{ability:definition.id,chanceBasisPoints:level.chanceBasisPoints})))return;
 const baseAmount=hit.amount,multiplierBasisPoints=forced?definition.forcedCriticalBasisPoints:level.criticalBasisPoints;
 hit.amount=Math.floor(baseAmount*multiplierBasisPoints/10000);
 hit.critical=multiplierBasisPoints;
 if(forced&&definition.neverMiss)hit.neverMiss=true;
 match.emit("critical",{source:source.id,target:target.id,skill:2,baseAmount,amount:hit.amount,multiplierBasisPoints,forced});
}

function damageObserved(match,source,target,amount){
 const brawler=source?.skillState?.brewmaster?.brawler;
 if(!brawler?.ready||!brawler.watch.some(row=>row.target===target.id&&row.until>match.frame))return;
 const definition=ability(match,2);
 if(amount>definition.minimumExclusive||target.kind==="structure"||definition.excludedThresholdUnits.includes(match.blueprint(target).id))ready(match,source,brawler,false);
}

function beginSplit(match,hero,level){
 const current=state(hero),definition=ability(match,3),serial=++current.serial,token="brewmaster:split:"+hero.id+":"+serial;
 const scepter=Boolean(level.scepter),until=match.frame+ticks(level.durationMs);
 const entry={serial,token,rank:level.rank,x:hero.x,y:hero.y,begin:match.frame,until,scepter,nextBurn:match.frame+ticks(definition.immolation[level.rank-1].periodMs),nextFollow:match.frame+ticks(definition.followMs),units:[],launches:[]};
 current.split=entry;
 hero.hidden=true;hero.invulnerable=true;hero.idleAggro=false;hero.pathingDisabled=true;
 applyPause(match,hero,{source:hero.id,token,ability:definition.id});
 burst(match,hero,definition.id,"special",hero);
 for(const [index,id]of level.units.entries()){
  const data=match.data.summonedUnits[id],angle=hero.facing/1000+(index+1)*2*Math.PI/3;
  const x=hero.x+Math.round(level.aoe*fixed*Math.cos(angle)),y=hero.y+Math.round(level.aoe*fixed*Math.sin(angle));
  const unit=match.spawnSummoned(hero,data,[x/fixed,y/fixed],{ability:scepter?definition.scepter.ability:definition.id,controllable:true});
  unit.facing=hero.facing;unit.skillState??={};
  const slot=2-index,rank=scepter?hero.skills[slot]:0;
  unit.skillState.brewmasterElement={role:data.element,rank,cooldowns:{}};
  if(rank)native(unit,definition.inherited[index],rank);
  entry.units.push(unit.id);entry[data.element]=unit.id;
  entry.launches.push({x,y,until:match.frame+ticks(Math.ceil(level.aoe*1000/definition.speed))});
 }
 const proxy=match.spawnSummoned(hero,definition.proxy,[hero.x/fixed,hero.y/fixed],{ability:definition.id,controllable:false});
 proxy.idleAggro=false;entry.proxy=proxy.id;
 if(hero.inventory.some(item=>item?.id===definition.radianceItem)){entry.radiance=true;native(proxy,definition.radiance.id,1);}
 sound(match,hero,definition);
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 match.emit("brewmasterSplit",{source:hero.id,skill:3,rank:level.rank,units:[...entry.units],scepter,until,proxy:proxy.id});
}

function finishSplit(match,hero,entry,killer=null,ownerDied=false){
 const current=state(hero),definition=ability(match,3);
 if(!entry||current.split!==entry)return;
 const survivor=[entry.earth,entry.storm,entry.fire].map(id=>match.units.get(id)).find(unit=>unit?.hp>0);
 current.split=null;
 if(entry.wind)endWind(match,entry);
 current.casts=current.casts.filter(cast=>!entry.units.includes(cast.source));
 hero.hidden=false;hero.invulnerable=false;hero.pathingDisabled=false;hero.idleAggro=true;
 removePause(match,hero,entry.token);
 if(survivor&&!ownerDied)match.transport(hero,survivor.x,survivor.y);
 for(const id of [...entry.units,entry.proxy]){
  const unit=match.units.get(id);if(!unit)continue;
  unit.controllable=false;
  if(unit.hp>0)match.killNoReward(hero,unit,"primal-split-end");
 }
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 if(ownerDied)return;
 if(!survivor){
  const attacker=killer??match.units.get(entry.lastAttacker)??hero;
  match.damage(attacker,hero,hero.hp,"pure",{splitCollapse:true});
  return;
 }
 burst(match,hero,definition.id,"arrival",hero);
 match.emit("brewmasterReturn",{source:hero.id,skill:3,survivor:survivor.id,x:hero.x,y:hero.y});
}

function pulse(match,hero,source,settings,radiance=false){
 const hits=[];
 for(const unit of ordered(match)){
  if(!within(source,unit,settings.radius)||!hostile(match,source,unit)||!ground(match,unit)||radiance&&match.blueprint(unit).unitTypes?.includes("ancient"))continue;
  const amount=match.damage(source,unit,settings.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
  if(!radiance)burst(match,hero,ability(match,3).id,"fireHit",unit,unit.id);
  hits.push({target:unit.id,amount});
 }
 match.emit(radiance?"brewmasterRadiance":"brewmasterImmolation",{source:source.id,owner:hero.id,skill:3,hits});
}

function pulverize(match,hero,unit,target,hit){
 if(!unit.skillState?.brewmasterElement||unit.ownerHeroId!==hero.id||hit.miss||hit.secondary||unit.skillState.brewmasterElement.role!=="earth")return;
 const definition=ability(match,3).pulverize;
 const entry=unit.skillState.brewmasterElement;
 entry.warStompCounter??=1;
 const coefficient=nativeCriticalCoefficient(definition.chanceBasisPoints);
 const cutoff=Math.floor(Math.fround(Math.fround(coefficient/10000)*entry.warStompCounter)*8388608);
 if(uniformDraw(match,8388608)>cutoff){entry.warStompCounter++;return;}
 entry.warStompCounter=1;
 const hits=[];
 for(const victim of ordered(match)){
  if(victim.team===hero.team||victim.hp<=0||victim.kind==="structure"||isLocustUnit(match,victim)||!ground(match,victim)||!within(target,victim,definition.halfRadius))continue;
  const raw=within(target,victim,definition.fullRadius)?definition.damageHundredths:Math.floor(definition.damageHundredths/2);
  const amount=match.damage(unit,victim,raw,"pure",{creditHero:hero.id});
  hits.push({target:victim.id,amount});
 }
 match.emit("brewmasterPulverize",{source:unit.id,owner:hero.id,skill:3,hits});
}

function ownedAbilities(match,hero,unit){
 const split=hero?.skillState?.brewmaster?.split,element=unit?.skillState?.brewmasterElement;
 if(!split||!element||!unit.controllable||unit.hp<=0||unit.ownerActor!==hero.actor||unit.ownerHeroId!==hero.id||unit.team!==hero.team||split[element.role]!==unit.id)return [];
 const ids=element.role==="earth"?["ACtb",...(element.rank?["A06M"]:[])]:element.role==="storm"?["Adsm","ACcy","ANwk",...(element.rank?["Acdh"]:[])]:[];
 return ids.map((abilityId,command)=>({command,abilityId,target:match.data.abilities[abilityId].target,rank:abilityId==="A06M"||abilityId==="Acdh"?element.rank:1,until:element.cooldowns[abilityId]??0}));
}

function validTarget(match,unit,target,id){
 return hostile(match,unit,target)&&match.visibleTo(unit.team,target)&&(id!=="ACcy"||ground(match,target));
}

function disabled(match,unit){
 return !unit||unit.hp<=0||!unit.controllable||isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit)||match.isSleeping(unit)||unit.stunUntil>match.frame;
}

function orderSpell(match,hero,unit,command,op){
 const descriptor=ownedAbilities(match,hero,unit).find(row=>row.command===command);
 if(!descriptor||disabled(match,unit)||descriptor.until>match.frame)return false;
 const {abilityId:id,target,rank}=descriptor,level=match.data.abilities[id].levels[rank-1];
 const expected={none:"unitAbilityOrder",unit:"unitAbilityTarget",point:"unitAbilityPoint"}[target];
 if(op?.type!==expected||unit.mana<level.mana*100)return false;
 if(target==="unit"&&!validTarget(match,unit,match.units.get(op.target),id))return false;
 if(target==="point"&&![op.x,op.y].every(value=>Number.isSafeInteger(value)&&value>=-8192&&value<=8191))return false;
 const current=state(hero),serial=++current.serial;
 match.clearOrder(unit);
 unit.order={type:"hold",brewToken:serial};
 const cast={serial,id,rank,source:unit.id,mode:target,target:op.target??0,x:op.x??0,y:op.y??0,releaseAt:0};
 current.casts=current.casts.filter(entry=>entry.source!==unit.id);
 current.casts.push(cast);
 return true;
}

function cyclone(match,hero,source,target,definition,level){
 if(captureSpellBlock(match,source,target,3))return;
 const current=state(hero),serial=++current.serial,token="brewmaster:cyclone:"+hero.id+":"+serial;
 const until=match.frame+ticks(resistant(match,target)?level.durationMs:level.unitDurationMs);
 const height=target.skillState?.nativeFlyHeightFixed??Math.round(defaultFlyHeight(match,target)*fixed);
 current.cyclones.push({serial,token,source:source.id,target:target.id,begin:match.frame,until,height,pathingDisabled:Boolean(target.pathingDisabled),invulnerable:Boolean(target.invulnerable)});
 match.clearOrder(target,"cyclone");
 applyPause(match,target,{source:source.id,ability:definition.id,token});
 buff(target,definition.buff.id,true);
 target.invulnerable=true;target.pathingDisabled=true;match.unitBodies.invalidate();
 sound(match,source,definition,true);
 match.emit("brewmasterCyclone",{source:source.id,target:target.id,owner:hero.id,skill:3,until});
}

function releaseCyclone(match,entry){
 if(entry.removed)return;
 entry.removed=true;
 const unit=match.units.get(entry.target),definition=match.data.abilities.ACcy;
 if(unit){
  removePause(match,unit,entry.token);buff(unit,definition.buff.id,false);
  unit.invulnerable=entry.invulnerable;unit.pathingDisabled=entry.pathingDisabled;
  setFlyHeight(match,unit,entry.height/fixed);match.unitBodies.invalidate();
 }
 match.emit("skillSoundStop",{source:entry.source,target:entry.source,key:definition.sound,skill:3});
}

function updateCyclone(match,entry){
 const unit=match.units.get(entry.target);
 if(!unit||unit.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,unit,match.data.abilities.ACcy.buff.id)){releaseCyclone(match,entry);return;}
 const ramp=Math.min(1,(match.frame-entry.begin)/6,(entry.until-match.frame)/6);
 setFlyHeight(match,unit,entry.height/fixed+300*ramp);
}

function endWind(match,split){
 const unit=match.units.get(split.storm),definition=match.data.abilities.ANwk;
 split.wind=null;
 if(!unit)return;
 buff(unit,definition.buff.id,false);
 for(const field of ["invisibility","speedBonuses"])if(unit.skillState[field])unit.skillState[field]=unit.skillState[field].filter(row=>row.ability!==definition.id);
}

function windWalk(match,hero,unit,definition,level){
 const split=state(hero).split;
 if(split.wind)endWind(match,split);
 const until=match.frame+ticks(level.durationMs);
 split.wind={enabledAt:match.frame+ticks(definition.fadeMs),until};
 buff(unit,definition.buff.id,true);
 unit.skillState.speedBonuses??=[];
 unit.skillState.speedBonuses.push({source:unit.id,ability:definition.id,buff:definition.buff.id,until,moveBasisPoints:definition.speedBasisPoints,attackBasisPoints:0});
 unit.skillState.invisibility??=[];
 unit.skillState.invisibility.push({source:unit.id,ability:definition.id,buff:definition.buff.id,enabled:false,until});
 sound(match,unit,definition);
}

function updateWind(match,entry){
 const unit=match.units.get(entry.storm),definition=match.data.abilities.ANwk;
 if(!unit||unit.hp<=0||entry.wind.until<=match.frame||!hasUnitAbility(match,unit,definition.buff.id)){endWind(match,entry);return;}
 const effect=unit.skillState.invisibility?.find(row=>row.ability===definition.id);
 if(effect)effect.enabled=match.frame>=entry.wind.enabledAt;
}

function purify(match,target,ally){
 const current=target.skillState;
 if(!current)return;
 const fields=ally?["slows","blinds","silences","roots","hexes","disarms","sleeps","spellDamageModifiers"]:["speedBonuses","attackBonuses","armorBonuses","attackPercentBonuses","invisibility"];
 for(const field of fields){
  if(!current[field])continue;
  current[field]=current[field].filter(row=>{
   if(!row.buff||row.dispellable===false||row.positive===ally)return true;
   buff(target,row.buff,false);return false;
  });
 }
}

function dispel(match,hero,source,point,definition,level){
 burst(match,hero,definition.id,"effect",point);
 const hits=[];
 for(const unit of ordered(match)){
  if(unit.hp<=0||unit.kind==="structure"||isLocustUnit(match,unit)||!within(point,unit,level.aoe))continue;
  const ally=unit.team===source.team;
  for(const player of owners(match)){
   const current=player.skillState?.brewmaster;
   for(const entry of current?.cyclones??[])if(entry.target===unit.id)releaseCyclone(match,entry);
   if(!ally&&current?.split?.storm===unit.id&&current.split.wind)endWind(match,current.split);
  }
  purify(match,unit,ally);
  const amount=!ally&&(unit.kind==="summoned"||unit.illusion||unit.isIllusion)?match.damage(source,unit,definition.summonDamageHundredths,"magic",{creditHero:hero.id}):0;
  hits.push({target:unit.id,amount});
 }
 match.emit("brewmasterDispel",{source:source.id,owner:hero.id,skill:3,hits});
}

function stepCast(match,hero,entry){
 const source=match.units.get(entry.source),target=match.units.get(entry.target),definition=match.data.abilities[entry.id],level=definition.levels[entry.rank-1];
 if(!source||source.order?.brewToken!==entry.serial){entry.complete=true;return;}
 if(disabled(match,source)||source.mana<level.mana*100||entry.mode==="unit"&&!validTarget(match,source,target,entry.id)){
  match.clearOrder(source);entry.complete=true;return;
 }
 const point=entry.mode==="point"?worldPoint(entry.x,entry.y):target;
 if(!entry.releaseAt){
  if(point&&!match.chase(source,point,level.castRange))return;
  if(point)source.facing=Math.round(Math.atan2(point.y-source.y,point.x-source.x)*1000);
  source.route=[];source.cursor=0;
  entry.releaseAt=match.frame+ticks(source.definition.castPointMs+level.castTimeMs);
  source.animationOverride={sequence:"spell",loop:false,begin:match.frame,until:entry.releaseAt+5};
 }
 if(entry.releaseAt>match.frame)return;
 entry.complete=true;
 match.clearOrder(source);
 source.mana-=level.mana*100;
 source.skillState.brewmasterElement.cooldowns[entry.id]=match.frame+ticks(level.cooldownMs);
 if(state(hero).split.wind&&source.id===state(hero).split.storm)endWind(match,state(hero).split);
 if(entry.id==="A06M")clap(match,hero,source,level);
 if(entry.id==="Acdh"||entry.id==="ACtb")shoot(match,hero,source,target,definition,level);
 if(entry.id==="Adsm")dispel(match,hero,source,point,definition,level);
 if(entry.id==="ACcy")cyclone(match,hero,source,target,definition,level);
 if(entry.id==="ANwk")windWalk(match,hero,source,definition,level);
 match.emit("brewmasterOwnedCast",{source:source.id,owner:hero.id,skill:3,ability:entry.id,rank:entry.rank,target:entry.target,x:entry.x,y:entry.y});
}

function updateSplit(match,hero,entry){
 if(hero.hp<=0||entry.until<=match.frame){finishSplit(match,hero,entry,null,hero.hp<=0);return;}
 const earth=match.units.get(entry.earth),fire=match.units.get(entry.fire),proxy=match.units.get(entry.proxy),definition=ability(match,3);
 if(earth?.hp>0&&entry.nextFollow<=match.frame){
  hero.x=earth.x;hero.y=earth.y;
  if(proxy){proxy.x=earth.x;proxy.y=earth.y;}
  entry.nextFollow+=ticks(definition.followMs);
 }
 if(entry.wind)updateWind(match,entry);
 if(entry.nextBurn<=match.frame){
  const level=definition.immolation[entry.rank-1];
  entry.nextBurn+=ticks(level.periodMs);
  if(fire?.hp>0)pulse(match,hero,fire,level);
  if(entry.radiance&&proxy?.hp>0)pulse(match,hero,proxy,definition.radiance,true);
 }
}

function timers(match,hero,current){
 if(current.brawler?.next<=match.frame){
  current.brawler.next+=ticks(ability(match,2).pollMs);
  pollBrawler(match,hero,current.brawler);
 }
 if(current.split)updateSplit(match,hero,current.split);
 for(const cast of current.casts)stepCast(match,hero,cast);
 for(const entry of current.cyclones)if(!entry.removed)updateCyclone(match,entry);
 for(const shot of current.shots)if(shot.begin<match.frame)moveShot(match,hero,shot);
 for(const entry of current.slows){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,target,match.data.abilities[entry.ability].buff.id))endSlow(match,entry);
 }
 current.slows=current.slows.filter(entry=>!entry.removed);
 current.casts=current.casts.filter(entry=>!entry.complete);
 current.shots=current.shots.filter(entry=>!entry.complete);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
 current.cyclones=current.cyclones.filter(entry=>!entry.removed);
}

function death(match,killer,target){
 for(const hero of owners(match)){
  const current=hero.skillState?.brewmaster;
  if(!current)continue;
  for(const entry of current.slows)if(entry.target===target.id)endSlow(match,entry);
  for(const entry of current.cyclones)if(entry.target===target.id)releaseCyclone(match,entry);
  const split=current.split;
  if(hero===target){
   if(current.brawler)ready(match,hero,current.brawler,false);
   if(split)finishSplit(match,hero,split,killer,true);
  }else if(split?.units.includes(target.id)){
   target.controllable=false;
   if(!split.units.some(id=>match.units.get(id)?.hp>0))finishSplit(match,hero,split,killer);
  }
 }
}

function visuals(match,hero){
 const current=hero.skillState?.brewmaster,rows=[];
 if(!current)return rows;
 const prefix="brewmaster:"+hero.id+":",definition=ability(match,3);
 function attach(key,target,slot,art,begin,until){
  if(!target||!art?.model)return;
  const sequence=Object.keys(art.nativeSequences).find(value=>value.startsWith("stand"))??art.sequence;
  rows.push({kind:"attachment",key:prefix+key,source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,sequence,loop:true,begin,until,deathOnRemove:Boolean(art.nativeSequences.death)});
 }
 if(current.brawler?.ready&&!hero.hidden)attach("brawler",hero.id,2,ability(match,2).weapon,current.brawler.changed,null);
 for(const entry of current.slows)if(!entry.removed)attach("slow:"+entry.serial,entry.target,entry.ability==="A06M"?0:1,match.data.abilities[entry.ability].buff,entry.begin,entry.until);
 for(const entry of current.shots){
  const target=match.units.get(entry.target);if(!target)continue;
  const art=match.data.abilities[entry.ability].projectile,remaining=Math.sqrt(squared(entry,target));
  const progress=Math.max(0,Math.min(1,1-remaining/Math.max(1,entry.distance)));
  const height=60+Math.round(4*progress*(1-progress)*entry.distance/fixed*art.arcBasisPoints/10000);
  rows.push({kind:"projectile",key:prefix+"shot:"+entry.serial,source:hero.id,target:0,skill:entry.slot,model:art.model,sequence:"stand",begin:entry.begin,until:null,x:entry.x,y:entry.y,height,loop:true,facingMilliRadians:Math.round(Math.atan2(target.y-entry.y,target.x-entry.x)*1000)});
 }
 for(const entry of current.effects){
  const art=match.data.abilities[entry.id][entry.name];
  rows.push({kind:entry.target?"attachment":"ground",key:prefix+"burst:"+entry.serial,source:hero.id,target:entry.target,skill:Math.max(0,match.data.heroes.brewmaster.abilities.indexOf(entry.id)),model:art.model,attachment:art.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:entry.name==="projectile"?60:0,loop:false});
 }
 for(const entry of current.cyclones){
  const target=match.units.get(entry.target);if(entry.removed||!target)continue;
  rows.push({kind:"ground",key:prefix+"cyclone:"+entry.serial,source:hero.id,target:0,skill:3,model:match.data.abilities.ACcy.effect.model,sequence:"stand",loop:true,begin:entry.begin,until:entry.until,x:target.x,y:target.y,height:0,deathOnRemove:true});
 }
 const split=current.split;
 if(split){
  if(match.units.get(split.fire)?.hp>0)attach("fire:"+split.serial,split.fire,3,definition.fire,split.begin,split.until);
  if(split.radiance)attach("radiance:"+split.serial,split.earth,3,definition.radiance.effect,split.begin,split.until);
  for(const [index,point]of split.launches.entries()){
   if(match.frame>=point.until)continue;
   const t=(match.frame-split.begin)/(point.until-split.begin),dx=point.x-split.x,dy=point.y-split.y;
   const height=Math.round(4*t*(1-t)*definition.arcBasisPoints/10000*Math.hypot(dx,dy)/fixed);
   rows.push({kind:"projectile",key:prefix+"split:"+split.serial+":"+index,source:hero.id,target:0,skill:3,model:definition.missiles[index].model,sequence:"stand",loop:true,begin:split.begin,until:point.until,x:split.x+Math.round(dx*t),y:split.y+Math.round(dy*t),height,facingMilliRadians:Math.round(Math.atan2(dy,dx)*1000),deathOnRemove:true});
  }
 }
 return rows;
}

export const brewmasterKit={
 target(slot){return ["none","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){
  if(hero.skillState?.brewmaster?.split)return false;
  return slot===0||slot===3||slot===1&&validTarget(match,hero,target,"Acdh");
 },
 modifyRank(match,hero,slot,level){
  if(slot!==3||!level.rank||!upgraded(match,hero))return level;
  const variant=ability(match,3).scepter;
  return {...level,...variant.levels[level.rank-1],nativeAbility:variant.ability,nativeRank:level.rank,scepter:true};
 },
 onLearn(match,hero,slot){
  if(slot!==2||hero.skills[2]!==1||hero.illusion||hero.isIllusion)return;
  state(hero).brawler={ready:false,lastAttack:match.frame,next:match.frame+ticks(ability(match,2).pollMs),changed:match.frame,watch:[]};
 },
 onCast(match,hero,order,level){
  if(order.arg===0)clap(match,hero,hero,level);
  if(order.arg===1)shoot(match,hero,hero,match.units.get(order.target),ability(match,1),level);
  if(order.arg===3)beginSplit(match,hero,level);
 },
 onAttackStart:attackStart,
 onAttackRoll(match,hero,target,hit){critical(match,hero,target,hit,hero.skills[2],Boolean(hero.skillState?.brewmaster?.brawler?.ready));},
 onOwnedAttackRoll(match,hero,unit,target,hit){
  const split=hero.skillState?.brewmaster?.split;
  if(!split)return;
  if(unit.id===split.fire)critical(match,unit,target,hit,unit.skillState.brewmasterElement.rank,false);
  if(unit.id===split.storm&&split.wind){
   if(split.wind.enabledAt<=match.frame){
    const bonus=match.data.abilities.ANwk.damageHundredths;
    hit.amount+=bonus;
    match.emit("brewmasterWindHit",{source:unit.id,owner:hero.id,skill:3,target:target.id,bonus});
   }
   endWind(match,split);
  }
 },
 onAllyAttackHit:pulverize,
 onDamage(match,source,target,amount){
  damageObserved(match,source,target,amount);
  if(target.skillState?.brewmasterElement){
   const split=match.hero(target.ownerActor)?.skillState?.brewmaster?.split;
   if(split?.units.includes(target.id))split.lastAttacker=source.id;
  }
 },
 ownedAbilities,
 ownedAbility(match,hero,unit){return ownedAbilities(match,hero,unit)[0]??null;},
 canOwnedTarget(match,hero,unit,descriptor,target){
  if(descriptor?.target!=="unit"||disabled(match,unit))return false;
  const current=ownedAbilities(match,hero,unit).find(row=>row.command===descriptor.command&&row.abilityId===descriptor.abilityId);
  return Boolean(current&&current.until<=match.frame&&unit.mana>=match.data.abilities[current.abilityId].levels[current.rank-1].mana*100&&validTarget(match,unit,target,current.abilityId));
 },
 ownedOrderBusy(match,hero,unit){
  const serial=unit?.order?.brewToken;
  return Boolean(serial&&hero.skillState?.brewmaster?.casts.some(entry=>!entry.complete&&entry.source===unit.id&&entry.serial===serial));
 },
 onOwnedAbilityOrder:orderSpell,
 onUnitDeath:death,
 onTick(match,hero){if(hero.skillState?.brewmaster)timers(match,hero,hero.skillState.brewmaster);},
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||target.kind==="structure"||!match.visibleTo(hero.team,target))return null;
  if(hero.hp*2<hero.maxHp&&match.canCast(hero,3))return {type:"cast",actor:hero.actor,arg:3};
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).aoe))return {type:"cast",actor:hero.actor,arg:0};
  if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {type:"cast",actor:hero.actor,arg:1,target:target.id};
  return null;
 },
 visuals,
};
