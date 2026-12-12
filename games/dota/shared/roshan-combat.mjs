import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {isHexed,isPaused}from "./status.mjs";
import {isSilenced}from "./silence.mjs";
import {hasUnitAbility,isMagicImmune,isLocustUnit,isWardUnit}from "./spell-protection.mjs";
import {uniformDraw}from "./evasion.mjs";
import {applyNativeBashStunLease,initializeNativeBashPrd,nativeBashMeleePlan,rollNativeBash,syncNativeBashStunLease}from "./native-bash.mjs";

const living=unit=>Boolean(unit&&unit.hp>0&&!unit.removed&&!unit.deathNotified);
const heroic=(match,target)=>Boolean(target.kind==="hero"||target.illusion||target.isIllusion||hasUnitAbility(match,target,"ACrk"));
const levels=unit=>unit.skillState.nativeAbilityLevels;
const state=unit=>unit.skillState?.roshanCombat;

function ensureState(unit){
 unit.skillState??={};
 return unit.skillState.roshanCombat??={};
}

function setBuff(unit,id,enabled){
 const list=unit.skillState.buffs??=[];
 if(enabled){
  if(!list.includes(id))list.push(id);
 }else if(list.includes(id))unit.skillState.buffs=list.filter(key=>key!==id);
}

function applyAura(definition,unit){
 const aura=definition.combat.aura,growth=definition.growth;
 levels(unit)[aura.id]=Math.min(growth.auraMaxRank,unit.growthLevel+growth.auraInitialRank);
 setBuff(unit,aura.buff,true);
}

function spawn(definition,unit){
 const rules=definition.combat;
 if(!rules)return;
 ensureState(unit);
 unit.nativeAbilities=[rules.aura.id];
 unit.skillState.nativeAbilityLevels={[rules.slam.id]:unit.slamRank};
 applyAura(definition,unit);
 setBuff(unit,rules.shield.buff,true);
 initializeNativeBashPrd(unit,rules.bash.id);
}

function onEvent(match,event){
 const unit=event.id?match.units.get(event.id):[...match.units.values()].find(value=>value.token===event.token);
 if(!living(unit)||unit.kind!=="roshan"||unit.token!==event.token)return;
 const definition=match.data.roshan;
 if(event.type==="roshan-ability-level"){
  unit.slamRank=event.slamRank;
  if(definition.combat&&state(unit))levels(unit)[definition.combat.slam.id]=unit.slamRank;
 }else if(event.type==="roshan-growth"&&unit.hp>100&&event.growthLevel>unit.growthLevel){
  unit.growthLevel=event.growthLevel;
  unit.hp=Math.min(event.maxHp,unit.hp+Math.max(0,event.maxHp-unit.maxHp));
  unit.maxHp=event.maxHp;
  unit.attackMin=event.attackMin;
  unit.attackMax=event.attackMax;
  unit.armorHundredths=event.armorHundredths;
  if(definition.combat&&state(unit))applyAura(definition,unit);
 }
}

function statsDefinition(match,unit){
 const base=match.data.roshan.unit;
 return {...base,attackMin:unit.attackMin??base.attackMin,attackMax:unit.attackMax??base.attackMax,armorHundredths:unit.armorHundredths??base.armorHundredths};
}

function onSpellBlock(match,source,target,slot,buff){
 if(target.kind!=="roshan"||!living(target)||target.team===source.team)return;
 const shield=match.data.roshan.combat?.shield,current=state(target);
 if(!shield||!current||buff!==shield.buff||!hasUnitAbility(match,target,buff))return;
 setBuff(target,buff,false);
 current.shieldReadyAt=match.frame+ticks(shield.cooldownMs);
 current.shieldAt=match.frame;
}

function groundTarget(match,unit,target){
 if(!living(target)||target.team===unit.team||target.team<0||target.invulnerable||target.hidden||target.kind==="structure")return false;
 const definition=match.blueprint(target);
 return Boolean(definition.targetTypes?.includes("ground")&&!isLocustUnit(match,target)&&!isWardUnit(match,target));
}

function onAttackRoll(match,unit,target,hit){
 const bash=match.data.roshan.combat?.bash;
 if(!bash||hit.secondary||hit.weapon?.weaponType!=="normal"||!living(unit)||isHexed(match,unit)||!groundTarget(match,unit,target))return;
 if(!hasUnitAbility(match,unit,bash.id)||!unit.skillState?.nativeBashPrd?.[bash.id])return;
 const random={nativeRandomWord(channel){
  if(channel!==bash.nativeProducer.channel)throw Error("Unexpected Roshan Bash random channel");
  return uniformDraw(match,4294967296);
 }};
 const roll=rollNativeBash(random,unit,{ability:bash.id,chanceBasisPoints:bash.levels[0].chanceBasisPoints});
 hit.bashRoll={ability:bash.id,rank:1,success:roll.success,consumed:false};
}

function onBeforeAttackDamage(match,unit,target,hit){
 const roll=hit.bashRoll;
 if(!roll?.success||roll.consumed||hit.miss||hit.secondary||!living(unit)||!living(target)||target.invulnerable)return;
 const bash=match.data.roshan.combat.bash;
 if(roll.ability!==bash.id)return;
 roll.consumed=true;
 const eventAtUs=match.frame*50000;
 const plan=nativeBashMeleePlan(bash,roll.rank,{sourceUnitFlags:unit.nativeUnitFlags??0,heroicTarget:heroic(match,target),
  atUs:eventAtUs,retainedStunUntilUs:Math.max(target.stunUntil??0,target.stunBuffUntil??0)*50000});
 const stun=applyNativeBashStunLease(match,target,plan,{eventAtUs});
 if(stun.applied)ensureState(target).bash=true;
 const packet=plan.packet;
 const amount=packet?match.damage(unit,target,bash.levels[0].nativeDamageHundredths,"magic",{origin:"weapon",attack:false,ranged:false,
  attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FORCE",nativeDamageFlags:packet.nativeDamageFlags,nativeRawDamageBits:packet.rawDamageBits}):0;
 match.emit("bashImpact",{source:unit.id,target:target.id,ability:bash.id,rank:roll.rank,eventAtUs,amount,stunBuff:stun.applied?bash.buff.id:null,
  attackTypeIndex:packet?.attackTypeIndex??null,damageTypeId:packet?.damageTypeIndex??null,rawDamageBits:packet?.rawDamageBits??0});
}

function targets(match,unit,level){
 const range=(level.aoe*fixed)**2,result=[];
 for(const target of match.units.values()){
  if((target.x-unit.x)**2+(target.y-unit.y)**2>range||!groundTarget(match,unit,target)||isMagicImmune(match,target))continue;
  result.push(target);
 }
 return result;
}

function slow(match,unit,target,slam,level){
 const duration=heroic(match,target)?level.heroDurationMs:level.unitDurationMs,until=match.frame+ticks(duration);
 const current=ensureState(target);
 current.slow={begin:match.frame,source:unit.id,until};
 setBuff(target,slam.buff.id,true);
 const entries=target.skillState.slows??=[];
 target.skillState.slows=entries.filter(entry=>entry.ability!==slam.id);
 target.skillState.slows.push({source:unit.id,ability:slam.id,buff:slam.buff.id,stackGroup:slam.buff.id,
  moveBasisPoints:level.moveBasisPoints,attackBasisPoints:level.attackBasisPoints,until});
}

function releaseSlam(match,unit,current,slam){
 const rank=current.cast.rank,level=slam.levels[rank-1],hits=[];
 current.slamAt=match.frame;
 current.slamReadyAt=match.frame+ticks(level.cooldownMs);
 for(const target of targets(match,unit,level).sort((a,b)=>a.id-b.id)){
  const amount=match.damage(unit,target,level.damageHundredths,"magic",slam.packet);
  if(living(target)&&!isMagicImmune(match,target))slow(match,unit,target,slam,level);
  hits.push({target:target.id,amount});
 }
 match.emit("roshanSlam",{source:unit.id,ability:slam.id,rank,hits});
}

function stopCast(match,unit,current){
 if(unit.animationOverride?.begin===current.cast.begin)delete unit.animationOverride;
 delete current.cast;
 if(unit.action==="spell"){unit.action="stand";unit.actionAt=match.frame;}
}

function disabled(match,unit){
 return !living(unit)||unit.hidden||unit.skillState?.roshanGuard?.returning||unit.stunUntil>match.frame||
  isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit)||match.isSleeping(unit);
}

function stepUnit(match,unit){
 const current=state(unit),slam=match.data.roshan.combat?.slam;
 if(!current||!slam)return false;
 if(current.cast){
  if(disabled(match,unit)||match.frame>=current.cast.finish){
   stopCast(match,unit,current);
   return false;
  }
  if(current.cast.release===match.frame)releaseSlam(match,unit,current,slam);
  return true;
 }
 if(!unit.target||unit.windup||match.frame<current.slamReadyAt||disabled(match,unit)||!hasUnitAbility(match,unit,slam.id))return false;
 const rank=unit.slamRank,level=slam.levels[rank-1],ai=slam.ai;
 const count=unit.hp<ai.lowLifeExclusive*100?ai.lowLifeCount:ai.normalCount;
 if(targets(match,unit,level).length<count)return false;
 const begin=match.frame,release=begin+ticks(slam.castPointMs),finish=begin+ticks(slam.castPointMs+slam.castBackswingMs);
 current.cast={rank,begin,release,finish};
 unit.action="spell";
 unit.actionAt=begin;
 unit.animationOverride={begin,until:begin+ticks(slam.animationMs),sequence:slam.animation};
 return true;
}

function onTick(match,unit){
 const current=state(unit),rules=match.data.roshan.combat;
 if(!current||!rules)return;
 if(unit.kind==="roshan"){
  if(current.cast&&disabled(match,unit))stopCast(match,unit,current);
  if(current.shieldReadyAt<=match.frame&&living(unit)&&hasUnitAbility(match,unit,rules.shield.id)){
   setBuff(unit,rules.shield.buff,true);
   delete current.shieldReadyAt;
  }
  if(current.shieldAt+ticks(rules.shield.effect.modelDurationMs)<=match.frame)delete current.shieldAt;
  if(current.slamAt+ticks(rules.slam.effect.modelDurationMs)<=match.frame)delete current.slamAt;
  return;
 }
 if(current.bash){
  if(!living(unit)&&unit.stunBuff===rules.bash.buff.id){unit.stunBuff="";unit.stunBuffUntil=0;}
  syncNativeBashStunLease(match,unit);
  if(!unit.skillState.nativeBashStunAlias)delete current.bash;
 }
 if(current.slow){
  const slow=current.slow,slam=rules.slam;
  if(!living(unit)||slow.until<=match.frame||!hasUnitAbility(match,unit,slam.buff.id)||
   !unit.skillState.slows?.some(entry=>entry.source===slow.source&&entry.ability===slam.id)){
   setBuff(unit,slam.buff.id,false);
   unit.skillState.slows=(unit.skillState.slows??[]).filter(entry=>entry.source!==slow.source||entry.ability!==slam.id);
   delete current.slow;
  }
 }
 if(!current.slow&&!current.bash)delete unit.skillState.roshanCombat;
}

function effect(target,source,art,begin,until,sequence=art.sequence){
 const loop=sequence==="stand"&&Boolean(art.nativeSequences.birth);
 return {kind:"attachment",key:"roshan:"+source+":"+target.id+":"+art.model+":"+sequence+":"+begin,source,target:target.id,
  model:art.model,attachment:art.attachment,sequence,loop,deathOnRemove:loop,begin,until};
}

function visuals(match){
 const result=[],rules=match.data.roshan.combat;
 if(!rules)return result;
 for(const unit of match.units.values()){
  const current=state(unit);
  if(!current||!living(unit))continue;
  if(unit.kind==="roshan"){
   for(const [begin,art]of [[current.slamAt,rules.slam.effect],[current.shieldAt,rules.shield.effect]]){
    if(begin!==undefined&&match.frame<begin+ticks(art.modelDurationMs))result.push(effect(unit,unit.id,art,begin,begin+ticks(art.modelDurationMs)));
   }
  }else if(current.slow?.until>match.frame&&hasUnitAbility(match,unit,rules.slam.buff.id)){
   const entry=current.slow,art=rules.slam.buff,stand=entry.begin+ticks(art.nativeSequences.birth.durationMs);
   result.push(match.frame<stand?effect(unit,entry.source,art,entry.begin,stand):effect(unit,entry.source,art,stand,entry.until,"stand"));
  }
 }
 return result;
}

export const roshanCombat={spawn,onEvent,statsDefinition,onSpellBlock,onAttackRoll,onBeforeAttackDamage,stepUnit,onTick,visuals};
