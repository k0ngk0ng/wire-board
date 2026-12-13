import {activeBattle,waveFrame}from "./opening.mjs";
import {fixed} from "./navigation.mjs";
import {ticks,worldPoint} from "./simulation-units.mjs";
import {canPickupPowerup,consumePowerup,powerupDefinition} from "./powerups.mjs";
import {broadcastHeroKits} from "./hero-kits/registry.mjs";
import {hasUnitAbility} from "./spell-protection.mjs";
import {mirrorItems} from "./mirror-items.mjs";

const actor=unit=>unit.ownerActor??unit.actor;
const alive=unit=>unit?.hp>0;
const image=unit=>Boolean(unit?.illusion||unit?.isIllusion||unit?.skillState?.arcWardenDouble);
const within=(a,b,radius)=>(a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
const inside=(item,rect)=>item.x>=rect[0]*fixed&&item.x<=rect[2]*fixed&&item.y>=rect[1]*fixed&&item.y<=rect[3]*fixed;
const entryAt=(unit,point)=>Math.round(unit.x/fixed)===point.x&&Math.round(unit.y/fixed)===point.y;
const status=unit=>unit.skillState?.runeItems;

function state(unit) {
  unit.skillState??={};
  return unit.skillState.runeItems??={serial:0,buffs:{}};
}

function addBuff(unit,id) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  if(!buffs.includes(id))buffs.push(id);
}

function removeBuff(unit,id) {
  for(const owner of [unit,unit.skillState]) {
    if(!owner)continue;
    for(const name of ["buffs","nativeBuffs","abilities","nativeAbilities"]) {
      const values=owner[name];
      if(Array.isArray(values)&&values.includes(id))owner[name]=values.filter(value=>value!==id);
      else if(values&&!Array.isArray(values)&&Object.hasOwn(values,id))delete values[id];
    }
  }
}

function emitArt(match,unit,art) {
  match.emit("skillEffect",{source:unit.id,target:unit.id,model:art.model,attachment:art.attachment,sequence:art.sequence});
}

function emitSound(match,unit,key,local=false) {
  const audience=local?{global:true,audienceActor:actor(unit)}:{};
  match.emit("skillSound",{source:unit.id,target:unit.id,key,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed),z:60,volume:127,pitchMilli:1000,...audience});
}

function createDrop(match,id,point,attributes={}) {
  const definition=powerupDefinition(match,id);
  const value={id:match.nextId++,itemId:id,charges:definition.initialCharges,x:point.x,y:point.y,...attributes};
  match.drops.push(value);
  return value;
}

function spawn(match,clock,producer) {
  const side=match.random(1,2)-1,initial=clock.first,retired=[];
  for(const rect of producer.rects) {
    let previous;
    for(const item of match.drops) {
      if(item.powerupCollector!==undefined||!producer.itemIds.includes(item.itemId)||!inside(item,rect)||item.hp!==undefined&&item.hp<=0)continue;
      previous=item;
    }
    if(previous)retired.push(previous.id);
  }
  if(retired.length)match.drops=match.drops.filter(item=>!retired.includes(item.id));
  const selection=producer.selection;
  let first=producer.bountyId;
  if(!initial) {
    let choice;
    do choice=match.random(1,selection.powerRuneCount);
    while(selection.excludePrevious&&choice===clock.previous);
    clock.previous=choice;
    first=selection.powerItems[choice-1];
  }
  const items=[];
  for(const [id,index] of [[first,side],[producer.bountyId,1-side]]) {
    const point=worldPoint(...producer.positions[index]);
    const attributes=id===producer.bountyId?{nativeBooleans:{[producer.firstSpawnKey]:initial}}:{};
    const created=createDrop(match,id,point,attributes);
    items.push({id:created.id,itemId:id,index});
  }
  clock.first=false;
  clock.next+=ticks(producer.periodMs);
  match.emit("runeSpawn",{items,retired,initial});
}

function produce(match) {
  const producer=match.data.powerups?.runeProducer;
  const holder=match.draft?.opening??match.players[0]?.skillState;
  if(!producer?.enabled||!holder||match.frame<waveFrame(match))return;
  const clock=holder.runeProducer??={
    first:producer.selection.firstSpawnDoubleBounty,previous:producer.selection.initialPrevious,
    next:waveFrame(match)+(producer.initialization.immediateAtGameStart?0:ticks(producer.periodMs)),
  };
  if(clock.next<=match.frame)spawn(match,clock,producer);
}

function notify(match,unit,definition,action) {
  const messages=match.data.runeRules.messages;
  const text=[match.blueprint(unit).name,messages[action],definition.name.trim(),messages.noun].join(" ");
  match.emit("runeNotice",{source:unit.id,itemId:definition.id,action,text,excludeActor:actor(unit),audienceTeams:[unit.team],observers:true,durationMs:action==="store"?1000:2000});
}

function bounty(match,unit,drop) {
  const profile=match.data.runeRules.bounty;
  const player=match.hero(actor(unit));
  if(!player)return false;
  const flag=match.data.powerups.runeProducer.firstSpawnKey;
  const initial=drop.nativeBooleans?.[flag]??false;
  if(typeof initial!=="boolean")return false;
  const minute=Math.floor(Math.min((match.frame-(match.draft?.opening?match.started:0))*50,profile.clockLimitMs)/profile.minuteMs);
  const amount=value=>initial?value.initial:value.base+value.perMinute*minute;
  const gold=amount(profile.gold),xp=unit.kind==="hero"?amount(profile.experience):0;
  if(xp)match.giveExperience(unit,xp,"script");
  player.gold+=gold;
  const feedback={source:unit.id,target:unit.id,itemId:drop.itemId,dropId:drop.id,recipient:player.id,audienceActor:actor(unit),observers:false,gold,xp,initial,minute};
  match.emit("runeBounty",feedback);
  match.emit("bountyGold",{...feedback,textTarget:unit.id,text:"+"+gold,floatingText:profile.floatingText,
    effect:unit.hp>50?profile.effect:null,amount:gold,x:unit.x/fixed,y:unit.y/fixed,origin:"collector-captured"});
  emitSound(match,unit,"runeBounty");
  return true;
}

function endBuff(match,unit,kind) {
  const current=status(unit),entry=current?.buffs[kind];
  if(!entry)return;
  const profile=match.data.runeRules[kind];
  removeBuff(unit,profile.buff);
  if(kind==="invisibility") {
    unit.skillState.invisibility=(unit.skillState.invisibility??[]).filter(value=>value.rune!==entry.serial);
    match.vision.updated=-1;
  }
  if(kind==="regeneration") {
    for(const id of profile.removeBuffs)removeBuff(unit,id);
    if(profile.removeBuffs.includes(unit.itemRegeneration?.nativeBuff))delete unit.itemRegeneration;
  }
  delete current.buffs[kind];
  match.emit("runeEnd",{source:unit.id,itemId:entry.itemId,buff:profile.buff});
}

function startBuff(match,unit,definition) {
  const kind=definition.runeKind,profile=match.data.runeRules[kind],current=state(unit);
  endBuff(match,unit,kind);
  const entry={itemId:definition.id,serial:++current.serial,begin:match.frame,until:match.frame+ticks(profile.durationMs)};
  current.buffs[kind]=entry;
  if(kind==="invisibility") {
    if(hasUnitAbility(match,unit,profile.phaseBuff))removeBuff(unit,profile.phaseBuff);
    (unit.skillState.invisibility??=[]).push({source:unit.id,ability:definition.abilityIds[0],rune:entry.serial,buff:profile.buff,until:entry.until,enabled:true});
    match.vision.updated=-1;
  }
  if(kind==="regeneration")entry.next=match.frame+ticks(profile.periodMs);
  addBuff(unit,profile.buff);
  if(profile.castEffect)emitArt(match,unit,profile.castEffect);
  match.emit("runeApply",{source:unit.id,itemId:definition.id,buff:profile.buff,until:entry.until});
  return true;
}

function updateBuffs(match,unit,current) {
  for(const [kind,entry] of Object.entries(current.buffs)) {
    const profile=match.data.runeRules[kind];
    if(!alive(unit)||!hasUnitAbility(match,unit,profile.buff)) {
      endBuff(match,unit,kind);
      continue;
    }
    if(kind==="regeneration"&&entry.next<=match.frame) {
      const step=ticks(profile.periodMs),total=entry.until-entry.begin,index=entry.next-entry.begin;
      const portion=amount=>Math.floor(amount*index/total)-Math.floor(amount*(index-step)/total);
      unit.hp=Math.min(unit.maxHp,unit.hp+portion(profile.lifeHundredths));
      unit.mana=Math.min(unit.maxMana,unit.mana+portion(profile.manaHundredths));
      entry.next+=step;
      if(unit.hp===unit.maxHp&&unit.mana===unit.maxMana) {
        endBuff(match,unit,kind);
        continue;
      }
    }
    if(entry.until<=match.frame)endBuff(match,unit,kind);
  }
}

function canPickup(match,unit,drop) {
  return Boolean(unit&&drop&&match.drops.includes(drop)&&!image(unit)&&canPickupPowerup(match,unit,drop));
}

function consume(match,unit,drop,onPickup) {
  if(typeof onPickup!=="function"||!canPickup(match,unit,drop))return {ok:false,reason:"rune-pickup-rejected"};
  if(drop.itemId==="I00K")return consumePowerup(match,unit,drop,onPickup);
  const definition=powerupDefinition(match,drop.itemId),kind=definition.runeKind;
  const context=Object.freeze({itemId:drop.itemId,dropId:drop.id});
  drop.powerupCollector=unit.id;
  let applied=false;
  try {
    if(kind==="bounty")applied=bounty(match,unit,drop);
    else if(kind==="illusion")applied=mirrorItems.illusionRune(match,unit,definition);
    else if(["haste","regeneration","invisibility"].includes(kind))applied=startBuff(match,unit,definition);
    if(!applied)return {ok:false,reason:"rune-effect-rejected"};
    notify(match,unit,definition,drop.releasedFromBottle?"release":"acquire");
    onPickup(context);
    return {ok:true,context};
  } finally {
    if(applied)match.drops=match.drops.filter(value=>value!==drop);
    else delete drop.powerupCollector;
  }
}

function locate(match,point) {
  if(!point||!Number.isSafeInteger(point.x)||!Number.isSafeInteger(point.y))return null;
  const rune=match.drops.find(drop=>drop.powerupCollector===undefined&&entryAt(drop,point)&&powerupDefinition(match,drop.itemId)?.implemented);
  if(rune)return rune;
  return match.structures.find(unit=>unit.role==="fountain"&&alive(unit)&&entryAt(unit,point))??null;
}

function clearBottleSlow(match,unit) {
  removeBuff(unit,match.data.runeRules.bottle.slowBuff);
}

function refill(match,unit,slot) {
  const bottle=match.data.runeRules.bottle,entry=unit.inventory[slot];
  unit.inventory[slot]=match.itemRules.transformed(entry,bottle.full);
  clearBottleSlow(match,unit);
  match.syncInventory(unit);
  emitArt(match,unit,bottle.effect);
  emitSound(match,unit,"bottleRefill",true);
  match.emit("bottleRefill",{source:unit.id,slot,itemId:entry.id,into:bottle.full});
}

function capture(match,unit,slot,point) {
  const profile=match.data.runeRules.bottle;
  const target=locate(match,point),entry=unit.inventory[slot];
  if(!target||(entry?.originalId??entry?.id)!==profile.empty)return false;
  if(target.role==="fountain") {
    refill(match,unit,slot);
    return true;
  }
  const id=profile.forms[target.itemId];
  if(!id)return false;
  const filled=match.itemRules.transformed(entry,id);
  filled.storedRune={id:target.itemId,owner:unit.id,slot,begin:match.frame,until:match.frame+ticks(profile.autoMs)};
  unit.inventory[slot]=filled;
  match.drops=match.drops.filter(value=>value!==target);
  clearBottleSlow(match,unit);
  match.syncInventory(unit);
  emitArt(match,unit,profile.effect);
  notify(match,unit,powerupDefinition(match,target.itemId),"store");
  match.emit("bottleStore",{source:unit.id,target:target.id,slot,itemId:id,rune:target.itemId,until:filled.storedRune.until});
  return true;
}

function bound(match,unit,slot,entry) {
  const stored=entry?.storedRune;
  return Boolean(stored&&stored.owner===unit.id&&stored.slot===slot&&match.data.runeRules.bottle.forms[stored.id]===(entry.originalId??entry.id));
}

function release(match,unit,slot,automatic) {
  const bottle=match.data.runeRules.bottle,entry=unit.inventory[slot];
  if(!alive(unit)||image(unit)||!bound(match,unit,slot,entry))return false;
  const rune=entry.storedRune.id;
  const value=createDrop(match,rune,unit,{releasedFromBottle:true});
  unit.inventory[slot]=match.itemRules.transformed(entry,bottle.full);
  match.syncInventory(unit);
  const result=consume(match,unit,value,context=>{
    match.emit("pickup",{source:unit.id,itemId:context.itemId});
    broadcastHeroKits(match,"onItemPickup",unit,context);
  });
  if(!result.ok) {
    match.drops=match.drops.filter(drop=>drop!==value);
    unit.inventory[slot]=entry;
    match.syncInventory(unit);
    return false;
  }
  clearBottleSlow(match,unit);
  match.emit("bottleRelease",{source:unit.id,itemId:entry.id,rune,slot,automatic});
  return true;
}

function updateBottles(match,unit) {
  if(image(unit))return;
  const profile=match.data.runeRules.bottle;
  const checkFountain=alive(unit)&&match.frame%ticks(profile.refillMs)===0;
  for(let slot=0;slot<unit.inventory.length;slot++) {
    const entry=unit.inventory[slot];
    if(!entry)continue;
    if(entry.storedRune?.until<=match.frame&&bound(match,unit,slot,entry)) {
      if(!release(match,unit,slot,true))entry.storedRune.until+=ticks(profile.autoMs);
    } else if(checkFountain&&profile.partial.includes(entry.originalId??entry.id)&&entry.userData!==0) {
      const near=match.structures.some(value=>value.role==="fountain"&&value.team===unit.team&&alive(value)&&within(unit,value,profile.refillRadius));
      if(near)refill(match,unit,slot);
    }
  }
}

function tick(match) {
  if(!activeBattle(match)||!match.data.runeRules)return;
  produce(match);
  for(const unit of match.units.values()) {
    const current=status(unit);
    if(current)updateBuffs(match,unit,current);
    if(unit.inventory)updateBottles(match,unit);
  }
}

function breakInvisibility(match,unit) {
  if(status(unit)?.buffs.invisibility)endBuff(match,unit,"invisibility");
}

function visuals(match) {
  const result=[];
  for(const unit of match.units.values()) {
    const current=status(unit);
    if(!current||!alive(unit))continue;
    for(const [kind,entry] of Object.entries(current.buffs)) {
      const profile=match.data.runeRules[kind],art=profile.effect;
      if(!art?.model||entry.until<=match.frame||!hasUnitAbility(match,unit,profile.buff))continue;
      const stand=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
      const sequence=art.nativeSequences.stand&&match.frame>=stand?"stand":art.sequence;
      result.push({kind:"attachment",key:["rune",unit.id,entry.serial].join(":"),source:unit.id,target:unit.id,itemId:entry.itemId,
        model:art.model,attachment:art.attachment,sequence,loop:sequence==="stand",begin:sequence==="stand"?stand:entry.begin,
        until:entry.until,deathOnRemove:Boolean(art.nativeSequences.death),x:unit.x,y:unit.y});
    }
  }
  return result;
}

export const runeItems={
  tick,canPickup,consume,visuals,
  canUse(match,unit,target,def,order) {
    if(!alive(unit)||image(unit)||!unit.inventory||!match.data.runeRules)return false;
    const entry=unit.inventory[order.arg];
    if(def.type==="bottleStore")return order.type==="usePoint"&&(entry?.originalId??entry?.id)===match.data.runeRules.bottle.empty&&Boolean(locate(match,order));
    if(def.type==="bottleRune")return order.type==="use"&&bound(match,unit,order.arg,entry);
    return false;
  },
  use(match,unit,target,event) {
    if(event.effect?.type==="bottleStore")return capture(match,unit,event.slot,event.point);
    if(event.effect?.type==="bottleRune")return release(match,unit,event.slot,false);
    return false;
  },
  onAttackStart:breakInvisibility,
  onSpellEffect:breakInvisibility,
  onSpellEndCast(match,unit,event) {
    if(event.kind!=="item"||!event.completed||!match.data.runeRules)return;
    const item=match.data.itemCatalog[event.itemId],target=match.units.get(event.target);
    if(item?.active?.type!=="regenerate"||!target?.itemRegeneration)return;
    const buffs=item.nativeAbilities?.[event.ability]?.BuffID1?.split(",");
    const linked=buffs?.find(id=>match.data.runeRules.regeneration.removeBuffs.includes(id));
    if(linked)target.itemRegeneration.nativeBuff=linked;
  },
  onDamage(match,source,target,amount) {
    if(amount>0&&source.team!==target.team&&status(target)?.buffs.regeneration)endBuff(match,target,"regeneration");
  },
  onDeath(match,killer,unit) {
    const current=status(unit);
    if(current)for(const kind of Object.keys(current.buffs))endBuff(match,unit,kind);
  },
  modifyStats(match,unit,stats) {
    const entry=status(unit)?.buffs.haste;
    if(!entry||entry.until<=match.frame||!hasUnitAbility(match,unit,match.data.runeRules.haste.buff))return stats;
    return {...stats,speed:match.data.runeRules.haste.speed};
  },
};
