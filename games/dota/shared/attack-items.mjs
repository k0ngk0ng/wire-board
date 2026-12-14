import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {applyStun}from "./status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit}from "./spell-protection.mjs";
import {rollNativeCritical}from "./native-critical.mjs";
import {skillAttackRange}from "./skill-modifiers.mjs";

import {attackItemState as state,syncPassives,passiveStats,startPassiveAttack,rollPassives,applyPassives,itemCleave,tickPassives,clearPassives}from "./attack-passives.mjs";

const definition=(match,id)=>match.data.itemCatalog[id]?.active??match.data.itemCatalog[id]?.attack;
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const flagged=(unit,key)=>(unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key])===1;
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const lightningDamage={origin:"script",attackType:0,damageType:"DAMAGE_TYPE_LIGHTNING",attack:false,ranged:true};
const chainDelay=ticks(250);

function enemy(match,owner,target){
 return alive(target)&&owner.team!==target.team&&target.kind!=="structure"&&!target.invulnerable&&!isLocustUnit(match,target);
}

function groupTarget(match,owner,target,def){
 if(!enemy(match,owner,target)||hasUnitAbility(match,target,def.marker))return false;
 const native=match.blueprint(target);
 const ancient=target.ancient||target.kind==="roshan"||native.unitTypes?.includes("ancient");
 return !ancient||def.allowedAncients.includes(native.id??native.type??target.key);
}

function eligibleLightning(match,owner,target){
 return enemy(match,owner,target)&&isOrganicUnit(match,target)&&!isMagicImmune(match,target);
}

function timed(match,id){
 return {id,begin:match.frame,until:match.frame+ticks(definition(match,id).durationMs)};
}

function effect(match,source,target,id,field,durationMs){
 const current=state(source);
 current.effects.push({serial:++current.serial,id,field,target:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(durationMs)});
}

function lightning(match,source,from,target,type,id="I0BE"){
 const current=state(source),settings=definition(match,"I0BE").lightning[type];
 current.effects.push({serial:++current.serial,id,type,from:from.id,target:target.id,x:from.x,y:from.y,tx:target.x,ty:target.y,
  sourceHeight:match.blueprint(from).weaponVisual?.launchZ??60,targetHeight:match.blueprint(target).weaponVisual?.impactZ??60,
  begin:match.frame,until:match.frame+ticks(settings.durationMs)});
}

function changeSpeed(match,unit,entry,enable){
 const def=definition(match,entry.id),skill=unit.skillState;
 skill.speedBonuses=(skill.speedBonuses??[]).filter(bonus=>bonus.ability!==def.abilityId);
 skill.buffs=(skill.buffs??[]).filter(buff=>buff!==def.buff);
 if(!enable)return;
 skill.buffs.push(def.buff);
 skill.speedBonuses.push({source:unit.id,ability:def.abilityId,buff:def.buff,until:entry.until,moveBasisPoints:def.moveBasisPoints,attackBasisPoints:def.attackBasisPoints??0});
}

function restoreButterfly(match,unit,current){
 const flutter=current.flutter;
 if(!flutter)return;
 delete current.flutter;
 changeSpeed(match,unit,flutter,false);
 const def=definition(match,flutter.id),slot=unit.inventory.findIndex(entry=>entry?.id===def.transformTo);
 if(slot<0)return;
 unit.inventory[slot]=match.itemRules.newEntry(def.restoreTo,unit.inventory[slot].acquiredAtMs);
 match.syncInventory(unit);
}

function endBerserk(match,unit,current){
 if(!current.berserk)return;
 changeSpeed(match,unit,current.berserk,false);
 delete current.berserk;
}

function endRage(match,unit,current){
 if(!current.rage)return;
 if(unit.skillState.lifestealOverride?.ability===definition(match,current.rage.id).lifeStealAbility)delete unit.skillState.lifestealOverride;
 delete current.rage;
}

function canUse(match,source,target,def){
 if(def.type!=="staticCharge")return true;
 return alive(target)&&source.team===target.team&&target.kind!=="structure"&&!target.invulnerable&&!isLocustUnit(match,target)&&!isWardUnit(match,target)&&
  !flagged(target,4279)&&!(target.skillState?.attackItems?.charge?.until>match.frame);
}

function use(match,source,target,event){
 const {itemId:id,effect:def}=event;
 switch(def.type){
 case "monkeyKingBar":
  if(source.skillState?.nativeCriticalPrd)delete source.skillState.nativeCriticalPrd[def.bash.abilityId];
  break;
 case "radiance":case "unholyStrength":break;
 case "flutter":{
  const entry=timed(match,id);
  state(source).flutter=entry;
  changeSpeed(match,source,entry,true);
  break;
 }
 case "berserk":{
  const entry=timed(match,id);
  state(source).berserk=entry;
  changeSpeed(match,source,entry,true);
  match.emit("skillSound",{source:source.id,target:source.id,itemId:id,key:def.soundKey,loop:false,global:false,x:Math.round(source.x/fixed),y:Math.round(source.y/fixed)});
  break;
 }
 case "unholyRage":{
  const entry=timed(match,id);
  state(source).rage=entry;
  source.skillState.lifestealOverride={ability:def.lifeStealAbility,basisPoints:def.lifeStealBasisPoints,until:entry.until};
  break;
 }
 case "staticCharge":
  state(target).charge={...timed(match,id),source:source.id,ready:match.frame};
  break;
 default:return false;
 }
 return true;
}

function modifyStats(match,unit,stats){
 const bonus=unit.skillState?.attackItems?.armlet?.strength;
 if(!bonus||unit.kind!=="hero")return passiveStats(match,unit,stats);
 const native=match.blueprint(unit);
 const result={...stats,STR:stats.STR+bonus,hp:stats.hp+bonus*native.hpPerStrength*100,hpRegen:stats.hpRegen+bonus*3};
 if(native.primary==="STR"){
  const dice=native.attackDice,low=dice.base+stats.STR+dice.count,high=dice.base+stats.STR+dice.count*dice.sides;
  const before=skillAttackRange(unit,match.frame,low,high),after=skillAttackRange(unit,match.frame,low+bonus,high+bonus);
  result.min+=after.min-before.min;
  result.max+=after.max-before.max;
 }
 return passiveStats(match,unit,result);
}

function setStrength(match,unit,entry,strength,def){
 if(entry.strength===strength)return;
 const missing=unit.maxHp-unit.hp;
 entry.strength=strength;
 if(unit.kind!=="hero"&&!unit.skillState?.arcWardenDouble)return;
 unit.maxHp=match.stats(unit).hp;
 if(alive(unit))unit.hp=Math.max(def.lifeFloorHundredths,unit.maxHp-missing);
}

function drain(unit,def){
 if(!alive(unit)||flagged(unit,def.pauseKey)||unit.skillState?.lifestealer?.infest)return;
 unit.hp=Math.max(def.lifeFloorHundredths,unit.hp-def.drainHundredths);
}

function updateArmlet(match,unit,entry){
 const def=definition(match,entry.id),elapsedUs=(match.frame-entry.begin)*50000;
 if(entry.strength<def.strength)setStrength(match,unit,entry,Math.min(def.strength,Math.floor(elapsedUs*def.strength/def.rampUs)),def);
 if(match.frame>=entry.next){
  drain(unit,def);
  entry.next+=ticks(def.periodMs);
 }
}

const heroArmlet={I00M:"I00M",I00N:"I00M",I00Q:"I00Q",I00R:"I00Q"};
const courierArmlet={I00M:"I00N",I00N:"I00N",I00Q:"I00R",I00R:"I00R"};

function syncArmlet(match,unit){
 const types=unit.kind==="hero"||unit.hero?heroArmlet:courierArmlet;
 const slots=[];
 for(const [slot,item]of unit.inventory.entries())if(item&&Object.hasOwn(types,item.id))slots.push(slot);
 if(!slots.length)return false;
 slots.sort((a,b)=>unit.inventory[a].acquiredAtMs-unit.inventory[b].acquiredAtMs||a-b);
 const retained=unit.inventory[slots[0]];
 retained.id=types[retained.id];
 for(const slot of slots.slice(1)){
  const item=unit.inventory[slot];
  unit.inventory[slot]=null;
  match.drops.push({id:match.nextId++,owner:unit.id,itemId:item.id,charges:item.charges,x:unit.x,y:unit.y});
  match.emit("duplicateArmlet",{source:unit.id,itemId:item.id,slot});
 }
 return heroArmlet[retained.id]==="I00M";
}

function onInventorySync(match,unit){
 const items=unit.inventory;
 if(!items)return;
 syncPassives(match,unit);
 const old=unit.skillState?.attackItems;
 const armlet=definition(match,"I00M")&&syncArmlet(match,unit),burn=definition(match,"I0A8")&&items.find(item=>item?.id==="I0A8");
 if(old?.armlet&&!armlet){
  setStrength(match,unit,old.armlet,0,definition(match,old.armlet.id));
  delete old.armlet;
 }
 if(armlet&&!old?.armlet){
  const def=definition(match,"I00M");
  state(unit).armlet={id:"I00M",begin:match.frame,next:match.frame+ticks(def.periodMs),strength:0};
  drain(unit,def);
 }
 if(old?.burn&&!burn)delete old.burn;
 if(burn&&!old?.burn)state(unit).burn={id:burn.id,next:match.frame+ticks(definition(match,burn.id).periodMs)};
 const counters=unit.skillState?.nativeCriticalPrd;
 if(counters?.A061&&!items.some(item=>item?.id==="I0A5"||item?.id==="I0K7"))delete counters.A061;
 for(const [ability,id]of [["A207","I09C"],["A09O","I0A3"],["A0FJ","I08P"]]){
  if(counters?.[ability]&&!items.some(item=>item?.id===id))delete counters[ability];
 }
 if(counters?.A0JH&&!items.some(item=>item?.id==="I0BE"))delete counters.A0JH;
}

function pulse(match,owner,entry){
 const def=definition(match,entry.id);
 entry.next+=ticks(def.periodMs);
 if(!alive(owner))return;
 for(const target of match.units.values()){
  if(!within(owner,target,def.radius)||!groupTarget(match,owner,target,def))continue;
  if(target.skillState?.radianceUntil>match.frame||flagged(target,4341))continue;
  target.skillState??={};
  target.skillState.radianceUntil=match.frame+ticks(def.lockMs);
  match.damage(owner,target,def.damageHundredths,"magic",def.damageProfile);
  effect(match,owner,target,entry.id,"effect",def.effectMs);
 }
}

function onAttackRoll(match,source,target,hit){
 if(hit.secondary||!source.inventory||!alive(source))return;
 rollPassives(match,source,target,hit);
 if(!enemy(match,source,target)||isWardUnit(match,target))return;
 let bash=false,chain=false;
 for(const item of source.inventory){
  if(!item)continue;
  const def=definition(match,item.id);
  if(def?.type==="monkeyKingBar"){
   if(def.trueStrike)hit.neverMiss=true;
   if(bash||source.illusion||source.isIllusion)continue;
   bash=true;
   if(rollNativeCritical(match,source,{ability:def.bash.abilityId,chanceBasisPoints:def.bash.chanceBasisPoints}))hit.monkeyKingBar=item.id;
  }
  if(def?.chain&&!chain&&!source.illusion&&!source.isIllusion&&!hit.attackAbility&&eligibleLightning(match,source,target)){
   chain=true;
   if(def.chain.cooldownMs&&source.skillState?.attackItems?.chainReady>match.frame)continue;
   if(rollNativeCritical(match,source,{ability:def.chain.orb,chanceBasisPoints:def.chain.chanceBasisPoints}))hit.chainLightning=item.id;
  }
 }
}

function applyMonkeyKingBar(match,source,target,hit){
 if(!hit.monkeyKingBar||hit.miss||hit.secondary||!alive(target)||target.invulnerable)return;
 const def=definition(match,hit.monkeyKingBar).bash;
 const duration=target.kind==="hero"||target.hero||target.illusion||target.isIllusion?def.heroDurationMs:def.durationMs;
 applyStun(match,target,duration,def.buff);
 if(hit.weapon?.weaponType==="normal"){
  if(!((source.nativeUnitFlags??0)&0x40000000))match.damage(source,target,def.damageHundredths,"magic",{origin:"weapon",attackType:0,damageType:"DAMAGE_TYPE_FORCE",attack:false,ranged:false});
 }else hit.amount+=def.damageHundredths;
}

function onBeforeAttackDamage(match,source,target,hit){
 applyMonkeyKingBar(match,source,target,hit);
 applyPassives(match,source,target,hit,effect);
}

function onAttackHit(match,source,target,hit){
 if(hit.miss||hit.secondary)return;
 itemCleave(match,source,target,hit,effect);
 if(!hit.chainLightning)return;
 const def=definition(match,hit.chainLightning).chain;
 const current=state(source);
 if(def.cooldownMs)current.chainReady=match.frame+ticks(def.cooldownMs);
 current.chains.push({id:hit.chainLightning,visited:[target.id],target:target.id,next:match.frame+chainDelay});
 lightning(match,source,source,target,def.primary,hit.chainLightning);
}

function advanceChain(match,source,entry){
 if(match.frame<entry.next)return true;
 const def=definition(match,entry.id).chain;
 const target=match.units.get(entry.target);
 if(!target||target.removed)return false;
 let next=null,best=Infinity;
 if(entry.visited.length<def.targets){
  for(const candidate of match.units.values()){
   const distance=squared(target,candidate);
   if(distance>=best||distance>(fixed*def.radius)**2||entry.visited.includes(candidate.id)||!eligibleLightning(match,source,candidate)||!match.visibleTo(source.team,candidate))continue;
   next=candidate;
   best=distance;
  }
 }
 if(next){
  lightning(match,source,target,next,def.secondary,entry.id);
  entry.target=next.id;
  entry.visited.push(next.id);
  entry.next+=chainDelay;
 }
 if(alive(target)){
  match.damage(source,target,def.damageHundredths,"magic",lightningDamage);
  effect(match,source,target,entry.id,"chainImpact",def.impact.modelDurationMs);
 }
 return Boolean(next);
}

function modifyDamage(match,source,target,amount){
 const rage=target.skillState?.attackItems?.berserk;
 if(!rage||rage.until<=match.frame)return amount;
 const def=definition(match,rage.id);
 if(!hasUnitAbility(match,target,def.buff))return amount;
 return Math.round(amount*(10000+def.extraDamageBasisPoints)/10000);
}

function onDamage(match,attacker,target,amount){
 const charge=target.skillState?.attackItems?.charge;
 if(!charge||charge.until<=match.frame||!attacker)return;
 const owner=match.units.get(charge.source);
 if(!owner)return;
 const def=definition(match,charge.id);
 if((attacker.kind==="hero"||attacker.hero||hasUnitAbility(match,attacker,def.marker))&&amount<=def.thresholdHundredths)return;
 if(match.random(1,100)*100>def.chanceBasisPoints||charge.ready>match.frame||flagged(target,4257))return;
 charge.ready=match.frame+ticks(def.lockMs);
 const targets=[];
 if(squared(target,attacker)<(def.attackerRange*fixed)**2)targets.push(attacker);
 for(const candidate of match.units.values()){
  if(targets.length>=def.targets)break;
  if(candidate!==attacker&&within(target,candidate,def.radius)&&groupTarget(match,owner,candidate,def))targets.push(candidate);
 }
 for(const unit of targets){
  if(!eligibleLightning(match,owner,unit))continue;
  lightning(match,owner,target,unit,def.fork);
  match.damage(owner,unit,def.damageHundredths,"magic",lightningDamage);
  effect(match,owner,unit,charge.id,"impact",def.impact.modelDurationMs);
 }
}

function onTick(match,unit){
 const current=unit.skillState?.attackItems;
 if(!current)return;
 tickPassives(match,unit,current);
 if(current.chainReady<=match.frame)delete current.chainReady;
 if(current.armlet)updateArmlet(match,unit,current.armlet);
 if(current.burn&&current.burn.next<=match.frame)pulse(match,unit,current.burn);
 if(current.flutter&&current.flutter.until<=match.frame)restoreButterfly(match,unit,current);
 if(current.berserk&&(current.berserk.until<=match.frame||!hasUnitAbility(match,unit,definition(match,current.berserk.id).buff)))endBerserk(match,unit,current);
 if(current.rage&&current.rage.until<=match.frame)endRage(match,unit,current);
 if(current.charge&&current.charge.until<=match.frame)delete current.charge;
 if(current.chains.length)current.chains=current.chains.filter(entry=>advanceChain(match,unit,entry));
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(current.statuses||current.bash||current.heart||current.corruption||current.melee!==undefined||current.chainReady)return;
 if(!current.armlet&&!current.burn&&!current.flutter&&!current.berserk&&!current.rage&&!current.charge&&!current.chains.length&&!current.effects.length)delete unit.skillState.attackItems;
}

function onDeath(match,killer,unit){
 const current=unit.skillState?.attackItems;
 if(!current)return;
 clearPassives(unit,current);
 restoreButterfly(match,unit,current);
 endBerserk(match,unit,current);
 endRage(match,unit,current);
}

function visuals(match){
 const rows=[];
 for(const unit of match.units.values()){
  const current=unit.skillState?.attackItems;
  if(!current)continue;
  function attached(entry,art,name,loop=true,target=unit){
   if(!target||entry.until<=match.frame||loop&&!alive(target))return;
   const stand=loop&&art.nativeSequences.stand&&art.sequence==="birth"&&entry.begin+ticks(art.modelDurationMs)<=match.frame;
   const sequence=stand?"stand":art.sequence;
   rows.push({kind:"attachment",key:"attackItem:"+unit.id+":"+name+":"+entry.begin+":"+sequence,itemId:entry.id,source:entry.source??unit.id,target:target.id,
    model:art.model,attachment:art.attachment,sequence,begin:stand?entry.begin+ticks(art.modelDurationMs):entry.begin,until:entry.until??Number.MAX_SAFE_INTEGER,
    loop:loop&&sequence==="stand",deathOnRemove:Boolean(loop&&art.nativeSequences.death),allowDead:!loop,x:target.x,y:target.y,height:0});
  }
  if(current.corruption)attached(current.corruption,definition(match,current.corruption.id).effect,"corruption");
  if(current.statuses)for(const entry of Object.values(current.statuses)){
   const def=definition(match,entry.id);
   if(def.type==="poison")attached(entry,def.effect,entry.buff);
  }
  if(current.armlet)attached(current.armlet,definition(match,current.armlet.id).effect,"armlet");
  if(current.rage)attached(current.rage,definition(match,current.rage.id).effect,"rage");
  if(current.charge)attached(current.charge,definition(match,current.charge.id).effect,"charge");
  if(current.berserk){
   const entry=current.berserk,def=definition(match,entry.id);
   attached({...entry,until:entry.begin+ticks(def.effect.modelDurationMs)},def.effect,"berserk",false);
   for(const art of def.attachments)attached(entry,art,art.attachment);
  }
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const def=definition(match,entry.id),target=match.units.get(entry.target);
   if(entry.type){
    const settings=definition(match,"I0BE").lightning[entry.type],from=match.units.get(entry.from);
    rows.push({kind:"lightning",key:"attackItem:"+unit.id+":bolt:"+entry.serial,itemId:entry.id,source:unit.id,target:entry.target,type:entry.type,texture:settings.texture,
     settings,x:from?.x??entry.x,y:from?.y??entry.y,tx:target?.x??entry.tx,ty:target?.y??entry.ty,sourceHeight:entry.sourceHeight,targetHeight:entry.targetHeight,
     begin:entry.begin,until:entry.until,allowDead:true});
   }else if(entry.id!=="I0A8"||alive(target))attached(entry,entry.field==="chainImpact"?def.chain.impact:def[entry.field],entry.serial,false,target);
  }
 }
 return rows;
}

export const attackItems={canUse,use,onAttackStart:startPassiveAttack,onInventorySync,modifyStats,modifyDamage,onAttackRoll,onBeforeAttackDamage,onAttackHit,onDamage,onTick,onDeath,visuals};
