import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {applyStun}from "./status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit}from "./spell-protection.mjs";
import {rollNativeCritical}from "./native-critical.mjs";
import {cleaveDamage}from "./native-cleave.mjs";

const ability=(match,id)=>match.data.itemCatalog[id]?.attack;
const melee=(match,u)=>match.blueprint(u).weaponType==="normal";
const image=u=>u.illusion||u.isIllusion;
const alive=u=>u?.hp>0&&!u.removed;
const held=(u,id)=>u.inventory.some(entry=>entry?.id===id);
const poisonDamage={attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_POISON"};

export function attackItemState(unit){
 unit.skillState??={};
 return unit.skillState.attackItems??={serial:0,effects:[],chains:[]};
}

function syncSpeed(unit,best){
 const skill=unit.skillState;
 if(skill?.speedBonuses?.some(row=>row.itemSpeed))skill.speedBonuses=skill.speedBonuses.filter(row=>!row.itemSpeed);
 if(!best)return;
 unit.skillState??={};
 const bonuses=unit.skillState.speedBonuses??=[];
 bonuses.push({source:unit.id,ability:best.abilityId,itemSpeed:true,stackGroup:"AIae",until:Number.MAX_SAFE_INTEGER,
  moveBasisPoints:best.moveBasisPoints,attackBasisPoints:best.attackBasisPoints});
}

export function syncPassives(match,unit){
 const previous=unit.skillState?.attackItems;
 const heart=ability(match,"I0A9");
 let speed=null,variant=null,orb=null,regenerate=false,bash=false;
 for(const item of unit.inventory){
  if(!item||item.originalId)continue;
  const profile=ability(match,item.id);
  if(profile?.meleeId){
   variant=unit.kind!=="hero"||melee(match,unit);
   item.id=variant?profile.meleeId:profile.rangedId;
  }
  if(profile?.type==="corruption")orb=item.id;
  if(profile?.type==="bash")bash=true;
  if(profile?.type==="heart"||item.id===heart?.disabled)regenerate=true;
  for(const effect of match.data.itemCatalog[item.id]?.passives??[]){
   if(effect.type==="selfSpeedAura"&&item.id!=="I09F"&&item.id!=="I0MU"&&(!speed||effect.moveBasisPoints>speed.moveBasisPoints))speed=effect;
  }
 }
 syncSpeed(unit,speed);
 if(!previous&&!regenerate&&variant===null&&!orb&&!bash)return;
 const current=attackItemState(unit);
 if(!bash)delete current.bash;
 if(variant===null)delete current.melee;
 else current.melee=variant;
 if(!orb)delete current.corruption;
 else current.corruption??={id:orb,begin:match.frame};
 if(!regenerate)delete current.heart;
 else current.heart=true;
}

function updateHeart(match,unit){
 if(!alive(unit))return;
 const profile=ability(match,"I0A9"),now=(match.frame-match.started)*50;
 if(Math.floor(now/profile.periodMs)===Math.floor((now-50)/profile.periodMs))return;
 const locked=unit.lastPlayerDamageAtMs!==undefined&&now-unit.lastPlayerDamageAtMs<(melee(match,unit)?profile.meleeMs:profile.rangedMs);
 const id=locked?profile.disabled:"I0A9",replace=locked?"I0A9":profile.disabled;
 let changed=false;
 for(const item of unit.inventory)if(item?.id===replace){item.id=id;changed=true;}
 if(changed)match.syncInventory(unit);
}

export function passiveStats(match,unit,stats){
 if(unit.skillState?.attackItems?.heart&&Number.isSafeInteger(stats.hp)&&held(unit,"I0A9")){
  const heart=ability(match,"I0A9");
  return {...stats,hpRegen:stats.hpRegen+Math.round(stats.hp*heart.percentBasisPoints/10000)};
 }
 return stats;
}

function pierce(match,source,target,profile){
 if(match.blueprint(target).id===profile.excludedType||match.random(0,9999)>=profile.chanceBasisPoints)return;
 if(profile.sourceExclusions.some(id=>hasUnitAbility(match,source,id))||hasUnitAbility(match,target,profile.marker))return;
 if(profile.bears.includes(match.blueprint(source).id)){
  const owner=match.hero(source.ownerActor);
  if(!owner||(owner.x-source.x)**2+(owner.y-source.y)**2>=profile.maxSquared*fixed*fixed)return;
 }
 match.damage(source,target,profile.damageHundredths,"physical",profile.damageProfile);
}

function startBash(match,source,target,id,profile){
 const success=match.random(0,profile.rollMax)<(melee(match,source)?profile.melee:profile.ranged);
 const current=attackItemState(source);
 const slots=match.data.heroes[source.key]?.abilities;
 if(profile.excluded.some(code=>source.skills?.[slots?.indexOf(code)]||hasUnitAbility(match,source,code))){
  delete current.bash;
  return;
 }
 const bash=current.bash??={ready:0,active:false,retained:false};
 if(bash.active&&bash.ready<=match.frame&&!bash.retained){
  bash.ready=match.frame+ticks(profile.cooldownMs);
  bash.retained=!success;
 }else if(bash.ready>match.frame||bash.retained){
  bash.active=false;
  bash.retained=false;
 }
 if(success)bash.active=true;
 bash.id=id;
 bash.target=target.id;
}

export function startPassiveAttack(match,source,target){
 if(!source.inventory||image(source)||target.team===source.team||target.kind==="structure")return;
 let rolled=false;
 for(const item of source.inventory){
  if(!item||item.originalId)continue;
  const profile=ability(match,item.id);
  if(profile?.type==="pierce")pierce(match,source,target,profile);
  if(profile?.type==="bash"&&!rolled){
   startBash(match,source,target,item.id,profile);
   rolled=true;
  }
 }
}

export function rollPassives(match,source,target,hit){
 if(image(source)||source.team===target.team||!alive(target)||target.invulnerable||isLocustUnit(match,target))return;
 const building=target.kind==="structure"||isWardUnit(match,target);
 const bash=source.skillState?.attackItems?.bash;
 if(bash?.active&&bash.target===target.id&&!building&&isOrganicUnit(match,target)){
  const native=match.blueprint(target);
  if(native.movementType!=="fly"&&(!native.targetTypes?.length||native.targetTypes.includes("ground")))hit.bashItem=bash.id;
 }
 let critical=0,itemId;
 for(const item of source.inventory){
  if(!item||item.originalId)continue;
  const entry=match.data.itemCatalog[item.id],profile=entry?.attack;
  if(!hit.attackAbility&&!hit.itemOrb){
   if(profile?.type==="corruption"){
    hit.itemOrb=item.id;
    if(hit.weapon.weaponType!=="normal")hit.projectile={...hit.projectile,model:profile.missile};
   }else if(profile?.type==="poison"&&!building&&isOrganicUnit(match,target)&&!isMagicImmune(match,target))hit.itemOrb=item.id;
  }
  if(building||hit.critical)continue;
  for(const passive of entry?.passives??[]){
   if(passive.type!=="critical"||passive.multiplierBasisPoints<=10000)continue;
   if(rollNativeCritical(match,source,{ability:passive.abilityId,chanceBasisPoints:passive.chanceBasisPoints})&&critical<passive.multiplierBasisPoints){
    critical=passive.multiplierBasisPoints;
    itemId=item.id;
   }
  }
 }
 if(critical){
  const baseAmount=hit.amount;
  hit.critical=critical;
  hit.amount=Math.floor(baseAmount*critical/10000);
  match.emit("critical",{source:source.id,target:target.id,itemId,baseAmount,amount:hit.amount,multiplierBasisPoints:critical});
 }
}

function block(match,source,target,hit){
 const guard=target.skillState?.supportItems;
 if(!target.inventory||guard?.guard||guard?.effects.crimsonGuard?.until>match.frame)return;
 const kind=source.kind==="hero"||source.hero||image(source)?"hero":"nonhero";
 for(const item of target.inventory){
  if(!item||item.originalId)continue;
  const entry=match.data.itemCatalog[item.id];
  if(entry?.attack?.type!=="block")continue;
  for(const def of entry.passives){
   if(def.type!=="damageBlock")continue;
   const filters=entry.nativeAbilities[def.abilityId].targs1.split(",");
   if(filters.includes(kind==="hero"?"nonhero":"hero"))continue;
   if(def.chanceBasisPoints<10000&&!rollNativeCritical(match,target,{ability:def.abilityId,chanceBasisPoints:def.chanceBasisPoints}))continue;
   hit.itemBlock=Math.min(hit.amount,def.damageHundredths);
   return;
  }
 }
}

function removeStatus(unit,entry){
 const skill=unit.skillState;
 const key=entry.key;
 if(skill[key])skill[key]=skill[key].filter(row=>row.itemBuff!==entry.buff);
 if(!skill[key]?.some(row=>row.buff===entry.buff))skill.buffs=skill.buffs.filter(buff=>buff!==entry.buff);
 delete skill.attackItems.statuses[entry.buff];
}

function status(match,source,target,id,profile){
 const current=attackItemState(target),skill=target.skillState;
 const statuses=current.statuses??={};
 const buff=profile.buff,previous=statuses[buff],until=match.frame+ticks(profile.durationMs);
 const key=profile.type==="corruption"?"armorBonuses":"slows";
 const refresh=previous&&previous.until>match.frame&&hasUnitAbility(match,target,buff);
 if(previous)removeStatus(target,previous);
 const entry=statuses[buff]={id,source:source.id,begin:refresh?previous.begin:match.frame,until,buff,key};
 if(profile.damageHundredths)entry.next=refresh?previous.next:match.frame+ticks(profile.firstTickMs);
 skill.buffs??=[];
 if(!skill.buffs.includes(buff))skill.buffs.push(buff);
 const modifiers=skill[key]??=[];
 modifiers.push({source:source.id,ability:profile.abilityId,itemBuff:buff,buff,stackGroup:buff,until,
  ...(key==="armorBonuses"?{armorHundredths:profile.armorHundredths}:{moveBasisPoints:profile.moveBasisPoints,attackBasisPoints:profile.attackBasisPoints})});
}

export function applyPassives(match,source,target,hit,effect){
 if(hit.secondary||hit.miss||!alive(target)||target.invulnerable)return;
 if(hit.bashItem){
  const bash=ability(match,hit.bashItem);
  applyStun(match,target,bash.durationMs,bash.buff);
 }
 if(hit.itemOrb&&!hit.chainLightning){
  const orb=ability(match,hit.itemOrb);
  if(orb.type==="corruption"){
   status(match,source,target,hit.itemOrb,orb);
   effect(match,source,target,hit.itemOrb,"impact",orb.impact.modelDurationMs);
  }else if(!isMagicImmune(match,target))status(match,source,target,hit.itemOrb,orb);
 }
 block(match,source,target,hit);
}

export function itemCleave(match,source,target,hit,effect){
 if(!source.inventory||hit.weapon?.weaponType!=="normal"||target.invulnerable||image(source))return;
 for(const item of source.inventory){
  if(!item||item.originalId)continue;
  const entry=match.data.itemCatalog[item.id];
  if(entry?.attack?.type!=="cleave")continue;
  const cleave=entry.passives.find(row=>row.type==="cleave");
  cleaveDamage(match,source,target,hit,cleave.radius,cleave.damageBasisPoints,other=>{
   effect(match,source,other,item.id,"effect",entry.attack.effect.modelDurationMs);
  });
 }
}

export function tickPassives(match,unit,current){
 if(current.melee!==undefined&&current.melee!==(unit.kind!=="hero"||melee(match,unit)))match.syncInventory(unit);
 if(current.heart)updateHeart(match,unit);
 if(!current.statuses)return;
 for(const entry of Object.values(current.statuses)){
  if(entry.until<=match.frame||!alive(unit)||!hasUnitAbility(match,unit,entry.buff)){
   removeStatus(unit,entry);
   continue;
  }
  if(entry.next<=match.frame){
   const profile=ability(match,entry.id),source=match.units.get(entry.source);
   entry.next+=ticks(profile.periodMs);
   if(source)match.damage(source,unit,profile.damageHundredths,"magic",poisonDamage);
  }
 }
 if(!Object.keys(current.statuses).length)delete current.statuses;
}

export function clearPassives(unit,current){
 if(current.statuses)for(const entry of Object.values(current.statuses))removeStatus(unit,entry);
 delete current.bash;
}
