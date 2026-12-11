import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {hasUnitAbility,isOrganicUnit,isWardUnit,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.dragonKnight??={sequence:0,waves:[],effects:[],stuns:[],watches:[],corrosions:[],frosts:[],corrosionRegistered:false,form:null};}
function ability(match,slot){return match.data.abilities[match.data.heroes.dragonKnight.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="dragonKnight");}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function activeForm(match,hero){const form=hero.skillState?.dragonKnight?.form;return form&&hero.hp>0&&form.until>match.frame?form:null;}
function organicVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc"));}
function fireVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isWardUnit(match,target)&&!hasUnitAbility(match,target,"Aloc")&&!isMagicImmune(match,target));}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}

function effect(match,hero,target,slot,art,until=null,attachment=null){
 if(!art?.model)return 0;const current=state(hero),entry={serial:++current.sequence,target:target.id,x:target.x,y:target.y,slot,art,attachment:attachment??art.attachment,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:entry.attachment,sequence:art.sequence,persistent:true,phase:"dragonKnightOriginal",durationMs:(entry.until-match.frame)*50});return entry.serial;
}

function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function extendEffect(hero,serial,until){const entry=hero.skillState?.dragonKnight?.effects.find(value=>value.serial===serial&&value.releaseAt===null);if(entry)entry.until=until;}
function syncTail(match,hero){if(!hero.skills[1])return;const id=ability(match,1).castAbility;hero.skillState??={};hero.skillState.nativeAbilityLevels??={};hero.skillState.nativeAbilityLevels[id]=hero.skills[1]+(activeForm(match,hero)?4:0);hero.nativeAbilities??=[];if(!hero.nativeAbilities.includes(id))hero.nativeAbilities.push(id);}

function endForm(match,hero,reason){
 const current=state(hero),form=current.form;if(!form)return;removeBuff(hero,ability(match,3).buffs[form.rank-1].id);current.form=null;syncTail(match,hero);match.unitBodies?.invalidate();match.emit("dragonFormEnd",{source:hero.id,skill:3,rank:form.rank,reason});
}

function elderDragon(match,hero,rank){
 const current=state(hero),definition=ability(match,3);if(current.form)endForm(match,hero,"recast");current.form={rank:rank.rank,unitId:rank.unitId,begin:match.frame,until:match.frame+ticks(rank.durationMs)};addBuff(hero,definition.buffs[rank.rank-1].id);syncTail(match,hero);match.unitBodies?.invalidate();effect(match,hero,hero,3,definition.effect);match.emit("dragonFormStart",{source:hero.id,skill:3,rank:rank.rank,unitId:rank.unitId,until:current.form.until});
}

function beginFire(match,hero,order,rank){
 const current=state(hero),definition=ability(match,0),point=worldPoint(order.x,order.y),angle=Math.atan2(point.y-hero.y,point.x-hero.x);current.waves.push({serial:++current.sequence,x:hero.x,y:hero.y,dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000),facingMilliRadians:Math.round(angle*1000),front:0,hit:[],budget:definition.maximumDamageHundredths,rank:{...rank},begin:match.frame,complete:false,releaseAt:null,until:0});
}

function sweptFire(definition,wave,target,from,to){
 const rx=target.x-wave.x,ry=target.y-wave.y,projection=Math.round((rx*wave.dx+ry*wave.dy)/1000000);if(projection<0||projection>definition.distance*fixed)return false;const along=Math.max(from,Math.min(to,projection)),x=wave.x+Math.round(wave.dx*along/1000000),y=wave.y+Math.round(wave.dy*along/1000000),radius=definition.initialRadius*fixed+Math.round((definition.finalRadius-definition.initialRadius)*along/definition.distance),dx=target.x-x,dy=target.y-y;return dx*dx+dy*dy<=radius*radius;
}

function advanceFire(match,hero,wave){
 if(wave.complete)return;const definition=ability(match,0),from=wave.front;wave.front=Math.min(definition.distance*fixed,wave.front+Math.round(definition.speed*fixed*definition.simulationProfile.stepMs/1000));for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(wave.budget>0&&!wave.hit.includes(target.id)&&fireVictim(match,hero,target)&&sweptFire(definition,wave,target,from,wave.front)){wave.hit.push(target.id);const amount=Math.min(wave.rank.damageHundredths,wave.budget);wave.budget-=amount;match.damage(hero,target,amount,"magic");match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});}if(wave.front>=definition.distance*fixed){wave.complete=true;wave.releaseAt=match.frame;wave.until=match.frame+ticks(definition.projectile.nativeSequences.death?.durationMs??0);}
}

function dragonTail(match,hero,order,rank){
 const target=match.units.get(order.target);if(!target)return;const definition=ability(match,1),form=activeForm(match,hero),shot=launchSpellProjectile(match,hero,order,rank,{homing:true,speed:definition.projectileSpeed,stepMs:50,impactSteps:1,disjointable:true,blocked:captureSpellBlock(match,hero,target,1)});shot.dragonKnightRank={...rank};effect(match,hero,hero,1,definition.effect,null,form?definition.dragonAttachment:definition.effect.attachment);hero.action=form?"stand":"stand defend";hero.actionAt=match.frame;
}

function tailImpact(match,hero,target,hit,rank){
 const definition=ability(match,1),captured=hit.dragonKnightRank??rank;if(!hit.blocked&&organicVictim(match,hero,target)&&!isMagicImmune(match,target)){if(applyStun(match,target,captured.stunMs,definition.stunBuff.id))state(hero).stuns.push({target:target.id,until:target.stunUntil,effect:effect(match,hero,target,1,definition.stunBuff,target.stunUntil)});match.damage(hero,target,hit.amount,"magic");}match.emit("impact",{source:hero.id,target:target.id,skill:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function corrosionMark(target){target.skillState??={};return target.skillState.dragonKnightCorrosion??={source:0,untilUs:0};}
function saveCorrosion(target,definition,mark){target.skillState??={};target.skillState.nativeExpiryUs??={};target.skillState.nativeExpiryUs[definition.targetExpiryKey]=mark.untilUs;}

function applyCorrosion(match,hero,target){
 const definition=ability(match,3).corrosion,current=state(hero),now=match.frame*50000,mark=corrosionMark(target),active=mark.untilUs>now;mark.untilUs=now+definition.durationUs;if(!active){mark.source=hero.id;current.corrosions.push({serial:++current.sequence,target:target.id,nextUs:now+definition.periodUs,complete:false});}saveCorrosion(target,definition,mark);match.emit("dragonCorrosion",{source:hero.id,target:target.id,timerSource:mark.source,untilUs:mark.untilUs,skill:3});
}

function corrosionTick(match,hero,entry,atUs){
 const definition=ability(match,3).corrosion,target=match.units.get(entry.target);if(!target){entry.complete=true;return;}const divisor=target.kind==="hero"?definition.heroDivisorBasisPoints:10000;let raw=definition.damageHundredths;if(target.hp<=Math.floor(raw*divisor/10000))raw=Math.max(0,Math.floor(target.hp*10000/divisor)-definition.nonlethalSubtractHundredths);if(target.hp>0)match.damage(hero,target,raw,"magic",definition.damageProfile);if(atUs>=corrosionMark(target).untilUs)entry.complete=true;else entry.nextUs+=definition.periodUs;
}

function endFrost(match,hero,entry){
 if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,3).frost;if(target){const mark=target.skillState?.dragonKnightFrost;if(mark?.source===hero.id&&mark.serial===entry.serial){target.skillState.slows=target.skillState.slows?.filter(value=>value.dragonKnightToken!==entry.serial||value.source!==hero.id)??[];removeBuff(target,definition.buff.id);delete target.skillState.dragonKnightFrost;}}releaseEffect(match,hero,entry.effect);
}

function frostTarget(match,hero,target){return organicVictim(match,hero,target)&&!isMagicImmune(match,target);}

function applyFrost(match,hero,target){
 const current=state(hero),definition=ability(match,3).frost;for(const owner of owners(match))for(const old of state(owner).frosts)if(old.target===target.id)endFrost(match,owner,old);const until=match.frame+ticks(target.kind==="hero"?definition.durationMs:definition.unitDurationMs),entry={serial:++current.sequence,target:target.id,until,complete:false,effect:effect(match,hero,target,3,definition.buff,until)};current.frosts.push(entry);addBuff(target,definition.buff.id);target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==definition.buff.id);target.skillState.slows.push({source:hero.id,ability:definition.ability,buff:definition.buff.id,stackGroup:definition.buff.id,dragonKnightToken:entry.serial,until,moveBasisPoints:definition.moveSlowBasisPoints,attackBasisPoints:definition.attackSlowBasisPoints});target.skillState.dragonKnightFrost={source:hero.id,serial:entry.serial};
}

function blueFrost(match,hero,primary){
 const form=activeForm(match,hero);if(form?.rank!==3)return;const splash=ability(match,3).forms[2].splash,types=splash.targetTypes??[],radius=splash.radii.at(-1);for(const target of match.units.values())if(frostTarget(match,hero,target)&&(target.id===primary.id||within(target,primary,radius)&&((match.blueprint(target).targetTypes??[]).includes("air")?types.includes("air"):types.includes("ground"))))applyFrost(match,hero,target);
}

export const dragonKnightKit={
 target(slot){return slot===0?"point":slot===1?"unit":slot===2?"passive":"none";},
 canCast(match,hero,slot,target){return slot===0||slot===3&&!activeForm(match,hero)||slot===1&&organicVictim(match,hero,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target);},
 unitDefinition(match,hero,base){const active=activeForm(match,hero);if(!active)return base;const form=ability(match,3).forms[active.rank-1];return {...base,...form,attributesLevel1:base.attributesLevel1,attributeGainHundredths:base.attributeGainHundredths,attributeGainTenths:base.attributeGainTenths,primary:base.primary,baseHp:base.baseHp,baseMana:base.baseMana,armorBaseHundredths:base.armorBaseHundredths,armorPerAgilityHundredths:base.armorPerAgilityHundredths};},
 modifyRank(match,hero,slot,rank){return slot===1&&rank?.rank?{...rank,...(activeForm(match,hero)?ability(match,1).dragonLevels:ability(match,1).levels)[rank.rank-1]}:rank;},
 modifyStats(match,hero,stats){const rank=hero.skills[2]?ability(match,2).levels[hero.skills[2]-1]:null;return rank?{...stats,hpRegen:stats.hpRegen+rank.hpRegenHundredths,armor100:stats.armor100+rank.armorHundredths}:stats;},
 abilityPresentation(match,hero,slot){if(slot!==1)return undefined;const definition=ability(match,1);return {icon:definition.icon,name:definition.name,description:definition.description};},
 onLearn(match,hero,slot){const current=state(hero);if(slot===1&&!hero.illusion&&!hero.isIllusion)syncTail(match,hero);if(slot===3&&hero.skills[3]===1&&!hero.illusion&&!hero.isIllusion)current.corrosionRegistered=true;},
 onCast(match,hero,order,rank){if(order.arg===0)beginFire(match,hero,order,rank);else if(order.arg===1)dragonTail(match,hero,order,rank);else if(order.arg===3)elderDragon(match,hero,rank);},
 onImpact(match,hero,target,hit,rank){if(hit.skill===1)tailImpact(match,hero,target,hit,rank);},
 onAttackStart(match,source,target){if(source.key!=="dragonKnight"||!target||target.team===source.team)return;const current=state(source),definition=ability(match,3).corrosion;if(current.corrosionRegistered&&hasUnitAbility(match,source,definition.ability))current.watches.push({target:target.id,untilUs:match.frame*50000+definition.watchUs});},
 onDamage(match,source,target){if(source?.key!=="dragonKnight")return;const current=state(source),now=match.frame*50000,matched=current.watches.filter(value=>value.target===target.id&&value.untilUs>now);current.watches=current.watches.filter(value=>!matched.includes(value));for(const watch of matched)applyCorrosion(match,source,target);},
 onAttackHit(match,source,target,hit){if(source.key!=="dragonKnight"||hit.miss||hit.secondary)return;blueFrost(match,source,target);},
 onUnitDeath(match,killer,victim){if(victim.key==="dragonKnight")endForm(match,victim,"death");for(const hero of owners(match))for(const entry of state(hero).frosts)if(entry.target===victim.id)endFrost(match,hero,entry);},
 onTick(match,hero){
  const current=state(hero),now=match.frame*50000;if(current.form&&(hero.hp<=0||current.form.until<=match.frame))endForm(match,hero,hero.hp<=0?"death":"timer");syncTail(match,hero);current.watches=current.watches.filter(value=>value.untilUs>now);for(const wave of current.waves)advanceFire(match,hero,wave);current.waves=current.waves.filter(value=>!value.complete||value.until>match.frame);for(const entry of current.corrosions)while(!entry.complete&&entry.nextUs<=now)corrosionTick(match,hero,entry,entry.nextUs);current.corrosions=current.corrosions.filter(value=>!value.complete);for(const entry of current.frosts){const target=match.units.get(entry.target);if(!target||target.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,target,ability(match,3).frost.buff.id))endFrost(match,hero,entry);}current.frosts=current.frosts.filter(value=>!value.complete);for(const entry of current.stuns){const target=match.units.get(entry.target);if(!target||target.hp<=0||target.stunUntil<=match.frame||entry.until<=match.frame){releaseEffect(match,hero,entry.effect);entry.complete=true;}}current.stuns=current.stuns.filter(value=>!value.complete);for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;const actor=hero.actor??hero.team;if(hero.skills[3]&&match.canCast(hero,3)&&within(hero,target,600))return {actor,type:"cast",arg:3,target:0};if(hero.skills[1]&&match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor,type:"cast",arg:1,target:target.id};if(hero.skills[0]&&match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.dragonKnight,result=[];if(!current)return result;for(const wave of current.waves){if(wave.complete&&wave.until<=match.frame)continue;const definition=ability(match,0);result.push({kind:"projectile",key:`dragonKnight:${hero.id}:fire:${wave.serial}:${wave.complete?"death":"flight"}`,source:hero.id,target:0,skill:0,model:definition.projectile.model,sequence:wave.complete?"death":definition.projectile.sequence,loop:false,begin:wave.complete?wave.releaseAt:wave.begin,until:wave.complete?wave.until:null,x:wave.x+Math.round(wave.dx*wave.front/1000000),y:wave.y+Math.round(wave.dy*wave.front/1000000),height:0,facingMilliRadians:wave.facingMilliRadians,allowDead:true});}for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;let sequence=entry.art.sequence,begin=entry.begin,phase="birth",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="death";}else if(entry.sustained){const birth=ticks(entry.art.nativeSequences.birth?.durationMs??0);if(entry.art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:ground?"ground":"attachment",key:`dragonKnight:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}return result;
 },
};
