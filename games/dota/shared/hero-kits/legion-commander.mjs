import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applySilence}from "../silence.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {uniformDraw}from "../evasion.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.legionCommander.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.legionCommander??={sequence:0,effects:[],odds:null,presses:[],registered:false,failures:0,gateUntil:0,courage:null,duels:[]};
}
function within(a,b,radius){return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;}
function classified(match,target,kind){return Boolean(target.kind===kind||target[kind]||match.blueprint(target).unitTypes?.includes(kind));}
function alive(match,target){return Boolean(target&&target.hp>0&&!target.removed&&match.units.has(target.id));}
function integer(target,key){return target.skillState?.nativeIntegers?.[key]??target.nativeIntegers?.[key]??0;}
function setInteger(target,key,value){target.skillState??={};target.skillState.nativeIntegers??={};target.skillState.nativeIntegers[key]=value;}
function addAbility(target,id,level=1){
 target.skillState??={};
 target.nativeAbilities??=[];
 if(!target.nativeAbilities.includes(id))target.nativeAbilities.push(id);
 target.skillState.nativeAbilityLevels??={};
 target.skillState.nativeAbilityLevels[id]=level;
}
function addBuff(target,id){
 target.skillState??={};
 target.skillState.buffs??=[];
 if(!target.skillState.buffs.includes(id))target.skillState.buffs.push(id);
}
function remove(target,id){
 for(const current of [target,target.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities","nativeAbilityLevels","abilityLevels"]){
  const values=current[key];
  if(Array.isArray(values))current[key]=values.filter(entry=>entry!==id);
  else if(values&&typeof values==="object")delete values[id];
 }
}
function speedBonus(target,source,definition,entry,fields){
 target.skillState.speedBonuses??=[];
 target.skillState.speedBonuses.push({source:source.id,ability:definition.id,stackGroup:definition.id,serial:entry.serial,until:entry.until,...fields});
}
function clearSpeed(target,source,definition,entry){
 const bonuses=target.skillState?.speedBonuses;
 if(bonuses)target.skillState.speedBonuses=bonuses.filter(item=>item.source!==source.id||item.ability!==definition.id||item.serial!==entry.serial);
}
function proxy(match,owner,definition,id,level=1){
 const unit=match.spawnSummoned(owner,definition.proxy,[owner.x/fixed,owner.y/fixed],{ability:id,controllable:false});
 unit.idleAggro=false;
 addAbility(unit,id,level);
 return unit;
}

function model(match,slot,key){
 const definition=ability(match,slot);
 return key==="speed"?definition.speed.effect:definition[key];
}
function effect(match,hero,slot,target,until=null,key="effect",point=null){
 const current=state(hero),art=model(match,slot,key),position=point??target;
 const entry={serial:++current.sequence,slot,key,target:target?.id??0,x:position.x,y:position.y,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null};
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,durationMs:(entry.until-entry.begin)*50,x:Math.round(position.x/fixed),y:Math.round(position.y/fixed)});
 return entry.serial;
}
function release(match,hero,serial){
 const entry=state(hero).effects.find(item=>item.serial===serial);
 if(!entry||entry.releaseAt!==null)return;
 entry.releaseAt=match.frame;
 entry.until=entry.releaseAt+ticks(model(match,entry.slot,entry.key).nativeSequences.death?.durationMs??0);
}
function updateEffects(match,hero,current){
 for(const entry of current.effects){
  const target=match.units.get(entry.target);
  if(target){entry.x=target.x;entry.y=target.y;}
  if(entry.sustained&&entry.releaseAt===null&&(entry.until<=match.frame||!alive(match,target)))release(match,hero,entry.serial);
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}
function visuals(match,hero){
 const result=[];
 for(const entry of hero.skillState?.legionCommander?.effects??[]){
  if(entry.until<=match.frame)continue;
  const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=model(match,entry.slot,entry.key);
  let sequence=art.sequence,begin=entry.begin,loop=false;
  if(entry.releaseAt!==null){
   sequence="death";
   begin=entry.releaseAt;
  }else if(entry.sustained&&art.nativeSequences.stand){
   const birth=ticks(art.nativeSequences.birth?.durationMs??0);
   if(match.frame>=entry.begin+birth){sequence="stand";begin+=birth;loop=true;}
  }
  result.push({
   kind:ground?"ground":"attachment",key:["legionCommander",hero.id,entry.serial,sequence].join(":"),
   source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,
   sequence,begin,loop,until:entry.until,x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,
  });
 }
 return result;
}

function oddsCandidate(match,hero,target,definition,point){
 return alive(match,target)&&target.team!==hero.team&&within(target,point,definition.radius)&&
  !classified(match,target,"structure")&&!hasUnitAbility(match,target,definition.excludedMarker)&&
  (!classified(match,target,"ancient")||definition.ancientExceptions.includes(match.blueprint(target).id));
}
function endOdds(match,hero,current){
 const definition=ability(match,0);
 clearSpeed(hero,hero,definition,current.odds);
 remove(hero,definition.speed.buff);
 release(match,hero,current.odds.effect);
 current.odds=null;
}
function overwhelmingOdds(match,hero,order,rank){
 const current=state(hero),definition=ability(match,0),point=worldPoint(order.x,order.y);
 effect(match,hero,0,null,null,"effect",point);
 const group=[...match.units.values()].filter(unit=>oddsCandidate(match,hero,unit,definition,point)).sort((a,b)=>a.id-b.id);
 const heroes=group.filter(unit=>classified(match,unit,"hero")).length,units=group.length-heroes;
 const raw=100*(rank.baseDamage+rank.heroDamage*heroes+rank.unitDamage*units);
 for(const target of group){
  if(classified(match,target,"summoned")||target.illusion||target.isIllusion)match.damage(hero,target,Math.floor(target.maxHp*definition.summonBasisPoints/10000),"magic",definition.damageProfile);
  match.damage(hero,target,raw,"magic",definition.damageProfile);
 }
 const speed=definition.speed,requested=Math.floor((heroes*speed.heroWeight+units*speed.unitWeight)/speed.divisor);
 const speedLevel=Math.max(1,Math.min(speed.moveBasisPoints.length,requested)),carrier=proxy(match,hero,definition,speed.ability,speedLevel);
 if(current.odds)endOdds(match,hero,current);
 if(alive(match,hero)){
  const until=match.frame+ticks(speed.durationMs);
  current.odds={serial:++current.sequence,until,effect:effect(match,hero,0,hero,until,"speed")};
  addBuff(hero,speed.buff);
  speedBonus(hero,hero,definition,current.odds,{buff:speed.buff,moveBasisPoints:speed.moveBasisPoints[speedLevel-1]});
 }
 match.emit("legionOdds",{source:hero.id,skill:0,heroes,units,raw,speedLevel,requested,proxy:carrier.id,ability:speed.ability,order:speed.order});
}

function purge(match,target,definition){
 const dynamic=match.players.some(hero=>hero&&match.blueprint(hero).id===definition.dynamicHero);
 const ids=new Set([...definition.purgeIds,...(dynamic?[...definition.dynamicIds,definition.dynamicBuff]:[])]);
 const intrinsic=match.blueprint(target).nativeAbilityIds??[];
 for(const id of ids){
  if(intrinsic.includes(id)){
   target.removedNativeAbilities??=[];
   if(!target.removedNativeAbilities.includes(id))target.removedNativeAbilities.push(id);
  }
  remove(target,id);
 }
 if(ids.has(target.stunBuff)){target.stunUntil=0;target.stunBuffUntil=0;delete target.stunBuff;}
 if(ids.has(target.sleepBuff)){target.sleepUntil=0;delete target.sleepBuff;}
 for(const key of ["slows","armorBonuses","attackBonuses","attackPercentBonuses","speedBonuses","roots","hexes","sleeps","taunts","silences","disarms","blinds"]){
  const leases=target.skillState?.[key];
  if(leases)target.skillState[key]=leases.filter(item=>!ids.has(item.ability)&&!ids.has(item.buff)&&!ids.has(item.stackGroup));
 }
}
function endPress(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,1),rank=definition.levels[entry.rank-1];
 if(target){
  clearSpeed(target,hero,definition,entry);
  remove(target,rank.book);
  remove(target,rank.attackAbility);
 }
 release(match,hero,entry.effect);
 entry.complete=true;
}
function pressPulse(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,1);
 if(!alive(match,target)||entry.until<=match.frame){endPress(match,hero,entry);return;}
 const before=target.hp,rank=definition.levels[entry.rank-1];
 target.hp=Math.min(target.maxHp,before+rank.healHundredths);
 effect(match,hero,1,target,match.frame+ticks(definition.pulseDurationMs),"pulse");
 match.emit("legionPressHeal",{source:hero.id,target:target.id,skill:1,healed:target.hp-before});
 entry.next+=ticks(definition.periodMs);
}
function pressTheAttack(match,hero,target,rank){
 const current=state(hero),definition=ability(match,1),until=match.frame+ticks(definition.periodMs*definition.healCount);
 purge(match,target,definition);
 addAbility(target,rank.book);
 addAbility(target,rank.attackAbility);
 const entry={serial:++current.sequence,target:target.id,rank:rank.rank,until,next:match.frame,effect:effect(match,hero,1,target,until),complete:false};
 current.presses.push(entry);
 speedBonus(target,hero,definition,entry,{attackBasisPoints:rank.attackBasisPoints});
 if(definition.immediate)pressPulse(match,hero,entry);
}

function endCourage(match,hero,current){
 const definition=ability(match,2),entry=current.courage,rank=definition.levels[entry.rank-1];
 for(const id of [rank.book,rank.speedAbility,rank.leechAbility,rank.artAbility,...definition.buffs])remove(hero,id);
 clearSpeed(hero,hero,definition,entry);
 release(match,hero,entry.effect);
 current.courage=null;
}
function courageRoll(match,attacker,hero){
 const current=hero.skillState?.legionCommander;
 if(hero.key!=="legionCommander"||!current?.registered||hero.team===attacker.team||!alive(match,hero))return;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 if(!rank||integer(hero,definition.gateKey)===1)return;
 const scale=8388608,threshold=Math.ceil((current.failures+1)*rank.chanceThousandths*scale/100000);
 const draw=uniformDraw(match,scale),success=draw<threshold;
 match.emit("legionCourageRoll",{source:hero.id,target:attacker.id,skill:2,draw,threshold,success});
 if(!success){current.failures++;return;}
 current.failures=0;
 if(current.courage)endCourage(match,hero,current);
 setInteger(hero,definition.gateKey,1);
 current.gateUntil=match.frame+ticks(definition.gateMs);
 const until=match.frame+ticks(definition.timeoutMs),before=match.stats(hero);
 current.courage={serial:++current.sequence,rank:rank.rank,target:attacker.id,until,effect:effect(match,hero,2,hero,until)};
 for(const id of [rank.book,rank.speedAbility,rank.leechAbility,rank.artAbility])addAbility(hero,id);
 for(const buff of definition.buffs)addBuff(hero,buff);
 speedBonus(hero,hero,definition,current.courage,{attackBasisPoints:rank.attackBasisPoints,buff:definition.buffs[0]});
 const after=match.stats(hero);
 if(hero.nextAttack>match.frame)hero.nextAttack=match.frame+Math.ceil((hero.nextAttack-match.frame)*after.interval/before.interval);
 if(hero.windup?.type==="attack"&&hero.windup.at>match.frame)hero.windup.at=match.frame+Math.ceil((hero.windup.at-match.frame)*after.windup/Math.max(1,before.windup));
}
function courageLeech(match,hero,target,hit,damage){
 const entry=hero.skillState?.legionCommander?.courage;
 if(!entry||entry.until<=match.frame||damage<=0||hero.hp<=0||hero.team===target.team||classified(match,target,"structure"))return;
 const rank=ability(match,2).levels[entry.rank-1],before=hero.hp;
 hero.hp=Math.min(hero.maxHp,before+Math.floor(damage*rank.lifestealBasisPoints/10000));
 match.emit("legionCourageHeal",{source:hero.id,target:target.id,skill:2,damage,healed:hero.hp-before});
}

function reward(match,victor,loser,entry){
 if(!victor||!classified(match,loser,"hero"))return;
 const definition=ability(match,3),amount=definition.levels[entry.rank-1].reward,total=integer(victor,definition.rewardKey)+amount;
 setInteger(victor,definition.rewardKey,total);
 let damage=0;
 for(const [index,bit] of definition.bits.entries()){
  if(Math.floor(total/2**index)%2===1){addAbility(victor,bit.id);damage+=bit.damage;}
  else remove(victor,bit.id);
 }
 const bonuses=victor.skillState.attackBonuses=(victor.skillState.attackBonuses??[]).filter(item=>item.ability!==definition.id);
 if(damage)bonuses.push({source:victor.id,ability:definition.id,stackGroup:definition.id,until:Number.MAX_SAFE_INTEGER,damageHundredths:damage*100});
 match.emit("legionDuelReward",{source:victor.id,target:victor.id,textTarget:victor.id,skill:3,amount,total,damage,text:match.blueprint(victor).name+definition.winnerText,floatingText:definition.floatingText});
}
function endDuel(match,hero,entry,victim=null){
 if(entry.complete)return;
 entry.complete=true;
 const target=match.units.get(entry.target),definition=ability(match,3),doom=definition.doom;
 if(victim)reward(match,victim===hero?target:hero,victim,entry);
 for(const unit of [hero,target]){
  if(!unit)continue;
  const current=unit.skillState;
  current.taunts=current.taunts.filter(item=>item.ability!==definition.id||item.owner!==hero.id||item.serial!==entry.serial);
  if(current.silences)current.silences=current.silences.filter(item=>item.ability!==doom.ability||item.source!==unit.id);
  if(!current.silences?.some(item=>item.buff===doom.buff))remove(unit,doom.buff);
  unit.pathingDisabled=current.taunts.some(item=>item.ability===definition.id);
 }
 for(const serial of entry.effects)release(match,hero,serial);
 match.unitBodies.invalidate();
}
function lockDuel(match,hero,target){
 hero.pathingDisabled=true;
 target.pathingDisabled=true;
 match.forceAttack(hero,target);
 match.forceAttack(target,hero);
}
function duel(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,3))return;
 const definition=ability(match,3),current=state(hero),until=match.frame+ticks(rank.durationMs)+1;
 const entry={serial:++current.sequence,target:target.id,rank:rank.rank,until,effects:[],next:match.frame+ticks(definition.firstMs),started:false,complete:false};
 current.duels.push(entry);
 lockDuel(match,hero,target);
 for(const unit of [hero,target]){
  unit.skillState??={};
  unit.skillState.taunts??=[];
  unit.skillState.taunts.push({source:unit===hero?target.id:hero.id,owner:hero.id,ability:definition.id,serial:entry.serial,until});
  entry.effects.push(effect(match,hero,3,unit,until));
 }
 match.unitBodies.invalidate();
}
function duelTick(match,hero,entry,victim=null){
 const definition=ability(match,3),target=match.units.get(entry.target),doom=definition.doom;
 if(!target){endDuel(match,hero,entry);return;}
 for(const unit of [hero,target]){
  const count=Math.max(0,integer(unit,definition.pathingKey)-1);
  setInteger(unit,definition.pathingKey,count);
  if(!count&&hasUnitAbility(match,unit,definition.pathingAbility))remove(unit,definition.pathingAbility);
 }
 if(!entry.started){
  entry.started=true;
  for(const unit of [target,hero]){
   proxy(match,unit,definition,doom.ability);
   applySilence(match,unit,doom.durationMs,doom.buff,{source:unit.id,ability:doom.ability,allowMagicImmune:true,interruptSpells:true});
  }
 }
 if(victim||entry.until<=match.frame||!alive(match,hero)||!alive(match,target)||hasUnitAbility(match,hero,definition.cyclone)||hasUnitAbility(match,target,definition.cyclone)){
  endDuel(match,hero,entry,victim);
  return;
 }
 entry.next=match.frame+ticks(definition.periodMs);
 lockDuel(match,hero,target);
}

function onTick(match,hero){
 const current=hero.skillState?.legionCommander;
 if(!current)return;
 if(current.odds&&(current.odds.until<=match.frame||!hasUnitAbility(match,hero,ability(match,0).speed.buff)))endOdds(match,hero,current);
 for(const entry of current.presses)if(entry.next<=match.frame)pressPulse(match,hero,entry);
 current.presses=current.presses.filter(entry=>!entry.complete);
 if(current.gateUntil&&current.gateUntil<=match.frame){
  current.gateUntil=0;
  setInteger(hero,ability(match,2).gateKey,2);
 }
 if(current.courage&&current.courage.until<=match.frame)endCourage(match,hero,current);
 for(const entry of current.duels)if(entry.next<=match.frame)duelTick(match,hero,entry);
 current.duels=current.duels.filter(entry=>!entry.complete);
 updateEffects(match,hero,current);
}
function onUnitDeath(match,killer,victim){
 for(const hero of match.players){
  const current=hero?.skillState?.legionCommander;
  if(!current)continue;
  if(hero===victim){
   if(current.odds)endOdds(match,hero,current);
   if(current.courage)endCourage(match,hero,current);
  }
  for(const entry of current.presses)if(entry.target===victim.id)endPress(match,hero,entry);
  current.presses=current.presses.filter(entry=>!entry.complete);
  for(const entry of current.duels)if(hero===victim||entry.target===victim.id)duelTick(match,hero,entry,victim);
  current.duels=current.duels.filter(entry=>!entry.complete);
  for(const entry of current.effects)if(entry.sustained&&entry.target===victim.id)release(match,hero,entry.serial);
 }
}
function aiOrder(match,hero,target){
 const actor=hero.actor,visible=alive(match,target)&&target.team!==hero.team&&match.visibleTo(hero.team,target);
 if(visible&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor,type:"cast",arg:3,target:target.id};
 const allies=match.players.filter(unit=>unit&&unit.team===hero.team&&unit.hp*3<unit.maxHp*2&&match.canCast(hero,1,unit)&&within(hero,unit,match.rank(hero,1).castRange));
 allies.sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id);
 if(allies.length)return {actor,type:"cast",arg:1,target:allies[0].id};
 if(visible&&match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
 return null;
}

export const legionCommanderKit={
 target(slot){return ["point","unit","passive","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===0)return true;
  if(slot===2||!alive(match,target)||target.invulnerable||classified(match,target,"structure")||isLocustUnit(match,target)||!isOrganicUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(slot===1)return (target.team===hero.team||target.team<0)&&!isMagicImmune(match,target);
  return slot===3&&hero.team!==target.team&&classified(match,target,"hero")&&!classified(match,target,"ancient")&&(ability(match,3).magicImmuneTargetsAllowed||!isMagicImmune(match,target));
 },
 onLearn(match,hero,slot){if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion)state(hero).registered=true;},
 onCast(match,hero,order,rank){
  if(order.arg===0)overwhelmingOdds(match,hero,order,rank);
  else if(order.arg===1)pressTheAttack(match,hero,match.units.get(order.target),rank);
  else if(order.arg===3)duel(match,hero,match.units.get(order.target),rank);
 },
 onDamage(match,source,target,amount){
  const entry=source.skillState?.legionCommander?.courage;
  if(entry&&amount>0&&entry.target===target.id)entry.until=Math.min(entry.until,match.frame+ticks(ability(match,2).afterDamageMs));
 },
 onAttackStart:courageRoll,
 onAttackHit:courageLeech,
 onUnitDeath,
 onTick,
 aiOrder,
 retreatAiOrder(match,hero){
  return match.canCast(hero,1,hero)?{actor:hero.actor,type:"cast",arg:1,target:hero.id}:null;
 },
 visuals,
};
