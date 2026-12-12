import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun,applyPause,removePause}from "../status.mjs";
import {captureSpellBlock,isMagicImmune,isOrganicUnit,isLocustUnit}from "../spell-protection.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {uniformDraw}from "../evasion.mjs";
import {rollNativeCritical}from "../native-critical.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.chaosKnight??={serial:0,flags:[],riftCues:[],bonusUntil:0,split:null,extras:[],effects:[]};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.chaosKnight.abilities[slot]];}
function within(a,b,range){return (a.x-b.x)**2+(a.y-b.y)**2<=(range*fixed)**2;}
function roll(match,min,max){return min+uniformDraw(match,max-min+1);}
function visibleTarget(match,hero,target){return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target));}
function setFlag(target,key,value){
 target.skillState??={};
 target.skillState.nativeIntegers??={};
 target.skillState.nativeIntegers[key]=value;
}
function mark(match,hero,target,key,ms){
 setFlag(target,key,1);
 state(hero).flags.push({target:target.id,key,until:match.frame+ticks(ms)});
}
function refresh(match){
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 match.vision.cached=null;
}
function proxy(match,hero,id,abilityId,level,target,order){
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[hero.x/fixed,hero.y/fixed],{ability:abilityId});
 unit.idleAggro=false;
 unit.nativeAbilities=[abilityId];
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels={[abilityId]:level};
 unit.skillState.chaosOrder={order,target:target.id,frame:match.frame};
 return unit;
}
function bolt(match,hero,order,rank){
 const definition=ability(match,0),target=match.units.get(order.target);
 const [seconds,min,max]=rank.bands[uniformDraw(match,rank.bands.length)];
 const amount=roll(match,min*100,max*100);
 const dummy=proxy(match,hero,definition.proxyId,definition.stunId,seconds,target,definition.stunOrder);
 const shot=launchSpellProjectile(match,hero,order,rank,{amount,homing:true,stepMs:50,impactSteps:1,disjointable:true,blocked:captureSpellBlock(match,hero,target,0)});
 Object.assign(shot,{stunSeconds:seconds,proxy:dummy.id,deadline:match.frame+ticks(definition.watchMs)});
}
function impact(match,hero,target,hit){
 if(hit.skill!==0||!target)return;
 match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 const dummy=match.units.get(hit.proxy);
 if(hit.blocked||match.frame>=hit.deadline||!dummy||dummy.hp<=0||target.hp<=0||target.invulnerable||isMagicImmune(match,target))return;
 const definition=ability(match,0),seconds=hit.stunSeconds;
 applyStun(match,target,definition.stunDurationsMs[seconds-1],definition.buffId);
 const shared={source:hero.id,target:target.id,proxy:dummy.id,skill:0};
 const audienceTeams=[0,1].filter(team=>match.visibleTo(team,target));
 for(const [text,floatingText]of [[String(seconds),{...definition.stunText,lifetimeMs:seconds*1000}],["+"+Math.floor(hit.amount/100),definition.damageText]]){
  match.emit("chaosBoltText",{...shared,textTarget:target.id,text,floatingText,observers:true,audienceTeams,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 }
 const amount=match.damage(hero,target,hit.amount,"magic",definition.damageProfile);
 match.emit("chaosBoltImpact",{...shared,raw:hit.amount,amount,stunSeconds:seconds});
}
function riftMarker(match,hero,point){
 const definition=ability(match,1);
 const marker=match.spawnSummoned(hero,match.data.summonedUnits[definition.effectUnit],[point.x/fixed,point.y/fixed],{ability:definition.id});
 marker.idleAggro=false;
 return marker;
}
function riftSound(match,unit){
 const key=ability(match,1).soundKey,source=match.data.explicitSounds[key].source;
 match.emit("skillSound",{key,source:unit.id,target:unit.id,skill:1,global:false,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed),pitchMilli:source.pitchMilli,volume:Math.round(source.volumePercent*127/100)});
}
function riftBonus(match,hero,damage){
 const current=state(hero),definition=ability(match,1);
 const bits=definition.bits.filter(entry=>(damage&entry.bonus)!==0);
 hero.nativeAbilities=(hero.nativeAbilities??[]).filter(id=>!definition.bits.some(entry=>entry.id===id));
 hero.nativeAbilities.push(...bits.map(entry=>entry.id));
 const bonuses=hero.skillState.attackBonuses=(hero.skillState.attackBonuses??[]).filter(entry=>entry.source!==hero.id||entry.ability!==definition.id);
 current.bonusUntil=damage?match.frame+ticks(definition.bonusMs):0;
 if(damage)bonuses.push({source:hero.id,ability:definition.id,stackGroup:definition.id,damageHundredths:bits.reduce((sum,entry)=>sum+entry.bonus,0)*100,until:current.bonusUntil});
}
function rift(match,hero,target,rank){
 const definition=ability(match,1),origin={x:hero.x,y:hero.y},dx=target.x-origin.x,dy=target.y-origin.y;
 const fraction=roll(match,...definition.percentBasisPoints),angle=Math.atan2(dy,dx);
 const point={x:origin.x+Math.round(dx*fraction/10000),y:origin.y+Math.round(dy*fraction/10000)};
 effect(match,hero,"special",origin,null,1);
 const arrival=riftMarker(match,hero,point);
 match.forcePosition(hero,point.x,point.y);
 hero.facing=Math.round(-angle*1000);
 riftSound(match,target);
 const moved=target.team!==hero.team&&match.blueprint(target).id!==definition.excludedType;
 const copies=[];
 if(moved){
  riftBonus(match,hero,rank.bonusDamage);
  const x=origin.x+Math.round(dx*fraction/10000-definition.offset*fixed*Math.cos(angle));
  const y=origin.y+Math.round(dy*fraction/10000-definition.offset*fixed*Math.sin(angle));
  mark(match,hero,target,definition.flag,definition.flagMs);
  match.forcePosition(target,x,y);
  target.facing=Math.round(angle*1000);
  match.forceAttack(hero,target);
  for(const unit of match.units.values()){
   if(!unit.illusion||unit.hp<=0||unit.ownerActor!==hero.actor||match.blueprint(unit).id!==match.blueprint(hero).id||!within(origin,unit,definition.copyRadius))continue;
   match.forcePosition(unit,x,y);
   match.forceAttack(unit,target);
   copies.push(unit.id);
  }
  match.killNoReward(null,riftMarker(match,hero,target),"chaos-rift-target");
 }
 match.killNoReward(null,arrival,"chaos-rift-source");
 match.emit("chaosRift",{source:hero.id,target:target.id,skill:1,moved,fractionBasisPoints:fraction,copies,bonusUntil:state(hero).bonusUntil});
}
function critical(match,source,target,hit,rank){
 if(!rank||target.hp<=0||source.team===target.team||target.kind==="structure"||hit.secondary)return;
 const definition=ability(match,2),level=definition.levels[rank-1];
 if(!rollNativeCritical(match,source,{ability:definition.id,chanceBasisPoints:level.chanceBasisPoints}))return;
 const baseAmount=hit.amount;
 hit.critical=level.criticalBasisPoints;
 hit.amount=Math.floor(baseAmount*hit.critical/10000);
 if(level.neverMiss)hit.neverMiss=true;
 match.emit("critical",{source:source.id,target:target.id,skill:2,baseAmount,amount:hit.amount,multiplierBasisPoints:hit.critical});
}
function effect(match,hero,name,point,source=null,skill=3){
 const current=state(hero),art=ability(match,skill)[name],begin=match.frame;
 const duration=source?Math.max(1,Math.ceil(Math.hypot(point.x-source.x,point.y-source.y)*20/(fixed*art.speed))):ticks(art.modelDurationMs);
 const entry={name,skill,serial:++current.serial,begin,until:begin+duration,x:point.x,y:point.y,target:point.hp>0&&name==="targetArt"?point.id:0};
 if(source)Object.assign(entry,{fromX:source.x,fromY:source.y,facing:Math.round(Math.atan2(point.y-source.y,point.x-source.x)*1000)});
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill,model:art.model,sequence:art.sequence,attachment:art.attachment,phase:name,durationMs:duration*50,persistent:true,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});
}
function placeImage(match,hero,index,radius){
 const distance=Math.max(1,hero.radius*2);
 const guest={radius:hero.radius};
 for(let ring=distance;ring<=radius;ring+=distance){
  for(let slot=0;slot<16;slot++){
   const angle=hero.facing/1000+(index*4+slot)*Math.PI/8;
   const x=hero.x+Math.round(Math.cos(angle)*ring*fixed),y=hero.y+Math.round(Math.sin(angle)*ring*fixed);
   if(within({x,y},hero,radius)&&match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
  }
 }
 return [hero.x/fixed,hero.y/fixed];
}
function spawnImage(match,hero,profile,index,extra){
 const definition=ability(match,3),id=extra?profile.ability:definition.id;
 const base=match.blueprint(hero),stats=match.stats(hero),dice=base.attackDice;
 const damage=dice.base+stats[base.primary],speed=100+stats.AGI;
 const copy={...base,hp:Math.ceil(hero.maxHp/100),mana:Math.floor(hero.mana/100),maxMana:Math.ceil(hero.maxMana/100),
  moveSpeed:stats.speed,attackMin:damage+dice.count,attackMax:damage+dice.count*dice.sides,
  attackPointMs:Math.round(base.baseAttackPointMs*100/speed),attackTimeMs:Math.round(base.baseAttackTimeMs*100/speed),
  armorHundredths:base.armorBaseHundredths+stats.AGI*base.armorPerAgilityHundredths,
  hpRegenHundredths:base.hpRegenHundredths+stats.STR*3,manaRegenHundredths:base.manaRegenHundredths+stats.INT*4,
  deathVisual:{animations:[]},experience:0,bountyMin:0,bountyMax:0};
 const point=placeImage(match,hero,index,profile.aoe);
 const unit=match.spawnSummoned(hero,copy,point,{durationMs:profile.durationMs,ability:id,controllable:true,timedLifeBuff:extra?profile.buffId:definition.buffId});
 Object.assign(unit,{illusion:true,level:hero.level,facing:hero.facing,hp:hero.hp,maxHp:hero.maxHp,mana:hero.mana,maxMana:hero.maxMana,order:null});
 unit.skillState.chaosKnightImage={source:hero.id,extra,criticalRank:hero.skills[2],incomingBasisPoints:profile.incomingBasisPoints,outgoingBasisPoints:profile.outgoingBasisPoints};
 if(hero.skills[2])unit.skillState.nativeAbilityLevels={[ability(match,2).id]:hero.skills[2]};
 effect(match,hero,"missile",unit,hero);
 effect(match,hero,"targetArt",unit);
 match.emit("chaosImage",{source:hero.id,target:unit.id,skill:3,extra,ability:id,until:unit.expires});
}
function split(match,hero,rank){
 const current=state(hero),definition=ability(match,3),extra=definition.extra;
 const [min,max,wanted]=extra.random;
 if(roll(match,min,max)===wanted)current.extras.push({at:match.frame+ticks(extra.delayMs),index:rank.images});
 mark(match,hero,hero,definition.disjointKey,definition.disjointMs);
 match.disjoint(hero);
 const token="chaosKnight:"+hero.id+":"+ ++current.serial;
 current.split={token,rank:rank.rank,until:match.frame+ticks(rank.splitMs),hidden:hero.hidden??false,invulnerable:hero.invulnerable??false,pathingDisabled:hero.pathingDisabled??false};
 hero.hidden=true;
 hero.invulnerable=true;
 hero.pathingDisabled=true;
 applyPause(match,hero,{token,source:hero.id,ability:definition.id});
 refresh(match);
 effect(match,hero,"caster",hero);
}
function finishSplit(match,hero){
 const current=state(hero),active=current.split;
 if(!active)return;
 current.split=null;
 hero.hidden=active.hidden;
 hero.invulnerable=active.invulnerable;
 hero.pathingDisabled=active.pathingDisabled;
 removePause(match,hero,active.token);
 refresh(match);
 if(hero.hp<=0)return;
 const rank=ability(match,3).levels[active.rank-1];
 for(let index=0;index<rank.images;index++)spawnImage(match,hero,rank,index,false);
}
function extraImage(match,hero,entry){
 const extra=ability(match,3).extra;
 proxy(match,hero,extra.proxyId,extra.ability,1,hero,extra.orderId);
 if(hero.hp>0)spawnImage(match,hero,extra,entry.index,true);
}
function weaponVisual(match,hero,unit){
 const art=ability(match,2).weapon,begin=unit.bornAt??match.started,birth=ticks(art.nativeSequences.birth.durationMs);
 const live=match.frame>=begin+birth,sequence=live?"stand":"birth";
 return {kind:"attachment",key:"chaosKnight:"+hero.id+":weapon:"+unit.id+":"+sequence,source:hero.id,target:unit.id,skill:2,model:art.model,attachment:art.attachment,sequence,loop:live,begin:live?begin+birth:begin,deathOnRemove:live};
}
function visuals(match,hero){
 const result=[];
 if(hero.hp>0&&!hero.hidden)result.push(weaponVisual(match,hero,hero));
 for(const unit of match.units.values())if(unit.hp>0&&!unit.hidden&&unit.skillState?.chaosKnightImage?.source===hero.id)result.push(weaponVisual(match,hero,unit));
 for(const entry of hero.skillState?.chaosKnight?.effects??[]){
  if(match.frame>=entry.until)continue;
  const art=ability(match,entry.skill)[entry.name],projectile=entry.fromX!==undefined;
  const elapsed=match.frame-entry.begin,duration=entry.until-entry.begin;
  const x=projectile?entry.fromX+Math.round((entry.x-entry.fromX)*elapsed/duration):entry.x;
  const y=projectile?entry.fromY+Math.round((entry.y-entry.fromY)*elapsed/duration):entry.y;
  result.push({kind:entry.target?"attachment":projectile?"projectile":"ground",key:"chaosKnight:"+hero.id+":"+entry.serial,source:hero.id,target:entry.target,skill:entry.skill,model:art.model,attachment:art.attachment,sequence:art.sequence,phase:entry.name,loop:false,begin:entry.begin,until:entry.until,x,y,height:projectile?match.blueprint(hero).weaponVisual.launchZ:0,facingMilliRadians:entry.facing??0});
 }
 return result;
}
function tick(match,hero){
 const current=hero.skillState?.chaosKnight;
 if(!current)return;
 for(const record of current.flags)if(record.until<=match.frame){
  const target=match.units.get(record.target);
  if(target)setFlag(target,record.key,2);
 }
 current.flags=current.flags.filter(record=>record.until>match.frame);
 for(const at of current.riftCues)if(at<=match.frame){
  const marker=riftMarker(match,hero,hero);
  riftSound(match,hero);
  match.killNoReward(null,marker,"chaos-rift-start");
 }
 current.riftCues=current.riftCues.filter(at=>at>match.frame);
 if(current.bonusUntil&&current.bonusUntil<=match.frame)riftBonus(match,hero,0);
 if(current.split&&current.split.until<=match.frame)finishSplit(match,hero);
 for(const entry of current.extras)if(entry.at<=match.frame)extraImage(match,hero,entry);
 current.extras=current.extras.filter(entry=>entry.at>match.frame);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}
export const chaosKnightKit={
 target(slot){return ["unit","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){return slot===3||slot<2&&visibleTarget(match,hero,target);},
 onCastStart(match,hero,order){
  if(order.arg===1)state(hero).riftCues.push(match.frame+ticks(ability(match,1).castEffectMs));
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)bolt(match,hero,order,rank);
  if(order.arg===1)rift(match,hero,match.units.get(order.target),rank);
  if(order.arg===3)split(match,hero,rank);
 },
 onImpact:impact,
 onTick:tick,
 onAttackRoll(match,hero,target,hit){critical(match,hero,target,hit,hero.skills[2]);},
 onOwnedAttackRoll(match,hero,source,target,hit){
  const image=source.skillState?.chaosKnightImage;
  if(!source.illusion||image?.source!==hero.id)return;
  hit.amount=Math.floor(hit.amount*image.outgoingBasisPoints/10000);
  critical(match,source,target,hit,image.criticalRank);
 },
 modifySummonDamage(match,hero,source,target,amount,type){
  const image=target.skillState?.chaosKnightImage;
  if(!target.illusion||image?.source!==hero.id)return amount;
  const raw=type==="magic"?Math.floor(amount*75/100):amount;
  return Math.floor(raw*image.incomingBasisPoints/10000);
 },
 onUnitDeath(match,killer,victim){
  const current=victim.skillState?.chaosKnight;
  if(current?.bonusUntil)riftBonus(match,victim,0);
  if(current?.split)finishSplit(match,victim);
  const image=victim.skillState?.chaosKnightImage;
  if(!image)return;
  const owner=match.units.get(image.source);
  if(owner)effect(match,owner,"death",victim);
 },
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  if(target.kind==="hero"&&match.canCast(hero,3)&&within(hero,target,ability(match,1).levels.at(-1).castRange))return {actor:hero.actor,type:"cast",arg:3,target:0};
  for(const slot of [0,1])if(match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor:hero.actor,type:"cast",arg:slot,target:target.id};
  return null;
 },
 visuals
};
