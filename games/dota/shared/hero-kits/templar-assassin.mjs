import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";
import {canIssueAbilityOrder}from "../ability-orders.mjs";
import {isHexed,isPaused}from "../status.mjs";

const key="templarAssassin";

function state(hero){
 hero.skillState??={};
 return hero.skillState.templarAssassin??={serial:0,refraction:null,heals:[],meld:null,guardUntil:0,watches:[],armorTimers:[],traps:[],slows:[],effects:[]};
}

function ability(match,slot){
 return match.data.abilities[match.data.heroes[key].abilities[slot]];
}

function squared(a,b){
 const x=a.x-b.x,y=a.y-b.y;
 return x*x+y*y;
}

function buff(unit,id,enabled){
 unit.skillState??={};
 const list=unit.skillState.buffs??=[];
 if(enabled){
  if(!list.includes(id))list.push(id);
 }else unit.skillState.buffs=list.filter(value=>value!==id);
}

function nativeAbility(unit,id,rank){
 unit.skillState??={};
 const levels=unit.skillState.nativeAbilityLevels??={};
 if(rank)levels[id]=rank;
 else delete levels[id];
 buff(unit,id,Boolean(rank));
}

function effect(match,hero,target,slot,art,ground=false){
 const current=state(hero);
 const sequence=art.nativeSequences.death?"death":art.sequence;
 const duration=art.nativeSequences[sequence].durationMs;
 current.effects.push({slot,serial:++current.serial,target:ground?0:target.id,x:target.x,y:target.y,model:art.model,attachment:art.attachment,sequence,begin:match.frame,until:match.frame+ticks(duration)});
}

function sound(match,hero,skill,name){
 match.emit("skillSound",{source:hero.id,skill,key:key+name,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
}

function counter(hero,id,value){
 hero.skillState.nativeIntegers??={};
 hero.skillState.nativeIntegers[id]=value;
}

function endRefraction(match,hero){
 const current=state(hero),definition=ability(match,0);
 if(!current.refraction)return;
 for(const id of [definition.shieldAbility,definition.attackAbility,definition.attackMarker])nativeAbility(hero,id,0);
 buff(hero,definition.attackBuff.id,false);
 buff(hero,definition.shieldBuff.id,false);
 counter(hero,definition.attackKey,0);
 counter(hero,definition.shieldKey,0);
 current.refraction=null;
}

function refract(match,hero,rank){
 const current=state(hero),definition=ability(match,0);
 endRefraction(match,hero);
 current.refraction={begin:match.frame,until:match.frame+ticks(rank.durationMs),rank:rank.rank,attacks:rank.charges,prevention:rank.charges,lastWindup:0};
 nativeAbility(hero,definition.shieldAbility,1);
 nativeAbility(hero,definition.attackAbility,rank.rank);
 nativeAbility(hero,definition.attackMarker,1);
 buff(hero,definition.attackBuff.id,true);
 buff(hero,definition.shieldBuff.id,true);
 counter(hero,definition.attackKey,rank.charges);
 counter(hero,definition.shieldKey,rank.charges);
 sound(match,hero,0,"Refraction");
}

function protect(match,hero,amount){
 const current=state(hero),shield=current.refraction;
 if(!shield||shield.until<=match.frame)return;
 const definition=ability(match,0);
 if(shield.prevention===0){
  nativeAbility(hero,definition.shieldAbility,0);
  buff(hero,definition.shieldBuff.id,false);
  return;
 }
 if(amount<=definition.shieldThresholdHundredths)return;
 effect(match,hero,hero,0,definition.impact);
 const before=hero.hp,missing=hero.maxHp-before;
 let deferred=0;
 if(before>definition.lifeThresholdHundredths){
  if(amount<=missing)hero.hp+=amount;
  else if(amount>=before){
   hero.hp=hero.maxHp;
   deferred=amount-missing;
  }else deferred=amount;
 }
 if(deferred)current.heals.push({at:match.frame+1,amount:deferred});
 counter(hero,definition.shieldKey,--shield.prevention);
 match.emit("refraction",{source:hero.id,skill:0,amount,before,paddedLife:hero.hp,deferred,remaining:shield.prevention});
}

function offensiveCharge(match,hero,target){
 const shield=state(hero).refraction;
 if(!shield||shield.until<=match.frame||hero.team===target.team)return;
 const definition=ability(match,0);
 if(shield.attacks>0){
  counter(hero,definition.attackKey,--shield.attacks);
  shield.lastWindup=hero.windup?.at??0;
 }else{
  nativeAbility(hero,definition.attackAbility,0);
  nativeAbility(hero,definition.attackMarker,0);
  buff(hero,definition.attackBuff.id,false);
 }
}

function clearMeld(match,hero){
 const current=state(hero);
 if(!current.meld)return;
 const definition=ability(match,1);
 current.meld=null;
 buff(hero,definition.buff.id,false);
 hero.skillState.invisibility=hero.skillState.invisibility.filter(value=>value.ability!==definition.id);
}

function conceal(match,hero,rank){
 const current=state(hero),definition=ability(match,1);
 clearMeld(match,hero);
 const until=match.frame+ticks(rank.durationMs);
 current.meld={x:hero.x,y:hero.y,until,next:match.frame+ticks(definition.periodMs)};
 hero.order={type:"hold"};
 hero.idleAggro=false;
 buff(hero,definition.buff.id,true);
 hero.skillState.invisibility??=[];
 hero.skillState.invisibility.push({source:hero.id,ability:definition.id,buff:definition.buff.id,until,enabled:true});
 effect(match,hero,hero,1,definition.effect);
 sound(match,hero,1,"Meld");
}

function removeArmor(target,definition){
 if(!target?.skillState?.armorBonuses)return;
 target.skillState.armorBonuses=target.skillState.armorBonuses.filter(entry=>entry.ability!==definition.armorAbility);
 nativeAbility(target,definition.armorAbility,0);
}

function meldStrike(match,hero,target){
 const definition=ability(match,1),rank=definition.levels[hero.skills[1]-1];
 if(!rank)return;
 const until=match.frame+ticks(definition.armorMs);
 removeArmor(target,definition);
 nativeAbility(target,definition.armorAbility,rank.rank);
 target.skillState.armorBonuses??=[];
 target.skillState.armorBonuses.push({source:hero.id,ability:definition.armorAbility,armorHundredths:rank.armorHundredths,until});
 state(hero).armorTimers.push({target:target.id,until});
 const amount=match.damage(hero,target,rank.damageHundredths,"physical",definition.damageProfile);
 match.emit("meldStrike",{source:hero.id,target:target.id,skill:1,amount,rank:rank.rank,textTarget:target.id,text:String(rank.damageHundredths/100),floatingText:definition.floatingText});
 clearMeld(match,hero);
}

function eligible(match,hero,target,filter){
 if(target.hp<=0||target.kind==="structure"||target.team===hero.team||target.hidden||isLocustUnit(match,target)||hasUnitAbility(match,target,filter.marker))return false;
 const unit=match.blueprint(target);
 return !(target.ancient||unit.unitTypes?.includes("ancient"))||filter.allowedAncients.includes(unit.id);
}

function strip(value,normSquared,radius,scale=1){
 const distance=BigInt(value)*BigInt(scale);
 return distance*distance<=BigInt(radius)*BigInt(radius)*BigInt(normSquared);
}

function spill(match,hero,target,amount){
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 const dx=target.x-hero.x,dy=target.y-hero.y,normSquared=dx*dx+dy*dy;
 if(!rank||normSquared===0)return;
 const half=rank.halfLength*fixed,width=definition.width*fixed/2;
 const factor=(rank.halfLength-definition.offset)*fixed/Math.sqrt(normSquared);
 const x=target.x+Math.round(dx*factor),y=target.y+Math.round(dy*factor);
 const perpendicular=half*100+definition.perpendicularMarginHundredths*fixed;
 for(const unit of match.units.values()){
  if(unit===target||unit===hero)continue;
  const rx=unit.x-x,ry=unit.y-y;
  if(rx*rx+ry*ry>half*half+width*width||!eligible(match,hero,unit,definition.targetFilter))continue;
  if(!strip(dx*(unit.y-hero.y)-dy*(unit.x-hero.x),normSquared,width))continue;
  if(!strip(rx*x+ry*y,x*x+y*y,perpendicular,100))continue;
  const dealt=match.damage(hero,unit,amount,"pure",definition.damageProfile);
  effect(match,hero,unit,2,definition.impact);
  match.emit("psiBlades",{source:hero.id,primary:target.id,target:unit.id,skill:2,amount:dealt,rank:rank.rank});
 }
}

function watch(match,hero,target,slot){
 const definition=ability(match,slot);
 state(hero).watches.push({slot,target:target.id,until:match.frame+ticks(definition.watchMs)});
}

function receiveDamage(match,hero,target,amount){
 const current=state(hero),definition=ability(match,2);
 const ready=[];
 current.watches=current.watches.filter(entry=>{
  if(entry.until<=match.frame)return false;
  if(entry.target!==target.id)return true;
  if(entry.slot===2&&(amount<=definition.minimumHundredths||target.isIllusion||target.illusion))return true;
  ready.push(entry);
  return false;
 });
 for(const entry of ready){
  if(entry.slot===2)spill(match,hero,target,amount);
  else meldStrike(match,hero,target);
 }
}

function ownedTrap(match,hero,id){
 const unit=match.units.get(id);
 return unit?.hp>0&&unit.key===ability(match,3).trapId&&unit.ownerActor===hero.actor&&unit.ownerHeroId===hero.id?unit:null;
}

function ownedAbility(match,hero,unit){
 if(hero?.key!==key||match.hero(hero.actor)!==hero||!unit?.controllable||unit.kind!=="summoned"||unit.team!==hero.team||ownedTrap(match,hero,unit.id)!==unit)return null;
 const abilityId=match.blueprint(unit).detonateAbility;
 return abilityId&&hasUnitAbility(match,unit,abilityId)?{abilityId,command:0}:null;
}

function removeTrap(match,hero,unit){
 const current=state(hero);
 current.traps=current.traps.filter(id=>id!==unit.id);
 match.units.delete(unit.id);
 match.unitBodies.invalidate();
 match.vision.update(match,true);
}

function nearestTrap(match,hero){
 const definition=ability(match,3);
 let nearest=null,best=(definition.searchRadius*fixed)**2;
 for(const id of hero.skillState?.templarAssassin?.traps??[]){
  const trap=ownedTrap(match,hero,id);
  if(!trap)continue;
  const range=squared(trap,hero);
  if(range<best||range===best&&!nearest){nearest=trap;best=range;}
 }
 return nearest;
}

function placeTrap(match,hero,order,rank){
 const current=state(hero),definition=ability(match,3),unit=match.data.summonedUnits[definition.trapId];
 current.traps=current.traps.filter(id=>ownedTrap(match,hero,id));
 if(current.traps.length>=rank.limit)removeTrap(match,hero,match.units.get(current.traps[0]));
 const trap=match.spawnSummoned(hero,unit,[order.x,order.y],{ability:definition.id,controllable:true});
 trap.idleAggro=false;
 trap.skillState??={};
 trap.skillState.fadeAt=match.frame+ticks(unit.fadeMs);
 current.traps.push(trap.id);
 match.vision.update(match,true);
 match.emit("psionicTrap",{source:hero.id,target:trap.id,skill:3,rank:rank.rank});
}

function removeSlow(target,definition){
 if(!target?.skillState?.slows)return;
 target.skillState.slows=target.skillState.slows.filter(entry=>entry.ability!==definition.id);
 buff(target,definition.buff.id,false);
}

function detonate(match,hero,trap){
 const definition=ability(match,3),current=state(hero),slow=definition.slow;
 const age=(match.frame-trap.bornAt)*50,rank=slow.levels[definition.thresholdsMs.filter(value=>age>value).length];
 effect(match,hero,trap,3,definition.effect,true);
 const radius=definition.radius*fixed,hit=[];
 for(const unit of match.units.values()){
  if(squared(trap,unit)>radius*radius||!eligible(match,hero,unit,definition.targetFilter)||unit.invulnerable||isMagicImmune(match,unit))continue;
  const until=match.frame+ticks(unit.kind==="hero"?rank.heroDurationMs:rank.durationMs);
  removeSlow(unit,slow);
  current.slows=current.slows.filter(entry=>entry.target!==unit.id);
  buff(unit,slow.buff.id,true);
  unit.skillState.slows??=[];
  unit.skillState.slows.push({source:hero.id,ability:slow.id,buff:slow.buff.id,until,moveBasisPoints:rank.moveBasisPoints,attackBasisPoints:rank.attackBasisPoints});
  current.slows.push({serial:++current.serial,target:unit.id,begin:match.frame,until});
  hit.push(unit.id);
 }
 match.emit("psionicTrapDetonated",{source:hero.id,target:trap.id,skill:5,ageMs:age,rank:rank.rank,hit});
 removeTrap(match,hero,trap);
 return true;
}

function tick(match,hero){
 const current=state(hero),meld=ability(match,1),slow=ability(match,3).slow;
 current.heals=current.heals.filter(entry=>{
  if(entry.at>match.frame)return true;
  if(hero.hp>0)hero.hp=Math.min(hero.maxHp,hero.hp+entry.amount);
  return false;
 });
 if(current.refraction?.until<=match.frame)endRefraction(match,hero);
 if(current.meld){
  const hidden=current.meld;
  if(hidden.until<=match.frame||!hasUnitAbility(match,hero,meld.buff.id))clearMeld(match,hero);
  else if(hidden.next<=match.frame){
   if(hero.x!==hidden.x||hero.y!==hidden.y)clearMeld(match,hero);
   else hidden.next+=ticks(meld.periodMs);
  }
 }
 current.armorTimers=current.armorTimers.filter(entry=>{
  if(entry.until>match.frame)return true;
  removeArmor(match.units.get(entry.target),meld);
  return false;
 });
 current.slows=current.slows.filter(entry=>{
  const target=match.units.get(entry.target);
  if(target?.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,slow.buff.id))return true;
  removeSlow(target,slow);
  return false;
 });
 current.traps=current.traps.filter(id=>{
  const trap=ownedTrap(match,hero,id);
  if(!trap)return false;
  if(trap.skillState.fadeAt<=match.frame)trap.invisible=true;
  return true;
 });
 current.watches=current.watches.filter(entry=>entry.until>match.frame&&match.units.has(entry.target));
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function sustained(match,hero,subject,slot,entry,art){
 const onLoop=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
 const loop=match.frame>=onLoop,sequence=loop?"stand":art.sequence;
 return {kind:"attachment",target:subject,source:hero.id,key:"templar:"+hero.id+":"+slot+":"+entry.begin+":"+subject+":"+sequence,skill:slot,model:art.model,attachment:art.attachment,begin:loop?onLoop:entry.begin,until:entry.until,sequence,loop,deathOnRemove:loop};
}

export const templarAssassinKit={
 ownedAbility,
 onOwnedAbilityOrder(match,hero,unit,command){
  if(command!==0||!ownedAbility(match,hero,unit)||isPaused(match,unit)||isHexed(match,unit)||unit.stunUntil>match.frame)return false;
  return detonate(match,hero,unit);
 },
 target(slot){return ["none","none","passive","point",null,"none"][slot];},
 canCast(match,hero,slot){return slot===0||slot===1||slot===3;},
 abilityAvailable(match,hero,slot){return slot!==5||hero.skills[3]>0;},
 onLearn(match,hero,slot){
  if(hero.isIllusion||hero.illusion)return;
  if(slot===2)state(hero).research=hero.skills[2];
  if(slot===3)nativeAbility(hero,"A2XJ",1);
 },
 modifyStats(match,hero,stats){
  const current=hero.skillState?.templarAssassin,shield=current?.refraction;
  if(current?.research)stats.range+=ability(match,2).levels[current.research-1].rangeBonus;
  if(shield&&shield.until>match.frame&&(shield.attacks>0||shield.lastWindup===match.frame)){
   const bonus=ability(match,0).levels[shield.rank-1].attackBonusHundredths/100;
   stats.min+=bonus;stats.max+=bonus;
  }
  return stats;
 },
 onSpellStart(match,caster){if(caster.key===key)clearMeld(match,caster);},
 onCast(match,hero,order,rank){
  if(order.arg===0)refract(match,hero,rank);
  if(order.arg===1)conceal(match,hero,rank);
  if(order.arg===3)placeTrap(match,hero,order,rank);
 },
 onAbilityOrder(match,hero,command){
  if(command!==5||!hero.skills[3])return false;
  clearMeld(match,hero);
  const trap=nearestTrap(match,hero);
  if(trap)detonate(match,hero,trap);
  return true;
 },
 onAttackStart(match,source,target){
  if(source.key!==key||source.isIllusion||source.illusion)return;
  const current=state(source);
  offensiveCharge(match,source,target);
  if(target.kind!=="structure"&&current.research&&current.guardUntil<=match.frame){
   current.guardUntil=match.frame+ticks(ability(match,2).guardMs);
   watch(match,source,target,2);
  }
  if(current.meld&&target.team!==source.team&&target.kind!=="structure"){
   watch(match,source,target,1);
   clearMeld(match,source);
  }
 },
 onBeforeLifeDamage(match,source,target,amount){
  if(target.key===key)protect(match,target,amount);
  if(source.key===key&&source.skillState?.templarAssassin?.watches.length)receiveDamage(match,source,target,amount);
 },
 onUnitDeath(match,killer,target){
  if(target.key===key){clearMeld(match,target);endRefraction(match,target);}
  if(target.key!==ability(match,3).trapId)return;
  const owner=match.units.get(target.ownerHeroId);
  if(owner?.key===key)state(owner).traps=state(owner).traps.filter(id=>id!==target.id);
 },
 onTick:tick,
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isHexed(match,hero)||isPaused(match,hero)||!match.visibleTo(hero.team,target))return null;
  const distance=squared(hero,target),actor=hero.actor,trap=nearestTrap(match,hero);
  if(trap&&squared(trap,target)<=(ability(match,3).radius*fixed)**2&&canIssueAbilityOrder(match,hero,5))return {actor,type:"abilityOrder",arg:5};
  if(hero.skillState?.templarAssassin?.meld)return {actor,type:"attack",target:target.id};
  if(match.canCast(hero,0)&&distance<=(800*fixed)**2)return {actor,type:"cast",arg:0};
  if(target.kind!=="structure"&&match.canCast(hero,1)&&distance<=((match.stats(hero).range+target.radius)*fixed)**2)return {actor,type:"cast",arg:1};
  if(target.kind!=="structure"&&match.canCast(hero,3)&&distance<=(match.rank(hero,3).castRange*fixed)**2)return {actor,type:"groundCast",arg:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.templarAssassin;
  if(!current)return [];
  const rows=current.effects.map(entry=>({...entry,kind:entry.target?"attachment":"ground",key:"templar:"+hero.id+":instant:"+entry.serial,source:hero.id,skill:entry.slot,loop:false}));
  const shield=current.refraction,shieldBuff=ability(match,0).shieldBuff;
  if(shield&&hasUnitAbility(match,hero,shieldBuff.id))rows.push(sustained(match,hero,hero.id,0,shield,shieldBuff));
  for(const entry of current.slows)rows.push(sustained(match,hero,entry.target,3,entry,ability(match,3).slow.buff));
  return rows;
 },
};
