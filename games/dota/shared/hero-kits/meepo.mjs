import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {setAbilityCooldown}from "../cooldowns.mjs";
import {nativeAttributeAdjustments}from "../native-attributes.mjs";
import {isHexed,isPaused,applyRoot}from "../status.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {isInvisible}from "../detection.mjs";
import {slowModifiers,speedModifiers}from "../skill-modifiers.mjs";

const unitProfiles=new WeakMap();

function state(hero){
 hero.skillState??={};
 return hero.skillState.meepo??={sequence:0,clones:[],scepter:false,lastXp:{},nextXp:0,nextSkills:0,nextAttributes:0,deadAt:null,scaled:false,missiles:[],roots:[],strikes:[],effects:[],animations:[]};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.meepo.abilities[slot]];}
function active(hero){return Boolean(hero&&!hero.illusion&&!hero.isIllusion);}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function clones(match,hero){return (hero.skillState?.meepo?.clones??[]).map(id=>match.units.get(id)).filter(Boolean);}
function copyOf(hero,unit){return unit?.kind==="summoned"&&unit.ownerHeroId===hero.id&&unit.ownerActor===hero.actor&&Boolean(unit.skillState?.meepoClone);}
function marker(unit,code){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(code))unit.skillState.buffs.push(code);
}
function removeMarker(unit,code){if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==code);}
function resistant(match,base){
 let result=unitProfiles.get(base);
 if(result)return result;
 const resistance=ability(match,3).resistance;
 result={...base,spellResistances:[...(base.spellResistances??[]),{ability:resistance.book,damageTakenBasisPoints:resistance.damageTakenBasisPoints}]};
 unitProfiles.set(base,result);
 return result;
}
function cloneBoot(match,hero,unit){
 const id=ability(match,3).bootPriority.find(code=>hero.inventory.some(entry=>entry?.id===code));
 if(id===unit.inventory[0]?.id)return;
 unit.inventory[0]=id?match.itemRules.newEntry(id,(match.frame-match.started)*50):null;
 unit.bag=id?[match.itemIds.indexOf(id)]:[];
}
function updateCopy(match,hero,unit){
 const source=match.data.heroes.meepo,definition=unit.definition,record=unit.skillState.meepoClone;
 const gear=match.itemRules.effects(unit),base=nativeAttributeAdjustments(hero),owner=hero.skillState.meepo.scepter?match.stats(hero):null;
 const shared=ability(match,3).sharedStatsBasisPoints,extra=hero.attributeRank*(source.attributeAbility?.bonus??0);
 for(const key of ["STR","AGI","INT"]){
  const raw=source.attributesLevel1[key]+Math.floor(source.attributeGainHundredths[key]*(hero.level-1)/100)+base[key];
  const bonus=owner?Math.trunc((owner[key]-raw-extra)*shared/10000):0;
  const itemKey={STR:"strength",AGI:"agility",INT:"intelligence"}[key];
  record[key]=raw+bonus+extra+(gear[itemKey]??0)+(gear.all??0);
 }
 const hp=(source.baseHp+source.hpPerStrength*record.STR+(gear.hp??0))*100;
 const mana=(source.baseMana+source.manaPerIntelligence*record.INT+(gear.mana??0))*100;
 if(unit.hp>0)unit.hp=Math.max(1,Math.min(hp,unit.hp+hp-unit.maxHp));
 unit.mana=Math.max(0,Math.min(mana,unit.mana+mana-unit.maxMana));
 unit.maxHp=hp;
 unit.maxMana=mana;
 const original=ability(match,3).clone;
 definition.attackMin=original.attackMin+record.AGI+(gear.damage??0);
 definition.attackMax=original.attackMax+record.AGI+(gear.damage??0);
 definition.moveSpeed=original.moveSpeed+(gear.moveSpeed??0);
 definition.armorHundredths=source.armorBaseHundredths+record.AGI*source.armorPerAgilityHundredths+(gear.armor??0)*100;
 definition.hpRegenHundredths=original.hpRegenHundredths+record.STR*3+(gear.hpRegenHundredths??0);
 definition.manaRegenHundredths=Math.round((original.manaRegenHundredths+record.INT*4)*(10000+(gear.manaRegenBasisPoints??0))/10000);
 record.attackSpeed=record.AGI*100+(gear.attackSpeedBasisPoints??0);
}
function shareExperience(match,hero,units){
 const current=state(hero);
 if(hero.hp<=100)return;
 const party=[hero,...units];
 let earned=0;
 for(const member of party)earned+=Math.max(0,member.xp-(current.lastXp[member.id]??member.xp));
 const total=(current.lastXp[hero.id]??hero.xp)+earned;
 if(total>hero.xp)match.giveExperience(hero,total-hero.xp);
 for(const member of party){
  member.xp=hero.xp;
  member.level=hero.level;
  current.lastXp[member.id]=member.xp;
 }
}
function copySkills(hero,unit){
 unit.skills=[...hero.skills];
 unit.level=hero.level;
 unit.attributeRank=hero.attributeRank;
}
function addCopy(match,hero){
 const current=state(hero),definition=ability(match,3);
 if(!active(hero)||current.clones.length>=definition.cloneKeys.length)return;
 if(!current.clones.length){
  current.nextXp=match.frame+ticks(definition.xpMs);
  current.nextSkills=match.frame+ticks(definition.skillsMs);
  current.nextAttributes=match.frame+ticks(definition.attributesMs);
  current.lastXp[hero.id]=hero.xp;
 }else shareExperience(match,hero,clones(match,hero));
 const body={...resistant(match,definition.clone),experience:0,bountyMin:0,bountyMax:0};
 const unit=match.spawnSummoned(hero,body,[hero.x/fixed,hero.y/fixed],{ability:current.scepter?definition.scepter.ability:definition.id,controllable:true});
 const key=definition.cloneKeys[current.clones.length];
 unit.skillState??={};
 unit.skillState.meepoClone={key,cast:null};
 Object.assign(unit,{properName:hero.properName,inventory:Array(6).fill(null),itemCooldowns:{},bag:[],gold:0,xp:hero.xp,cooldowns:[0,0,0,0],facing:0});
 copySkills(hero,unit);
 current.clones.push(unit.id);
 current.lastXp[unit.id]=hero.xp;
 match.retainScriptUnit(unit.id,"meepo:"+hero.id+":"+key);
 cloneBoot(match,hero,unit);
 updateCopy(match,hero,unit);
 unit.hp=unit.maxHp;
 unit.mana=unit.maxMana;
 match.emit("meepoDivide",{source:hero.id,target:unit.id,skill:3,cloneKey:key,scepter:current.scepter});
}
function inventory(match,hero){
 if(hero?.key!=="meepo"||!active(hero))return;
 const current=state(hero),definition=ability(match,3);
 if(!current.scepter&&hero.inventory.some(item=>item&&definition.scepter.itemIds.includes(item.id))){
  current.scepter=true;
  addCopy(match,hero);
 }
 for(const unit of clones(match,hero)){
  cloneBoot(match,hero,unit);
  updateCopy(match,hero,unit);
 }
}
function share(match,hero,current,units){
 const definition=ability(match,3);
 if(current.nextXp<=match.frame){
  current.nextXp+=ticks(definition.xpMs);
  shareExperience(match,hero,units);
 }
 if(current.nextSkills<=match.frame){
  current.nextSkills+=ticks(definition.skillsMs);
  for(const unit of units)copySkills(hero,unit);
 }
 if(current.nextAttributes<=match.frame){
  current.nextAttributes+=ticks(definition.attributesMs);
  if(hero.hp>100)for(const unit of units)updateCopy(match,hero,unit);
 }
}
function dieTogether(match,hero,killer,victim){
 const current=state(hero);
 if(current.deadAt!==null||!current.clones.length)return;
 current.deadAt=match.frame;
 current.scaled=false;
 const units=clones(match,hero);
 for(const unit of units){
  unit.skillState.meepoClone.cast=null;
  if(unit!==victim&&alive(unit))match.killNoReward(null,unit,"meepo-shared-life");
 }
 if(victim!==hero&&alive(hero)){
  if(killer){
   hero.hp=0;
   match.death(killer,hero);
  }else match.killNoReward(null,hero,"meepo-shared-life");
 }
}
function updateRevival(match,hero,current,units){
 if(current.deadAt===null)return;
 if(!current.scaled&&hero.respawn>current.deadAt){
  current.scaled=true;
  if(hero.skills[3]&&!hero.aegisPosition){
   const elapsed=(hero.respawn-current.deadAt)*50;
   hero.respawn=current.deadAt+ticks(Math.floor(elapsed*ability(match,3).respawnBasisPoints/10000000)*1000);
  }
 }
 let destination=hero;
 if(!alive(hero)){
  if(hero.respawn>=match.frame||(match.frame-match.started)%ticks(match.data.rules.heroRespawn.pollMs)!==0)return;
  destination=hero.aegisPosition?{x:hero.aegisPosition[0],y:hero.aegisPosition[1]}:worldPoint(...ability(match,3).respawnCenters[hero.team]);
 }
 for(const unit of units){
  Object.assign(unit,{hp:unit.maxHp,mana:unit.maxMana,deathNotified:false,idleAggro:true,stunUntil:0,slowUntil:0,order:{type:"hold"},target:0,nextAttack:match.frame});
  match.forcePosition(unit,destination.x,destination.y);
 }
 current.deadAt=null;
 current.scaled=false;
 match.emit("meepoRevive",{source:hero.id,skill:3,clones:units.map(unit=>unit.id)});
}
function copyExperience(match,hero,killer,victim,context){
 if(!alive(hero)||!killer||context?.noRewards||victim.team===hero.team||killer.team===victim.team||!["hero","creep"].includes(victim.kind)||within(hero,victim,1300))return;
 const recipient=clones(match,hero).find(unit=>alive(unit)&&within(unit,victim,1300));
 if(!recipient)return;
 recipient.xp+=victim.kind==="hero"?100+50*victim.level:match.blueprint(victim).experience??(victim.role==="ranged"?41:62);
}
function targetAllowed(match,hero,command,target){
 if(command===0)return !target;
 if(command!==1)return false;
 return !target||alive(target)&&target.kind!=="structure"&&!isLocustUnit(match,target)&&isOrganicUnit(match,target)&&match.visibleTo(hero.team,target);
}
function spellVisual(match,hero,source,slot,target,point=null){
 const current=state(hero),art=point?ability(match,slot).groundArt:ability(match,slot).art;
 current.effects.push({slot,source:source.id,target:target?.id??0,serial:++current.sequence,x:point?.x??target.x,y:point?.y??target.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}
function clamp(match,point){
 const definition=ability(match,0),[left,bottom,right,top]=definition.bounds,margin=definition.margin*fixed;
 return {x:Math.max(left+margin,Math.min(right-margin,point.x)),y:Math.max(bottom+margin,Math.min(top-margin,point.y))};
}
function net(match,hero,source,order){
 const definition=ability(match,0),current=state(hero),origin=clamp(match,source),destination=clamp(match,worldPoint(order.x,order.y));
 const angle=Math.atan2(destination.y-origin.y,destination.x-origin.x);
 const missile=match.spawnSummoned(hero,definition.missile,[origin.x/fixed,origin.y/fixed],{ability:definition.id});
 missile.definition.modelScale=String(definition.scale);
 missile.idleAggro=false;
 missile.pathingDisabled=true;
 missile.facing=0;
 current.missiles.push({id:missile.id,source:source.id,dx:Math.round(definition.step*fixed*Math.cos(angle)),dy:Math.round(definition.step*fixed*Math.sin(angle)),destination,nextMs:match.frame*50+definition.periodMs,complete:false});
}
function clearRoot(match,entry){
 if(entry.complete)return;
 entry.complete=true;
 const target=match.units.get(entry.target),definition=ability(match,0);
 if(!target?.skillState)return;
 target.skillState.roots=(target.skillState.roots??[]).filter(value=>value.ability!==definition.proxyAbility||value.source!==entry.source);
 if(!target.skillState.roots.some(value=>value.buff===definition.buff))removeMarker(target,definition.buff);
}
function netHit(match,hero,entry,missile,atMs){
 const current=state(hero),definition=ability(match,0);
 for(const target of match.units.values()){
  if(target.team===hero.team||target.hp<=definition.minimumLifeHundredths||target.kind==="structure"||target.invulnerable||!within(target,missile,definition.radius))continue;
  if(match.blueprint(target).id===definition.excludedType||isMagicImmune(match,target)||isLocustUnit(match,target)||hasUnitAbility(match,target,definition.excludedMarker))continue;
  if((isInvisible(match,target)||definition.hiddenAbilities.some(code=>hasUnitAbility(match,target,code)))&&!match.visibleTo(hero.team,target))continue;
  const proxy=match.spawnSummoned(target,definition.proxy,[missile.x/fixed,missile.y/fixed],{ability:definition.proxyAbility});
  proxy.idleAggro=false;
  proxy.nativeAbilities=[definition.proxyAbility];
  const duration=target.kind==="hero"?definition.rootMs:definition.unitRootMs;
  for(const prior of current.roots)if(prior.target===target.id)clearRoot(match,prior);
  if(!applyRoot(match,target,duration,definition.buff,{source:entry.source,ability:definition.proxyAbility,disableAttack:false}))continue;
  current.roots.push({slot:0,serial:++current.sequence,source:entry.source,target:target.id,begin:match.frame,until:match.frame+ticks(duration),complete:false});
  match.emit("meepoEarthbind",{source:entry.source,target:target.id,skill:0,atMs,proxy:proxy.id});
 }
}
function stepNet(match,hero,entry){
 const missile=match.units.get(entry.id),definition=ability(match,0);
 if(!alive(missile)){entry.complete=true;return;}
 const atMs=entry.nextMs;
 entry.nextMs+=definition.periodMs;
 missile.x+=entry.dx;
 missile.y+=entry.dy;
 if(squared(missile,entry.destination)>=definition.arrivalSquared*fixed*fixed)return;
 Object.assign(missile,entry.destination);
 netHit(match,hero,entry,missile,atMs);
 match.killNoReward(null,missile,"earthbind-impact");
 entry.complete=true;
}
function beginPoof(match,hero,source){
 const definition=ability(match,1),until=match.frame+ticks(definition.animationRepeatMs);
 source.animationOverride={sequence:definition.poofSequence,begin:match.frame,until};
 state(hero).animations.push({source:source.id,at:until});
}
function destination(match,hero,source,order){
 const definition=ability(match,1),selected=match.units.get(order.target);
 const eligible=unit=>unit&&unit.hp>definition.minimumLifeHundredths&&(unit===hero||copyOf(hero,unit));
 if(eligible(selected))return selected;
 const point=selected??worldPoint(order.x,order.y);
 let best=null,gap=Number.MAX_SAFE_INTEGER;
 for(const candidate of [hero,...clones(match,hero)]){
  if(!eligible(candidate))continue;
  const current=squared(candidate,point);
  if(current<gap){best=candidate;gap=current;}
 }
 return best;
}
function poof(match,hero,source,order,rank){
 const definition=ability(match,1),target=destination(match,hero,source,order);
 if(!target)return;
 const start={x:source.x,y:source.y},end={x:target.x,y:target.y};
 spellVisual(match,hero,source,1,null,start);
 spellVisual(match,hero,source,1,null,end);
 match.forcePosition(source,end.x,end.y);
 for(const [phase,point]of [start,end].entries())for(const victim of match.units.values()){
  if(!alive(victim)||victim.team===source.team||victim.kind==="structure"||!within(victim,point,definition.radius)||isLocustUnit(match,victim)||hasUnitAbility(match,victim,definition.excludedMarker))continue;
  spellVisual(match,hero,source,1,victim);
  const amount=match.damage(source,victim,rank.damage*100,"magic",definition.damageProfile);
  match.emit("meepoPoofDamage",{source:source.id,target:victim.id,rank:rank.rank,skill:1,phase,amount});
 }
 match.emit("meepoPoof",{source:source.id,target:target.id,rank:rank.rank,skill:1,x:end.x,y:end.y});
}
function syncPoison(match,hero,target){
 if(!target)return;
 const active=state(hero).strikes.filter(value=>!value.complete&&value.target===target.id),definition=ability(match,2);
 target.skillState??={};
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.ability!==definition.id);
 if(!active.length){removeMarker(target,definition.buff);return;}
 marker(target,definition.buff);
 target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff,stackGroup:definition.buff,until:Math.max(...active.map(value=>value.until)),moveBasisPoints:active.reduce((sum,value)=>sum+definition.levels[value.rank-1].moveSlowBasisPoints,0)});
}
function geostrike(match,hero,source,target,hit){
 if(source!==hero&&!copyOf(hero,source)||!source.skills?.[2]||!alive(target)||hit.miss||hit.secondary||target.team===hero.team||target.kind==="structure"||isMagicImmune(match,target)||!isOrganicUnit(match,target)||isLocustUnit(match,target))return;
 const current=state(hero),definition=ability(match,2),rank=definition.levels[source.skills[2]-1];
 const prior=current.strikes.find(value=>!value.complete&&value.source===source.id&&value.target===target.id);
 if(prior){prior.until=match.frame+ticks(rank.durationMs);prior.rank=rank.rank;}
 else current.strikes.push({serial:++current.sequence,source:source.id,target:target.id,slot:2,rank:rank.rank,begin:match.frame,next:match.frame+ticks(1000),until:match.frame+ticks(rank.durationMs),complete:false});
 syncPoison(match,hero,target);
 spellVisual(match,hero,source,2,target);
 match.emit("meepoGeostrike",{source:source.id,target:target.id,skill:2,rank:rank.rank});
}
function strikeTick(match,hero,entry){
 if(entry.complete)return;
 const definition=ability(match,2),target=match.units.get(entry.target),source=match.units.get(entry.source),rank=definition.levels[entry.rank-1];
 if(!alive(target)||!source||!hasUnitAbility(match,target,definition.buff)||isMagicImmune(match,target))entry.complete=true;
 else{
  if(match.frame>=entry.next&&entry.next<=entry.until){
   entry.next+=ticks(1000);
   const damageHundredths=rank.damagePerSecond*100;
   const amount=match.damage(source,target,damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_POISON",attack:false,ranged:false});
   match.emit("meepoGeostrikeTick",{source:source.id,target:target.id,skill:2,damageHundredths,amount});
  }
  if(match.frame>=entry.until)entry.complete=true;
 }
 if(entry.complete)syncPoison(match,hero,target);
}
function castable(match,hero,unit,command,op){
 if(!copyOf(hero,unit)||!unit.controllable||!alive(unit)||!alive(hero)||!unit.skills[command]||![0,1].includes(command))return false;
 if(unit.stunUntil>match.frame||isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit)||match.isSleeping(unit)||unit.cooldowns[command]>match.frame||match.tauntTarget(unit,op))return false;
 const rank=ability(match,command).levels[unit.skills[command]-1];
 if(unit.mana<rank.mana*100)return false;
 if(op.type==="unitAbilityTarget")return command===1&&Boolean(op.target)&&match.units.has(op.target)&&targetAllowed(match,hero,command,match.units.get(op.target));
 return op.type==="unitAbilityPoint"&&[op.x,op.y].every(value=>Number.isSafeInteger(value)&&value>=-8192&&value<=8191);
}
function updateCopyCast(match,hero,unit){
 const marker=unit.skillState.meepoClone,order=marker.cast;
 if(!order)return;
 if(unit.order?.meepoCast!==order.serial||!castable(match,hero,unit,order.arg,order)){
  marker.cast=null;
  if(unit.order?.meepoCast===order.serial)match.clearOrder(unit,"invalidated");
  return;
 }
 const definition=ability(match,order.arg),rank=definition.levels[order.rank-1];
 if(!order.at){
  const target=match.units.get(order.target)??worldPoint(order.x,order.y);
  if(!within(unit,target,rank.castRange)){
   if(unit.cursor>=unit.route.length||unit.nextPath<=match.frame){
    match.go(unit,Math.round(target.x/fixed),Math.round(target.y/fixed));
    unit.nextPath=match.frame+ticks(250);
   }
   return;
  }
  unit.route=[];
  unit.cursor=0;
  unit.facing=Math.round(Math.atan2(target.y-unit.y,target.x-unit.x)*1000);
  unit.actionAt=match.frame;
  unit.action=definition.animation||"stand";
  order.at=match.frame+ticks(unit.definition.castPointMs+rank.castTimeMs);
  match.beginSpellCast(unit,{ability:definition.id,slot:order.arg,target:order.target??0,kind:"hero",nativeRank:rank.rank});
  if(order.arg===1)beginPoof(match,hero,unit);
  return;
 }
 if(order.at>match.frame)return;
 marker.cast=null;
 unit.mana-=rank.mana*100;
 setAbilityCooldown(unit,order.arg,match.frame,match.frame+ticks(rank.cooldownMs));
 match.clearMotion(unit);
 match.emit("cast",{source:unit.id,target:order.target??0,skill:order.arg,ability:definition.id,nativeRank:rank.rank,x:order.x??0,y:order.y??0});
 match.notifySpellEffect(unit,{ability:definition.id,slot:order.arg,target:order.target??0,kind:"hero",nativeRank:rank.rank});
 if(order.arg===0)net(match,hero,unit,order);else poof(match,hero,unit,order,rank);
 match.endSpellCast(unit,"completed");
}
function ownedAbilities(match,hero,unit){
 if(!alive(hero)||!alive(unit)||match.hero(hero.actor)!==hero||match.units.get(unit.id)!==unit||!copyOf(hero,unit)||!unit.controllable||unit.team!==hero.team)return [];
 return [0,1].filter(command=>unit.skills[command]>0).map(command=>{
  const definition=ability(match,command);
  return {command,abilityId:definition.id,target:definition.target,rank:unit.skills[command],button:definition.button,until:unit.cooldowns[command]};
 });
}
function visual(match,entry,sustained=false){
 const definition=ability(match,entry.slot),art=entry.target?definition.art:definition.groundArt;
 const birth=ticks(art.nativeSequences.birth?.durationMs??0),stand=Boolean(sustained&&art.nativeSequences.stand&&match.frame>=entry.begin+birth),sequence=stand?"stand":art.sequence;
 return {kind:entry.target?"attachment":"ground",source:entry.source,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,key:["meepo",entry.source,entry.serial,sequence].join(":"),loop:stand,x:entry.x,y:entry.y,begin:entry.begin+(stand?birth:0),until:entry.until,deathOnRemove:Boolean(stand&&art.nativeSequences.death)};
}

export const meepoKit={
 target(slot){return ["point","unit-or-point","passive","passive"][slot];},
 canCast(match,hero,slot,target){return targetAllowed(match,hero,slot,target);},
 unitDefinition(match,hero,base){return resistant(match,base);},
 ownedAbilities,
 canOwnedTarget(match,hero,unit,descriptor,target){
  if(!target||match.units.get(target.id)!==target||descriptor?.command!==1||!ownedAbilities(match,hero,unit).some(value=>value.command===descriptor.command&&value.abilityId===descriptor.abilityId))return false;
  return targetAllowed(match,hero,descriptor.command,target);
 },
 ownedOrderBusy(match,hero,unit){return Boolean(copyOf(hero,unit)&&unit.skillState.meepoClone.cast&&unit.order?.meepoCast===unit.skillState.meepoClone.cast.serial);},
 onOwnedAbilityOrder(match,hero,unit,command,op){
  if(!op||!castable(match,hero,unit,command,op))return false;
  const serial=++state(hero).sequence;
  match.clearOrder(unit);
  unit.order={type:"hold",meepoCast:serial};
  unit.idleAggro=false;
  unit.skillState.meepoClone.cast={type:op.type,arg:command,target:op.target??0,x:op.x??0,y:op.y??0,serial,rank:unit.skills[command],at:0};
  updateCopyCast(match,hero,unit);
  return true;
 },
 onLearn(match,hero,slot){
  if(!active(hero))return;
  if(slot===3)addCopy(match,hero);
  for(const copy of clones(match,hero))copySkills(hero,copy);
 },
 onInventorySync(match,hero){inventory(match,hero);},
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!hero.skillState?.meepo?.scepter)return rank;
  return {...rank,nativeAbility:ability(match,3).scepter.ability,nativeRank:rank.rank};
 },
 modifyUnitStats(match,hero,unit,stats){
  if(!copyOf(hero,unit))return stats;
  const record=unit.skillState.meepoClone,definition=unit.definition;
  const speed=Math.max(2000,10000+(record.attackSpeed??0)+speedModifiers(unit,match.frame).attack-slowModifiers(unit,match.frame).attack);
  return {...stats,STR:record.STR,AGI:record.AGI,INT:record.INT,hp:unit.maxHp,mana:unit.maxMana,interval:Math.max(2,ticks(Math.round(definition.attackTimeMs*10000/speed))),windup:Math.max(1,ticks(Math.round(definition.attackPointMs*10000/speed)))};
 },
 modifySummonDamage(match,hero,source,target,amount,type){return type==="magic"&&copyOf(hero,target)?Math.floor(amount*75/100):amount;},
 onCastStart(match,hero,order){if(order.arg===1)beginPoof(match,hero,hero);},
 onCast(match,hero,order,rank){if(order.arg===0)net(match,hero,hero,order);if(order.arg===1)poof(match,hero,hero,order,rank);},
 onAllyAttackHit(match,hero,source,target,hit){geostrike(match,hero,source,target,hit);},
 onUnitDeath(match,killer,unit,context){
  for(const hero of match.players){
   const current=hero?.skillState?.meepo;
   if(!current)continue;
   if((unit===hero||copyOf(hero,unit))&&active(unit))dieTogether(match,hero,killer,unit);
   else if(current.clones.length)copyExperience(match,hero,killer,unit,context);
   for(const entry of current.roots)if(entry.target===unit.id)clearRoot(match,entry);
   for(const entry of current.strikes)if(entry.target===unit.id)entry.complete=true;
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.meepo;
  if(!current)return;
  if(current.clones.length){
   const units=clones(match,hero);
   updateRevival(match,hero,current,units);
   share(match,hero,current,units);
   for(const unit of units)if(unit.skillState.meepoClone.cast)updateCopyCast(match,hero,unit);
  }
  for(const entry of current.animations)if(entry.at<=match.frame){
   const source=match.units.get(entry.source),definition=ability(match,1);
   if(alive(source))source.animationOverride={sequence:definition.poofSequence,begin:match.frame,until:match.frame+ticks(definition.animationRepeatMs)};
  }
  for(const entry of current.missiles)while(!entry.complete&&entry.nextMs<=match.frame*50)stepNet(match,hero,entry);
  for(const entry of current.roots){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)||entry.until<=match.frame||!hasUnitAbility(match,target,ability(match,0).buff))clearRoot(match,entry);
  }
  for(const entry of current.strikes)strikeTick(match,hero,entry);
  for(const key of ["roots","strikes","missiles"])if(current[key].length)current[key]=current[key].filter(value=>!value.complete);
  if(current.animations.length)current.animations=current.animations.filter(value=>value.at>match.frame);
  if(current.effects.length)current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||!alive(target)||hero.windup||!match.visibleTo(hero.team,target))return null;
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,1,hero)&&within(hero,target,ability(match,1).radius))return {actor:hero.actor,type:"cast",arg:1,target:hero.id};
  const unit=clones(match,hero).find(copy=>alive(copy)&&!copy.windup&&!copy.skillState.meepoClone.cast&&copy.order?.target!==target.id&&match.canAttack(copy,target,true));
  return unit?{actor:hero.actor,type:"unitAttack",unit:unit.id,target:target.id}:null;
 },
 visuals(match,hero){
  const current=hero.skillState?.meepo;
  if(!current)return [];
  const result=current.effects.map(entry=>visual(match,entry));
  for(const entry of current.roots)if(!entry.complete)result.push(visual(match,entry,true));
  return result;
 }
};
