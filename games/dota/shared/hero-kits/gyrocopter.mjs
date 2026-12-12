import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {applyStun} from "../status.mjs";
import {isOrganicUnit,isMagicImmune,isLocustUnit,isWardUnit,captureSpellBlock,hasUnitAbility} from "../spell-protection.mjs";
import {stoneSkinDamage} from "../native-damage.mjs";
import {launchSpellProjectile} from "../spell-projectiles.mjs";
import {launchAttackBounce} from "../attack-projectiles.mjs";
import {weaponTargetAllowed} from "../weapon-attacks.mjs";
import {rollBlind} from "../blind.mjs";
import {evasionBasisPoints,rollEvasion} from "../evasion.mjs";

const now=match=>match.frame*50000;
const spell=(match,slot)=>match.data.abilities[match.data.heroes.gyrocopter.abilities[slot]];
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const illusion=hero=>hero.illusion||hero.isIllusion;
const owners=match=>match.players.filter(hero=>hero?.key==="gyrocopter");
const upgraded=(match,hero)=>hero.inventory.some(item=>item&&spell(match,3).scepter.itemIds.includes(item.id));
const formBlocked=(match,hero)=>spell(match,2).blockedForms.some(id=>hasUnitAbility(match,hero,id));
const typeId=(match,unit)=>match.blueprint(unit).type??match.blueprint(unit).id??unit.key;

function state(hero){
 hero.skillState??={};
 return hero.skillState.gyrocopter??={serial:0,spray:null,missiles:[],flak:null,restoreUs:0,flakForm:false,downs:[],slows:[],effects:[]};
}

function setAbility(unit,id,active,rank=1){
 unit.nativeAbilities??=[];
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 if(active){
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
  unit.skillState.nativeAbilityLevels[id]=rank;
 }else{
  unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
  delete unit.skillState.nativeAbilityLevels[id];
 }
}

function setBuff(unit,id,active){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!active)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
 else if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function effect(match,hero,slot,point,art,persistent=false){
 const current=state(hero),id=++current.serial;
 const sequence=!persistent&&art.nativeSequences.death?"death":art.sequence;
 const until=persistent?null:match.frame+ticks(art.nativeSequences[sequence].durationMs);
 current.effects.push({id,slot,x:point.x,y:point.y,target:point.id??0,begin:match.frame,until,privateView:persistent,
  model:art.model,sequence,attachment:art.attachment,deathMs:art.nativeSequences.death?.durationMs??0});
 return id;
}

function release(match,hero,id){
 const entry=state(hero).effects.find(active=>active.id===id);
 if(!entry||entry.until!==null)return;
 entry.begin=match.frame;
 entry.sequence="death";
 entry.until=match.frame+ticks(entry.deathMs);
}

function visual(match,hero,entry){
 const target=match.units.get(entry.target);
 return {kind:target?"attachment":"ground",key:"gyrocopter:"+hero.id+":"+entry.id+":"+entry.sequence,source:hero.id,target:target?.id??0,
  skill:entry.slot,x:entry.x,y:entry.y,model:entry.model,attachment:entry.attachment,sequence:entry.sequence,
  loop:entry.until===null&&entry.sequence==="stand",begin:entry.begin,until:entry.until,allowDead:true,
  ...(entry.privateView?{audienceTeams:[hero.team],observers:true}:{})};
}

function validEnemy(match,hero,target){
 return alive(target)&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&
  !isLocustUnit(match,target)&&!isWardUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target);
}

function endSpray(match,hero){
 setAbility(hero,spell(match,0).marker,false);
 state(hero).spray=null;
}

function startSpray(match,hero,rank){
 const definition=spell(match,0);
 setAbility(hero,definition.marker,true,rank.rank);
 state(hero).spray={rank:rank.rank,nextUs:now(match)+rank.periodUs,untilUs:now(match)+definition.durationUs};
}

function updateSpray(match,hero,entry){
 if(!entry)return;
 const definition=spell(match,0),rank=definition.levels[entry.rank-1];
 if(!alive(hero)||!hasUnitAbility(match,hero,definition.marker)){endSpray(match,hero);return;}
 while(entry.nextUs<=now(match)&&entry.nextUs<=entry.untilUs){
  const due=entry.nextUs;
  entry.nextUs+=rank.periodUs;
  const targets=[...match.units.values()].filter(target=>within(hero,target,rank.damageRadius)&&validEnemy(match,hero,target)&&
   weaponTargetAllowed(match,hero,target,definition.sprayTargets)).sort((a,b)=>a.id-b.id);
  if(!targets.length)continue;
  const target=targets[match.random(0,targets.length-1)],art=definition.projectile;
  const shot=launchSpellProjectile(match,hero,{arg:0,target:target.id},rank,{homing:art.homing,speed:art.speed,disjointable:true,amount:rank.damageHundredths});
  shot.projectile={model:art.model,speed:art.speed,arcBasisPoints:art.arcBasisPoints};
  match.emit("gyroRocket",{source:hero.id,target:target.id,skill:0,rank:rank.rank,sourceAtUs:due});
 }
 if(now(match)>=entry.untilUs)endSpray(match,hero);
}

function startMissile(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const definition=spell(match,1),angle=Math.atan2(target.y-hero.y,target.x-hero.x);
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256,margin=definition.margin*fixed;
 const x=Math.max(left+margin,Math.min(right-margin,hero.x+Math.round(definition.offset*fixed*Math.cos(angle))));
 const y=Math.max(bottom+margin,Math.min(top-margin,hero.y+Math.round(definition.offset*fixed*Math.sin(angle))));
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[rank.unit],[x/fixed,y/fixed],{ability:definition.id,controllable:false});
 unit.facing=Math.round(angle*1000);
 unit.idleAggro=false;
 unit.skillState??={};
 const serial=effect(match,hero,1,target,definition.targetEffect,true);
 state(hero).missiles.push({unit:unit.id,target:target.id,startX:hero.x,startY:hero.y,x,y,serial,shared:false,done:false,evaluations:0,nextUs:now(match)+definition.periodUs});
}

function shareVision(match,unit,target,entry){
 if(target.team!==0&&target.team!==1)return;
 const definition=spell(match,1),shared={team:target.team,source:unit.id,ability:definition.id,from:match.frame,until:Number.MAX_SAFE_INTEGER};
 unit.skillState.directSightReveals=[shared];
 match.reveals.push({...shared,x:unit.x,y:unit.y,radius:match.sight(unit),fly:true});
 entry.shared=true;
 match.vision.updated=-1;
}

function endMissile(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const unit=match.units.get(entry.unit);
 release(match,hero,entry.serial);
 if(entry.shared){
  if(unit)unit.skillState.directSightReveals=[];
  match.reveals=match.reveals.filter(record=>record.source!==entry.unit);
  match.vision.updated=-1;
 }
 if(alive(unit))match.killNoReward(null,unit,"homing-missile");
}

function missileImpact(match,hero,entry,target,due){
 const definition=spell(match,1),rank=definition.levels[hero.skills[1]-1],stun=definition.stun;
 const distance=Math.min(Math.round(Math.hypot(entry.x-entry.startX,entry.y-entry.startY)),definition.distanceCap*fixed);
 const raw=Math.max(definition.minimumHundredths,Math.round(distance*rank.maximumHundredths/(definition.distanceCap*fixed)));
 endMissile(match,hero,entry);
 const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
 const carrier=match.spawnSummoned(target,match.data.summonedUnits[stun.proxy],[target.x/fixed,target.y/fixed],{ability:stun.ability,controllable:false});
 carrier.idleAggro=false;
 setAbility(carrier,stun.ability,true,rank.stunRank);
 if(!isMagicImmune(match,target)&&isOrganicUnit(match,target))applyStun(match,target,target.kind==="hero"?rank.stunMs:rank.unitStunMs,stun.buff.id);
 match.emit("gyroMissileHit",{source:hero.id,target:target.id,skill:1,rank:rank.rank,sourceAtUs:due,x:entry.x,y:entry.y,raw,amount});
}

function updateMissile(match,hero,entry){
 if(entry.done)return false;
 const definition=spell(match,1),unit=match.units.get(entry.unit),target=match.units.get(entry.target);
 if(!alive(unit)||!alive(target)){endMissile(match,hero,entry);return false;}
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs,n=++entry.evaluations;
  entry.nextUs+=definition.periodUs;
  const angle=Math.atan2(target.y-entry.y,target.x-entry.x);
  unit.facing=Math.round(angle*1000);
  if(n<definition.moveAt)continue;
  if(n===definition.shareAt)shareVision(match,unit,target,entry);
  const step=definition.periodUs/1000000;
  const distance=(definition.baseSpeed+definition.acceleration*n*step)*step*fixed;
  entry.x+=Math.round(distance*Math.cos(angle));
  entry.y+=Math.round(distance*Math.sin(angle));
  unit.x=Math.max(-8192*fixed,Math.min(8192*fixed-1,entry.x));
  unit.y=Math.max(-8192*fixed,Math.min(8192*fixed-1,entry.y));
  if(squared(entry,target)<(definition.hitRadius*fixed)**2){missileImpact(match,hero,entry,target,due);return false;}
 }
 if(entry.evaluations>=definition.moveAt){
  if(entry.shared){
   const reveal=match.reveals.find(v=>v.source===unit.id);
   if(reveal){reveal.x=unit.x;reveal.y=unit.y;}
  }
  match.unitBodies.invalidate();
  match.vision.updated=-1;
 }
 return true;
}

function missileDamaged(unit,entry){
 entry.evaluations++;
 unit.stunUntil=unit.stunBuffUntil=unit.sleepUntil=unit.slowUntil=unit.attackSlowUntil=0;
 delete unit.stunBuff;
 delete unit.sleepBuff;
 for(const holder of [unit,unit.skillState]){
  for(const name of ["buffs","nativeBuffs"])if(holder[name])holder[name]=[];
  for(const name of ["abilities","nativeAbilities"])if(Array.isArray(holder[name]))holder[name]=holder[name].filter(id=>!id.startsWith("B"));
 }
 for(const key of ["slows","armorBonuses","attackBonuses","speedBonuses","taunts","disarms","silences","blinds","sleeps","hexes","roots"]){
  if(unit.skillState[key])unit.skillState[key]=unit.skillState[key].filter(value=>!value.buff);
 }
}

function switchForm(match,hero,active){
 const current=state(hero),book=spell(match,3).scepter.book;
 setAbility(hero,book,false);
 current.flakForm=active;
 current.restoreUs=0;
 if(upgraded(match,hero))setAbility(hero,book,true);
}

function startFlak(match,hero){
 const current=state(hero),definition=spell(match,2);
 switchForm(match,hero,true);
 setBuff(hero,definition.buff.id,true);
 current.flak={count:definition.initialCount,untilUs:now(match)+definition.durationUs,watches:[]};
}

function endFlak(match,hero){
 const current=state(hero),definition=spell(match,2);
 current.flak=null;
 setBuff(hero,definition.buff.id,false);
 if(formBlocked(match,hero))current.restoreUs=now(match)+definition.restorePeriodUs;
 else switchForm(match,hero,false);
}

function updateFlak(match,hero,current){
 if(current.restoreUs&&current.restoreUs<=now(match)){
  if(formBlocked(match,hero))current.restoreUs+=spell(match,2).restorePeriodUs;
  else switchForm(match,hero,false);
 }
 const entry=current.flak;
 if(!entry)return;
 if(!alive(hero)||entry.untilUs<=now(match)||illusion(hero)){endFlak(match,hero);return;}
 if(entry.watches.length)entry.watches=entry.watches.filter(watch=>watch.untilUs>now(match));
}

function attackStart(match,hero,target){
 const entry=hero.skillState?.gyrocopter?.flak;
 if(!entry)return;
 const definition=spell(match,2),rank=definition.levels[hero.skills[2]-1];
 if(illusion(hero)||entry.count>rank.attacks){endFlak(match,hero);return;}
 entry.watches.push({target:target.id,untilUs:now(match)+definition.watchUs});
}

function flakDamage(match,hero,target,amount){
 const entry=hero?.skillState?.gyrocopter?.flak;
 if(!entry||amount<=spell(match,2).minimumHundredths&&target.kind!=="structure")return;
 entry.watches=entry.watches.filter(watch=>{
  if(watch.untilUs<=now(match))return false;
  if(watch.target!==target.id)return true;
  entry.count++;
  return false;
 });
}

function launchFlak(match,hero,primary,hit){
 const definition=spell(match,2),projectile=definition.secondaryProjectile;
 const targets=[...match.units.values()].filter(other=>other!==primary&&other.team!==hero.team&&alive(other)&&within(hero,other,definition.radius)&&
  match.canAttack(hero,other)&&weaponTargetAllowed(match,hero,other,definition.sourceTargets)&&match.visibleTo(hero.team,other));
 targets.sort((a,b)=>squared(a,hero)-squared(b,hero)||a.id-b.id);
 const blueprint=match.blueprint(hero),height=(hero.skillState.nativeFlyHeightFixed??blueprint.defaultFlyHeightFixed)/fixed;
 for(const target of targets.slice(0,definition.targetLimit)){
  const shot=launchAttackBounce(match,hero,hero,target,hit,{speed:projectile.speed,
   projectile:{model:projectile.model,speed:projectile.speed,arcBasisPoints:projectile.arcBasisPoints}});
  shot.launchZ=shot.projectile.launchZ=height+blueprint.weaponVisual.launchZ;
  shot.disjointable=true;
  shot.targetGeneration=target.disjointGeneration??0;
  if(!shot.miss&&rollBlind(match,hero,shot)){shot.miss=true;shot.missReason="blind";}
  if(!shot.miss&&rollEvasion(match,target,evasionBasisPoints(match,target,hero,shot))){shot.miss=true;shot.missReason="evasion";}
  match.emit("gyroFlak",{source:hero.id,target:target.id,skill:2,primary:primary.id,amount:shot.amount,begin:shot.begin,at:shot.at});
 }
}

function endSlow(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),slow=spell(match,3).slows[entry.stage];
 if(!target)return;
 for(const id of [slow.book,slow.ability])setAbility(target,id,false);
 setBuff(target,slow.buff.id,false);
 target.skillState.slows=target.skillState.slows.filter(value=>value.ability!==slow.ability);
}

function beginSlow(match,hero,target,stage){
 const current=state(hero),slow=spell(match,3).slows[stage],until=match.frame+ticks(slow.durationMs);
 for(const old of current.slows)if(old.target===target.id&&old.stage===stage)endSlow(match,hero,old);
 for(const id of [slow.book,slow.ability])setAbility(target,id,true);
 setBuff(target,slow.buff.id,true);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:slow.ability,buff:slow.buff.id,stackGroup:slow.buff.id,moveBasisPoints:slow.moveBasisPoints,until});
 current.slows.push({target:target.id,until,stage,done:false});
}

function startCall(match,hero,order){
 const point=worldPoint(order.x,order.y),definition=spell(match,3);
 const warning=effect(match,hero,3,point,definition.warning,true);
 match.reveal(hero,point,definition.visionRadius,definition.timesUs.at(-1)/1000,{ability:definition.id,fly:false});
 state(hero).downs.push({...point,beginUs:now(match),index:0,warning});
}

function callStrike(match,hero,entry,stage,when){
 const definition=spell(match,3),upgrade=upgraded(match,hero);
 const active=upgrade?match.data.abilities[definition.scepter.ability]:definition;
 const rank=active.levels[hero.skills[3]-1],raw=stage?rank.secondHundredths:rank.firstHundredths;
 for(const victim of match.units.values()){
  if(!alive(victim)||victim.team===hero.team||victim.kind==="structure"||!within(victim,entry,definition.radius)||
   hasUnitAbility(match,victim,definition.excludedMarker)||isLocustUnit(match,victim))continue;
  const unit=match.blueprint(victim),type=typeId(match,victim);
  if(unit.unitTypes?.includes("structure")||(victim.ancient||unit.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(type))continue;
  if(!definition.noSlowTypes.includes(type))beginSlow(match,hero,victim,stage);
  const amount=match.damage(hero,victim,raw,"magic",definition.damageProfile);
  match.emit("gyroCallHit",{source:hero.id,target:victim.id,skill:3,stage,sourceAtUs:when,rank:rank.rank,upgrade,raw,amount});
 }
 effect(match,hero,3,entry,definition.impact);
}

function updateCall(match,hero,entry){
 const definition=spell(match,3),times=definition.timesUs;
 while(entry.index<times.length&&entry.beginUs+times[entry.index]<=now(match)){
  const when=entry.beginUs+times[entry.index];
  const n=++entry.index;
  if(n<=2)effect(match,hero,3,hero,definition.launch);
  else if(n===3||n===5)effect(match,hero,3,entry,definition.fall);
  else callStrike(match,hero,entry,n===4?0:1,when);
  match.emit("gyroCallDown",{source:hero.id,skill:3,sourceAtUs:when,evaluation:n,x:entry.x,y:entry.y});
 }
 if(entry.index<times.length)return true;
 release(match,hero,entry.warning);
 return false;
}

export const gyrocopterKit={
 target(slot){return slot===1?"unit":slot===3?"point":"none";},
 modifyUnitStats(match,hero,unit,stats){
  if(unit.ownerHeroId!==hero.id||unit.ability!==spell(match,1).id)return stats;
  const entry=hero.skillState?.gyrocopter?.missiles.find(value=>value.unit===unit.id);
  const definition=spell(match,1);
  if(!entry||entry.evaluations<definition.moveAt)return stats;
  const speed=definition.baseSpeed+Math.round(definition.acceleration*entry.evaluations*definition.periodUs/1000000);
  return {...stats,speed};
 },
 canCast(match,hero,slot,target){
  if(slot===1)return validEnemy(match,hero,target)&&isOrganicUnit(match,target);
  if(slot===2)return !target&&!illusion(hero)&&!hero.skillState?.gyrocopter?.flakForm;
  return !target&&(slot===0||slot===3);
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const special=spell(match,3).scepter.ability;
  return {...rank,...match.data.abilities[special].levels[rank.rank-1],nativeAbility:special,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==3||!upgraded(match,hero))return;
  const version=match.data.abilities[spell(match,3).scepter.ability];
  return {name:version.name,icon:version.icon,description:version.description};
 },
 unitDefinition(match,hero,base){
  const current=hero.skillState?.gyrocopter;
  if(!current?.flakForm)return base;
  const form=spell(match,2).form;
  return {...base,...form,nativeAbilityIds:current.flak?form.nativeAbilityIds:base.nativeAbilityIds};
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)startSpray(match,hero,rank);
  if(order.arg===1)startMissile(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)startFlak(match,hero);
  if(order.arg===3)startCall(match,hero,order);
 },
 onImpact(match,hero,target,hit){
  if(hit.skill!==0||!alive(target)||target.invulnerable||isMagicImmune(match,target))return;
  const amount=match.damage(hero,target,hit.amount,"magic",{attack:false,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE"});
  match.emit("gyroRocketHit",{source:hero.id,target:target.id,skill:0,rank:hit.rank,raw:hit.amount,amount});
  effect(match,hero,0,target,spell(match,0).projectile);
 },
 onAttackStart:attackStart,
 onAttackRoll(match,hero,target,hit){
  if(!hit.secondary&&hero.skillState?.gyrocopter?.flak&&!illusion(hero))launchFlak(match,hero,target,hit);
 },
 modifySummonDamage(match,hero,source,target,amount,type,options){
  if(target.ability!==spell(match,1).id||amount<=0||type!=="physical"||options.damageType&&options.damageType!=="DAMAGE_TYPE_NORMAL")return amount;
  const key=source.kind==="hero"?"hero":source.kind==="structure"?"structure":"unit";
  const tier=spell(match,1).damageBlock[key];
  return stoneSkinDamage(amount,tier.reduction,tier.minimum);
 },
 onDamage(match,source,target,amount){
  flakDamage(match,source,target,amount);
  if(target.kind!=="summoned"||target.ability!==spell(match,1).id)return;
  const owner=match.units.get(target.ownerHeroId);
  const entry=owner?.skillState?.gyrocopter?.missiles.find(value=>value.unit===target.id&&!value.done);
  if(entry)missileDamaged(target,entry);
 },
 onUnitDeath(match,killer,victim){
  for(const hero of owners(match)){
   const current=hero.skillState?.gyrocopter;
   if(!current)continue;
   if(victim===hero){
    if(current.spray)endSpray(match,hero);
    if(current.flak)endFlak(match,hero);
   }
   for(const entry of current.missiles)if(entry.target===victim.id||entry.unit===victim.id)endMissile(match,hero,entry);
   for(const entry of current.slows)if(entry.target===victim.id)endSlow(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.gyrocopter;
  if(!current)return;
  updateSpray(match,hero,current.spray);
  if(current.missiles.length)current.missiles=current.missiles.filter(entry=>updateMissile(match,hero,entry));
  updateFlak(match,hero,current);
  if(current.downs.length)current.downs=current.downs.filter(entry=>updateCall(match,hero,entry));
  if(current.slows.length)current.slows=current.slows.filter(entry=>{
   const target=match.units.get(entry.target);
   if(!entry.done&&entry.until>match.frame&&alive(target)&&hasUnitAbility(match,target,spell(match,3).slows[entry.stage].buff.id))return true;
   endSlow(match,hero,entry);
   return false;
  });
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until===null||entry.until>match.frame;
  });
  const book=spell(match,3).scepter.book;
  if(hero.nativeAbilities?.includes(book)&&!upgraded(match,hero))setAbility(hero,book,false);
 },
 visuals(match,hero){
  return (hero.skillState?.gyrocopter?.effects??[]).filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));
 },
 aiOrder(match,hero,target){
  if(!validEnemy(match,hero,target))return null;
  if(target.kind==="hero"){
   if(match.canCast(hero,3)&&within(hero,target,match.rank(hero,3).castRange))return {type:"groundCast",arg:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {type:"cast",arg:1,target:target.id};
  }
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).damageRadius))return {type:"cast",arg:0};
  if(match.canCast(hero,2)&&within(hero,target,match.stats(hero).range+target.radius))return {type:"cast",arg:2};
  return null;
 },
};
