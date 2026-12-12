import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyPause,removePause,isPaused,isHexed}from "../status.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";
import {nativeIntelligence,changeNativeIntelligence}from "../native-attributes.mjs";

const key="obsidianDestroyer";
function state(hero){
 hero.skillState??={};
 return hero.skillState.obsidianDestroyer??={serial:0,autocast:false,helperMana:0,members:[],prisons:[],exchanges:[],effects:[]};
}
function ability(match,slot){return match.data.abilities[match.data.heroes[key].abilities[slot]];}
function caster(match){return match.players.find(value=>value?.key===key);}
function squared(a,b){const x=a.x-b.x,y=a.y-b.y;return x*x+y*y;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function actor(unit){return unit.actor??unit.ownerActor??unit.team;}
function illusion(unit){return unit.isIllusion||unit.illusion;}
function heroClass(match,unit){return unit.kind==="hero"||match.blueprint(unit).unitTypes?.includes("hero");}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function clearBuff(unit,id){if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);}
function scepter(match,hero){return hero.inventory.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id));}
function marker(unit,id,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[id]=value;}
function effect(match,hero,slot,art,point,ground=false){
 const current=state(hero);
 current.effects.push({serial:++current.serial,slot,target:ground?0:point.id,model:art.model,attachment:art.attachment,sequence:art.sequence,begin:match.frame,until:match.frame+ticks(art.modelDurationMs),x:point.x,y:point.y});
}
function text(match,hero,target,slot,display,style){
 match.emit("floatingText",{source:hero.id,target:target.id,skill:slot,textTarget:target.id,text:display,floatingText:style});
}
function addHelper(match,hero){
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1],current=state(hero);
 hero.nativeAbilities??=[];
 if(hero.nativeAbilities.includes(rank.helper))return;
 hero.nativeAbilities.push(rank.helper);
 current.helperMana+=rank.extraManaHundredths;
 match.updateVitals(hero);
 updateAura(match,hero,current);
}
function updateAura(match,hero,current){
 const definition=ability(match,2),members=[];
 if(hero.hp>0&&!hero.hidden){
  for(const unit of match.units.values()){
   if(unit.team!==hero.team||unit.hp<=0||unit.hidden||!within(hero,unit,definition.radius)||!heroClass(match,unit))continue;
   addBuff(unit,definition.buff.id);
   members.push(current.members.find(row=>row.id===unit.id)??{id:unit.id,begin:match.frame});
  }
 }
 for(const previous of current.members)if(!members.some(row=>row.id===previous.id))clearBuff(match.units.get(previous.id),definition.buff.id);
 current.members=members;
}
function restoreMana(match,hero,unit,basisPoints){
 const before=unit.mana;
 unit.mana=Math.min(unit.maxMana,before+Math.round(unit.maxMana*basisPoints/10000));
 effect(match,hero,2,ability(match,2).proc,unit);
 return unit.mana-before;
}
function auraRoll(match,unit,event){
 const hero=caster(match);
 if(!hero?.skillState?.obsidianDestroyer?.helperMana)return;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1],id=event.ability;
 if(!hasUnitAbility(match,unit,definition.buff.id)||definition.explicitExclusions.includes(id)||definition.nativeExclusions.includes(id))return;
 if(id!==definition.orbException&&(definition.timedExclusions.includes(id)||definition.itemExclusions.includes(id)))return;
 const roll=match.random(1,100),success=roll<=definition.chance&&squared(hero,unit)<(definition.strictRange*fixed)**2;
 const amount=success?restoreMana(match,hero,unit,rank.restoreBasisPoints):0;
 match.emit("obsidianAuraRoll",{source:hero.id,target:unit.id,skill:2,ability:id,roll,success,amount});
}
function canOrb(match,hero,target){
 return Boolean(target?.hp>0&&target.team!==hero.team&&!target.hidden&&!target.invulnerable&&target.kind!=="structure"&&!isMagicImmune(match,target)&&!isLocustUnit(match,target)&&isOrganicUnit(match,target));
}
function rollOrb(match,hero,target,hit){
 const current=hero.skillState?.obsidianDestroyer;
 const manual=Boolean(hit.attackAbility?.command===0&&hit.attackAbility.manual);
 if(!hero.skills[0]||illusion(hero)||hit.secondary||!canOrb(match,hero,target))return;
 const definition=ability(match,0),rank=definition.levels[(manual?hit.attackAbility.rank:hero.skills[0])-1];
 if(manual){if(!hit.attackAbility.costPaid)return;}
 else{
  if(!current?.autocast||hero.mana<rank.mana*100||isSilenced(match,hero))return;
  hero.mana-=rank.mana*100;
 }
 hit.obsidianOrb={manual,rank:rank.rank};
 hit.projectile={...definition.projectile};
}
function markOrb(match,hero,target,hit){
 if(!hit.obsidianOrb||hit.secondary||hit.miss||!canOrb(match,hero,target))return;
 addBuff(target,ability(match,0).buff.id);
 target.skillState.obsidianOrb={source:hero.id,manual:hit.obsidianOrb.manual};
}
function observeOrb(match,hero,target){
 const marked=target.skillState?.obsidianOrb;
 if(hero.key!==key||marked?.source!==hero.id)return;
 const definition=ability(match,0),rank=definition.levels[hero.skills[0]-1];
 if(!rank||!hasUnitAbility(match,target,definition.buff.id))return;
 clearBuff(target,definition.buff.id);
 delete target.skillState.obsidianOrb;
 const row=match.blueprint(target),mana=hero.mana;
 const summoned=illusion(target)||target.kind==="summoned"||row.unitTypes?.includes("summoned");
 const summonBonus=summoned&&!definition.excludedTypes.includes(row.id)?rank.summonBonusHundredths:0;
 const raw=Math.round((mana+definition.manaAddHundredths)*rank.manaDamageBasisPoints/10000)+summonBonus;
 const display="+"+Math.floor(raw/100);
 text(match,hero,target,0,display,definition.floatingText);
 const roll=match.random(1,100),chance=ability(match,2).levels[hero.skills[2]-1]?.orbChance??0;
 if(roll<=chance&&!marked.manual){
  const restored=restoreMana(match,hero,hero,definition.autoRestoreBasisPoints);
  match.emit("obsidianOrbRestore",{source:hero.id,skill:0,roll,restored});
 }
 const amount=match.damage(hero,target,raw,"pure",definition.damageProfile);
 match.emit("obsidianOrb",{source:hero.id,target:target.id,skill:0,rank:rank.rank,amount,raw,manual:marked.manual,mana,summonBonus,text:display,roll});
}

function disableHelp(match,hero,target,definition){
 if(target===hero||hero.team!==target.team)return false;
 const id=definition.disableHelpKey;
 return Boolean(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[id]||match.playerNativeBooleans?.[actor(target)]?.[id]);
}
function exchange(match,hero,target,rank,definition){
 const amount=Math.min(nativeIntelligence(match,target),rank.exchange);
 if(amount<=0)return;
 changeNativeIntelligence(match,target,-amount);
 changeNativeIntelligence(match,hero,amount);
 const until=match.frame+ticks(definition.returnMs);
 state(hero).exchanges.push({target:target.id,amount,until});
 match.emit("obsidianIntExchange",{source:hero.id,target:target.id,skill:1,amount,until});
}
function returnInt(match,hero,entry,death){
 const target=match.units.get(entry.target);
 if(entry.until>match.frame&&target&&death!==hero&&death!==target)return true;
 if(target)changeNativeIntelligence(match,target,entry.amount);
 changeNativeIntelligence(match,hero,-entry.amount);
 match.emit("obsidianIntReturn",{source:hero.id,target:entry.target,skill:1,amount:entry.amount});
 return false;
}
function imprison(match,hero,target,rank){
 const definition=ability(match,1),current=state(hero);
 const viewer=match.spawnSummoned(target,definition.viewer,[target.x/fixed,target.y/fixed],{ability:definition.id,durationMs:rank.viewerMs,timedLifeBuff:definition.timedLifeBuff});
 viewer.idleAggro=false;viewer.pathingDisabled=true;
 if(captureSpellBlock(match,hero,target,1))return;
 const serial=++current.serial,token="obsidian:"+hero.id+":"+serial;
 match.clearOrder(target,"astral");
 match.disjoint(target);
 applyPause(match,target,{token,source:hero.id,ability:definition.id});
 target.hidden=true;target.invulnerable=true;
 marker(target,definition.pauseKey,1);
 const until=match.frame+ticks(rank.durationMs);
 current.prisons.push({target:target.id,x:target.x,y:target.y,serial,token,begin:match.frame,until});
 if(target.team!==hero.team){
  hero.skillState.nativeHandles??={};hero.skillState.nativeHandles[definition.unitKey]=target.id;
  exchange(match,hero,target,rank,definition);
 }
 match.unitBodies.invalidate();match.vision.update(match,true);
 match.emit("obsidianPrison",{source:hero.id,target:target.id,skill:1,viewer:viewer.id,until});
}
function exitPrison(match,hero,entry,dead){
 const target=match.units.get(entry.target);
 if(entry.until>match.frame&&target&&target!==dead)return true;
 const definition=ability(match,1);
 if(target){
  marker(target,definition.pauseKey,2);
  target.hidden=false;target.invulnerable=false;
  removePause(match,target,entry.token);
  match.unitBodies.invalidate();match.vision.update(match,true);
  if(target.hp>0)match.emit("selectUnit",{source:hero.id,target:target.id,audienceActor:actor(target),additive:false});
 }
 if(hero.skillState.nativeHandles?.[definition.unitKey]===entry.target)delete hero.skillState.nativeHandles[definition.unitKey];
 return false;
}

function eclipse(match,hero,order,rank){
 const definition=ability(match,3),point=worldPoint(order.x,order.y);
 effect(match,hero,3,definition.effect,point,true);
 for(let angle=0;angle<360;angle+=definition.angleStep){
  const direction=angle*Math.PI/180;
  effect(match,hero,3,definition.effect,{x:point.x+Math.round(Math.cos(direction)*rank.ringRadius*fixed),y:point.y+Math.round(Math.sin(direction)*rank.ringRadius*fixed)},true);
 }
 const prison=ability(match,1),captured=match.units.get(hero.skillState.nativeHandles?.[prison.unitKey]);
 const targets=[...match.units.values()].filter(unit=>unit.team!==hero.team&&unit.hp>0&&!unit.hidden&&within(point,unit,rank.radius)&&heroClass(match,unit)&&!isLocustUnit(match,unit));
 const include=captured?.hp>0&&captured.hidden&&squared(captured,point)<(rank.radius*fixed)**2;
 if(include){targets.push(captured);captured.invulnerable=false;}
 try{
  for(const target of targets){
   const difference=nativeIntelligence(match,hero,true)-nativeIntelligence(match,target,true);
   if(difference<=0)continue;
   const raw=difference*rank.multiplier*100;
   const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
   text(match,hero,target,3,String(raw/100),definition.floatingText);
   const before=target.mana;
   if(difference<rank.drainThreshold||rank.scepter){
    effect(match,hero,3,definition.feedback,target);
    target.mana=Math.floor(before*definition.remainingManaBasisPoints/10000);
   }
   match.emit("obsidianEclipseHit",{source:hero.id,target:target.id,skill:3,amount,raw,difference,scepter:Boolean(rank.scepter),drain:before-target.mana});
  }
 }finally{
  if(include&&captured.hp>0&&captured.skillState?.nativeIntegers?.[prison.pauseKey]===1)captured.invulnerable=true;
 }
}

function tick(match,hero){
 const current=hero.skillState?.obsidianDestroyer;
 if(!current)return;
 if(current.prisons.length)current.prisons=current.prisons.filter(entry=>exitPrison(match,hero,entry));
 if(current.exchanges.length)current.exchanges=current.exchanges.filter(entry=>returnInt(match,hero,entry));
 if(current.helperMana)updateAura(match,hero,current);
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
}
function onDeath(match,killer,target){
 const hero=caster(match),current=hero?.skillState?.obsidianDestroyer;
 if(!current)return;
 current.exchanges=current.exchanges.filter(entry=>returnInt(match,hero,entry,target));
 current.prisons=current.prisons.filter(entry=>exitPrison(match,hero,entry,target));
 if(current.helperMana)updateAura(match,hero,current);
}
function visuals(match,hero){
 const current=hero.skillState?.obsidianDestroyer,rows=[];
 if(!current)return rows;
 const prefix="obsidian:"+hero.id+":";
 for(const entry of current.effects)rows.push({...entry,kind:entry.target?"attachment":"ground",source:hero.id,key:prefix+"effect:"+entry.serial,skill:entry.slot,loop:false});
 const prison=ability(match,1).effect;
 for(const entry of current.prisons){
  const standAt=entry.begin+ticks(prison.nativeSequences.birth.durationMs),stand=match.frame>=standAt;
  rows.push({kind:"ground",source:hero.id,key:prefix+"prison:"+entry.serial+":"+stand,skill:1,model:prison.model,sequence:stand?"stand":"birth",x:entry.x,y:entry.y,loop:stand,begin:stand?standAt:entry.begin,until:entry.until,deathOnRemove:stand});
 }
 const buff=ability(match,2).buff;
 for(const entry of current.members)rows.push({kind:"attachment",source:hero.id,key:prefix+"aura:"+entry.id,skill:2,target:entry.id,model:buff.model,attachment:buff.attachment,sequence:buff.sequence,loop:true,begin:entry.begin,deathOnRemove:true});
 return rows;
}

export const obsidianDestroyerKit={
 target(slot){return slot===3?"point":slot===2?"passive":"unit";},
 canCast(match,hero,slot,target){
  if(slot===3)return !target;
  if(slot===0)return canOrb(match,hero,target)&&match.visibleTo(hero.team,target);
  return slot===1&&Boolean(target?.hp>0&&!target.hidden&&!target.invulnerable&&heroClass(match,target)&&!isLocustUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target));
 },
 onCastStart(match,hero,order){
  if(order.arg!==1)return true;
  const definition=ability(match,1),target=match.units.get(order.target);
  if(!disableHelp(match,hero,target,definition))return true;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:1,text:definition.error.text,audienceActor:hero.actor,color:[255,204,0,255],nativePositionHundredths:[50,100],lifetimeMs:2000});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:1,key:definition.error.sound,global:true,audienceActor:hero.actor});
  return false;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!scepter(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank};
 },
 onInventorySync(match,hero){
  if(hero.key!==key)return;
  const definition=ability(match,3).scepter;
  let changed=false;
  for(const [index,entry]of hero.inventory.entries()){
   if(!entry||entry.id===definition.holderItem||!definition.itemIds.includes(entry.id))continue;
   hero.inventory[index]=null;
   hero.inventory[hero.inventory.indexOf(null)]=match.itemRules.newEntry(definition.holderItem,(match.frame-match.started)*50);
   changed=true;
  }
  if(changed)hero.bag=hero.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
 },
 modifyStats(match,hero,stats){
  const mana=hero.skillState?.obsidianDestroyer?.helperMana??0;
  stats.manaUnclamped+=mana;stats.mana=Math.max(0,stats.manaUnclamped);return stats;
 },
 onLearn(match,hero,slot){
  if(illusion(hero))return;
  if(slot===2)addHelper(match,hero);
  else state(hero);
 },
 attackAbility(match,hero,slot){return slot===0?{spellStart:true,spellEffect:true}:null;},
 autocastState(match,hero,slot){return slot===0?{enabled:Boolean(hero.skillState?.obsidianDestroyer?.autocast)}:null;},
 onAutocastOrder(match,hero,slot,enabled){if(slot!==0)return false;state(hero).autocast=enabled;return true;},
 onSpellEffect:auraRoll,
 onAttackRoll:rollOrb,
 onBeforeAttackDamage:markOrb,
 onBeforeLifeDamage:observeOrb,
 onCast(match,hero,order,rank){
  if(order.arg===1)imprison(match,hero,match.units.get(order.target),rank);
  if(order.arg===3)eclipse(match,hero,order,rank);
 },
 onUnitDeath:onDeath,
 onTick:tick,
 visuals,
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isPaused(match,hero)||isHexed(match,hero)||isSilenced(match,hero)||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor;
  if(target.kind==="hero"&&match.canCast(hero,3)&&within(hero,target,match.rank(hero,3).castRange)&&nativeIntelligence(match,hero,true)>nativeIntelligence(match,target,true))return {actor,type:"groundCast",arg:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange)&&hero.hp*2<hero.maxHp)return {actor,type:"cast",arg:1,target:target.id};
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor,type:"cast",arg:0,target:target.id};
  return null;
 },
};
