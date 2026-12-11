import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {isPaused,isHexed}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,nativeTargetClassAllowed}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.omniknight??={sequence:0,effects:[],carriers:[],repels:[],guardians:[],auraCasterEffect:0};}
function ability(match,slot){return match.data.abilities[match.data.heroes.omniknight.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="omniknight");}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||unit.kind===kind||match.blueprint(unit).unitTypes?.includes(kind));}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function nativeLevel(match,unit,id){
 const override=unit.nativeAbilityLevels?.[id]??unit.skillState?.nativeAbilityLevels?.[id]??unit.abilities?.[id];if(Number.isSafeInteger(override))return Math.max(0,override);if(unit.removedNativeAbilities?.includes(id))return 0;const slot=match.data.heroes[unit.key]?.abilities?.indexOf(id)??-1;if(slot>=0)return unit.skills[slot]??0;return hasUnitAbility(match,unit,id)?1:0;
}
function nativeClass(match,target,definition,rank=1){
 const types=definition.targetTypes??[];if(!nativeTargetClassAllowed(match,target,definition,rank)||classified(match,target,"structure")&&!types.includes("structure")||target.invulnerable&&!types.includes("invulnerable")&&!types.includes("invu"))return false;const native=match.blueprint(target),air=native.targetTypes?.includes("air"),ground=native.targetTypes?.includes("ground");return !(air&&!ground&&!types.includes("air")||ground&&!air&&!types.includes("ground"));
}
function friendly(match,hero,target,definition){return target.team===hero.team||target.team<0&&definition.targetTypes.includes("neutral");}
function tokenField(slot){return slot===0?"omniknightPurification":slot===1?"omniknightRepel":"omniknightGuardian";}
function collection(slot){return slot===0?"carriers":slot===1?"repels":"guardians";}

function effect(match,hero,target,slot,art,durationMs=null){
 if(!art?.model)return 0;const current=state(hero),sustained=durationMs!==null,until=sustained&&durationMs===0?Number.MAX_SAFE_INTEGER:match.frame+ticks(durationMs??art.modelDurationMs),entry={serial:++current.sequence,target:target.id,x:target.x,y:target.y,slot,art,begin:match.frame,until,sustained,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs:until===Number.MAX_SAFE_INTEGER?0:(until-match.frame)*50,persistent:true,phase:"omniknightOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});return entry.serial;
}
function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function timedBuff(match,hero,target,slot,durationMs,extra={}){
 const current=state(hero),definition=ability(match,slot),field=tokenField(slot),previous=target.skillState?.[field];if(previous){const owner=match.units.get(previous.source);if(owner)releaseEffect(match,owner,previous.effect);}const token={source:hero.id,serial:++current.sequence,untilUs:match.frame*50000+durationMs*1000,effect:effect(match,hero,target,slot,definition.buff,durationMs),...extra};addBuff(target,definition.buff.id);target.skillState[field]=token;current[collection(slot)].push({...token,target:target.id,complete:false});return token;
}
function endTimed(match,hero,entry,slot){
 if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),field=tokenField(slot),token=target?.skillState?.[field];if(token?.source===hero.id&&token.serial===entry.serial){delete target.skillState[field];removeBuff(target,ability(match,slot).buff.id);}releaseEffect(match,hero,entry.effect);
}
function syncTimed(match,hero,slot){
 const current=state(hero),field=tokenField(slot),entries=current[collection(slot)];for(const entry of entries){const target=match.units.get(entry.target),token=target?.skillState?.[field];if(!target||target.hp<=0||entry.untilUs<=match.frame*50000||token?.source!==hero.id||token.serial!==entry.serial||!hasUnitAbility(match,target,ability(match,slot).buff.id))endTimed(match,hero,entry,slot);}current[collection(slot)]=entries.filter(value=>!value.complete);
}

function purification(match,hero,target,rank){
 if(!target)return;const definition=ability(match,0);timedBuff(match,hero,target,0,definition.nativeArmorDurationMs);effect(match,hero,target,0,definition.effect);const before=target.hp;if(target.hp>definition.healingLifeThresholdHundredths)target.hp=Math.min(target.maxHp,target.hp+rank.healHundredths);const hits=[];for(const victim of match.units.values())if(victim.team!==hero.team&&!classified(match,victim,"structure")&&nativeLevel(match,victim,definition.excludedMarker)!==definition.excludedMarkerLevel&&within(target,victim,definition.scriptRadius))hits.push({target:victim.id,amount:match.damage(hero,victim,rank.damageHundredths,"pure",definition.nativeDamageProfile)});match.emit("purification",{source:hero.id,target:target.id,skill:0,rank:rank.rank,healedHundredths:target.hp-before,damageHundredths:rank.damageHundredths,hits});
}
function repel(match,hero,target,rank){if(!target)return;timedBuff(match,hero,target,1,rank.durationMs,{rank:rank.rank});match.emit("repel",{source:hero.id,target:target.id,skill:1,rank:rank.rank,durationMs:rank.durationMs,buff:ability(match,1).buff.id});}
function auraOwner(match,target){const definition=ability(match,2);return owners(match).filter(hero=>hero.hp>0&&hero.skills[2]>0&&target.hp>0&&target.team!==hero.team&&nativeClass(match,target,definition,hero.skills[2])&&within(hero,target,definition.levels[hero.skills[2]-1].aoe)).sort((a,b)=>b.skills[2]-a.skills[2]||a.id-b.id)[0]??null;}
function clearDegen(match,target){
 const mark=target.skillState?.omniknightDegen;if(!mark)return;const owner=match.units.get(mark.source);if(owner)releaseEffect(match,owner,mark.effect);target.skillState.slows=target.skillState.slows?.filter(value=>value.buff!==ability(match,2).buff.id)??[];removeBuff(target,ability(match,2).buff.id);delete target.skillState.omniknightDegen;
}
function syncAura(match){
 const definition=ability(match,2);for(const target of match.units.values()){const owner=auraOwner(match,target),mark=target.skillState?.omniknightDegen;if(mark&&(mark.source!==owner?.id||mark.rank!==owner?.skills[2]||!hasUnitAbility(match,target,definition.buff.id)))clearDegen(match,target);if(owner&&!target.skillState?.omniknightDegen){const rank=definition.levels[owner.skills[2]-1];addBuff(target,definition.buff.id);target.skillState.omniknightDegen={source:owner.id,rank:rank.rank,effect:effect(match,owner,target,2,definition.buff,0)};target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==definition.buff.id);target.skillState.slows.push({source:owner.id,ability:definition.id,buff:definition.buff.id,stackGroup:definition.buff.id,until:Number.MAX_SAFE_INTEGER,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});}}
 for(const hero of owners(match)){const current=state(hero),enabled=hero.hp>0&&hero.skills[2]>0;if(enabled&&!current.auraCasterEffect)current.auraCasterEffect=effect(match,hero,hero,2,definition.effect,0);else if(!enabled&&current.auraCasterEffect){releaseEffect(match,hero,current.auraCasterEffect);current.auraCasterEffect=0;}}
}
function guardianAngel(match,hero,rank){
 const definition=ability(match,3),native=rank.scepter?definition.scepter:definition,targets=[...match.units.values()].filter(target=>target.hp>0&&friendly(match,hero,target,native)&&nativeClass(match,target,native,rank.rank)&&within(hero,target,rank.aoe));effect(match,hero,hero,3,definition.casterEffect);for(const target of targets)timedBuff(match,hero,target,3,rank.durationMs,{rank:rank.rank,scepter:Boolean(rank.scepter),armorHundredths:rank.armorHundredths,hpRegenHundredths:rank.hpRegenHundredths});match.emit("guardianAngel",{source:hero.id,skill:3,rank:rank.rank,scepter:Boolean(rank.scepter),targets:targets.map(target=>target.id),durationMs:rank.durationMs,armorHundredths:rank.armorHundredths,hpRegenHundredths:rank.hpRegenHundredths});
}

export const omniknightKit={
 target(slot){return ["unit","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){if(slot===2)return false;if(slot===3)return true;if(!target||target.hp<=0||!match.visibleTo(hero.team,target)||!nativeClass(match,target,ability(match,slot),hero.skills[slot]))return false;return slot===1||slot===0&&friendly(match,hero,target,ability(match,0))&&!isMagicImmune(match,target);},
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 modifyUnitStats(match,hero,target,stats){const token=target.skillState?.omniknightGuardian;if(token?.source!==hero.id||target.hp<=0||token.untilUs<=match.frame*50000||!hasUnitAbility(match,target,ability(match,3).buff.id))return stats;return {...stats,armor100:stats.armor100+token.armorHundredths,hpRegen:(stats.hpRegen??0)+token.hpRegenHundredths};},
 onLearn(match,hero,slot){if(slot===2)syncAura(match);},
 onCast(match,hero,order,rank){if(order.arg===0)purification(match,hero,match.units.get(order.target),rank);else if(order.arg===1)repel(match,hero,match.units.get(order.target),rank);else if(order.arg===3)guardianAngel(match,hero,rank);},
 onUnitDeath(match,killer,target){for(const hero of owners(match))for(const slot of [0,1,3]){const current=state(hero);for(const entry of current[collection(slot)])if(entry.target===target.id)endTimed(match,hero,entry,slot);current[collection(slot)]=current[collection(slot)].filter(value=>!value.complete);}clearDegen(match,target);syncAura(match);},
 onTick(match,hero){const current=state(hero);for(const slot of [0,1,3])syncTimed(match,hero,slot);if(owners(match)[0]?.id===hero.id)syncAura(match);for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}if(entry.releaseAt===null&&entry.until<=match.frame)releaseEffect(match,hero,entry.serial);}current.effects=current.effects.filter(value=>value.until>match.frame);},
 aiOrder(match,hero,target){
  if(hero.hp<=0||hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero))return null;const threat=target&&target.team!==hero.team&&match.visibleTo(hero.team,target),friends=[...match.units.values()].filter(value=>value.hp>0&&value.team===hero.team&&match.visibleTo(hero.team,value));if(hero.skills[3]&&match.canCast(hero,3)&&threat&&within(hero,target,ability(match,3).levels[hero.skills[3]-1].aoe)&&friends.some(value=>within(hero,value,600)&&value.hp*4<value.maxHp*3&&!hasUnitAbility(match,value,ability(match,3).buff.id)))return {actor:hero.actor,type:"cast",arg:3,target:0};if(hero.skills[0]){const rank=match.rank(hero,0),candidate=friends.filter(value=>match.canCast(hero,0,value)&&within(hero,value,rank.castRange)&&(value.hp>ability(match,0).healingLifeThresholdHundredths&&(value.maxHp-value.hp)*2>=rank.healHundredths||threat&&within(value,target,ability(match,0).scriptRadius))).sort((a,b)=>(b.maxHp-b.hp)-(a.maxHp-a.hp)||a.id-b.id)[0];if(candidate)return {actor:hero.actor,type:"cast",arg:0,target:candidate.id};}if(hero.skills[1]&&threat&&within(hero,target,700)){const candidate=friends.filter(value=>match.canCast(hero,1,value)&&within(hero,value,match.rank(hero,1).castRange)&&!isMagicImmune(match,value)).sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id)[0];if(candidate)return {actor:hero.actor,type:"cast",arg:1,target:candidate.id};}return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.omniknight,result=[];if(!current)return result;for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;let sequence=art.sequence,begin=entry.begin,phase="initial",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}else if(entry.sustained){const birth=ticks(art.nativeSequences.birth?.durationMs??0);if(art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:ground?"ground":"attachment",key:`omniknight:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until===Number.MAX_SAFE_INTEGER?null:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}return result;
 },
};
