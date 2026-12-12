import {applyNativeBashStunLease,initializeNativeBashPrd,nativeBashMeleePlan,nativeBashRatioBits,rollNativeBash,scaleNativeBashBits}from "./native-bash.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isWardUnit,spellDamageTakenBasisPoints}from "./spell-protection.mjs";
import {isHexed}from "./status.mjs";
import {uniformDraw}from "./evasion.mjs";

function rollSource(match){
 return {nativeRandomWord(channel){
  if(channel!==3)throw Error("Unsupported AHbh random channel");
  return uniformDraw(match,4294967296);
 }};
}

function learnedBash(match,source){
 const ability=match.data.heroes[source.key]?.abilities[2],rank=source.skills?.[2]??0;
 const definition=match.data.abilities[ability];
 if(!rank||definition?.nativeFields?.code!=="AHbh"||source.illusion||source.isIllusion)return null;
 return {definition,rank};
}

export function learnMatchBash(match,source){
 const learned=learnedBash(match,source);
 if(learned?.rank===1)initializeNativeBashPrd(source,learned.definition.id);
}

export function rollMatchBash(match,source,target,hit){
 if(hit.bashRoll||hit.kind!=="attack"||hit.source!==source.id||hit.target!==target.id||hit.secondary||hit.weapon?.weaponType!=="normal")return;
 if(source.team===target.team||source.hp<=0||target.hp<=0||target.invulnerable||target.kind==="structure"||isHexed(match,source)||isLocustUnit(match,target)||isWardUnit(match,target))return;
 const learned=learnedBash(match,source);
 if(!learned)return;
 const {definition,rank}=learned;
 if(!source.skillState?.nativeBashPrd?.[definition.id])initializeNativeBashPrd(source,definition.id);
 const roll=rollNativeBash(rollSource(match),source,{ability:definition.id,chanceBasisPoints:definition.levels[rank-1].chanceBasisPoints});
 hit.bashRoll={ability:definition.id,rank,success:roll.success,consumed:false};
}

function spellEventBits(match,target,bits){
 if(isMagicImmune(match,target))return 0;
 if(target.kind==="hero")bits=scaleNativeBashBits(bits,75,100);
 bits=scaleNativeBashBits(bits,spellDamageTakenBasisPoints(match,target),10000);
 if(["antiMage","pudge","viper"].includes(target.key)&&target.skills?.[2]){
  const definition=match.data.abilities[match.data.heroes[target.key].abilities[2]];
  bits=scaleNativeBashBits(bits,definition.levels[target.skills[2]-1].damageTakenBasisPoints,10000);
 }
 return bits;
}

function defendedWord(match,target,rawBits,type){
 let bits=rawBits;
 if(type==="magic")bits=spellEventBits(match,target,bits);
 if(type==="physical"){
  const armor=match.stats(target).armor100;
  if(armor>=0)bits=scaleNativeBashBits(bits,10000,10000+armor*6);
  else bits=scaleNativeBashBits(bits,Math.round((2-Math.pow(0.94,-armor/100))*1000000),1000000);
 }
 const sprint=target.skillState?.slardar?.sprint;
 if(sprint&&sprint.until>match.frame&&hasUnitAbility(match,target,"B013"))bits=scaleNativeBashBits(bits,sprint.damageTakenBasisPoints,10000);
 return bits;
}

export function bashLifeDamageContext(match,source,target,raw,amount,type,options){
 const active=source.skillState?.slardar?.watches?.some(entry=>!entry.complete&&entry.target===target.id);
 if(!active)return null;
 const rawBits=options.nativeRawDamageBits??nativeBashRatioBits(raw,100);
 return {nativeEventDamageBits:options.nativeEventDamageBits??defendedWord(match,target,rawBits,type),eventAtUs:match.frame*50000};
}

export function impactMatchBash(match,source,target,hit){
 const roll=hit.bashRoll;
 if(!roll||roll.consumed||hit.source!==source.id||hit.target!==target.id)return;
 roll.consumed=true;
 if(hit.miss||!roll.success||target.hp<=0||target.invulnerable)return;
 const learned=learnedBash(match,source);
 if(!learned||learned.definition.id!==roll.ability)return;
 const {definition,rank}=learned,level=definition.levels[rank-1];
 const eventAtUs=match.frame*50000;
 const plan=nativeBashMeleePlan(definition,rank,{
  sourceUnitFlags:source.nativeUnitFlags??0,heroicTarget:target.kind==="hero"||Boolean(target.illusion||target.isIllusion),
  atUs:eventAtUs,retainedStunUntilUs:Math.max(target.stunUntil??0,target.stunBuffUntil??0)*50000
 });
 const stun=applyNativeBashStunLease(match,target,plan,{eventAtUs});
 let amount=0,nativeEventDamageBits=0;
 if(plan.packet){
  const raw=level.nativeDamageHundredths??level.nativeDamageMillionths/10000;
  nativeEventDamageBits=defendedWord(match,target,plan.packet.rawDamageBits,"magic");
  amount=match.damage(source,target,raw,"magic",{
   origin:"weapon",attack:false,ranged:false,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FORCE",
   nativeDamageFlags:plan.packet.nativeDamageFlags,nativeRawDamageBits:plan.packet.rawDamageBits,nativeEventDamageBits
  });
 }
 match.emit("bashImpact",{source:source.id,target:target.id,skill:2,ability:definition.id,rank,amount,
  stunBuff:stun.applied?definition.buff.id:null,attackTypeIndex:plan.packet?.attackTypeIndex??null,
  damageTypeId:plan.packet?.damageTypeIndex??null,rawDamageBits:plan.packet?.rawDamageBits??0,nativeEventDamageBits,eventAtUs});
}
