import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyTimedLife}from "../unit-entry.mjs";
import {clearQueuedOrders}from "../order-queue.mjs";
import {isHexed,isPaused}from "../status.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.enchantress??={sequence:0,autocast:{},slows:[],bursts:[],swarms:[],impetusTarget:0};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.enchantress.abilities[slot]];}
function upgraded(match,hero){return Boolean(hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id)));}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function ancient(match,unit){return unit.ancient||unit.kind==="roshan"||match.blueprint(unit).unitTypes?.includes("ancient");}
function addBuff(unit,code){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(code))unit.skillState.buffs.push(code);}
function removeBuff(unit,code){if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==code);}
function enemy(match,hero,target){
 return alive(target)&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isLocustUnit(match,target)&&isOrganicUnit(match,target)&&!isMagicImmune(match,target);
}
function burst(match,hero,target,slot,caster=false){
 const current=state(hero),art=caster?ability(match,slot).casterArt:ability(match,slot).art;
 current.bursts.push({serial:++current.sequence,slot,target:target.id,begin:match.frame,until:match.frame+ticks(art.modelDurationMs),caster});
}
function endSlow(match,entry){
 if(entry.complete)return;
 entry.complete=true;
 const unit=match.units.get(entry.target);
 if(!unit)return;
 removeBuff(unit,entry.buff);
 unit.skillState.slows=(unit.skillState.slows??[]).filter(value=>value.buff!==entry.buff||value.serial!==entry.serial||value.source!==entry.source);
}
function slow(match,hero,target,slot,rank,duration){
 const definition=ability(match,slot),current=state(hero),buff=definition.buff;
 for(const prior of current.slows)if(prior.target===target.id&&prior.buff===buff)endSlow(match,prior);
 const entry={serial:++current.sequence,target:target.id,source:hero.id,slot,buff,begin:match.frame,until:match.frame+ticks(duration),complete:false};
 addBuff(target,buff);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,serial:entry.serial,ability:definition.castAbility??definition.id,buff,stackGroup:buff,moveBasisPoints:rank.moveSlowBasisPoints??0,attackBasisPoints:rank.attackSlowBasisPoints??0,until:entry.until});
 current.slows.push(entry);
}
function untouchable(match,hero,attacker){
 if(hero?.key!=="enchantress"||!hero.skills?.[0]||!attacker)return;
 const definition=ability(match,0),rank=definition.levels[hero.skills[0]-1];
 const proxy=match.spawnSummoned(hero,definition.proxy,[attacker.x/fixed,attacker.y/fixed],{ability:definition.castAbility});
 proxy.idleAggro=false;
 proxy.nativeAbilities=[definition.castAbility];
 proxy.skillState??={};
 proxy.skillState.nativeAbilityLevels={[definition.castAbility]:rank.rank};
 proxy.skillState.nativePermanentAbilities={[definition.castAbility]:true};
 if(!enemy(match,hero,attacker))return;
 slow(match,hero,attacker,0,rank,attacker.kind==="hero"?rank.durationMs:rank.unitDurationMs);
 match.emit("untouchable",{source:hero.id,target:attacker.id,skill:0,proxy:proxy.id,rank:rank.rank});
}
function enchant(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const definition=ability(match,1),original=match.blueprint(target);
 const isHero=target.kind==="hero"||illusion(target);
 const convert=!isHero&&!ancient(match,target)&&!definition.excludedTypes.includes(original.id);
 burst(match,hero,hero,1,true);
 slow(match,hero,target,1,rank,isHero?rank.durationMs:convert?definition.removeSlowMs:rank.unitDurationMs);
 if(!convert)return;
 if(target.kind==="neutral"){
  const record=match.neutrals.state.units.find(value=>value.id===target.id&&value.token===target.token);
  if(record){record.alive=false;record.hp=0;}
 }
 match.clearOrder(target);
 clearQueuedOrders(target);
 const unit=structuredClone(original);
 unit.nativeAbilityIds=[...new Set([...(unit.nativeAbilityIds??[]),...definition.nativeAbilities])];
 Object.assign(target,{kind:"summoned",team:hero.team,ownerActor:hero.actor,ownerHeroId:hero.id,owner:hero.id,playerColor:hero.playerColor,ability:definition.id,definition:unit,controllable:true,bornAt:match.frame,order:{type:"hold"},idleAggro:true,mana:target.maxMana});
 const permanent=target.skillState.nativePermanentAbilities??={};
 for(const code of definition.nativeAbilities)permanent[code]=true;
 applyTimedLife(match,target,definition.lifeMs,definition.lifeBuff,{source:"FK3"});
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.emit("enchantControl",{source:hero.id,target:target.id,skill:1,ownerActor:hero.actor,expires:target.expires});
}
function injuredFriend(match,hero,target,definition){
 if(!alive(target)||target.team!==hero.team||target.hp>=target.maxHp||target.kind==="structure"||isLocustUnit(match,target)||hasUnitAbility(match,target,definition.excludedMarker))return false;
 return within(hero,target,definition.radius)&&(!ancient(match,target)||definition.allowedAncientTypes.includes(match.blueprint(target).id));
}
function healPulse(match,hero,entry,definition){
 const group=[...match.units.values()].filter(unit=>injuredFriend(match,hero,unit,definition)).sort((a,b)=>a.id-b.id);
 entry.pulses++;
 entry.next+=ticks(definition.periodMs);
 for(let index=0;index<entry.count&&group.length;index++){
  const position=match.random(0,group.length-1),unit=group[position];
  const amount=Math.min(definition.heal*100,unit.maxHp-unit.hp);
  unit.hp+=amount;
  if(unit.hp===unit.maxHp)group.splice(position,1);
  match.emit("attendantHeal",{source:hero.id,target:unit.id,skill:2,amount,pulse:entry.pulses,index});
 }
}
function chooseGoal(match,hero,wisp,radius){
 const angle=match.random(0,65535)*Math.PI/32768,distance=match.random(0,radius*fixed);
 wisp.goalX=Math.max(-8192*fixed,Math.min(8191*fixed,hero.x+Math.round(Math.cos(angle)*distance)));
 wisp.goalY=Math.max(-8192*fixed,Math.min(8191*fixed,hero.y+Math.round(Math.sin(angle)*distance)));
}
function releaseWisp(match,hero,entry,definition){
 const unit=match.spawnSummoned(hero,definition.wisp,[hero.x/fixed,hero.y/fixed],{ability:definition.id});
 unit.pathingDisabled=true;
 unit.idleAggro=false;
 const wisp={id:unit.id};
 chooseGoal(match,hero,wisp,definition.radius);
 entry.wisps.push(wisp);
 entry.release+=entry.interval;
}
function retireWisps(match,hero,entry){
 if(entry.retired)return;
 entry.retired=true;
 for(const wisp of entry.wisps){
  const unit=match.units.get(wisp.id);
  if(alive(unit))match.killNoReward(hero,unit,"attendants-end");
 }
}
function stepWisp(match,hero,wisp,definition){
 const unit=match.units.get(wisp.id);
 if(!alive(unit))return;
 const step=Math.round(definition.wisp.moveSpeed*fixed/20),dx=wisp.goalX-unit.x,dy=wisp.goalY-unit.y;
 const distance=Math.round(Math.sqrt(dx*dx+dy*dy));
 if(distance<=step){
  unit.x=wisp.goalX;
  unit.y=wisp.goalY;
  chooseGoal(match,hero,wisp,definition.radius);
 }else{
  unit.x+=Math.round(dx*step/distance);
  unit.y+=Math.round(dy*step/distance);
 }
 unit.facing=Math.round(Math.atan2(dy,dx)*1000);
 unit.action="walk";
}
function attendants(match,hero,rank){
 const definition=ability(match,2),entry={count:rank.count,pulses:0,next:match.frame+ticks(definition.periodMs),until:match.frame+ticks(rank.durationMs),interval:ticks(rank.intervalMs),release:match.frame,wisps:[],retired:false};
 state(hero).swarms.push(entry);
 releaseWisp(match,hero,entry,definition);
}
function updateSwarm(match,hero,entry){
 const definition=ability(match,2);
 if(entry.pulses<definition.pulses&&match.frame>=entry.next)healPulse(match,hero,entry,definition);
 if(!alive(hero)||match.frame>=entry.until)retireWisps(match,hero,entry);
 if(entry.retired)return;
 for(const wisp of entry.wisps)stepWisp(match,hero,wisp,definition);
 if(entry.wisps.length<entry.count&&match.frame>=entry.release)releaseWisp(match,hero,entry,definition);
}
function fire(match,hero,target,hit){
 if(illusion(hero)||hit.secondary||!hero.skills[3]||!enemy(match,hero,target))return;
 const manual=hit.attackAbility?.command===3&&hit.attackAbility.manual;
 const current=state(hero),rank=match.rank(hero,3,manual?hit.attackAbility.rank:hero.skills[3]);
 if(manual){
  if(!hit.attackAbility.costPaid)return;
 }else{
  if(!current.autocast[3]||hero.mana<rank.mana*100||isSilenced(match,hero)||isHexed(match,hero))return;
  hero.mana-=rank.mana*100;
 }
 const definition=match.data.abilities[rank.nativeAbility??ability(match,3).id];
 hit.impetus={source:hero.id,target:target.id,ability:definition.id,manual:Boolean(manual)};
 hit.projectile={...definition.projectile};
}
function marker(match,hero,target,hit){
 const entry=hit.impetus;
 if(!entry||entry.source!==hero.id||entry.target!==target.id||hit.miss||hit.secondary||!enemy(match,hero,target)||!hero.skills[3])return;
 state(hero).impetusTarget=target.id;
 addBuff(target,ability(match,3).buff);
}
function impetus(match,hero,target){
 if(hero.key!=="enchantress"||hero.skillState?.enchantress?.impetusTarget!==target.id||!hero.skills[3])return;
 const definition=ability(match,3),rank=match.rank(hero,3);
 if(!hasUnitAbility(match,target,definition.buff))return;
 state(hero).impetusTarget=0;
 removeBuff(target,definition.buff);
 const distanceSquared=Math.min(squared(hero,target),(definition.distanceCap*fixed)**2);
 const amount=Math.floor(Math.sqrt(distanceSquared)*rank.damageBasisPoints/(fixed*100));
 burst(match,hero,target,3);
 match.emit("impetus",{source:hero.id,target:target.id,skill:3,rank:rank.rank,amount,textTarget:target.id,text:"+"+String(Math.floor(amount/100)),floatingText:definition.floatingText});
 match.damage(hero,target,amount,"pure",definition.damageProfile);
}
function offer(match,hero){
 if(!hero.skillState?.enchantress?.autocast[1]||!hero.skills[1]||hero.cooldowns[1]>match.frame)return null;
 const definition=ability(match,1),rank=match.rank(hero,1);
 if(hero.mana<rank.mana*100)return null;
 let best=null,distance=Number.MAX_SAFE_INTEGER;
 for(const target of match.units.values()){
  if(!alive(target)||target.team===hero.team||!within(hero,target,rank.castRange)||hasUnitAbility(match,target,definition.buff)||!match.canCast(hero,1,target))continue;
  const gap=squared(hero,target);
  if(gap<distance||gap===distance&&target.id<best.id){best=target;distance=gap;}
 }
 return best?{actor:hero.actor,type:"cast",arg:1,target:best.id}:null;
}
function visual(match,hero,entry,loop){
 const art=entry.caster?ability(match,entry.slot).casterArt:ability(match,entry.slot).art;
 const timing=entry.slot===3?{elapsedMs:(match.frame-entry.begin)*50}:{};
 const birth=ticks(art.nativeSequences.birth?.durationMs??0),stand=Boolean(loop&&match.frame>=entry.begin+birth&&art.nativeSequences.stand);
 return {kind:"attachment",source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,...timing,sequence:stand?"stand":art.sequence,loop:stand,deathOnRemove:Boolean(stand&&art.nativeSequences.death),begin:stand?entry.begin+birth:entry.begin,until:entry.until,key:["enchantress",hero.id,entry.serial,stand?"stand":"initial"].join(":")};
}

export const enchantressKit={
 target(slot){return ["passive","unit","none","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===2)return !target;
  if(!enemy(match,hero,target)||!match.visibleTo(hero.team,target))return false;
  return slot===1?!ancient(match,target):slot===3&&!illusion(hero);
 },
 onInventorySync(match,hero){if(hero.key==="enchantress"&&upgraded(match,hero))state(hero).rangeResearched=true;},
 modifyStats(match,hero,stats){
  if(hero.skillState?.enchantress?.rangeResearched||upgraded(match,hero))stats.range+=ability(match,3).scepter.bonusRange;
  return stats;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==3||!upgraded(match,hero))return;
  const native=match.data.abilities[ability(match,3).scepter.ability];
  return {name:native.name,icon:native.icon,description:native.description,hotkey:native.hotkey};
 },
 attackAbility(match,hero,slot){return slot===3?{spellStart:true,spellEffect:true}:null;},
 autocastState(match,hero,slot){return slot===1||slot===3?{enabled:Boolean(hero.skillState?.enchantress?.autocast[slot])}:null;},
 onAutocastOrder(match,hero,slot,enabled){
  if(slot!==1&&slot!==3||illusion(hero))return false;
  state(hero).autocast[slot]=enabled;
  return true;
 },
 autocastOrder(match,hero){return offer(match,hero);},
 onCast(match,hero,order,rank){
  if(order.arg===1)enchant(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)attendants(match,hero,rank);
 },
 onSpellEffect(match,caster,event){if(event.target)untouchable(match,match.units.get(event.target),caster);},
 onAttackStart(match,attacker,target){untouchable(match,target,attacker);},
 onAttackRoll(match,hero,target,hit){fire(match,hero,target,hit);},
 onBeforeAttackDamage(match,hero,target,hit){marker(match,hero,target,hit);},
 onBeforeLifeDamage(match,source,target,amount,type){if(type==="physical"&&source?.key==="enchantress")impetus(match,source,target);},
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   if(hero?.key!=="enchantress")continue;
   const current=hero.skillState?.enchantress;
   if(!current)continue;
   for(const entry of current.slows)if(entry.target===unit.id)endSlow(match,entry);
   if(unit===hero)for(const entry of current.swarms)retireWisps(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.enchantress;
  if(!current)return;
  for(const entry of current.slows){
   if(entry.complete)continue;
   const unit=match.units.get(entry.target);
   if(!alive(unit)||match.frame>=entry.until||!hasUnitAbility(match,unit,entry.buff)||isMagicImmune(match,unit))endSlow(match,entry);
  }
  for(const entry of current.swarms)updateSwarm(match,hero,entry);
  if(current.swarms.length)current.swarms=current.swarms.filter(entry=>entry.until>match.frame);
  if(current.slows.length)current.slows=current.slows.filter(entry=>!entry.complete);
  if(current.bursts.length)current.bursts=current.bursts.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||hero.windup||isPaused(match,hero)||isHexed(match,hero))return null;
  if(match.canCast(hero,2)&&match.players.some(unit=>alive(unit)&&unit.hp*4<unit.maxHp*3&&injuredFriend(match,hero,unit,ability(match,2))))return {actor:hero.actor,type:"cast",arg:2,target:0};
  if(!alive(target))return null;
  for(const slot of [1,3])if(match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange)&&(slot===1?!hasUnitAbility(match,target,ability(match,1).buff):hero.nextAttack<=match.frame))return {actor:hero.actor,type:"cast",arg:slot,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.enchantress;
  if(!current)return [];
  return [...current.bursts.map(entry=>visual(match,hero,entry,false)),...current.slows.filter(entry=>!entry.complete).map(entry=>visual(match,hero,entry,true))];
 }
};
