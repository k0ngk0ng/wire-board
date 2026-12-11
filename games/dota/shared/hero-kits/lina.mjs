import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {isOrganicUnit,hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.lina??={sequence:0,waves:[],arrays:[],infernals:[],soulRegistered:false,soulBuffs:[],stuns:[],lightning:[],effects:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.lina.abilities[slot]];}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function organicVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc"));}
function magicVictim(match,hero,target){return organicVictim(match,hero,target)&&!isMagicImmune(match,target);}
function airTarget(match,target){const types=match.blueprint(target).targetTypes??[];return types.includes("air")&&!types.includes("ground");}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}

function effect(match,hero,target,slot,art,until=null,point=null,attachment=null){
 if(!art?.model)return 0;
 const current=state(hero),position=target??point,entry={serial:++current.sequence,target:target?.id??0,slot,art,attachment:attachment??art.attachment,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null,x:position.x,y:position.y};
 current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:entry.attachment,sequence:art.sequence,durationMs:(entry.until-match.frame)*50,persistent:true,phase:"linaOriginal",x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});return entry.serial;
}

function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}

function sweptWave(definition,wave,target,from,to){
 const rx=target.x-wave.x,ry=target.y-wave.y,projection=Math.round((rx*wave.dx+ry*wave.dy)/1000000),along=Math.max(from,Math.min(to,projection)),x=wave.x+Math.round(wave.dx*along/1000000),y=wave.y+Math.round(wave.dy*along/1000000),radius=definition.initialRadius*fixed+Math.round((definition.finalRadius-definition.initialRadius)*along/definition.distance),dx=target.x-x,dy=target.y-y;
 return dx*dx+dy*dy<=radius*radius;
}

function beginDragon(match,hero,order,rank){
 const current=state(hero),definition=ability(match,0),point=worldPoint(order.x,order.y),angle=Math.atan2(point.y-hero.y,point.x-hero.x);
 current.waves.push({serial:++current.sequence,x:hero.x,y:hero.y,dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000),facingMilliRadians:Math.round(angle*1000),front:0,hit:[],budget:definition.maximumDamage*100,rank:{...rank},begin:match.frame,complete:false,releaseAt:null,until:0});
}

function advanceDragon(match,hero,wave){
 if(wave.complete)return;
 const definition=ability(match,0),from=wave.front;wave.front=Math.min(definition.distance*fixed,wave.front+Math.round(definition.speed*fixed*definition.simulationProfile.stepMs/1000));
 for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(wave.budget>0&&!wave.hit.includes(target.id)&&magicVictim(match,hero,target)&&sweptWave(definition,wave,target,from,wave.front)){
  const amount=Math.min(wave.rank.damage*100,wave.budget);wave.hit.push(target.id);wave.budget-=amount;match.damage(hero,target,amount,"magic");match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 }
 if(wave.front>=definition.distance*fixed){wave.complete=true;wave.releaseAt=match.frame;wave.until=match.frame+ticks(definition.projectile.nativeSequences.death?.durationMs??0);}
}

function addStunVisual(match,hero,target,rank){
 const definition=ability(match,1);if(!applyStun(match,target,rank.stunMs,definition.stunBuff.id))return;
 const current=state(hero),until=target.stunUntil,record=current.stuns.find(value=>value.target===target.id);
 if(record){record.until=until;const entry=current.effects.find(value=>value.serial===record.effect&&value.releaseAt===null);if(entry)entry.until=until;else record.effect=effect(match,hero,target,1,definition.stunBuff,until);}
 else current.stuns.push({target:target.id,until,effect:effect(match,hero,target,1,definition.stunBuff,until)});
}

function strikeArray(match,hero,array){
 const current=state(hero),definition=ability(match,1),point={x:array.x,y:array.y};effect(match,hero,null,1,definition.effect,null,point);
 for(const target of match.units.values())if(magicVictim(match,hero,target)&&!airTarget(match,target)&&within(point,target,array.rank.aoe)){addStunVisual(match,hero,target,array.rank);match.damage(hero,target,array.rank.damage*100,"magic");}
 current.infernals.push({id:match.nextId++,x:point.x,y:point.y,at:match.frame+ticks(definition.summonDurationMs)});array.complete=true;
}

function removeSoul(match,hero,record){
 if(record.complete)return;
 record.complete=true;removeBuff(hero,record.buff);hero.skillState.speedBonuses=hero.skillState.speedBonuses?.filter(value=>value.source!==hero.id||value.ability!==record.ability)??[];for(const serial of record.effects)releaseEffect(match,hero,serial);
}

function fierySoul(match,hero){
 const current=state(hero),definition=ability(match,2),rank=definition.ranks[hero.skills[2]-1];if(!rank)return;
 const transition=rank.transitions.find(value=>hasUnitAbility(match,hero,value.buff)),ident=transition?.ability??rank.defaultAbility;
 if(transition){for(const record of current.soulBuffs)if(record.buff===transition.buff)removeSoul(match,hero,record);removeBuff(hero,transition.buff);}
 const stage=rank.stages.find(value=>value.ability===ident),until=match.frame+ticks(stage.durationMs);
 for(const record of current.soulBuffs)if(record.buff===stage.buff.id)removeSoul(match,hero,record);
 current.soulBuffs=current.soulBuffs.filter(value=>!value.complete);addBuff(hero,stage.buff.id);hero.skillState.speedBonuses??=[];hero.skillState.speedBonuses.push({source:hero.id,ability:stage.ability,buff:stage.buff.id,stackGroup:stage.buff.id,until,moveBasisPoints:stage.moveBasisPoints,attackBasisPoints:stage.attackBasisPoints});
 current.soulBuffs.push({rank:hero.skills[2],stack:stage.stack,buff:stage.buff.id,ability:stage.ability,until,effects:stage.buff.attachments.map(attachment=>effect(match,hero,hero,2,stage.buff,until,null,attachment))});
}

function lagunaBlade(match,hero,target,rank){
 const current=state(hero),definition=ability(match,3),blocked=captureSpellBlock(match,hero,target,3),shot=launchSpellProjectile(match,hero,{arg:3,target:target.id},rank,{homing:true,speed:definition.projectileSpeed,stepMs:50,impactSteps:1,amount:rank.scepter?0:rank.damage*100,blocked});
 shot.linaScepter=Boolean(rank.scepter);
 current.lightning.push({serial:++current.sequence,target:target.id,x:hero.x,y:hero.y,tx:target.x,ty:target.y,sourceHeight:match.blueprint(hero).weaponVisual?.launchZ??60,targetHeight:match.blueprint(target).weaponVisual?.impactZ??60,begin:match.frame,until:match.frame+ticks(definition.lightning.durationMs)});
 if(!rank.scepter||blocked)return;
 const ethereal=definition.scepter.etherealAbilities.some(id=>hasUnitAbility(match,target,id));
 if(!ethereal||!isMagicImmune(match,target))match.damage(hero,target,rank.damage*100,ethereal?"magic":"pure",ethereal?definition.scepter.etherealDamageProfile:definition.scepter.nativeDamageProfile);
 effect(match,hero,target,3,definition.effect);
}

export const linaKit={
 target(slot){return slot===2?"passive":slot===3?"unit":"point";},
 canCast(match,hero,slot,target){return slot===0||slot===1||slot===3&&organicVictim(match,hero,target)&&match.visibleTo(hero.team,target);},
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onLearn(match,hero,slot){const current=state(hero);if(slot===2&&hero.skills[2]===1&&!hero.illusion)current.soulRegistered=true;},
 onCastStart(match,hero,order,rank){
  if(order.arg!==3||rank.scepter)return true;
  const target=match.units.get(order.target);if(!target||!isMagicImmune(match,target))return true;
  const error=ability(match,3).castStartError,text=error.nativeText,prefix=text.prefix.slice(2);match.clearOrder(hero);match.emit("interfaceError",{source:hero.id,target:hero.id,skill:3,text:error.text,lifetimeMs:text.durationMs,color:[0,2,4,6].map(index=>Number.parseInt(prefix.slice(index,index+2),16)),nativePositionHundredths:[text.xBasisPoints/100,text.yBasisPoints/100],audienceActor:hero.actor??hero.team});match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:error.sound,global:true,audienceActor:hero.actor??hero.team});return false;
 },
 onSpellEffect(match,hero,event){if(hero.key!=="lina")return;const current=state(hero);if(current.soulRegistered&&hero.skills[2]&&ability(match,2).triggerAbilityIds.includes(event.ability))fierySoul(match,hero);},
 onCast(match,hero,order,rank){
  if(order.arg===0)beginDragon(match,hero,order,rank);
  else if(order.arg===1){const point=worldPoint(order.x,order.y);state(hero).arrays.push({...point,at:match.frame+ticks(ability(match,1).impactDelayMs),rank:{...rank}});}
  else if(order.arg===3){const target=match.units.get(order.target);if(target)lagunaBlade(match,hero,target,rank);}
 },
 onImpact(match,hero,target,hit){
  if(!hit.linaScepter&&!hit.blocked){if(magicVictim(match,hero,target))match.damage(hero,target,hit.amount,"magic");effect(match,hero,target,3,ability(match,3).effect);}
  match.emit("impact",{source:hero.id,target:target.id,skill:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onTick(match,hero){
  const current=state(hero);
  for(const wave of current.waves)advanceDragon(match,hero,wave);current.waves=current.waves.filter(value=>!value.complete||value.until>match.frame);
  for(const array of current.arrays)if(array.at<=match.frame)strikeArray(match,hero,array);current.arrays=current.arrays.filter(value=>!value.complete);
  for(const summon of current.infernals)if(summon.at<=match.frame){const definition=ability(match,1).proxy,dummy={id:summon.id,key:definition.id,kind:"proxy",team:hero.team,ownerActor:hero.actor??hero.team,x:summon.x,y:summon.y,hp:definition.hp*100,maxHp:definition.hp*100,abilities:[...definition.nativeAbilityIds],skillState:{},definition};match.killNoReward(null,dummy,"lina-lsa-timed-life");}current.infernals=current.infernals.filter(value=>value.at>match.frame);
  for(const record of current.soulBuffs)if(hero.hp<=0||record.until<=match.frame||!hasUnitAbility(match,hero,record.buff))removeSoul(match,hero,record);current.soulBuffs=current.soulBuffs.filter(value=>!value.complete);
  for(const record of current.stuns){const target=match.units.get(record.target);if(!target||target.hp<=0||target.stunUntil<=match.frame||record.until<=match.frame){releaseEffect(match,hero,record.effect);record.complete=true;}}current.stuns=current.stuns.filter(value=>!value.complete);
  for(const line of current.lightning){line.x=hero.x;line.y=hero.y;const target=match.units.get(line.target);if(target){line.tx=target.x;line.ty=target.y;}}current.lightning=current.lightning.filter(value=>value.until>match.frame);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&match.canCast(hero,3,target)&&(match.rank(hero,3).scepter||!isMagicImmune(match,target))&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.team,type:"cast",arg:3,target:target.id};
  for(const slot of [1,0])if(hero.skills[slot]&&match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return {actor:hero.team,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.lina,result=[];if(!current)return result;
  for(const wave of current.waves){const definition=ability(match,0),release=wave.complete;if(release&&wave.until<=match.frame)continue;result.push({kind:"projectile",key:`lina:${hero.id}:dragon:${wave.serial}:${release?"death":"flight"}`,source:hero.id,target:0,skill:0,model:definition.projectile.model,sequence:release?"death":"stand",loop:!release,begin:release?wave.releaseAt:wave.begin,until:release?wave.until:null,x:wave.x+Math.round(wave.dx*wave.front/1000000),y:wave.y+Math.round(wave.dy*wave.front/1000000),height:0,facingMilliRadians:wave.facingMilliRadians,allowDead:true});}
  for(const line of current.lightning)if(line.until>match.frame){const settings=ability(match,3).lightning;result.push({kind:"lightning",key:`lina:${hero.id}:laguna:${line.serial}`,source:hero.id,target:line.target,skill:3,type:settings.type,texture:settings.texture,settings,x:line.x,y:line.y,tx:line.tx,ty:line.ty,sourceHeight:line.sourceHeight,targetHeight:line.targetHeight,begin:line.begin,until:line.until});}
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;let sequence=art.sequence,begin=entry.begin,phase="initial",loop=false;
   if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}
   else if(entry.sustained){const birth=ticks(art.nativeSequences.birth?.durationMs??0);if(art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}
   result.push({kind:ground?"ground":"attachment",key:`lina:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:entry.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});
  }
  return result;
 },
};
