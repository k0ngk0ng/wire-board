import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {clearQueuedOrders}from "../order-queue.mjs";
import {isHexed,isPaused}from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.chen??={sequence:0,watches:[],slows:[],effects:[],returns:[],markers:[],limits:[]};
}
function ability(match,slot){return match.data.abilities[slot===5?"A2MC":match.data.heroes.chen.abilities[slot]];}
function upgraded(match,hero){return Boolean(hero.inventory?.some(value=>value&&ability(match,3).scepter.itemIds.includes(value.id)));}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function ancient(match,unit){return unit.kind==="roshan"||unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient");}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function owned(hero,unit){return unit.ownerActor===hero.actor||unit.ownerHeroId===hero.id;}
function buff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function burst(match,hero,target,slot,caster=false){
 const current=state(hero),art=caster?ability(match,slot).casterArt:ability(match,slot).art;
 current.effects.push({slot,target:target.id,begin:match.frame,until:match.frame+ticks(art.modelDurationMs),serial:++current.sequence,caster});
}
function penitence(match,hero,order,rank){
 const target=match.units.get(order.target),current=state(hero),definition=ability(match,0);
 burst(match,hero,hero,0,true);
 current.watches.push({target:target.id,rank:rank.rank,until:match.frame+ticks(rank.watchMs),disabled:false});
 launchSpellProjectile(match,hero,order,rank,{homing:definition.projectile.homing,disjointable:true,blocked:captureSpellBlock(match,hero,target,0)});
}
function observeDamage(match,hero,source,target,amount){
 const entries=hero.skillState?.chen?.watches;
 if(!entries?.length||!source)return;
 const definition=ability(match,0);
 if(amount<=definition.thresholdHundredths)return;
 for(const watch of entries){
  if(watch.disabled||watch.target!==target.id||watch.until<=match.frame)continue;
  const rank=definition.levels[watch.rank-1],extra=Math.floor(amount*rank.damageBasisPoints/10000);
  watch.disabled=true;
  try{
   const applied=match.damage(source,target,extra,"pure",definition.damageProfile);
   match.emit("chenPenitenceDamage",{source:source.id,target:target.id,skill:0,owner:hero.id,amount:applied,damageHundredths:amount,rank:watch.rank});
  }finally{watch.disabled=false;}
 }
}
function endSlow(match,entry){
 if(entry.complete)return;
 entry.complete=true;
 const target=match.units.get(entry.target);
 if(!target?.skillState)return;
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==entry.buff||value.serial!==entry.serial||value.source!==entry.source);
 target.skillState.buffs=(target.skillState.buffs??[]).filter(value=>value!==entry.buff);
}
function applyPenitence(match,hero,target,hit,rank){
 if(hit.blocked||!alive(target)||target.invulnerable||isMagicImmune(match,target))return;
 const current=state(hero),definition=ability(match,0);
 for(const old of current.slows)if(old.target===target.id)endSlow(match,old);
 const duration=target.kind==="hero"?rank.durationMs:rank.unitDurationMs;
 const entry={source:hero.id,target:target.id,slot:0,serial:++current.sequence,begin:match.frame,until:match.frame+ticks(duration),buff:definition.buff,complete:false};
 buff(target,definition.buff);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:definition.id,buff:entry.buff,serial:entry.serial,until:entry.until,moveBasisPoints:rank.moveSlowBasisPoints});
 current.slows.push(entry);
}
function testOfFaith(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const definition=ability(match,1),damage=match.random(rank.minimum,rank.maximum),applied=match.damage(hero,target,damage*100,"pure",definition.damageProfile);
 burst(match,hero,target,1);
 match.emit("chenFaithDamage",{source:hero.id,target:target.id,skill:1,rank:rank.rank,amount:applied,textTarget:target.id,text:String(damage),floatingText:definition.floatingText});
}
function persuaded(match,hero){
 const definition=ability(match,2),eligible=[];
 for(const target of match.units.values()){
  if(!alive(target)||target.kind==="hero"||!owned(hero,target)||isLocustUnit(match,target))continue;
  if(definition.excludedTypes.includes(match.blueprint(target).id)||!hasUnitAbility(match,target,definition.nativeAbilities[0]))continue;
  if(definition.levels.some(rank=>hasUnitAbility(match,target,rank.lifeAbility)))eligible.push(target);
 }
 return eligible.sort((a,b)=>a.id-b.id);
}
function transport(match,hero,target,destination){
 const moved=match.transport(target,destination.x,destination.y);
 if(moved){match.unitBodies.invalidate();match.vision.update(match,true);}
 match.emit("chenRecall",{source:hero.id,target:target.id,skill:5,moved,x:target.x,y:target.y});
}
function scheduleReturn(match,hero,target,rank,toHero){
 const current=state(hero);
 current.returns.push({serial:++current.sequence,slot:5,target:target.id,toHero,begin:match.frame,until:match.frame+ticks(rank.delayMs),complete:false});
}
function recall(match,hero,target,rank){
 const definition=ability(match,5);
 if(target===hero){
  const units=persuaded(match,hero);
  while(units.length){
   const [unit]=units.splice(match.random(0,units.length-1),1);
   scheduleReturn(match,hero,unit,rank,true);
  }
 }else if(target.kind==="hero"){
  if(!match.isHelpDisabled?.(target.actor))scheduleReturn(match,hero,target,rank,false);
 }else if(owned(hero,target))transport(match,hero,target,worldPoint(...definition.destinations[hero.team]));
}
function finishReturn(match,hero,entry){
 if(entry.complete||entry.until>match.frame)return;
 entry.complete=true;
 const target=match.units.get(entry.target),definition=ability(match,5);
 if(!alive(target))return;
 if((target.skillState?.nativeBooleans?.[definition.preventKey]??target.nativeBooleans?.[definition.preventKey])||hasUnitAbility(match,target,definition.preventMarker)){
  match.emit("chenRecallBlocked",{source:hero.id,target:target.id,skill:5});
  return;
 }
 target.skillState??={};
 target.skillState.nativeIntegers??={};
 target.skillState.nativeIntegers[definition.transportKey]=1;
 state(hero).markers.push({target:target.id,at:match.frame+ticks(definition.markerMs)});
 transport(match,hero,target,entry.toHero?hero:worldPoint(...definition.destinations[hero.team]));
}
function control(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,2))return;
 const definition=ability(match,2),current=state(hero);
 const proxy=match.spawnSummoned(hero,definition.proxy,[target.x/fixed,target.y/fixed],{ability:definition.castAbility});
 proxy.idleAggro=false;
 proxy.nativeAbilities=[definition.castAbility];
 proxy.skillState??={};
 proxy.skillState.nativeAbilityLevels={[definition.castAbility]:rank.rank};
 const original=match.blueprint(target);
 if((definition.highLevels[original.id]??0)>rank.maxLevel||!isOrganicUnit(match,target))return;
 if(target.kind==="neutral"){
  const record=match.neutrals.state.units.find(value=>value.id===target.id&&value.token===target.token);
  if(record){record.alive=false;record.hp=0;}
 }
 match.clearOrder(target);
 clearQueuedOrders(target);
 const unit=structuredClone(original),granted=[rank.lifeAbility,...definition.nativeAbilities];
 if(!hasUnitAbility(match,target,rank.lifeAbility)){
  unit.hp+=rank.bonusLife;
  target.maxHp+=rank.bonusLife*100;
  target.hp=Math.min(target.hp+rank.bonusLife*100,target.maxHp);
 }
 unit.nativeAbilityIds=[...new Set([...(unit.nativeAbilityIds??[]),...granted])];
 Object.assign(target,{kind:"summoned",team:hero.team,ownerActor:hero.actor,ownerHeroId:hero.id,owner:hero.id,playerColor:hero.playerColor,ability:definition.id,definition:unit,controllable:true,bornAt:match.frame,order:{type:"hold"},idleAggro:true,mana:target.maxMana});
 buff(target,rank.lifeBuff);
 const permanent=target.skillState.nativePermanentAbilities??={};
 for(const code of granted)permanent[code]=true;
 current.limits.push({capacity:rank.capacity,at:match.frame+1});
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 burst(match,hero,target,2);
 match.emit("chenPersuade",{source:hero.id,target:target.id,skill:2,proxy:proxy.id,rank:rank.rank,capacity:rank.capacity});
}
function limit(match,hero,entry){
 const group=persuaded(match,hero);
 while(group.length>entry.capacity){
  const [target]=group.splice(match.random(0,group.length-1),1);
  match.killNoReward(null,target,"chen-persuasion-limit");
 }
}
function handOfGod(match,hero,rank){
 const definition=ability(match,3),[left,bottom,right,top]=definition.heroBounds;
 for(const target of match.units.values()){
  if(!alive(target)||target.team!==hero.team||isLocustUnit(match,target))continue;
  const player=target.kind==="hero";
  if(player){
   if(target.hp<=definition.heroThresholdHundredths||target.x<left||target.x>right||target.y<bottom||target.y>top)continue;
  }else if(!owned(hero,target)||match.blueprint(target).id===definition.excludedType)continue;
  const amount=player?Math.min(rank.heal*100,target.maxHp-target.hp):target.maxHp-target.hp;
  target.hp+=amount;
  burst(match,hero,target,3);
  match.emit("chenHandOfGod",{source:hero.id,target:target.id,skill:3,amount,rank:rank.rank});
 }
}
function visual(match,hero,entry,attachment=null){
 const definition=ability(match,entry.slot),art=entry.caster?definition.casterArt:definition.art;
 const birth=ticks(art.nativeSequences.birth?.durationMs??0),stand=Boolean(attachment&&art.nativeSequences.stand&&match.frame>=entry.begin+birth);
 return {kind:"attachment",key:["chen",hero.id,entry.serial,attachment??art.attachment,stand?"stand":"initial"].join(":"),skill:entry.slot,source:hero.id,target:entry.target,model:art.model,attachment:attachment??art.attachment,sequence:stand?"stand":art.sequence,begin:entry.begin+(stand?birth:0),until:entry.until,loop:stand,deathOnRemove:Boolean(art.nativeSequences.death&&(entry.slot===5||stand))};
}

export const chenKit={
 target(slot){return slot===3?"none":"unit";},
 abilityAvailable(match,hero,slot){return slot!==5||Boolean(hero.skills?.[1]&&!illusion(hero));},
 onLearn(match,hero,slot){
  if(slot!==1||illusion(hero))return;
  const id=ability(match,5).id;
  buff(hero,id);
  hero.skillState.nativeAbilityLevels??={};
  hero.skillState.nativeAbilityLevels[id]=hero.skills[1];
  hero.skillState.nativePermanentAbilities??={};
  hero.skillState.nativePermanentAbilities[id]=true;
 },
 modifyRank(match,hero,slot,rank){
  if(!rank.rank||slot!==2&&slot!==3||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,slot).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==2&&slot!==3||!upgraded(match,hero))return;
  const native=match.data.abilities[ability(match,slot).scepter.ability];
  return {name:native.name,icon:native.icon,hotkey:native.hotkey,description:native.description};
 },
 canCast(match,hero,slot,target){
  if(slot===3)return !target;
  if(!alive(target)||target.kind==="structure"||target.invulnerable||isLocustUnit(match,target)||isWardUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(slot===5)return target.team===hero.team&&!illusion(hero);
  if(target.team===hero.team)return false;
  if(slot===2){
   if(target.kind==="hero"||illusion(target)||target.kind==="roshan"||!isOrganicUnit(match,target))return false;
   if(!upgraded(match,hero)&&(ancient(match,target)||isMagicImmune(match,target)))return false;
   return (ability(match,2).highLevels[match.blueprint(target).id]??0)<=match.rank(hero,2).maxLevel;
  }
  if(isMagicImmune(match,target))return false;
  return slot===0?isOrganicUnit(match,target):slot===1&&!ancient(match,target);
 },
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target);
  if(order.arg===0)penitence(match,hero,order,rank);
  if(order.arg===1)testOfFaith(match,hero,target,rank);
  if(order.arg===2)control(match,hero,target,rank);
  if(order.arg===3)handOfGod(match,hero,rank);
  if(order.arg===5)recall(match,hero,target,rank);
 },
 onImpact(match,hero,target,hit,rank){if(hit.skill===0)applyPenitence(match,hero,target,hit,rank);},
 onSpellEffect(match,caster,event){
  if(!event.target||!ability(match,5).cancelSpells.includes(event.ability))return;
  for(const hero of match.players)if(hero?.key==="chen")for(const entry of hero.skillState.chen?.returns??[])if(entry.target===event.target)entry.complete=true;
 },
 onBeforeLifeDamage(match,source,target,amount){
  for(const hero of match.players)if(hero?.key==="chen")observeDamage(match,hero,source,target,amount);
 },
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   const current=hero?.skillState?.chen;
   if(!current)continue;
   for(const entry of current.slows)if(entry.target===unit.id)endSlow(match,entry);
   for(const entry of current.returns)if(entry.target===unit.id)entry.complete=true;
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.chen;
  if(!current)return;
  for(const entry of current.slows){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)||match.frame>=entry.until||!hasUnitAbility(match,target,entry.buff)||isMagicImmune(match,target))endSlow(match,entry);
  }
  for(const entry of current.returns)finishReturn(match,hero,entry);
  for(const entry of current.markers)if(match.frame>=entry.at){
   const target=match.units.get(entry.target);
   if(target?.skillState?.nativeIntegers)target.skillState.nativeIntegers[ability(match,5).transportKey]=2;
  }
  for(const entry of current.limits)if(match.frame>=entry.at)limit(match,hero,entry);
  for(const key of ["watches","effects"])if(current[key].length)current[key]=current[key].filter(value=>value.until>match.frame);
  for(const key of ["slows","returns"])if(current[key].length)current[key]=current[key].filter(value=>!value.complete);
  for(const key of ["limits","markers"])if(current[key].length)current[key]=current[key].filter(value=>value.at>match.frame);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||hero.windup||isPaused(match,hero)||isHexed(match,hero))return null;
  if(match.canCast(hero,3)&&match.players.some(unit=>alive(unit)&&unit.team===hero.team&&unit.hp*2<unit.maxHp))return {actor:hero.actor,type:"cast",arg:3,target:0};
  if(!alive(target))return null;
  for(const slot of [2,0,1])if(match.canCast(hero,slot,target)&&squared(hero,target)<=(match.rank(hero,slot).castRange*fixed)**2)return {actor:hero.actor,type:"cast",arg:slot,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.chen;
  if(!current)return [];
  const result=current.effects.map(value=>visual(match,hero,value));
  for(const entry of current.slows)if(!entry.complete)for(const attachment of ability(match,0).attachments)result.push(visual(match,hero,entry,attachment));
  for(const entry of current.returns)if(!entry.complete)result.push(visual(match,hero,entry));
  return result;
 }
};
