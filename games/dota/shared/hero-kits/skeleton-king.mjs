import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.skeletonKing??={blasts:[],aura:{members:[],watches:[],next:0},scriptCooldown:0};
}

function ability(match,slot){
 return match.data.abilities[match.data.heroes.skeletonKing.abilities[slot]];
}

function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;
 return dx*dx+dy*dy<=limit*limit;
}

function effect(match,hero,target,slot,art,durationMs,phase){
 if(!art?.model)return;
 match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment??"origin",durationMs,phase,persistent:["fire","deathSlow","reincarnate"].includes(phase),x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function slow(match,hero,target,id,buff,durationMs,moveBasisPoints,attackBasisPoints=0){
 target.skillState??={};
 target.skillState.slows??=[];
 const entry={source:hero.id,ability:id,buff,stackGroup:buff,stacking:"multiply",until:match.frame+ticks(durationMs),moveBasisPoints,attackBasisPoints};
 const index=target.skillState.slows.findIndex(value=>value.source===hero.id&&value.ability===id);
 if(index<0)target.skillState.slows.push(entry);else target.skillState.slows[index]=entry;
}

function hasAbility(match,unit,id){
 return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.nativeAbilities?.includes?.(id)||match.blueprint(unit).nativeAbilityIds?.includes(id)||unit.buffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id));
}

function magicImmune(match,target){
 return isMagicImmune(match,target);
}

function organic(match,unit){
 const definition=match.blueprint(unit);
 return !unit.mechanical&&!definition.mechanical&&!definition.unitTypes?.includes("mechanical")&&!definition.targetTypes?.includes("mechanical");
}

function illusion(unit){
 return Boolean(unit.illusion||unit.isIllusion);
}

function ranged(match,unit){
 if(typeof unit.ranged==="boolean")return unit.ranged;
 const definition=match.blueprint(unit);
 return (match.data.attackRules?.rangedWeaponTypes??["missile","msplash","mbounce","mline","artillery","aline"]).includes(definition.weaponType);
}

function rangedAuraEligible(match,owner,unit){
 const supplement=ability(match,1).rangedSupplement,definition=match.blueprint(unit);
 return unit.hp>0&&unit.team===owner.team&&unit.kind!=="structure"&&!hasAbility(match,unit,supplement.excludedMarker)&&(!(unit.ancient||definition.ancient||definition.unitTypes?.includes("ancient"))||supplement.allowedAncientTypes.includes(definition.id??unit.key));
}

function meleeAuraEligible(match,owner,unit){
 return unit.hp>0&&unit.team===owner.team&&unit.kind!=="structure"&&organic(match,unit);
}

function specialRanged(match,unit){
 return illusion(unit)||ability(match,1).rangedSupplement.specialUnitTypes.includes(match.blueprint(unit).id??unit.key);
}

function updateAura(match,hero){
 const current=state(hero).aura,definition=ability(match,1),supplement=definition.rangedSupplement;
 current.watches=current.watches.filter(watch=>watch.until>match.frame);
 current.members=current.members.filter(member=>member.expires>match.frame&&(match.units.get(member.id)?.hp??0)>0);
 const rank=hero.skills[1];
 if(rank){
  const period=ticks(illusion(hero)?supplement.illusionPeriodMs:supplement.periodMs);
  if(!current.next)current.next=match.frame+period;
  const due=current.next<=match.frame;
  if(due)current.next=match.frame+period;
  if(hero.hp>0&&!due)return;
 }
 if(!rank||hero.hp<=0){
  for(const member of current.members){member.active=false;if(member.special)member.expires=match.frame;}
  current.members=current.members.filter(member=>member.expires>match.frame);
  return;
 }
 for(const member of current.members){
  const unit=match.units.get(member.id);
  if(!unit||!rangedAuraEligible(match,hero,unit)||!ranged(match,unit)||!within(hero,unit,supplement.retentionRadius)){
   member.active=false;
   if(member.special||!unit||unit.hp<=0||!ranged(match,unit))member.expires=match.frame;
  }
 }
 for(const unit of match.units.values()){
  if(!rangedAuraEligible(match,hero,unit)||!ranged(match,unit)||!within(hero,unit,supplement.acquisitionRadius))continue;
  let member=current.members.find(value=>value.id===unit.id);
  if(!member){member={id:unit.id};current.members.push(member);}
  const special=specialRanged(match,unit);
  Object.assign(member,{active:true,special,rank,expires:match.frame+ticks(supplement.durationMs)});
 }
 current.members=current.members.filter(member=>member.expires>match.frame);
}

function auraCandidates(match,source){
 const result=[];
 for(const hero of match.players){
  if(hero?.key!=="skeletonKing")continue;
  const rank=hero.skills[1];
  if(!rank)continue;
  if(ranged(match,source)){
   const member=hero.skillState?.skeletonKing?.aura?.members.find(value=>value.id===source.id&&value.expires>match.frame);
   if(member&&(!member.special||member.active))result.push({hero,rank:member.rank,special:member.special});
  }else if(hero.hp>0&&meleeAuraEligible(match,hero,source)&&within(hero,source,ability(match,1).levels[rank-1].aoe)){
   result.push({hero,rank,special:false});
  }
 }
 result.sort((a,b)=>b.rank-a.rank||a.hero.id-b.hero.id);
 return result;
}

function heal(match,owner,source,damage,rank){
 if(source.hp<=0||damage<=0)return;
 const percent=ability(match,1).levels[rank-1].lifestealBasisPoints;
 const amount=Math.min(source.maxHp-source.hp,Math.floor(damage*percent/10000));
 if(amount<=0)return;
 source.hp+=amount;
 const buff=ability(match,1).buff;
 effect(match,owner,source,1,{model:buff.specialModel,attachment:buff.specialAttachment},0,"lifesteal");
 match.emit("heal",{source:owner.id,target:source.id,skill:1,amount});
}

function deathSlow(match,hero,rank){
 const definition=ability(match,3),current=state(hero);
 if(current.scriptCooldown>match.frame||hero.mana<rank.scriptSlowManaThreshold*100)return;
 current.scriptCooldown=match.frame+ticks(rank.cooldownMs);
 const data=definition.deathSlow;
 effect(match,hero,hero,3,data.casterEffect,0,"deathSlowCast");
 for(const target of match.units.values()){
  const targetData=match.blueprint(target);
  if(target.team===hero.team||target.hp<=0||target.kind==="structure"||target.invulnerable||magicImmune(match,target)||!organic(match,target)||targetData.movementType==="fly"||targetData.targetTypes?.includes("air")&&!targetData.targetTypes.includes("ground")||!within(hero,target,data.aoe))continue;
  slow(match,hero,target,"A01Y",data.buff.id,target.kind==="hero"?data.heroDurationMs:data.durationMs,data.moveSlowBasisPoints,data.attackSlowBasisPoints);
  effect(match,hero,target,3,data.buff,data.durationMs,"deathSlow");
 }
}

export const skeletonKingKit={
 target(slot){return slot===0?"unit":"passive";},
 canCast(match,hero,slot,target){
  return slot===0&&Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!magicImmune(match,target)&&organic(match,target)&&match.visibleTo(hero.team,target));
 },
 onCast(match,source,order,rank){
  if(order.arg!==0)return;
  const definition=ability(match,0);
  for(const art of definition.castEffects)effect(match,source,source,0,art,0,"cast");
  launchSpellProjectile(match,source,order,rank,{amount:rank.damage*100,speed:definition.projectileSpeed,homing:definition.homing,stepMs:50,blocked:captureSpellBlock(match,source,match.units.get(order.target),order.arg)});
 },
 onImpact(match,source,target,hit,rank){
  if(hit.skill!==0)return;
  if(!hit.blocked&&target.hp>0&&!target.invulnerable&&!magicImmune(match,target)){
   applyStun(match,target,rank.stunMs,ability(match,0).stunBuff);
   match.damage(source,target,hit.amount,"magic");
   if(target.hp>0){
    const fireRank=source.skills[0],fire=ability(match,0).levels[fireRank-1];
    slow(match,source,target,"AHtb",ability(match,0).slowBuff.id,fire.slowEndMs,fire.moveSlowBasisPoints);
    state(source).blasts.push({target:target.id,rank:fireRank,begin:match.frame,pulse:0});
    effect(match,source,target,0,ability(match,0).fireEffect,fire.slowEndMs,"fire");
   }
  }
  match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onLearn(match,hero,slot){
  if(slot===1&&hero.skills[1]===1)state(hero).aura.next=match.frame+ticks(illusion(hero)?ability(match,1).rangedSupplement.illusionPeriodMs:ability(match,1).rangedSupplement.periodMs);
 },
 onTick(match,hero){
  const current=state(hero);
  for(const target of match.units.values())if(target.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.source!==hero.id||value.until>match.frame);
  for(const blast of current.blasts){
   const rank=ability(match,0).levels[blast.rank-1],target=match.units.get(blast.target);
   while(blast.pulse<rank.damagePulseMs.length&&match.frame>=blast.begin+ticks(rank.damagePulseMs[blast.pulse])){
    if(target?.hp>0&&!target.invulnerable&&!magicImmune(match,target))match.damage(hero,target,rank.damagePerSecond*100,"magic");
    blast.pulse++;
    if(blast.pulse===rank.damagePulseMs.length&&target?.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==ability(match,0).slowBuff.id);
   }
  }
  current.blasts=current.blasts.filter(blast=>blast.pulse<ability(match,0).levels[blast.rank-1].damagePulseMs.length);
  updateAura(match,hero);
  const reincarnation=current.reincarnation;
  if(reincarnation&&match.frame>=reincarnation.at){
   match.clearOrder(hero);
   Object.assign(hero,{x:reincarnation.position[0],y:reincarnation.position[1],hp:hero.maxHp,mana:hero.maxMana,respawn:0,deathNotified:false,idleAggro:false,action:"stand",actionAt:match.frame});
   delete current.reincarnation;
   match.emit("respawn",{source:hero.id,reincarnation:true});
  }
  if(current.selectAt&&match.frame>=current.selectAt){match.emit("reselect",{source:hero.id});delete current.selectAt;}
 },
 onAttackRoll(match,source,target,hit){
  const rank=source.skills[2];
  if(!rank||source.hp<=0||target.hp<=0||target.team===source.team||target.kind==="structure")return;
  const data=ability(match,2).levels[rank-1];
  if(match.random(1,10000)>data.chanceBasisPoints)return;
  hit.amount=Math.floor(hit.amount*data.multiplierBasisPoints/10000);
  hit.critical=data.multiplierBasisPoints;
  match.emit("critical",{source:source.id,target:target.id,skill:2,amount:hit.amount,multiplierBasisPoints:data.multiplierBasisPoints});
 },
 onAllyAttackHit(match,auraOwner,source,target,hit,damage){
  if(hit.miss||source.hp<=0||target.team===source.team||target.kind==="structure")return;
  const best=auraCandidates(match,source)[0];
  if(!best||best.hero.id!==auraOwner.id||best.special)return;
  if(ranged(match,source)&&!organic(match,target))return;
  heal(match,auraOwner,source,damage,best.rank);
 },
 onAttackStart(match,source,target){
  if(source.hp<=0||source.team===target.team||target.kind==="structure")return;
  const best=auraCandidates(match,source)[0];
  if(!best?.special)return;
  source.skillState??={};
  if((source.skillState.skeletonKingAuraGuard??0)>match.frame)return;
  const data=ability(match,1).rangedSupplement;
  source.skillState.skeletonKingAuraGuard=match.frame+ticks(data.guardMs);
  state(best.hero).aura.watches.push({source:source.id,target:target.id,rank:best.rank,until:match.frame+ticks(data.watchMs)});
 },
 onDamage(match,source,target,amount){
  if(amount<=0)return;
  for(const hero of match.players){
   if(hero?.key!=="skeletonKing")continue;
   const aura=state(hero).aura,completed=[];
   for(const watch of aura.watches){
    if(watch.source!==source.id||watch.target!==target.id||watch.until<=match.frame)continue;
    heal(match,hero,source,amount,watch.rank);completed.push(watch);
   }
   aura.watches=aura.watches.filter(watch=>!completed.includes(watch));
  }
 },
 onDeath(match,killer,hero){
  const rank=hero.skills[3];
  if(!rank||illusion(hero))return false;
  const data=ability(match,3).levels[rank-1],current=state(hero);
  deathSlow(match,hero,data);
  if(hero.cooldowns[3]>match.frame||hero.mana<data.mana*100)return false;
  hero.mana-=data.mana*100;
  hero.cooldowns[3]=match.frame+ticks(data.cooldownMs);
  hero.respawn=match.frame+ticks(data.reviveMs);
  hero.stunUntil=hero.slowUntil=hero.attackSlowUntil=0;
  hero.skillState.slows=[];
  current.reincarnation={at:hero.respawn,position:[hero.x,hero.y]};
  current.selectAt=match.frame+ticks(ability(match,3).selectionDelayMs);
  effect(match,hero,hero,3,ability(match,3).effect,data.reviveMs,"reincarnate");
  match.emit("reincarnate",{source:hero.id,skill:3});
  return true;
 },
 aiOrder(match,actor,target){
  if(!target||!match.canCast(actor,0,target)||!within(actor,target,match.rank(actor,0).castRange))return null;
  return {actor:actor.actor??actor.team,type:"cast",arg:0,target:target.id};
 },
 visuals(match,hero){
  const definition=ability(match,1),result=[];
  if(hero.hp>0&&hero.skills[1]&&match.units.has(hero.id))result.push({key:`skeletonKing:${hero.id}:AUav:owner`,source:hero.id,target:hero.id,skill:1,model:definition.ownerEffect.model,attachment:definition.ownerEffect.attachment,buff:definition.buff.id,phase:"auraOwner",sequence:"stand",loop:true});
  const current=hero.skillState?.skeletonKing,aura=current?.aura;
  for(const blast of current?.blasts??[]){
   const target=match.units.get(blast.target),rank=ability(match,0).levels[blast.rank-1];
   if(!target||target.hp<=0||blast.begin+ticks(rank.slowEndMs)<=match.frame)continue;
   const art=ability(match,0).fireEffect;
   result.push({key:`skeletonKing:${hero.id}:AHtb:${target.id}:${blast.begin}`,source:hero.id,target:target.id,skill:0,model:art.model,attachment:art.attachment,phase:"fire",sequence:"stand",loop:true,begin:blast.begin});
  }
  for(const target of match.units.values()){
   if(target.hp<=0)continue;
   const slow=target.skillState?.slows?.find(value=>value.source===hero.id&&value.ability==="A01Y"&&value.until>match.frame);
   const art=ability(match,3).deathSlow.buff;
   if(slow&&art.model)result.push({key:`skeletonKing:${hero.id}:A01Y:${target.id}`,source:hero.id,target:target.id,skill:3,model:art.model,attachment:art.attachment,phase:"deathSlow",sequence:"stand",loop:true});
  }
  if(current?.reincarnation&&current.reincarnation.at>match.frame){
   const art=ability(match,3).effect;
   result.push({key:`skeletonKing:${hero.id}:A01Y:revive`,source:hero.id,target:hero.id,skill:3,model:art.model,attachment:art.attachment,phase:"reincarnate",sequence:"birth",loop:false,allowDead:true,deathOnRemove:true});
  }
  for(const member of [...(aura?.members??[])].sort((a,b)=>a.id-b.id)){
   const target=match.units.get(member.id);
   if(!target||target.hp<=0||member.expires<=match.frame||member.special&&(!member.active||hero.hp<=0))continue;
   const best=auraCandidates(match,target)[0];
   if(!best||best.hero.id!==hero.id)continue;
   const buff=member.special?definition.rangedSupplement.specialBuff:definition.rangedSupplement.ordinaryBuff;
   if(buff.model)result.push({key:`skeletonKing:AUav:${buff.id}:${target.id}`,source:hero.id,target:target.id,skill:1,model:buff.model,attachment:buff.attachment,buff:buff.id,phase:"aura",sequence:"stand",loop:true});
  }
  return result;
 },
};
