import {ticks} from "./simulation-units.mjs";
import {fixed} from "./navigation.mjs";
import {clearAbilityCooldown,setItemCooldown} from "./cooldowns.mjs";
import {hasUnitAbility,spellBlockIndicator} from "./spell-protection.mjs";

function state(unit){
  unit.skillState??={};
  return unit.skillState.protectionItems??={serial:0,avatar:null,limit:null,link:null,effects:[]};
}

function active(match,id){
  return match.data.itemCatalog[id]?.active;
}

function owner(match,unit){
  return unit.kind==="summoned"?match.hero(unit.ownerActor)??unit:unit;
}

function elapsed(match){
  return Math.max(0,(match.frame-match.started)*50);
}

function attach(match,unit,target,itemId,field){
  const current=state(unit),model=active(match,itemId)[field];
  current.effects.push({serial:++current.serial,itemId,field,target:target.id,begin:match.frame,until:match.frame+ticks(model.modelDurationMs)});
}

function addMarker(unit,id){
  unit.skillState??={};
  const values=unit.skillState.buffs??=[];
  if(values.includes(id))return false;
  values.push(id);
  return true;
}

function removeMarker(unit,id){
  if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function clearNegative(match,unit,definition){
  const ids=new Set(definition.cleanse);
  if(match.players.some(hero=>hero&&match.blueprint(hero).id===definition.dynamicHero)){
    for(const id of definition.dynamicIds)ids.add(id);
    ids.add(definition.dynamicBuff);
  }
  for(const host of [unit,unit.skillState])if(host){
    for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){
      const values=host[key];
      if(Array.isArray(values))host[key]=values.filter(id=>!ids.has(id));
      else if(values&&typeof values==="object")for(const id of ids)delete values[id];
    }
    if(host.nativeAbilityLevels)for(const id of ids)delete host.nativeAbilityLevels[id];
  }
  for(const key of ["slows","roots","silences","disarms","blinds","hexes","armorBonuses","attackBonuses","attackPercentBonuses"]){
    const rows=unit.skillState?.[key];
    if(rows)unit.skillState[key]=rows.filter(row=>!ids.has(row.ability)&&!ids.has(row.buff)&&!ids.has(row.stackGroup));
  }
  if(ids.has(unit.stunBuff)){unit.stunUntil=0;unit.stunBuffUntil=0;delete unit.stunBuff;}
}

function endAvatar(unit,entry){
  for(const id of entry.granted)removeMarker(unit,id);
  entry.granted=[];
}

function avatar(match,source,event){
  const definition=event.effect,current=state(source);
  if(current.avatar)endAvatar(source,current.avatar);
  clearNegative(match,source,definition);
  const granted=[definition.book,definition.immunity,definition.buff].filter(id=>addMarker(source,id));
  const proxy=match.spawnSummoned(source,match.data.summonedUnits[definition.proxy],[source.x/fixed,source.y/fixed],{ability:definition.shell});
  proxy.idleAggro=false;
  proxy.skillState??={};
  proxy.skillState.nativeAbilityLevels={[definition.shell]:1};
  proxy.skillState.nativeOrder=definition.order;
  const special=definition.specialScaleTypes.includes(match.blueprint(source).id);
  const until=match.frame+ticks(definition.durationMs);
  current.avatar={
    itemId:event.itemId,granted,begin:match.frame,until,
    scale:special?definition.specialScaleBasisPoints:definition.scaleBasisPoints,
    end:until+Math.ceil(definition.scaleSteps*definition.scalePeriodUs/50000)
  };
  attach(match,source,source,event.itemId,"avatarEffect");
  if(definition.nextItem){
    const player=owner(match,source),limit=state(player);
    limit.limit=definition.nextItem;
    player.skillState.nativeIntegers??={};
    player.skillState.nativeIntegers[definition.playerKey]=active(match,definition.nextItem).durationMs/1000;
    const entry=source.inventory[event.slot];
    if(entry?.id===event.itemId){
      entry.id=definition.nextItem;
      entry.nativeUserData=1;
      match.syncInventory(source);
    }
  }
  match.emit("blackKingBar",{source:source.id,itemId:event.itemId,proxy:proxy.id,ability:definition.shell,until,slot:event.slot});
}

function modifyStats(match,unit,stats){
  const entry=unit.skillState?.protectionItems?.avatar;
  if(!entry||unit.hp<=0||match.frame>=entry.end)return stats;
  const definition=active(match,entry.itemId);
  const elapsedTicks=Math.max(0,Math.min(match.frame-entry.begin,entry.end-match.frame));
  const steps=Math.min(definition.scaleSteps,Math.floor(elapsedTicks*50000/definition.scalePeriodUs));
  const scale=10000+Math.round((entry.scale-10000)*steps/definition.scaleSteps);
  return {...stats,modelScaleBasisPoints:Math.round((stats.modelScaleBasisPoints??10000)*scale/10000)};
}

function clearItem(unit,group){
  if(unit.itemCooldowns)unit.itemCooldowns[group]=0;
  if(unit.skillState?.itemCooldowns)delete unit.skillState.itemCooldowns[group];
}

function refresh(match,source,event){
  const group=match.data.itemCatalog[event.itemId].cooldownGroup;
  for(let slot=0;slot<(source.cooldowns?.length??0);slot++)clearAbilityCooldown(source,slot,0);
  const reset=[];
  for(const entry of source.inventory){
    if(!entry)continue;
    const item=match.data.itemCatalog[entry.id],key=item.cooldownGroup;
    if(!key||key==="_"||key===group||item.active?.type==="linkensSphere"&&item.active.automatic)continue;
    if(source.itemCooldowns?.[key])reset.push(key);
    clearItem(source,key);
  }
  attach(match,source,source,event.itemId,"refreshEffect");
  match.emit("refresherOrb",{source:source.id,itemId:event.itemId,slot:event.slot,groups:reset});
}

function setBusy(source,definition,value){
  source.skillState.nativeBooleans??={};
  source.skillState.nativeBooleans[definition.busyKey]=value;
}

function grant(source,target,definition){
  target.skillState??={};
  const status=target.skillState.linkenShield??={providers:[],buff:definition.buff,granted:false};
  if(!status.providers.includes(source.id))status.providers.push(source.id);
  if(addMarker(target,definition.buff))status.granted=true;
}

function detach(source,target){
  const status=target?.skillState?.linkenShield;
  if(!status)return;
  status.providers=status.providers.filter(id=>id!==source.id);
  if(!status.providers.length){
    if(status.granted)removeMarker(target,status.buff);
    delete target.skillState.linkenShield;
  }
}

function replaceSphere(match,source,definition,newId){
  let changed=false;
  for(const entry of source.inventory){
    if(!entry||entry.id===newId||entry.id!==definition.readyItem&&entry.id!==definition.lockedItem)continue;
    entry.id=newId;
    entry.nativeUserData=1;
    changed=true;
  }
  if(changed)match.syncInventory(source);
}

function ready(match,source,definition){
  const current=state(source);
  if(current.link)detach(source,match.units.get(current.link.target));
  current.link={mode:"ready",target:source.id,begin:match.frame,next:match.frame+ticks(definition.watchMs),itemId:definition.readyItem};
  clearItem(source,match.data.itemCatalog[definition.readyItem].cooldownGroup);
  setBusy(source,definition,false);
  if(source.hp>0)grant(source,source,definition);
  replaceSphere(match,source,definition,definition.readyItem);
}

function cooldown(match,source,definition,reason){
  const current=state(source),target=match.units.get(current.link?.target);
  if(target)detach(source,target);
  if(current.link?.mode==="transfer"&&target?.hp>0)attach(match,source,target,definition.readyItem,"breakEffect");
  const until=match.frame+ticks(definition.rechargeMs);
  current.link={mode:"cooldown",target:0,begin:match.frame,until,itemId:definition.readyItem};
  setBusy(source,definition,true);
  const time=elapsed(match);
  setItemCooldown(source,match.data.itemCatalog[definition.readyItem].cooldownGroup,time,time+definition.rechargeMs);
  if(reason!=="initial")attach(match,source,source,definition.readyItem,"breakEffect");
  replaceSphere(match,source,definition,definition.lockedItem);
  match.emit("linkenCooldown",{source:source.id,reason,until});
}

function transfer(match,source,target,definition){
  const current=state(source);
  detach(source,source);
  grant(source,target,definition);
  current.link={
    mode:"transfer",target:target.id,serial:++current.serial,begin:match.frame,next:match.frame+ticks(definition.transferWatchMs),
    until:match.frame+ticks(definition.durationMs),itemId:definition.readyItem
  };
  setBusy(source,definition,true);
  replaceSphere(match,source,definition,definition.lockedItem);
  match.emit("linkenTransfer",{source:source.id,target:target.id,until:current.link.until});
}

function onSpellBlock(match,source,target,slot,buff){
  const shield=target?.skillState?.linkenShield;
  if(!shield||shield.buff!==buff||source.team===target.team)return;
  for(const id of [...shield.providers]){
    const provider=match.units.get(id),link=provider?.skillState?.protectionItems?.link;
    if(!link||link.target!==target.id||link.mode==="cooldown")continue;
    detach(provider,target);
    link.broken=true;
    match.emit("linkenAbsorbed",{source:provider.id,target:target.id,attacker:source.id,skill:slot});
  }
}

function checkLink(match,source,link){
  const definition=active(match,link.itemId);
  if(link.mode==="cooldown"){
    if(source.hp>0&&match.frame>=link.until)ready(match,source,definition);
    return;
  }
  if(link.mode==="ready"&&source.hp<=0)return;
  if(link.mode==="ready"&&link.dead){
    ready(match,source,definition);
    return;
  }
  if(match.frame<link.next)return;
  if(link.mode==="transfer"){
    const target=match.units.get(link.target);
    link.next+=ticks(definition.transferWatchMs);
    if(!target||target.hp<=0||link.broken||!hasUnitAbility(match,target,definition.buff))cooldown(match,source,definition,"transfer-ended");
    else if(match.frame>=link.until)ready(match,source,definition);
    return;
  }
  link.next+=ticks(definition.watchMs);
  if(source.skillState.nativeBooleans?.[definition.suppressionKey]||spellBlockIndicator(match,source))return;
  cooldown(match,source,definition,"absorbed");
}

function onInventorySync(match,unit){
  if(!unit?.inventory)return;
  const player=owner(match,unit);
  const limit=player?.skillState?.protectionItems?.limit;
  const cap=limit?active(match,limit):null;
  let sphere=null,changed=false;
  for(const entry of unit.inventory){
    if(!entry)continue;
    const definition=active(match,entry.id);
    if(definition?.type==="linkensSphere")sphere=definition;
    if(definition?.type==="blackKingBar"&&cap&&definition.durationMs>cap.durationMs){
      entry.id=limit;
      entry.nativeUserData=1;
      changed=true;
    }
  }
  if(changed)unit.bag=unit.inventory.filter(Boolean).map(item=>match.itemIds.indexOf(item.id));
  const current=unit.skillState?.protectionItems;
  if(!sphere){
    if(current?.link){
      const definition=active(match,current.link.itemId);
      detach(unit,match.units.get(current.link.target));
      setBusy(unit,definition,false);
      current.link=null;
    }
    return;
  }
  if(!current?.link){
    if(sphere.automatic)cooldown(match,unit,sphere,"initial");
    else ready(match,unit,sphere);
  }else replaceSphere(match,unit,sphere,current.link.mode==="ready"?sphere.readyItem:sphere.lockedItem);
}

function onTick(match,unit){
  const current=unit.skillState?.protectionItems;
  if(!current)return;
  if(current.avatar){
    if(current.avatar.granted.length&&current.avatar.until<=match.frame)endAvatar(unit,current.avatar);
    if(current.avatar.end<=match.frame)current.avatar=null;
  }
  if(current.link)checkLink(match,unit,current.link);
  if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame&&match.units.get(entry.target)?.hp>0);
}

function onDeath(match,killer,unit){
  const current=unit.skillState?.protectionItems;
  if(current?.avatar){
    endAvatar(unit,current.avatar);
    current.avatar=null;
  }
  if(current?.link?.mode==="ready"){
    detach(unit,unit);
    current.link.dead=true;
  }
  if(current)current.effects=[];
  const granted=unit.skillState?.linkenShield;
  for(const id of [...(granted?.providers??[])]){
    const source=match.units.get(id),link=source?.skillState?.protectionItems?.link;
    if(link?.mode==="transfer"&&link.target===unit.id)cooldown(match,source,active(match,link.itemId),"recipient-death");
  }
}

function canUse(match,source,target,definition,order){
  if(!source||source.hp<=0||definition.automatic)return false;
  if(definition.type==="blackKingBar"||definition.type==="refresherOrb")return order.type==="use"&&(!target||target===source);
  if(definition.type!=="linkensSphere")return false;
  const link=source.skillState?.protectionItems?.link;
  return Boolean(order.type==="useTarget"&&link?.mode==="ready"&&!link.broken&&hasUnitAbility(match,source,definition.buff)&&target&&target!==source&&target.team===source.team&&target.kind==="hero"&&target.hp>0&&!target.invulnerable&&!target.illusion&&!target.isIllusion);
}

function use(match,source,target,event){
  if(event.effect.type==="blackKingBar")avatar(match,source,event);
  else if(event.effect.type==="refresherOrb")refresh(match,source,event);
  else if(event.effect.type==="linkensSphere"&&!event.effect.automatic)transfer(match,source,target,event.effect);
  else return false;
  return true;
}

function visuals(match){
  const result=[];
  for(const source of match.units.values()){
    const current=source.skillState?.protectionItems;
    if(!current)continue;
    for(const entry of current.effects){
      if(entry.until<=match.frame||!(match.units.get(entry.target)?.hp>0))continue;
      const art=active(match,entry.itemId)[entry.field];
      result.push({
        key:"protection:"+source.id+":"+entry.serial,kind:"attachment",source:source.id,target:entry.target,
        model:art.model,sequence:art.sequence,attachment:art.attachment,loop:false,begin:entry.begin,until:entry.until
      });
    }
    const link=current.link;
    if(link?.mode!=="transfer"||link.broken||link.until<=match.frame)continue;
    const target=match.units.get(link.target),definition=active(match,link.itemId);
    if(!target||target.hp<=0||!hasUnitAbility(match,target,definition.buff))continue;
    const art=definition.linkEffect;
    result.push({
      key:"linken:"+source.id+":"+link.serial,kind:"attachment",source:source.id,target:target.id,model:art.model,
      attachment:art.attachment,sequence:art.sequence,loop:true,begin:link.begin,until:link.until,deathOnRemove:true
    });
  }
  return result;
}

export const protectionItems={canUse,use,onTick,onDeath,onInventorySync,onSpellBlock,modifyStats,visuals};
