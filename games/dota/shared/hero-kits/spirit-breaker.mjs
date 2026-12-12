import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {applyStun,isHexed,isPaused,isRooted} from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,spellBlockIndicator} from "../spell-protection.mjs";
import {clearAbilityCooldown,setAbilityCooldown} from "../cooldowns.mjs";

const frameUs=50000;
const directionScale=65536;
const now=match=>match.frame*frameUs;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.spiritBreaker.abilities[slot]];
const sortedUnits=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const ancient=(match,unit)=>unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient");
const hasScepter=(match,hero)=>hero.inventory.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id));

function state(hero){
 hero.skillState??={};
 return hero.skillState.spiritBreaker??={sequence:0,charge:null,strike:null,haste:null,allies:[],knockbacks:[],effects:[],speedUntilUs:0,gateUntilUs:0};
}

function vector(source,target){
 const dx=target.x-source.x,dy=target.y-source.y;
 if(dx===0&&dy===0)return {x:directionScale,y:0};
 const length=Math.hypot(dx,dy);
 return {x:Math.round(dx*directionScale/length),y:Math.round(dy*directionScale/length)};
}

function shift(point,dir,distance){
 return {x:point.x+Math.round(distance*dir.x/directionScale),y:point.y+Math.round(distance*dir.y/directionScale)};
}

function clip(definition,point){
 const [left,bottom,right,top]=definition.boundsFixed;
 point.x=Math.max(left,Math.min(right,point.x));
 point.y=Math.max(bottom,Math.min(top,point.y));
 return point;
}

function relocate(match,unit,point){
 unit.x=point.x;unit.y=point.y;
 match.unitBodies.invalidate();
 match.vision.updated=-1;match.vision.cached=null;
}

function addBuff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function removeBuff(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function updateBonus(unit,hero,group,id,basisPoints,until){
 unit.skillState??={};
 unit.skillState.speedBonuses=(unit.skillState.speedBonuses??[]).filter(entry=>entry.source!==hero.id||entry.ability!==group);
 if(!basisPoints)return;
 unit.skillState.speedBonuses.push({source:hero.id,ability:group,stackGroup:group,buff:id,moveBasisPoints:basisPoints,attackBasisPoints:0,until});
}

function hastePhase(hero,phase,rank){
 const current=state(hero);
 current.haste??={boostUntil:0,recoverAt:0};
 current.haste.phase=phase;
 current.haste.rank=rank;
}

function endAura(match,hero,entry){
 const unit=match.units.get(entry.id);
 if(!unit)return;
 removeBuff(unit,entry.buff);
 updateBonus(unit,hero,ability(match,1).id,entry.buff,0,0);
}

function applyAura(match,hero){
 const current=state(hero),clock=current.haste,definition=ability(match,1);
 if(!clock)return;
 if(clock.boostUntil&&match.frame>=clock.boostUntil){
  clock.boostUntil=0;
  hastePhase(hero,"weakened",hero.skills[1]);
 }
 if(clock.recoverAt&&match.frame>=clock.recoverAt){
  clock.recoverAt=0;
  hastePhase(hero,"normal",hero.skills[1]);
 }
 const level=definition.phases[clock.phase].levels[clock.rank-1];
 const members=new Map(current.allies.map(entry=>[entry.id,entry]));
 const active=new Set();
 if(hero.hp>0&&hero.skills[1]&&!isHexed(match,hero)){
  for(const unit of match.units.values()){
   if(unit.hp<=0||unit.team!==hero.team||unit.kind==="structure"||!within(hero,unit,level.radius)||isLocustUnit(match,unit))continue;
   active.add(unit.id);
   const previous=members.get(unit.id);
   if(previous&&previous.buff!==level.buff.id)endAura(match,hero,previous);
   const until=match.frame+ticks(level.lingerMs);
   addBuff(unit,level.buff.id);
   updateBonus(unit,hero,definition.id,level.buff.id,level.basisPoints,until);
   members.set(unit.id,{id:unit.id,buff:level.buff.id,until});
  }
 }
 current.allies=[];
 for(const entry of members.values()){
  if(!active.has(entry.id)&&(entry.until<=match.frame||!(match.units.get(entry.id)?.hp>0)))endAura(match,hero,entry);
  else current.allies.push(entry);
 }
}

function activateHaste(match,hero,rank){
 const definition=ability(match,1);
 hastePhase(hero,"boosted",rank.rank);
 const clock=state(hero).haste;
 clock.boostUntil=match.frame+ticks(definition.boostMs);
 clock.recoverAt=clock.boostUntil+ticks(definition.weakenMs);
 applyAura(match,hero);
 match.emit("spiritBreakerHaste",{source:hero.id,skill:1,rank:rank.rank,boostUntil:clock.boostUntil,recoverAt:clock.recoverAt});
}

function scriptedVictim(match,hero,target){
 const charge=ability(match,0);
 return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!hasUnitAbility(match,target,charge.excludedMarker)&&(!ancient(match,target)||charge.ancientExceptions.includes(match.blueprint(target).id));
}

function castTarget(match,hero,slot,target){
 return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&isOrganicUnit(match,target)&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target)&&(slot===0||!target.invulnerable&&!ancient(match,target)));
}

function shareVision(match,hero,point,definition,radius,until,tag,fly){
 let lease=match.reveals.find(value=>value.source===hero.id&&value.spiritBreaker===tag);
 if(lease){
  if(lease.x!==point.x||lease.y!==point.y||lease.radius!==radius)match.vision.updated=-1;
  lease.x=point.x;lease.y=point.y;lease.until=until;lease.radius=radius;
 }else{
  lease=match.reveal(hero,point,radius,(until-match.frame)*50,{fly,ability:definition.id});
  if(lease)lease.spiritBreaker=tag;
 }
 if(lease)lease.spiritBreakerTarget=point.id;
}

function followStrikeTarget(match,hero){
 const lease=match.reveals.find(value=>value.source===hero.id&&value.spiritBreaker==="strike");
 if(!lease)return;
 const target=match.units.get(lease.spiritBreakerTarget);
 if(!target||target.hp<=0){removeVision(match,hero,"strike");return;}
 shareVision(match,hero,target,ability(match,3),match.sight(target),lease.until,"strike",lease.fly);
}

function removeVision(match,hero,tag){
 match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.spiritBreaker!==tag);
 match.vision.updated=-1;match.vision.cached=null;
}

function transient(match,hero,slot,kind,point,target=0){
 const current=state(hero),art=ability(match,slot)[kind];
 current.effects.push({slot,kind,target,serial:++current.sequence,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function bolt(match,hero,target,definition,level,slot){
 const proxy=match.spawnSummoned(target,ability(match,0).proxy,[target.x/fixed,target.y/fixed],{ability:definition.id,controllable:false});
 proxy.idleAggro=false;
 proxy.skillState??={};proxy.skillState.nativeAbilityLevels??={};
 proxy.skillState.nativeAbilityLevels[definition.stun.ability]=level.rank;
 const duration=target.kind==="hero"||target.illusion||target.isIllusion?level.stunMs:level.unitStunMs;
 const admitted=Number(definition.stun.nativeFields.reqLevel)>1||!isMagicImmune(match,target);
 const accepted=target.hp>0&&!target.invulnerable&&admitted&&isOrganicUnit(match,target)&&!isLocustUnit(match,target);
 const applied=accepted&&applyStun(match,target,duration,definition.stun.buff.id);
 match.emit("spiritBreakerBolt",{source:hero.id,target:target.id,skill:slot,ability:definition.stun.ability,proxy:proxy.id,ownerActor:proxy.ownerActor,duration,applied});
 return applied;
}

function endSpeed(match,hero){
 const definition=ability(match,2);
 state(hero).speedUntilUs=0;
 removeBuff(hero,definition.speedBuff.id);
 updateBonus(hero,hero,definition.id,definition.speedBuff.id,0,0);
}

function greaterBash(match,hero,target,origin,atUs,roll=null){
 const definition=ability(match,2),level=definition.levels[hero.skills[2]-1];
 if(!level||hasUnitAbility(match,hero,definition.blockedBuff)||target.hp<=0)return false;
 const current=state(hero),dir=vector(hero,target);
 if(origin==="attack"){
  hero.skillState.nativeIntegers??={};
  hero.skillState.nativeIntegers[definition.gateKey]=1;
  current.gateUntilUs=atUs+definition.gateUs;
 }
 if(!bolt(match,hero,target,definition,level,2))return false;
 const speed=match.stats(hero).speed,rawHundredths=Math.round(speed*level.damageBasisPoints/100);
 const record={target:target.id,serial:++current.sequence,dir,remaining:level.evaluations,evaluation:0,stepScaled:definition.stepFixed*10000,nextUs:atUs+definition.periodUs,origin};
 current.knockbacks.push(record);
 transient(match,hero,2,"weapon",hero,hero.id);
 const amount=match.damage(hero,target,rawHundredths,"magic",definition.damageProfile);
 if(hero.hp>0){
  current.speedUntilUs=atUs+definition.speedMs*1000;
  addBuff(hero,definition.speedBuff.id);
  updateBonus(hero,hero,definition.id,definition.speedBuff.id,definition.speedBasisPoints,Math.ceil(current.speedUntilUs/frameUs));
 }
 match.emit("spiritBreakerBash",{source:hero.id,target:target.id,skill:2,rank:level.rank,origin,roll,speed,rawHundredths,amount,atUs});
 return true;
}

function pushStep(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,2);
 entry.nextUs+=definition.periodUs;
 if(!target||target.hp<=0||++entry.evaluation>entry.remaining){entry.complete=true;return;}
 const step=Math.round(entry.stepScaled/10000);
 if(entry.evaluation>definition.decayAfter)entry.stepScaled=Math.round(entry.stepScaled*definition.decayBasisPoints/10000);
 transient(match,hero,2,"flak",target);
 match.killTreesInSquare(target.x,target.y,definition.treeRadius);
 const point=clip(definition,shift(target,entry.dir,step));
 if(!definition.excludedRegions.some(([left,bottom,right,top])=>point.x>=left&&point.x<=right&&point.y>=bottom&&point.y<=top))relocate(match,target,point);
 if(entry.evaluation===1&&entry.origin==="attack"&&hero.hp>0&&!hero.windup&&!hero.order&&!hero.skillState.channel)hero.order={type:"attack",target:target.id};
}

function followChargeTarget(match,hero,entry,target){
 const definition=ability(match,0),sight=definition.sight.sight;
 shareVision(match,hero,target,definition,match.isNight()?sight.night:sight.day,Math.ceil(entry.expiryUs/frameUs)+1,"charge",true);
}

function beginCharge(match,hero,target,rank){
 if(!target||captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),definition=ability(match,0);
 const entry={serial:++current.sequence,target:target.id,rank:rank.rank,nextUs:now(match)+definition.periodUs,expiryUs:now(match)+definition.maxDurationUs,visited:[],begin:match.frame,markBegin:match.frame};
 current.charge=entry;
 hero.pathingDisabled=true;hero.idleAggro=false;
 match.unitBodies.invalidate();
 match.beginChannel(hero,{ability:definition.id,slot:0,durationMs:definition.maxDurationUs/1000+50,animation:"walk",target:target.id});
 hero.action="walk";hero.actionAt=match.frame;
 followChargeTarget(match,hero,entry,target);
 match.emit("spiritBreakerCharge",{source:hero.id,target:target.id,skill:0,rank:rank.rank,speed:rank.chargeSpeed});
}

function endCharge(match,hero,reason){
 const current=state(hero),entry=current.charge;
 if(!entry)return;
 current.charge=null;
 const definition=ability(match,0),target=match.units.get(entry.target);
 removeVision(match,hero,"charge");
 if(hero.skillState.channel?.ability===definition.id)match.endChannel(hero,reason==="impact"?"completed":reason);
 hero.pathingDisabled=false;
 match.unitBodies.invalidate();
 if(hero.hp>0){
  setAbilityCooldown(hero,0,match.frame,match.frame+ticks(definition.recoveryMs));
  if(reason==="impact"&&target?.hp>0){
   bolt(match,hero,target,definition,definition.levels[entry.rank-1],0);
   match.transport(hero,hero.x,hero.y);
   hero.order={type:"attack",target:target.id};
  }else if(reason==="no-target")match.transport(hero,hero.x,hero.y);
  else if(["move","attackMove","patrol"].includes(hero.order?.type))match.go(hero,hero.order.x,hero.order.y);
  if(reason!=="order")hero.idleAggro=true;
 }else clearAbilityCooldown(hero,0,match.frame);
 match.killTreesInSquare(hero.x,hero.y,definition.treeRadii[reason==="no-target"?1:reason==="impact"?2:0]);
 match.emit("spiritBreakerChargeEnd",{source:hero.id,target:entry.target,skill:0,reason,visited:entry.visited.length});
}

function retarget(match,hero,old){
 const current=state(hero),entry=current.charge,definition=ability(match,0);
 const candidate=sortedUnits(match).filter(unit=>scriptedVictim(match,hero,unit)&&within(old,unit,definition.retargetRadius)&&match.visibleTo(hero.team,unit)).sort((a,b)=>squared(old,a)-squared(old,b)||a.id-b.id)[0];
 if(!candidate){endCharge(match,hero,"no-target");return;}
 entry.target=candidate.id;entry.markBegin=match.frame;
 entry.expiryUs=now(match)+definition.maxDurationUs;
 if(hero.skillState.channel?.ability===definition.id){
  hero.skillState.channel.target=entry.target;
  hero.skillState.channel.until=Math.ceil(entry.expiryUs/frameUs)+1;
 }
 followChargeTarget(match,hero,entry,candidate);
 match.emit("spiritBreakerRetarget",{source:hero.id,from:old.id,target:candidate.id,skill:0});
}

function chargeStep(match,hero,entry,atUs){
 const definition=ability(match,0),target=match.units.get(entry.target);
 entry.nextUs+=definition.periodUs;
 if(hero.hp<=0||atUs>entry.expiryUs||hero.stunUntil>match.frame||isPaused(match,hero)||isRooted(match,hero)||isHexed(match,hero)||match.isSleeping(hero)||definition.cancelBuffs.some(id=>hasUnitAbility(match,hero,id))){
  endCharge(match,hero,hero.hp<=0?"death":atUs>entry.expiryUs?"timeout":"disabled");return;
 }
 if(!target){endCharge(match,hero,"no-target");return;}
 if(target.hp<=0){retarget(match,hero,target);return;}
 if(squared(hero,target)<(definition.arrivalExclusive*fixed)**2){endCharge(match,hero,"impact");return;}
 const dir=vector(hero,target),level=definition.levels[entry.rank-1];
 hero.facing=Math.round(Math.atan2(dir.y,dir.x)*1000);
 relocate(match,hero,shift(hero,dir,Math.round(level.chargeSpeed*fixed*definition.periodUs/1000000)));
 followChargeTarget(match,hero,entry,target);
 for(const unit of sortedUnits(match)){
  if(!within(hero,unit,definition.contactRadius)||entry.visited.includes(unit.id)||!scriptedVictim(match,hero,unit))continue;
  entry.visited.push(unit.id);
  greaterBash(match,hero,unit,"charge",atUs);
  if(!state(hero).charge)return;
 }
}

function endStrike(match,hero,reason){
 const current=state(hero),entry=current.strike;
 if(!entry)return;
 current.strike=null;
 removeVision(match,hero,"strike");
 match.emit("spiritBreakerStrikeEnd",{source:hero.id,target:entry.target,skill:3,reason});
}

function beginStrike(match,hero,target,rank){
 if(!target||captureSpellBlock(match,hero,target,3))return;
 const current=state(hero),definition=ability(match,3);
 current.strike={target:target.id,rank:rank.rank,evaluation:0,x:target.x,y:target.y,nextUs:now(match)+definition.periodUs,opacity:255};
 shareVision(match,hero,target,definition,match.sight(target),match.frame+ticks(definition.periodUs*definition.endEvaluation/1000)+1,"strike",match.blueprint(target).movementType==="fly");
 transient(match,hero,3,"effect",target,target.id);
}

function strikeStep(match,hero,entry,atUs){
 const target=match.units.get(entry.target),definition=ability(match,3);
 entry.nextUs+=definition.periodUs;entry.evaluation++;
 if(!target||target.hp<=0||hero.hp<=0){endStrike(match,hero,"death");return;}
 if(entry.evaluation>=definition.endEvaluation){endStrike(match,hero,"completed");return;}
 if(!within(entry,target,definition.abortDistance)){endStrike(match,hero,"distance");return;}
 entry.x=target.x;entry.y=target.y;
 entry.opacity=Math.floor(255*Math.abs(definition.impactEvaluation-entry.evaluation)/definition.impactEvaluation);
 if(entry.evaluation!==definition.impactEvaluation)return;
 const point=shift(target,vector(hero,target),definition.offset*fixed);
 match.transport(hero,point.x,point.y);
 hero.action="attack";hero.actionAt=match.frame;
 hero.order={type:"attack",target:target.id};
 const victims=hasScepter(match,hero)?sortedUnits(match).filter(unit=>within(hero,unit,definition.scepter.area)&&scriptedVictim(match,hero,unit)):[target];
 for(const unit of victims)greaterBash(match,hero,unit,"strike",atUs);
 const rawHundredths=definition.levels[entry.rank-1].damageHundredths;
 const amount=match.damage(hero,target,rawHundredths,"magic",definition.damageProfile);
 match.emit("spiritBreakerNetherStrike",{source:hero.id,target:target.id,skill:3,rank:entry.rank,x:hero.x,y:hero.y,rawHundredths,amount,atUs});
}

function stepTimers(match,hero){
 const current=state(hero),time=now(match),bash=ability(match,2);
 if(current.gateUntilUs&&time>=current.gateUntilUs){hero.skillState.nativeIntegers[bash.gateKey]=2;current.gateUntilUs=0;}
 if(current.speedUntilUs&&time>=current.speedUntilUs)endSpeed(match,hero);
 if(current.charge?.orderChanged){
  if(hero.order?.type==="cast"&&[1,3].includes(hero.order.arg)||hero.order?.type==="useItem")current.charge.orderChanged=false;
  else endCharge(match,hero,"order");
 }
 if(current.charge&&!hero.skillState.channel&&!hero.windup&&!hero.order){
  const remaining=Math.max(1,Math.ceil((current.charge.expiryUs-time)/1000)+50);
  match.beginChannel(hero,{ability:ability(match,0).id,slot:0,durationMs:remaining,animation:"walk",target:current.charge.target});
  hero.action="walk";hero.actionAt=match.frame;
 }
 while(true){
  let entry=current.charge;
  if(current.strike&&(!entry||current.strike.nextUs<entry.nextUs))entry=current.strike;
  for(const push of current.knockbacks)if(!push.complete&&(!entry||push.nextUs<entry.nextUs))entry=push;
  if(!entry||entry.nextUs>time)break;
  if(entry===current.charge)chargeStep(match,hero,entry,entry.nextUs);
  else if(entry===current.strike)strikeStep(match,hero,entry,entry.nextUs);
  else pushStep(match,hero,entry);
 }
 current.knockbacks=current.knockbacks.filter(entry=>!entry.complete);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.spiritBreaker;
 if(!current)return [];
 const rows=[];
 function add(slot,art,key,begin,until,target,position,loop,teamOnly=false){
  if(!art?.model||until<=match.frame)return;
  const stand=loop&&art.nativeSequences.stand;
  rows.push({kind:target?"attachment":"ground",key:"spiritBreaker:"+hero.id+":"+key,source:hero.id,target:target?.id??0,skill:slot,model:art.model,attachment:art.attachment,sequence:stand?"stand":art.sequence,loop:!!stand,begin,until,x:position.x,y:position.y,height:0,...(teamOnly?{audienceTeams:[hero.team],observers:true}:{})});
 }
 const charge=current.charge;
 if(charge){
  const target=match.units.get(charge.target),definition=ability(match,0),until=Math.ceil(charge.expiryUs/frameUs)+1;
  add(0,definition.trail,"trail:"+charge.serial,charge.begin,until,hero,hero,true);
  if(target)for(let index=0;index<2;index++)add(0,definition.marker,"marker:"+charge.serial+":"+target.id+":"+index,charge.markBegin,until,target,target,true,true);
 }
 if(hero.hp>0&&current.haste)add(1,ability(match,1).aura,"haste",current.haste.begin,match.frame+2,hero,hero,true);
 for(const entry of current.effects)add(entry.slot,ability(match,entry.slot)[entry.kind],entry.serial,entry.begin,entry.until,match.units.get(entry.target),entry,false);
 return rows;
}

export const spiritBreakerKit={
 target(slot){return ["unit","none","passive","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===1)return true;
  if(slot!==0&&slot!==3)return false;
  if(slot===0&&hero.skillState?.spiritBreaker?.charge||slot===3&&hero.skillState?.spiritBreaker?.strike)return false;
  return castTarget(match,hero,slot,target);
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!hasScepter(match,hero))return rank;
  const scepter=ability(match,3).scepter;
  return {...rank,...scepter.levels[rank.rank-1],nativeAbility:scepter.ability,nativeRank:rank.rank,scepter:true};
 },
 onLearn(match,hero,slot){
  if(slot!==1||hero.illusion||hero.isIllusion)return;
  hastePhase(hero,"normal",hero.skills[slot]);state(hero).haste.begin=match.frame;
  applyAura(match,hero);
 },
 onCastStart(match,hero,order){
  if(order.arg!==3)return true;
  const target=match.units.get(order.target),definition=ability(match,3);
  if(target&&!spellBlockIndicator(match,target))shareVision(match,hero,target,definition,match.sight(target),match.frame+ticks(definition.shareMs),"strike",match.blueprint(target).movementType==="fly");
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)beginCharge(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)activateHaste(match,hero,rank);
  if(order.arg===3)beginStrike(match,hero,match.units.get(order.target),rank);
 },
 onSpellEndCast(match,unit,event){
  const charge=unit.skillState?.spiritBreaker?.charge;
  if(!charge||event.ability!==ability(match,0).id)return;
  if(event.reason==="order"){charge.orderChanged=true;return;}
  endCharge(match,unit,event.reason);
 },
 onAttackStart(match,source,target){
  if(source.key!=="spiritBreaker"||!source.skills[2]||source.illusion||source.isIllusion||target.team===source.team||target.kind==="structure")return;
  const definition=ability(match,2);
  if(match.blueprint(target).id===definition.excludedType)return;
  const roll=match.random(1,100);
  if(roll<=definition.chancePercent&&!(state(source).gateUntilUs>now(match)))greaterBash(match,source,target,"attack",now(match),roll);
 },
 onUnitDeath(match,killer,target){
  for(const hero of match.players){
   const current=hero?.skillState?.spiritBreaker;if(!current)continue;
   if(hero===target){
    endCharge(match,hero,"death");endStrike(match,hero,"death");endSpeed(match,hero);
    clearAbilityCooldown(hero,0,match.frame);
   }else if(current.charge?.target===target.id)retarget(match,hero,target);
   if(current.strike?.target===target.id)endStrike(match,hero,"death");
   for(const push of current.knockbacks)if(push.target===target.id)push.complete=true;
  }
 },
 onTick(match,hero){applyAura(match,hero);followStrikeTarget(match,hero);stepTimers(match,hero);},
 abilityPresentation(match,hero,slot){
  if(slot!==0||!hero.skillState?.spiritBreaker?.charge&&hero.cooldowns[slot]<=match.frame)return null;
  const placeholder=ability(match,0).placeholder;
  return {icon:placeholder.icon,description:placeholder.description};
 },
 presentation(match,hero){
  const current=hero.skillState?.spiritBreaker,definition=ability(match,0);
  return {opacityByte:current?.strike?.opacity??(current?.charge?definition.opacityByte:255),timeScaleMilli:current?.charge?definition.timeScaleMilli:1000};
 },
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||!match.visibleTo(hero.team,target)||hero.skillState?.spiritBreaker?.charge||hero.skillState?.spiritBreaker?.strike)return null;
  for(const slot of [3,0,1]){
   if(slot===0&&within(hero,target,350))continue;
   if(!hero.skills[slot]||!match.canCast(hero,slot,slot===1?undefined:target))continue;
   if(!within(hero,target,slot===1?900:match.rank(hero,slot).castRange))continue;
   return {type:"cast",actor:hero.actor,arg:slot,target:slot===1?0:target.id};
  }
  return null;
 },
 visuals,
};
