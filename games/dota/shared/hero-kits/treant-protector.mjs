import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyRoot,isHexed,isPaused}from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit}from "../spell-protection.mjs";

function state(hero){
 return hero.skillState.treantProtector??={sequence:0,guises:[],seeds:[],missiles:[],armors:[],refunds:[],eyes:[],roots:[],effects:[]};
}
function owners(match){return match.players.filter(value=>value?.key==="treantProtector");}
function ability(match,slot){return match.data.abilities[slot===5?"A01V":match.data.heroes.treantProtector.abilities[slot]];}
function upgraded(match,hero){return Boolean(hero.inventory.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id)));}
function squareDistance(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){return squareDistance(a,b)<=(radius*fixed)**2;}
function alive(target){return target&&target.hp>0&&!target.removed;}
function addBuff(target,id){target.skillState??={};target.skillState.buffs??=[];if(!target.skillState.buffs.includes(id))target.skillState.buffs.push(id);}
function removeBuff(target,id){if(target?.skillState?.buffs)target.skillState.buffs=target.skillState.buffs.filter(value=>value!==id);}
function heal(target,amount){
 if(!alive(target))return 0;
 const before=target.hp;target.hp=Math.min(target.maxHp,target.hp+amount);return target.hp-before;
}
function friend(match,hero,target,definition){
 if(!alive(target)||target.team!==hero.team||isLocustUnit(match,target)||hasUnitAbility(match,target,definition.excludedMarker))return false;
 const unit=match.blueprint(target);
 return !(target.ancient||unit.unitTypes?.includes("ancient"))||definition.allowedAncientTypes.includes(unit.id);
}
function nearTree(match,target,definition){
 const span=definition.treeRange*fixed;
 const inBox=tree=>Math.abs(tree.x-target.x)<=span&&Math.abs(tree.y-target.y)<=span&&match.destructibles.alive(tree.id)&&definition.treeTypes.includes(tree.type);
 for(const tree of match.destructibles.temporary.values())if(tree.tree&&inBox(tree))return true;
 for(const tree of match.data.destructibles.entries)if(inBox(tree))return true;
 for(const unit of match.units.values())if(unit.key===definition.shelterType&&within(unit,target,definition.treeRange))return true;
 return false;
}
function addEffect(match,hero,target,slot,art){
 const current=state(hero),serial=++current.sequence;
 current.effects.push({serial,target:target.id,slot,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}
function endGuise(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,0);
 entry.complete=true;
 if(!target)return;
 for(const id of [definition.buff,definition.speedBook,definition.speedBuff,definition.selfMarker])removeBuff(target,id);
 const current=target.skillState;
 current.invisibility=(current.invisibility??[]).filter(value=>value.ability!==definition.id);
 current.speedBonuses=(current.speedBonuses??[]).filter(value=>value.ability!==definition.id);
}
function guise(match,hero,target,rank){
 const definition=ability(match,0),current=state(hero);
 for(const prior of current.guises)if(!prior.complete&&prior.target===target.id)endGuise(match,hero,prior);
 const entry={target:target.id,self:target===hero,rank:rank.rank,begin:match.frame,next:match.frame+ticks(definition.periodMs),until:match.frame+ticks(rank.durationMs),grace:match.frame+ticks(definition.graceMs),complete:false};
 current.guises.push(entry);
 for(const id of [definition.buff,definition.speedBook,definition.speedBuff])addBuff(target,id);
 target.skillState.speedBonuses??=[];
 target.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff:definition.speedBuff,moveBasisPoints:definition.moveBasisPoints,until:entry.until});
 addEffect(match,hero,target,0,definition.art);
}
function updateGuise(match,hero,entry){
 if(entry.complete||match.frame<entry.next)return;
 const target=match.units.get(entry.target),definition=ability(match,0),period=ticks(definition.periodMs);
 const first=entry.next===entry.begin+period;
 entry.next+=period;
 if(!alive(target)||match.frame>=entry.until||!hasUnitAbility(match,target,definition.buff)){endGuise(match,hero,entry);return;}
 if(nearTree(match,target,definition))entry.grace=match.frame+ticks(definition.graceMs);
 else if(first||match.frame>entry.grace){endGuise(match,hero,entry);return;}
 if(!entry.faded&&match.frame>=entry.begin+ticks(definition.fadeMs)){
  entry.faded=true;
  if(entry.self)addBuff(target,definition.selfMarker);
  target.skillState.invisibility??=[];
  target.skillState.invisibility.push({source:hero.id,ability:definition.id,buff:definition.buff,until:entry.until});
 }
}
function seed(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const definition=ability(match,1),current=state(hero),serial=++current.sequence;
 const until=match.frame+ticks(definition.pulseMs.at(-1));
 current.seeds.push({serial,target:target.id,begin:match.frame,until,next:0,amount:rank.pulse*100,complete:false});
 addBuff(target,definition.slowBuff);addBuff(target,definition.slowBook);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,serial,ability:definition.id,buff:definition.slowBuff,until,moveBasisPoints:definition.moveSlowBasisPoints});
}
function endSeed(match,entry){
 const target=match.units.get(entry.target),definition=ability(match,1);
 entry.complete=true;
 if(!target)return;
 target.skillState.slows=target.skillState.slows?.filter(item=>item.ability!==definition.id||item.serial!==entry.serial)??[];
 if(!target.skillState.slows.some(item=>item.ability===definition.id)){removeBuff(target,definition.slowBuff);removeBuff(target,definition.slowBook);}
}
function pulse(match,hero,entry){
 const current=state(hero),target=match.units.get(entry.target),definition=ability(match,1);
 if(entry.complete)return;
 if(!alive(target)){endSeed(match,entry);return;}
 if(match.frame<entry.begin+Math.max(1,ticks(definition.pulseMs[entry.next])))return;
 const deadline=entry.begin*50+definition.pulseMs[entry.next++];
 if(entry.next===definition.pulseMs.length)endSeed(match,entry);
 addEffect(match,hero,target,1,definition.art);
 for(const ally of match.units.values()){
  if(ally.kind==="structure"||!friend(match,hero,ally,definition)||!within(target,ally,definition.radius))continue;
  current.missiles.push({serial:++current.sequence,x:target.x,y:target.y,target:ally.id,amount:entry.amount,begin:match.frame,nextMs:deadline+definition.stepMs});
 }
 const amount=match.damage(hero,target,entry.amount,"magic",{origin:"script",attackType:0,damageType:"DAMAGE_TYPE_MAGIC",attack:false,ranged:false});
 match.emit("treantSeedPulse",{source:hero.id,target:entry.target,skill:1,pulse:entry.next,amount});
}
function moveMissile(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,1),step=Math.round(definition.speed*definition.stepMs*fixed/1000);
 if(!alive(target))return false;
 while(entry.nextMs<=match.frame*50){
  entry.nextMs+=definition.stepMs;
  const dx=target.x-entry.x,dy=target.y-entry.y,distance=Math.max(1,Math.round(Math.hypot(dx,dy)));
  entry.x+=Math.round(step*dx/distance);entry.y+=Math.round(step*dy/distance);
  entry.facing=Math.round(Math.atan2(dy,dx)*1000);
  if(squareDistance(entry,target)<=step*step){
   const amount=heal(target,entry.amount);
   match.emit("treantSeedHeal",{source:hero.id,target:entry.target,skill:1,amount});
   return false;
  }
 }
 return true;
}
function armorTarget(match,hero,order){
 if(order.target)return match.units.get(order.target);
 const point=worldPoint(order.x,order.y),definition=ability(match,2),origin={x:0,y:0};
 let selected=null,best=Number.MAX_SAFE_INTEGER;
 for(const unit of match.units.values()){
  if(unit.kind!=="hero"&&!(unit.kind==="structure"&&definition.structures.includes(match.blueprint(unit).id)))continue;
  if(!friend(match,hero,unit,definition)||!within(unit,origin,definition.searchRadius)||!match.visibleTo(hero.team,unit))continue;
  const d=squareDistance(unit,point);
  if(d<best){selected=unit;best=d;}
 }
 return selected;
}
function endArmor(match,entry){
 const target=match.units.get(entry.target);
 entry.complete=true;
 removeBuff(target,entry.book);removeBuff(target,entry.buff);
}
function armor(match,hero,order,rank){
 const target=armorTarget(match,hero,order);
 if(!target)return;
 const current=state(hero),definition=ability(match,2);
 for(const entry of current.armors)if(!entry.complete&&entry.target===target.id)endArmor(match,entry);
 addBuff(target,rank.book);addBuff(target,rank.buff);
 current.armors.push({target:target.id,book:rank.book,buff:rank.buff,next:match.frame+ticks(1000),until:match.frame+ticks(definition.durationMs),heal:rank.healPerSecond*100,used:0,complete:false});
}
function absorb(match,hero,entry,target,amount){
 if(entry.complete||entry.target!==target.id||match.frame>=entry.until||amount<=ability(match,2).thresholdHundredths)return;
 const rank=match.rank(hero,2);
 if(!rank.block)return;
 entry.used++;
 const blocked=Math.min(amount,rank.block*100);
 if(target.hp>100){
  const missing=target.maxHp-target.hp;
  if(blocked<=missing)heal(target,blocked);
  else{
   const extra=blocked>=target.hp?heal(target,missing):0;
   state(hero).refunds.push({target:target.id,at:match.frame+1,amount:blocked-extra});
  }
 }
 match.emit("treantArmorBlock",{source:hero.id,target:target.id,skill:2,blocked,used:entry.used});
 if(entry.used>=rank.charges)endArmor(match,entry);
}
function treeAt(match,point){
 let tree=null,nearest=Number.MAX_SAFE_INTEGER;
 for(const entry of match.destructibles.livingTrees()){
  const d=squareDistance(entry,point);
  if(d<nearest&&d<=(64*fixed)**2){tree=entry;nearest=d;}
 }
 return tree;
}
function eye(match,hero,order){
 const tree=treeAt(match,worldPoint(order.x,order.y));
 if(!tree)return;
 const definition=ability(match,5),current=state(hero);
 const entry={serial:++current.sequence,tree:tree.id,x:tree.x,y:tree.y,next:match.frame+ticks(definition.checkMs)};
 current.eyes.push(entry);
 match.reveals.push({source:hero.id,team:hero.team,ability:definition.id,serial:entry.serial,x:entry.x,y:entry.y,from:match.frame,until:Number.MAX_SAFE_INTEGER,fly:definition.flying,radius:definition.sightRadius});
 match.vision.updated=-1;
}
function updateEyes(match,hero,current){
 if(!current.eyes.length)return;
 const definition=ability(match,5);
 current.eyes=current.eyes.filter(entry=>{
  if(entry.next>match.frame)return true;
  entry.next+=ticks(definition.checkMs);
  if(match.destructibles.alive(entry.tree))return true;
  match.reveals=match.reveals.filter(value=>value.source!==hero.id||value.ability!==definition.id||value.serial!==entry.serial);
  match.vision.updated=-1;
  return false;
 });
}
function endRoot(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,3);
 entry.complete=true;
 if(!target)return;
 target.skillState.roots=target.skillState.roots?.filter(value=>value.source!==hero.id||value.ability!==entry.ability)??[];
 if(!target.skillState.roots.some(value=>value.buff===definition.buff&&value.until>match.frame))removeBuff(target,definition.buff);
}
function roots(match,hero,rank){
 const current=state(hero),definition=ability(match,3),scepter=definition.scepter;
 for(const target of match.units.values()){
  if(!alive(target)||target.team===hero.team||target.kind==="structure"||target.invulnerable||isLocustUnit(match,target)||!isOrganicUnit(match,target)||match.blueprint(target).movementType==="fly")continue;
  const enhanced=current.eyes.some(value=>match.destructibles.alive(value.tree)&&within(value,target,scepter.radius));
  if(!enhanced&&!within(hero,target,definition.radius))continue;
  const abilityId=enhanced?scepter.rootAbility:definition.rootAbility;
  const proxy=match.spawnSummoned(hero,definition.proxy,[target.x/fixed,target.y/fixed],{ability:abilityId,controllable:false});
  proxy.idleAggro=false;proxy.facing=Math.round(3*Math.PI*500);
  proxy.nativeAbilities=[abilityId];proxy.skillState.nativeAbilityLevels={[abilityId]:rank.rank};
  const duration=target.kind==="hero"?rank.durationMs:rank.unitDurationMs;
  if(!applyRoot(match,target,duration,definition.buff,{source:hero.id,ability:abilityId,disableAttack:true}))continue;
  current.roots.push({serial:++current.sequence,target:target.id,proxy:proxy.id,ability:abilityId,begin:match.frame,next:match.frame+ticks(1000),until:match.frame+ticks(duration),damage:enhanced?scepter.damagePerSecond*100:0,complete:false});
  match.emit("treantRoot",{source:hero.id,target:target.id,skill:3,ability:abilityId,proxy:proxy.id,until:match.frame+ticks(duration)});
 }
}
function updateRoot(match,hero,entry){
 const target=match.units.get(entry.target);
 if(entry.complete)return;
 if(!alive(target)||!hasUnitAbility(match,target,ability(match,3).buff)){endRoot(match,hero,entry);return;}
 if(entry.damage&&match.frame>=entry.next&&entry.next<=entry.until){
  entry.next+=ticks(1000);
  const proxy=match.units.get(entry.proxy)??hero;
  const amount=match.damage(proxy,target,entry.damage,"magic",{origin:"script",attackType:0,damageType:"DAMAGE_TYPE_MAGIC",creditHero:hero.id,attack:false,ranged:true});
  match.emit("treantEyeDamage",{source:hero.id,target:target.id,amount});
 }
 if(match.frame>=entry.until)endRoot(match,hero,entry);
}
function aura(match,hero,entry,skill,art){
 const birth=ticks(art.nativeSequences.birth?.durationMs??0),stand=match.frame>=entry.begin+birth&&art.nativeSequences.stand;
 const begin=entry.begin+(stand?birth:0),sequence=stand?"stand":art.sequence;
 return {kind:"attachment",source:hero.id,target:entry.target,skill,model:art.model,attachment:art.attachment,sequence,loop:Boolean(stand),begin,until:entry.until,key:["treant",hero.id,entry.serial,sequence].join(":"),deathOnRemove:Boolean(art.nativeSequences.death)};
}

export const treantProtectorKit={
 target(slot){return ["unit","unit","unit-or-point","none",null,"point"][slot];},
 abilityAvailable(match,hero,slot){return slot!==5||upgraded(match,hero);},
 canCast(match,hero,slot,target){
  if(slot===3||slot===5)return !target;
  if(slot===2&&!target)return true;
  if(!alive(target)||target.invulnerable||isLocustUnit(match,target)||isWardUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(slot===0)return target.team===hero.team&&target.kind!=="structure"&&isOrganicUnit(match,target)&&!isMagicImmune(match,target);
  if(slot===1)return target.team!==hero.team&&target.kind!=="structure"&&!isMagicImmune(match,target);
  return slot===2&&target.team===hero.team;
 },
 onCastStart(match,hero,order){return order.arg!==5||Boolean(treeAt(match,worldPoint(order.x,order.y)));},
 onCast(match,hero,order,rank){
  if(order.arg===0)guise(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)seed(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)armor(match,hero,order,rank);
  if(order.arg===3)roots(match,hero,rank);
  if(order.arg===5)eye(match,hero,order);
 },
 onBeforeLifeDamage(match,source,target,amount){
  for(const hero of owners(match))for(const entry of hero.skillState.treantProtector?.armors??[])absorb(match,hero,entry,target,amount);
 },
 onSpellEffect(match,caster){
  for(const hero of owners(match))for(const entry of hero.skillState.treantProtector?.guises??[])if(!entry.complete&&entry.target===caster.id&&!entry.self)endGuise(match,hero,entry);
 },
 onAttackStart(match,attacker){
  for(const hero of owners(match))for(const entry of hero.skillState.treantProtector?.guises??[])if(!entry.complete&&entry.target===attacker.id)endGuise(match,hero,entry);
 },
 onUnitDeath(match,killer,unit){
  for(const hero of owners(match)){
   const current=hero.skillState.treantProtector;
   if(!current)continue;
   for(const entry of current.guises)if(!entry.complete&&entry.target===unit.id)endGuise(match,hero,entry);
   for(const entry of current.armors)if(!entry.complete&&entry.target===unit.id)endArmor(match,entry);
   for(const entry of current.seeds)if(!entry.complete&&entry.target===unit.id)endSeed(match,entry);
   for(const entry of current.roots)if(!entry.complete&&entry.target===unit.id)endRoot(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState.treantProtector;
  if(!current)return;
  for(const entry of current.refunds)if(match.frame>=entry.at)heal(match.units.get(entry.target),entry.amount);
  for(const entry of current.guises)updateGuise(match,hero,entry);
  for(const entry of current.seeds)pulse(match,hero,entry);
  for(const entry of current.armors){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)){endArmor(match,entry);continue;}
   if(match.frame>=entry.next){
    entry.next+=ticks(1000);
    match.emit("treantArmorRegen",{source:hero.id,target:target.id,skill:2,amount:heal(target,entry.heal)});
   }
   if(match.frame>=entry.until)endArmor(match,entry);
  }
  updateEyes(match,hero,current);
  for(const entry of current.roots)updateRoot(match,hero,entry);
  if(current.missiles.length)current.missiles=current.missiles.filter(entry=>moveMissile(match,hero,entry));
  if(current.refunds.length)current.refunds=current.refunds.filter(entry=>entry.at>match.frame);
  if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
  for(const name of ["guises","armors","seeds","roots"])if(current[name].length)current[name]=current[name].filter(entry=>!entry.complete);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||hero.windup||isHexed(match,hero)||isPaused(match,hero))return null;
  if(alive(target)&&match.visibleTo(hero.team,target)){
   if(within(hero,target,ability(match,3).radius)&&match.canCast(hero,3))return {actor:hero.actor,type:"cast",arg:3,target:0};
   if(within(hero,target,match.rank(hero,1).castRange??0)&&match.canCast(hero,1,target))return {actor:hero.actor,type:"cast",arg:1,target:target.id};
  }
  const ally=match.players.find(value=>alive(value)&&value.team===hero.team&&value.hp*4<value.maxHp*3&&match.canCast(hero,2,value));
  if(ally)return {actor:hero.actor,type:"cast",arg:2,target:ally.id};
  if(hero.hp*2<hero.maxHp&&match.canCast(hero,0,hero)&&nearTree(match,hero,ability(match,0)))return {actor:hero.actor,type:"cast",arg:0,target:hero.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.treantProtector;
  if(!current)return [];
  const result=[];
  for(const entry of current.effects){
   const art=ability(match,entry.slot).art;
   result.push({kind:"attachment",source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:art.sequence,loop:false,begin:entry.begin,until:entry.until,key:["treant",hero.id,entry.serial].join(":")});
  }
  for(const entry of current.missiles)result.push({kind:"projectile",source:hero.id,target:0,skill:1,model:ability(match,1).missile.model,sequence:"stand",loop:true,begin:entry.begin,x:entry.x,y:entry.y,height:ability(match,1).missile.defaultFlyHeight,facingMilliRadians:entry.facing,key:["treant",hero.id,entry.serial].join(":")});
  for(const entry of current.seeds)if(!entry.complete)result.push(aura(match,hero,entry,1,ability(match,1).slowArt));
  for(const entry of current.roots)if(!entry.complete)result.push(aura(match,hero,entry,3,ability(match,3).art));
  return result;
 }
};
