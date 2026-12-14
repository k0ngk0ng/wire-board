import {fixed}from "./navigation.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";
import {applyPause,removePause,defaultFlyHeight,setFlyHeight}from "./status.mjs";
import {applySilence}from "./silence.mjs";
import {applyDisarm}from "./disarm.mjs";
import {slowModifiers,slowedSpeed,speedModifiers}from "./skill-modifiers.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isLocustUnit,isOrganicUnit,isWardUnit}from "./spell-protection.mjs";

const diffusalIds=["I08R","I0J9","I0EV","I0JA"];
const owned=(unit,id)=>unit.inventory?.some(item=>item?.id===id);
const item=(match,id)=>match.data.itemCatalog[id]?.active??match.data.itemCatalog[id]?.attack;
const melee=(match,unit)=>match.blueprint(unit).weaponType==="normal";
const unitId=(match,unit)=>match.blueprint(unit).id??unit.key;
const modifiers=["armorBonuses","slows","disarms","silences","spellDamageModifiers"];

function state(unit){
 unit.skillState??={};
 return unit.skillState.disableItems??={serial:0,entries:[],effects:[],attacks:[],maimReady:0,feedbackReady:0};
}

function addBuff(unit,id){
 if(!id)return;
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function clearBuff(unit,id){
 if(!id||!unit.skillState?.buffs)return;
 unit.skillState.buffs=unit.skillState.buffs.filter(buff=>buff!==id);
}

function activate(match,source,target,id,kind,duration,buff,extra={}){
 const current=state(source),serial=++current.serial;
 const entry={serial,token:"disable:"+source.id+":"+serial,itemId:id,source:source.id,target:target.id,kind,buff:buff??"",begin:match.frame,until:match.frame+ticks(duration),...extra};
 current.entries.push(entry);target.skillState??={};addBuff(target,buff);
 return entry;
}

function attach(unit,key,entry,ability,fields){
 unit.skillState[key]??=[];
 const value={source:entry.source,ability,buff:entry.buff,until:entry.until,disableToken:entry.token,...fields};
 unit.skillState[key].push(value);
 return value;
}

function burst(match,source,target,id,name,point){
 const current=state(source),art=item(match,id).art[name];
 const sequence=art.nativeSequences.death?"death":art.sequence;
 current.effects.push({serial:++current.serial,itemId:id,name,target:target?.id??0,x:point?.x??target.x,y:point?.y??target.y,sequence,begin:match.frame,until:match.frame+Math.max(1,ticks(art.nativeSequences[sequence].durationMs))});
}

function releaseCyclone(match,target,entry){
 if(entry.released)return;
 entry.released=true;
 removePause(match,target,entry.token);
 clearBuff(target,entry.buff);
 target.pathingDisabled=entry.pathingDisabled;target.invulnerable=entry.invulnerable;
 setFlyHeight(match,target,entry.height/fixed);
 match.unitBodies.invalidate();
}

function detach(match,entry){
 if(entry.removed)return;
 entry.removed=true;
 const target=match.units.get(entry.target);
 if(!target)return;
 if(entry.kind==="wind")releaseCyclone(match,target,entry);
 if(entry.kind==="purge"&&entry.pauseUntil)removePause(match,target,entry.token);
 if(entry.kind==="burn"){
  target.skillState.itemSoulBurn=(target.skillState.itemSoulBurn??[]).filter(row=>row.token!==entry.token);
  if(!target.skillState.itemSoulBurn.length)delete target.skillState.itemSoulBurn;
 }
 for(const name of modifiers){
  const rows=target.skillState[name];
  if(rows?.some(row=>row.disableToken===entry.token))target.skillState[name]=rows.filter(row=>row.disableToken!==entry.token);
 }
 if(entry.buff&&!modifiers.some(name=>target.skillState[name]?.some(row=>row.buff===entry.buff)))clearBuff(target,entry.buff);
}

function dispel(target,ally){
 const current=target.skillState;
 if(!current)return;
 const removed=new Set();
 for(const key of ["speedBonuses","armorBonuses","attackBonuses","attackPercentBonuses","invisibility","slows","hexes","silences","disarms","roots","blinds","sleeps","spellDamageModifiers"]){
  if(!current[key])continue;
  current[key]=current[key].filter(row=>{
   if(!row.buff||row.hiddenFromTrueSight||row.dispellable===false||["BNdo","B0HM"].includes(row.buff))return true;
   const positive=row.positive??(key==="speedBonuses"||key==="invisibility"||row.damageHundredths>0||row.damageBasisPoints>0||row.armorHundredths>0);
   if(positive===ally)return true;
   removed.add(row.buff);
   return false;
  });
 }
 for(const buff of removed)clearBuff(target,buff);
}

function cyclone(match,source,target,id,active){
 const height=target.skillState?.nativeFlyHeightFixed??Math.round(defaultFlyHeight(match,target)*fixed);
 dispel(target,target.team===source.team);
 const duration=target.kind==="hero"?active.durationMs:active.unitDurationMs;
 const entry=activate(match,source,target,id,"wind",duration,active.buff,{height,impactAt:match.frame+ticks(active.impactMs),pathingDisabled:Boolean(target.pathingDisabled),invulnerable:Boolean(target.invulnerable)});
 match.clearOrder(target,"cyclone");
 match.disjoint(target);
 applyPause(match,target,{source:source.id,ability:active.cycloneAbility,token:entry.token});
 target.invulnerable=true;target.pathingDisabled=true;
 match.unitBodies.invalidate();
}

function updateCyclone(match,source,target,entry,active){
 if(!entry.released){
  if(entry.until<=match.frame||!hasUnitAbility(match,target,entry.buff))releaseCyclone(match,target,entry);
  else{
   const fraction=Math.min(1,(match.frame-entry.begin)/6,(entry.until-match.frame)/6);
   setFlyHeight(match,target,entry.height/fixed+300*fraction);
  }
 }
 if(entry.impactAt>match.frame)return;
 detach(match,entry);
 if(source!==target){
  const amount=match.damage(source,target,active.landingHundredths,"magic",active.damageProfile);
  match.emit("itemCycloneImpact",{source:source.id,target:target.id,itemId:entry.itemId,amount});
 }
}

function soulBurn(match,source,target,id,active){
 const entry=activate(match,source,target,id,"burn",active.listenerMs,active.buff,{damageProduct:0});
 applySilence(match,target,active.durationMs,active.buff,{source:source.id,ability:active.abilityId,interruptSpells:true});
 const row=target.skillState.silences.at(-1);
 row.disableToken=entry.token;
 target.skillState.itemSoulBurn??=[];
 target.skillState.itemSoulBurn.push({source:source.id,token:entry.token});
}

function settleBurn(match,source,target,entry,active){
 if(entry.removed)return;
 const raw=Math.floor(entry.damageProduct/10000);
 detach(match,entry);
 const amount=raw>0?match.damage(source,target,raw,"magic",active.damageProfile):0;
 match.emit("itemSoulBurn",{source:source.id,target:target.id,itemId:entry.itemId,amount,raw});
}

function armor(match,source,target,id,active,positive){
 const ability=positive?active.bonusId:active.penaltyId;
 const entry=activate(match,source,target,id,"valor",active.durationMs,ability);
 attach(target,"armorBonuses",entry,ability,{positive,dispellable:false,armorHundredths:positive?active.bonus:active.penalty});
}

function discord(match,source,id,active,point){
 const aim=worldPoint(point.x,point.y),radius2=(active.radius*fixed)**2;
 burst(match,source,null,id,"nova",aim);
 for(const unit of match.units.values()){
  if(unit.team===source.team||unit.hp<=0||unit.kind==="structure"||(unit.x-aim.x)**2+(unit.y-aim.y)**2>radius2)continue;
  const code=unitId(match,unit),definition=match.blueprint(unit);
  if(isLocustUnit(match,unit)||hasUnitAbility(match,unit,active.marker)||active.excludedTypes.includes(code))continue;
  if((unit.kind==="roshan"||unit.ancient||definition.unitTypes?.includes("ancient"))&&!active.allowedAncients.includes(code))continue;
  const entry=activate(match,source,unit,id,"debuff",active.durationMs,active.buff);
  attach(unit,"spellDamageModifiers",entry,active.amplifier,{damageTakenBasisPoints:active.damageTakenBasisPoints,dispellable:false});
 }
}

function purgeScript(match,target,active){
 const ids=new Set(active.removeIds);
 if(match.players.some(hero=>hero&&unitId(match,hero)===active.dynamicHero)){
  ids.add(active.dynamicBuff);
  for(const id of active.dynamicIds)ids.add(id);
 }
 for(const id of match.blueprint(target).nativeAbilityIds??[]){
  if(!ids.has(id)||target.removedNativeAbilities?.includes(id))continue;
  target.removedNativeAbilities??=[];target.removedNativeAbilities.push(id);
 }
 for(const owner of [target,target.skillState]){
  if(!owner)continue;
  for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities","nativeAbilityLevels"]){
   const values=owner[key];
   if(Array.isArray(values))owner[key]=values.filter(id=>!ids.has(id));
   else if(values&&typeof values==="object")for(const id of ids)delete values[id];
  }
 }
 if(!target.skillState)return;
 const ethereal=target.skillState.ethereal;
 if(ethereal){clearBuff(target,ethereal.buff);delete target.skillState.ethereal;}
 for(const name of [...modifiers,"attackBonuses","attackPercentBonuses","speedBonuses","roots","hexes","blinds"]){
  const values=target.skillState[name];
  if(values)target.skillState[name]=values.filter(row=>!ids.has(row.ability)&&!ids.has(row.buff)&&!ids.has(row.stackGroup));
 }
}

function purge(match,source,target,event){
 const id=event.itemId,active=event.effect,blade=source.inventory[event.slot];
 if(!blade||blade.id!==id||blade.charges<1)return;
 blade.charges--;
 if(!blade.charges){
  source.inventory[event.slot]=match.itemRules.newEntry(active.empty,blade.acquiredAtMs);
  match.syncInventory(source);
 }
 const ally=source.team===target.team;
 for(const caster of match.units.values()){
  for(const wind of caster.skillState?.disableItems?.entries??[])if(wind.target===target.id&&wind.kind==="wind"&&!wind.removed)releaseCyclone(match,target,wind);
 }
 purgeScript(match,target,active);dispel(target,ally);
 if(ally){burst(match,source,target,id,"purge");return;}
 if(target.kind==="summoned"||target.illusion||target.isIllusion){
  match.damage(source,target,active.summonedDamageHundredths,"magic");
  if(target.hp<=0)return;
 }
 const entry=activate(match,source,target,id,"purge",active.durationMs,active.buff);
 const duration=target.kind==="hero"?active.heroPauseMs:active.unitPauseMs;
 if(duration>0){
  entry.pauseUntil=match.frame+ticks(duration);
  applyPause(match,target,{source:source.id,ability:active.abilityId,token:entry.token});
 }
 attach(target,"slows",entry,active.abilityId,{moveBasisPoints:10000-Math.round(10000/active.divisor)});
}

function canUse(match,source,target,active,order){
 if(active.type==="discord")return order.type==="usePoint";
 if(!target||target.hp<=0||target.hidden||target.kind==="structure"||isLocustUnit(match,target)||order.type!=="useTarget")return false;
 if(target.team!==source.team&&!match.visibleTo(source.team,target))return false;
 if(active.type==="purge"){
  const blade=source.inventory[order.arg];
  return Boolean(blade?.charges>0&&!isMagicImmune(match,target));
 }
 if(target.invulnerable||isWardUnit(match,target))return false;
 if(active.type==="valor")return target!==source;
 if(active.type==="cyclone"&&source===target)return true;
 if(target.team===source.team||isMagicImmune(match,target))return false;
 if(active.type==="cyclone"||active.type==="soulBurn")return isOrganicUnit(match,target);
 return active.type==="cripple"||active.type==="disarm";
}

function use(match,source,target,event){
 const id=event.itemId,active=event.effect;
 if(active.blockable&&captureSpellBlock(match,source,target,event.slot))return true;
 switch(active.type){
 case "cyclone":cyclone(match,source,target,id,active);break;
 case "soulBurn":soulBurn(match,source,target,id,active);break;
 case "cripple":{
  const duration=target.kind==="hero"?active.durationMs:active.unitDurationMs;
  const entry=activate(match,source,target,id,"slow",duration,active.buff);
  attach(target,"slows",entry,active.slowAbility,{moveBasisPoints:active.slowBasisPoints});
  burst(match,source,target,id,"cast");
  break;
 }
 case "disarm":{
  const duration=melee(match,target)?active.meleeDurationMs:active.durationMs;
  const entry=activate(match,source,target,id,"disarm",duration,null);
  applyDisarm(match,target,duration,"",{source:source.id,ability:entry.token});
  const row=target.skillState.disarms.at(-1);
  row.disableToken=entry.token;row.dispellable=false;row.ability=active.disarmAbility;
  break;
 }
 case "valor":
  armor(match,source,source,id,active,false);armor(match,source,target,id,active,target.team===source.team);break;
 case "discord":discord(match,source,id,active,event.point);break;
 case "purge":purge(match,source,target,event);break;
 default:return false;
 }
 return true;
}

function onAttackStart(match,source,target){
 if(!source.inventory||target.kind==="structure"||target.team===source.team)return;
 const illusion=source.illusion||source.isIllusion;
 if(!illusion){
  const itemId=owned(source,"I095")?"I095":owned(source,"I08H")?"I08H":owned(source,"I0OV")?"I0OV":null;
  const maim=itemId&&item(match,itemId)?.maim;
  if(maim){
   const current=state(source);
   if(current.maimReady<=match.frame){
    current.maimReady=match.frame+ticks(maim.lockMs);
    if(match.random(0,9999)<maim.chanceBasisPoints)current.attacks.push({kind:"maim",itemId,target:target.id,until:match.frame+ticks(maim.windowMs)});
   }
  }
 }
 if(target.mana>0&&(!illusion||melee(match,source))&&source.inventory.some(value=>value&&diffusalIds.includes(value.id))){
  const feedback=item(match,"I08R")?.feedback;
  if(!feedback)return;
  const current=state(source);
  if(current.feedbackReady<=match.frame){
   current.feedbackReady=match.frame+ticks(feedback.lockMs);
   current.attacks.push({kind:"feedback",target:target.id,until:match.frame+ticks(feedback.windowMs)});
  }
 }
}

function attackEffect(match,source,target,kind,itemId){
 if(kind==="maim"){
  const maim=item(match,itemId).maim;
  if(maim.excludedTypes.includes(unitId(match,target)))return;
  for(const old of state(source).entries)if(old.kind==="maim"&&old.target===target.id)detach(match,old);
  const entry=activate(match,source,target,itemId,"maim",maim.durationMs,maim.buff);
  attach(target,"slows",entry,maim.ability,{moveBasisPoints:maim.movement,attackBasisPoints:maim.attack,dispellable:false});
  match.emit("itemMaim",{source:source.id,target:target.id,until:entry.until});
 }else{
  const def=item(match,"I08R").feedback;
  const excluded=match.data.heroes[source.key]?.abilities.indexOf(def.excludedAbility)??-1;
  if(hasUnitAbility(match,source,def.excludedAbility)||excluded>=0&&source.skills?.[excluded])return;
  const raw=Math.min(target.mana??0,def.manaHundredths);
  if(raw<=0)return;
  target.mana-=raw;
  const amount=match.damage(source,target,raw,"physical",def.damageProfile);
  burst(match,source,target,"I08R","feedback");
  match.emit("itemFeedback",{source:source.id,target:target.id,raw,amount});
 }
}

function onDamage(match,source,target,amount){
 if(target.hp<=0)return;
 if(target.skillState?.itemSoulBurn?.length){
  for(const mark of target.skillState.itemSoulBurn){
   const caster=match.units.get(mark.source),entry=caster?.skillState?.disableItems?.entries.find(row=>row.token===mark.token);
   if(!entry||entry.removed)continue;
   const active=item(match,entry.itemId);
   if(!hasUnitAbility(match,target,entry.buff))settleBurn(match,caster,target,entry,active);
   else if(amount>active.thresholdHundredths)entry.damageProduct+=amount*active.damageBasisPoints;
  }
 }
 const current=source?.skillState?.disableItems;
 if(amount<=0||!current?.attacks.length)return;
 const pending=current.attacks.filter(row=>row.target===target.id&&row.until>match.frame);
 current.attacks=current.attacks.filter(row=>row.target!==target.id&&row.until>match.frame);
 for(const watch of pending)if(target.hp>0)attackEffect(match,source,target,watch.kind,watch.itemId);
}

function onTick(match,source){
 const current=source.skillState?.disableItems;
 if(!current)return;
 for(const entry of current.entries){
  if(entry.removed)continue;
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0){detach(match,entry);continue;}
  const active=item(match,entry.itemId);
  if(entry.kind==="wind"){updateCyclone(match,source,target,entry,active);continue;}
  if(entry.kind==="burn"){
   if(entry.until<=match.frame)settleBurn(match,source,target,entry,active);
   continue;
  }
  if(entry.until<=match.frame||entry.buff&&!hasUnitAbility(match,target,entry.buff)){detach(match,entry);continue;}
  if(entry.kind==="disarm"&&(match.frame-entry.begin)%ticks(active.pollMs)===0&&isMagicImmune(match,target))detach(match,entry);
  if(entry.kind==="purge"){
   if(entry.pauseUntil&&entry.pauseUntil<=match.frame){removePause(match,target,entry.token);delete entry.pauseUntil;}
   const slow=target.skillState.slows?.find(row=>row.disableToken===entry.token);
   const ratio=Math.min(active.divisor,1+Math.floor((match.frame-entry.begin)*(active.divisor-1)/(entry.until-entry.begin)));
   if(slow)slow.moveBasisPoints=10000-Math.round(10000*ratio/active.divisor);
  }
 }
 current.entries=current.entries.filter(row=>!row.removed);
 current.attacks=current.attacks.filter(row=>row.until>match.frame);
 current.effects=current.effects.filter(row=>row.until>match.frame);
 if(!current.entries.length&&!current.effects.length&&!current.attacks.length&&current.maimReady<=match.frame&&current.feedbackReady<=match.frame)delete source.skillState.disableItems;
}

function onDeath(match,killer,unit){
 if(!unit.skillState)return;
 for(const source of match.units.values()){
  const current=source.skillState?.disableItems;
  if(!current)continue;
  for(const entry of current.entries)if(entry.target===unit.id)detach(match,entry);
 }
 const pending=unit.skillState.disableItems;
 if(!pending||unit.kind==="hero")return;
 const owner=match.units.get(unit.ownerHeroId??unit.owner);
 for(const entry of pending.entries){
  if(entry.removed)continue;
  if(!owner||owner.kind!=="hero"){detach(match,entry);continue;}
  const inherited=state(owner);
  entry.serial=++inherited.serial;
  inherited.entries.push(entry);
  if(entry.kind==="burn"){
   const marks=match.units.get(entry.target)?.skillState?.itemSoulBurn??[];
   for(const mark of marks)if(mark.token===entry.token)mark.source=owner.id;
  }
 }
 delete unit.skillState.disableItems;
}

function modifyStats(match,unit,stats){
 if(!owned(unit,"I08Z"))return stats;
 const active=item(match,"I08Z");
 if(!active)return stats;
 let level=1,boots=0;
 for(const entry of unit.inventory)if(entry){
  level=Math.max(level,active.speedLevels?.[entry.id]??1);
  boots=Math.max(boots,match.data.itemCatalog[entry.id].effects?.moveSpeed??0);
 }
 const speed=match.blueprint(unit).moveSpeed,bonus=speedModifiers(unit,match.frame);
 const factor=10000+bonus.move+(unit.warcryUntil>match.frame?match.data.abilities.A2IS.levels[0].moveSpeedBasisPoints:0);
 const slow=slowModifiers(unit,match.frame);
 const derived=value=>slowedSpeed(Math.round((speed+value)*factor/10000),slow);
 return {...stats,speed:Math.min(522,Math.max(100,stats.speed+derived(active.speeds[level-1])-derived(boots)))};
}

function visuals(match){
 const rows=[];
 for(const source of match.units.values()){
  const current=source.skillState?.disableItems;
  if(!current)continue;
  const prefix="disable:"+source.id+":";
  for(const entry of current.entries){
   if(entry.removed||entry.released||entry.until<=match.frame)continue;
   const target=match.units.get(entry.target);
   if(!target||target.hp<=0)continue;
   const active=item(match,entry.itemId),ground=entry.kind==="wind";
   for(const name of entry.kind==="burn"?["burn","silence"]:[entry.kind]){
    if(name==="burn"&&!hasUnitAbility(match,target,entry.buff))continue;
    const art=active.art[name],standAt=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
    const loop=Boolean(art.nativeSequences.stand&&match.frame>=standAt);
    const sequence=loop?"stand":art.sequence;
    rows.push({kind:ground?"ground":"attachment",key:prefix+entry.serial+":"+name+":"+sequence,source:source.id,target:ground?0:target.id,itemId:entry.itemId,skill:0,model:art.model,attachment:art.attachment,sequence,begin:loop?standAt:entry.begin,until:entry.until,loop,deathOnRemove:Boolean(art.nativeSequences.death&&loop),x:target.x,y:target.y,height:0});
   }
  }
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const art=item(match,entry.itemId).art[entry.name];
   rows.push({kind:entry.target?"attachment":"ground",key:prefix+entry.serial+":"+entry.name,source:source.id,target:entry.target,itemId:entry.itemId,skill:0,model:art.model,attachment:art.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,loop:false,x:entry.x,y:entry.y,height:0});
  }
 }
 return rows;
}

export const disableItems={canUse,use,onTick,onDamage,onDeath,onAttackStart,modifyStats,visuals};
