import {fixed} from "./navigation.mjs";
import {ticks} from "./simulation-units.mjs";
import {isInvisible} from "./detection.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit} from "./spell-protection.mjs";
import {stoneSkinDamage} from "./native-damage.mjs";

const types=new Set(["buckler","mekansm","pipe","crimsonGuard","drum","shivasGuard","armorAuraToggle","dust"]);
const now=match=>match.frame*50000;
const frame=us=>Math.ceil(us/50000);
const within=(a,b,radius)=>(a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
const active=(match,id)=>match.data.itemCatalog[id]?.active;
const actor=unit=>unit.ownerActor??unit.actor;
const equipped=(unit,id)=>unit.inventory?.some(entry=>entry?.id===id)??false;
const valid=(match,unit,def)=>unit.hp>0&&!unit.hidden&&unit.kind!=="structure"&&!isLocustUnit(match,unit)&&!hasUnitAbility(match,unit,def.excludedMarker);
const rawType=(match,unit)=>match.blueprint(unit).id??unit.key;
const ancient=(match,unit)=>Boolean(unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient"));
const ordinary=(match,unit,def)=>!ancient(match,unit)||def.allowedAncients?.includes(rawType(match,unit));
const effect=(unit,kind)=>unit.skillState?.supportItems?.effects?.[kind];

function state(unit) {
  unit.skillState??={};
  return unit.skillState.supportItems??={serial:0,effects:{},locks:{},auras:{},waves:[]};
}

function grant(unit,...values) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  for(const id of values) if(id&&!buffs.includes(id)) buffs.push(id);
}

function remove(unit,...values) {
  if(unit.skillState?.buffs) unit.skillState.buffs=unit.skillState.buffs.filter(id=>!values.includes(id));
}

function setMarker(unit,id,value) {
  unit.skillState??={};
  (unit.skillState.nativeIntegers??={})[id]=value;
}

function locked(match,unit,def) {
  if(unit.kind!=="hero") return false;
  const current=state(unit),until=current.locks[def.lock]??0;
  if(until>match.frame||!until&&unit.skillState.nativeIntegers?.[def.lock]===1) {
    const audienceActor=actor(unit);
    if(Number.isSafeInteger(audienceActor)) {
      const parts=def.errorParts,style=def.errorStyle;
      const text=def.type==="pipe"?parts[0]:[parts[0],match.blueprint(unit).name,...parts.slice(1)].join(" ");
      match.emit("interfaceError",{source:unit.id,target:unit.id,audienceActor,text,lifetimeMs:style.durationMs,color:style.color,nativePositionHundredths:style.position});
      match.emit("skillSound",{source:unit.id,target:unit.id,audienceActor,key:style.sound,global:true});
    }
    return true;
  }
  current.locks[def.lock]=match.frame+ticks(def.lockMs);
  setMarker(unit,def.lock,1);
  return false;
}

function forgetModifier(unit,key) {
  const skills=unit.skillState;
  if(!skills)return;
  for(const name of ["slows","speedBonuses","armorBonuses","attackPercentBonuses","trueSightReveals"]) {
    if(skills[name]?.some(value=>value.supportItem===key)) skills[name]=skills[name].filter(value=>value.supportItem!==key);
  }
}

function speedModifier(unit,entry,def,key,negative=false) {
  const collection=negative?"slows":"speedBonuses";
  const records=unit.skillState[collection]??=[];
  records.push({source:entry.source,ability:def.abilityId??def.ability,stackGroup:key,supportItem:key,until:entry.until,
    moveBasisPoints:def.moveBasisPoints??0,attackBasisPoints:def.attackPenalty??def.attackBasisPoints??0});
}

function endEffect(match,unit,kind) {
  const entry=effect(unit,kind);
  if(!entry) return;
  const def=active(match,entry.id);
  forgetModifier(unit,kind);
  remove(unit,...entry.granted);
  if(kind==="dust") remove(unit,def.slowAbility,def.slowBuff);
  delete unit.skillState.supportItems.effects[kind];
}

function beginEffect(match,source,unit,id,until,granted) {
  const def=active(match,id),kind=def.type;
  endEffect(match,unit,kind);
  const current=state(unit),entry={serial:++current.serial,source:source.id,id,begin:match.frame,until,granted};
  current.effects[kind]=entry;
  grant(unit,...granted);
  if(def.armorHundredths) {
    (unit.skillState.armorBonuses??=[]).push({source:source.id,ability:def.abilityId,supportItem:kind,stackGroup:kind,buff:def.buff??"",armorHundredths:def.armorHundredths,until});
  }
  return entry;
}

function emitArt(match,source,unit,art) {
  match.emit("skillEffect",{source:source.id,target:unit.id,model:art.model,attachment:art.attachment,sequence:art.sequence});
}

function armor(match,source,id) {
  const def=active(match,id);
  for(const unit of match.units.values()) {
    if(unit.team!==source.team||!valid(match,unit,def)) continue;
    if(within(source,unit,def.radius)) {
      const duration=unit.kind==="hero"?def.heroDurationMs:def.durationMs;
      beginEffect(match,source,unit,id,match.frame+ticks(duration),[def.buff]);
    }
    if(!def.healHundredths||!within(source,unit,def.healRadius)||locked(match,unit,def)) continue;
    const amount=Math.min(def.healHundredths,unit.maxHp-unit.hp);
    unit.hp+=amount;
    if(unit!==source) emitArt(match,source,unit,def.healArt);
    match.emit("mekansmHeal",{source:source.id,target:unit.id,itemId:id,amount});
  }
}

function shield(match,source,id) {
  const def=active(match,id),pipe=def.type==="pipe";
  if(!pipe) match.emit("skillSound",{source:source.id,target:source.id,key:"supportCrimson",x:Math.round(source.x/fixed),y:Math.round(source.y/fixed),z:60,volume:127,pitchMilli:1000});
  for(const unit of match.units.values()) {
    if(unit.team!==source.team||!within(source,unit,def.radius)||!valid(match,unit,def)) continue;
    if(pipe&&(!["hero","creep"].includes(unit.kind)||!ordinary(match,unit,def))) continue;
    if(locked(match,unit,def)) continue;
    if(pipe&&def.buffs.some(id=>hasUnitAbility(match,unit,id))) continue;
    const keys=pipe?[def.buffs[0]]:[def.book,def.block.ability,def.armorAbility,def.effectAbility];
    const entry=beginEffect(match,source,unit,id,match.frame+ticks(def.durationMs),keys);
    if(pipe)entry.remaining=def.shieldHundredths;
  }
}

function drum(match,source,id,slot) {
  const def=active(match,id),item=source.inventory[slot];
  if(!item||item.id!==id||item.charges<1) return;
  item.charges--;
  if(!item.charges) {
    source.inventory[slot]=match.itemRules.newEntry(def.emptyId,item.acquiredAtMs);
    match.syncInventory(source);
  }
  for(const unit of match.units.values()) {
    if(unit.team!==source.team||!within(source,unit,def.radius)||!valid(match,unit,def))continue;
    if(!Number.isSafeInteger(actor(unit))||def.excludedTypes.includes(rawType(match,unit)))continue;
    const entry=beginEffect(match,source,unit,id,match.frame+ticks(def.durationMs),[def.book,def.modifier,def.auxiliary,def.buff]);
    speedModifier(unit,entry,def,def.type);
  }
}

function updateDust(match,unit,entry,def) {
  if(!entry.watch) return;
  const apply=isInvisible(match,unit)||def.invisibilityMarkers.some(marker=>hasUnitAbility(match,unit,marker));
  if(apply&&!entry.slowed) {
    grant(unit,def.slowAbility,def.slowBuff);
    speedModifier(unit,entry,def,def.type,true);
    entry.slowed=true;
  } else if(!apply&&entry.slowed) {
    remove(unit,def.slowAbility,def.slowBuff);
    unit.skillState.slows=unit.skillState.slows.filter(value=>value.supportItem!==def.type);
    entry.slowed=false;
  }
}

function dust(match,source,id) {
  const def=active(match,id);
  for(const unit of match.units.values()) {
    if(unit.team===source.team||!within(source,unit,def.radius)||!valid(match,unit,def)) continue;
    const entry=beginEffect(match,source,unit,id,match.frame+ticks(def.durationMs),[def.buff]);
    entry.watch=unit.kind==="hero"&&within(source,unit,def.watchRadius)&&ordinary(match,unit,def);
    (unit.skillState.trueSightReveals??=[]).push({source:source.id,team:source.team,ability:def.abilityId,buff:def.buff,from:match.frame,until:entry.until,supportItem:def.type});
    updateDust(match,unit,entry,def);
  }
  match.vision.updated=-1;
}

function waveVision(match,source,entry,def) {
  const current=match.reveals.find(value=>value.source===source.id&&value.shiva===entry.serial);
  if(current) {
    if(current.x!==source.x||current.y!==source.y) {
      current.x=source.x;
      current.y=source.y;
      match.vision.updated=-1;
    }
    return;
  }
  const reveal=match.reveal(source,source,def.wave.sight,(def.steps+1)*def.periodUs/1000,{ability:def.abilityId,fly:def.wave.fly});
  if(reveal)reveal.shiva=entry.serial;
}

function startWave(match,source,id) {
  const current=state(source),def=active(match,id),entry={id,serial:++current.serial,source:source.id,begin:match.frame,
    nextUs:now(match)+def.periodUs,count:0,visited:[],until:frame(now(match)+(def.steps+1)*def.periodUs)};
  current.waves.push(entry);
  waveVision(match,source,entry,def);
}

function waveTick(match,source,entry,def,atUs) {
  const distance=def.step*fixed*entry.count;
  const candidates=[];
  for(const unit of match.units.values()) {
    if(unit.team===source.team||!valid(match,unit,def)||entry.visited.includes(unit.id)) continue;
    const gap=(unit.x-source.x)**2+(unit.y-source.y)**2, probe=def.probeRadius*fixed;
    if(gap>(distance+probe)**2||gap<Math.max(0,distance-probe)**2||!match.visibleTo(source.team,unit))continue;
    candidates.push(unit);
  }
  for(const [dx,dy] of def.offsets) {
    if(!candidates.length) break;
    const point={x:source.x+Math.round(distance*dx/1000000),y:source.y+Math.round(distance*dy/1000000)};
    for(const unit of candidates) {
      if(entry.visited.includes(unit.id)||unit.hp<=0||!within(point,unit,def.probeRadius))continue;
      entry.visited.push(unit.id);
      if(!unit.invulnerable&&!isMagicImmune(match,unit)) {
        const slow=beginEffect(match,source,unit,entry.id,frame(atUs+def.durationMs*1000),[def.buff]);
        speedModifier(unit,slow,def,def.type,true);
      }
      const damage=match.damage(source,unit,def.damageHundredths,"magic",def.damageProfile);
      emitArt(match,source,unit,def.impact);
      match.emit("shivaImpact",{source:source.id,target:unit.id,itemId:entry.id,evaluation:entry.count,damage,sourceAtUs:atUs});
    }
  }
}

function updateWaves(match,source,current) {
  current.waves=current.waves.filter(entry=>{
    const def=active(match,entry.id);
    if(entry.until<=match.frame) {
      match.reveals=match.reveals.filter(value=>value.source!==source.id||value.shiva!==entry.serial);
      match.vision.updated=-1;
      return false;
    }
    waveVision(match,source,entry,def);
    while(entry.nextUs<=now(match)) {
      const atUs=entry.nextUs;
      entry.nextUs+=def.periodUs;
      entry.count++;
      waveTick(match,source,entry,def,atUs);
    }
    return true;
  });
}

function syncGem(match,unit) {
  const def=active(match,"I0GH")?.gem;
  if(!def) return;
  const current=unit.skillState?.supportItems;
  const held=unit.hp>0&&unit.inventory.some(entry=>entry?.id===def.id||entry?.originalId===def.id&&match.data.itemCatalog[entry.id].abilities.includes(def.ability));
  if(held&&!current?.gem) {
    state(unit).gem={begin:match.frame,previous:unit.trueSightRadius??match.blueprint(unit).trueSightRadius??0};
    unit.trueSightRadius=Math.max(unit.trueSightRadius??match.blueprint(unit).trueSightRadius??0,def.radius);
    match.vision.updated=-1;
  } else if(!held&&current?.gem) {
    if(unit.trueSightRadius===def.radius) {
      unit.trueSightRadius=current.gem.previous;
    }
    delete current.gem;
    match.vision.updated=-1;
  }
}

function syncHolder(match,unit) {
  if(!unit?.inventory) return;
  syncGem(match,unit);
  const crimson=active(match,"I0QY");
  if(!crimson?.melee) return;
  const held=equipped(unit,"I0QY");
  const previous=unit.skillState?.supportItems?.guard;
  const mode=match.blueprint(unit).weaponType==="normal"?"melee":"ranged";
  if(held&&previous!==mode) {
    if(previous) remove(unit,crimson[previous].ability);
    state(unit).guard=mode;
    grant(unit,crimson.passiveArmorAbility,crimson[mode].ability);
  } else if(!held&&previous) {
    remove(unit,crimson.passiveArmorAbility,crimson[previous].ability);
    delete unit.skillState.supportItems.guard;
  }
}

function carriers(match) {
  const result=[],drumDef=active(match,"I0NE");
  for(const unit of match.units.values()) {
    if(!unit.inventory||unit.hp<=0||unit.hidden) continue;
    for(const item of unit.inventory) {
      if(!item)continue;
      const id=item.id===drumDef?.emptyId?"I0NE":item.id;
      const profile=match.data.itemCatalog[id]?.attack;
      if(profile?.auras&&!item.originalId) {
        for(const aura of Object.values(profile.auras))result.push({source:unit,id,def:profile,aura});
        continue;
      }
      const def=active(match,id);
      if(!types.has(def?.type)||!def.aura)continue;
      result.push({source:unit,id,def,aura:def.aura});
    }
  }
  return result;
}

function auraFor(match,id,buff) {
  const entry=match.data.itemCatalog[id];
  return entry.attack?.auras?.[buff]??entry.active.aura;
}

function auraTarget(match,unit,lease) {
  const {source,aura,def}=lease;
  const enemy=aura.enemy??def.type==="shivasGuard";
  if((source.team===unit.team)===enemy||!within(source,unit,aura.radius))return false;
  if(!def.auras)return valid(match,unit,def)&&(!aura.hpRegen||!ancient(match,unit));
  if(!unit.hp||unit.hidden||unit.removed||unit.kind==="proxy"||unit.kind==="structure"&&!aura.structures)return false;
  if(isLocustUnit(match,unit)||isWardUnit(match,unit)||aura.nonancient&&ancient(match,unit))return false;
  if(aura.lifestealBasisPoints&&match.blueprint(unit).weaponType!=="normal")return false;
  return !aura.organic||isOrganicUnit(match,unit);
}

function preferAura(desired,buff,lease) {
  const existing=desired[buff];
  if(!existing){desired[buff]=lease;return;}
  const field=buff===lease.aura.manaBuff||buff===existing.aura.manaBuff?"manaRegen":"armorHundredths";
  if(Math.abs(lease.aura[field]??0)>Math.abs(existing.aura[field]??0))desired[buff]=lease;
}

function syncAuras(match,unit,sources) {
  const previous=unit.skillState?.supportItems?.auras;
  if(!sources.length&&!previous)return;
  const desired={};
  for(const lease of sources) {
    const {aura}=lease;
    if(!auraTarget(match,unit,lease))continue;
    if(aura.manaAbility) {
      preferAura(desired,aura.manaBuff,lease);
      if(aura.heroesOnlyArmor&&unit.kind!=="hero")continue;
    }
    preferAura(desired,aura.buff,lease);
  }
  if(previous) for(const [buff,entry] of Object.entries(previous)) {
    if(desired[buff]?.source.id===entry.source&&desired[buff]?.id===entry.id)continue;
    forgetModifier(unit,"aura:"+buff);
    remove(unit,buff);
    delete previous[buff];
  }
  for(const [buff,lease] of Object.entries(desired)) {
    if(previous?.[buff])continue;
    const current=state(unit);
    const entry={source:lease.source.id,id:lease.id,begin:match.frame};
    current.auras[buff]=entry;
    grant(unit,buff);
    if(lease.aura.damageBasisPoints) {
      const bonuses=unit.skillState.attackPercentBonuses??=[];
      bonuses.push({source:entry.source,ability:lease.aura.ability,buff,stackGroup:buff,supportItem:"aura:"+buff,
        commandAura:true,damageBasisPoints:lease.aura.damageBasisPoints,until:Number.MAX_SAFE_INTEGER});
    }
    if(lease.aura.attackBasisPoints||lease.aura.attackPenalty) {
      speedModifier(unit,{...entry,until:Number.MAX_SAFE_INTEGER},lease.aura,"aura:"+buff,Boolean(lease.aura.attackPenalty));
    }
  }
}

function refresh(match) {
  const sources=carriers(match),sentry=active(match,"I0GH")?.sentry;
  for(const unit of match.units.values()) {
    if(sentry&&unit.kind==="summoned"&&unit.key===sentry.unit&&unit.trueSightRadius!==sentry.radius)unit.trueSightRadius=sentry.radius;
    syncAuras(match,unit,sources);
  }
}

function updateTarget(match,unit,current) {
  if(current.lifesteal?.until<=match.frame||!unit.hp&&current.lifesteal)delete current.lifesteal;
  for(const [code,until] of Object.entries(current.locks)) {
    if(until>match.frame)continue;
    setMarker(unit,code,2);
    delete current.locks[code];
  }
  for(const [kind,entry] of Object.entries(current.effects)) {
    const def=active(match,entry.id);
    const dispelled=kind==="pipe"?!def.buffs.some(id=>hasUnitAbility(match,unit,id)):def.buff&&!hasUnitAbility(match,unit,def.buff);
    if(unit.hp<=0||entry.until<=match.frame||dispelled) {
      endEffect(match,unit,kind);
      continue;
    }
    if(kind==="dust")updateDust(match,unit,entry,def);
  }
}

function onTick(match,unit) {
  if(match.players.find(Boolean)!==unit) return;
  const sources=carriers(match),sentry=active(match,"I0GH")?.sentry;
  for(const target of match.units.values()) {
    if(sentry&&target.kind==="summoned"&&target.key===sentry.unit&&target.trueSightRadius!==sentry.radius)target.trueSightRadius=sentry.radius;
    const current=target.skillState?.supportItems;
    if(current)updateTarget(match,target,current);
    syncAuras(match,target,sources);
  }
  for(const holder of match.units.values()) {
    const current=holder.skillState?.supportItems;
    if(current?.waves.length)updateWaves(match,holder,current);
  }
}

function onDeath(match,killer,unit) {
  const current=unit?.skillState?.supportItems;
  if(current) for(const kind of Object.keys(current.effects))endEffect(match,unit,kind);
  const gem=active(match,"I0GH")?.gem;
  let changed=false;
  if(unit.inventory&&gem?.dropOnDeath&&!unit.illusion&&!unit.isIllusion&&!unit.skillState?.arcWardenDouble) {
    for(const [index,entry] of unit.inventory.entries()) {
      if(!entry||entry.id!==gem.id&&entry.id!==gem.courierId&&entry.originalId!==gem.id)continue;
      unit.inventory[index]=null;
      const drop={id:match.nextId++,itemId:gem.id,charges:entry.charges,x:unit.x,y:unit.y};
      if(entry.owner!==undefined)drop.owner=entry.owner;
      match.drops.push(drop);
      match.emit("gemDropped",{source:unit.id,itemId:drop.itemId,dropId:drop.id,x:unit.x,y:unit.y});
      changed=true;
    }
  }
  if(changed)match.syncInventory(unit);
  else if(unit.inventory||current)refresh(match);
}

function modifyStats(match,unit,stats) {
  const current=unit.skillState?.supportItems;
  if(!current)return stats;
  let armor=current.guard?active(match,"I0QY").passiveArmorHundredths:0;
  let hp=0,mana=0;
  for(const [buff,entry] of Object.entries(current.auras)) {
    const aura=auraFor(match,entry.id,buff);
    if(aura.manaBuff===buff||aura.manaRegen&&!aura.manaBuff)mana+=aura.manaRegen;
    else {
      hp+=aura.hpRegen??0;
      armor+=aura.armorHundredths??0;
    }
  }
  if(!hp&&!mana&&!armor)return stats;
  return {...stats,armor100:(stats.armor100??0)+armor,hpRegen:(stats.hpRegen??0)+hp,manaRegen:(stats.manaRegen??0)+mana};
}

function modifyDamage(match,source,target,amount,type,options={}) {
  if(amount<=0)return amount;
  const shell=effect(target,"pipe");
  if(type==="magic"&&shell?.until>match.frame) {
    const def=active(match,shell.id);
    if(!def.buffs.some(id=>hasUnitAbility(match,target,id))) {
      endEffect(match,target,"pipe");
      return amount;
    }
    const absorbed=Math.min(shell.remaining,amount);
    shell.remaining-=absorbed;
    match.emit("pipeAbsorb",{source:shell.source,target:target.id,itemId:shell.id,absorbed,remaining:shell.remaining});
    if(!shell.remaining)endEffect(match,target,"pipe");
    return amount-absorbed;
  }
  if(type!=="physical"||options.origin!=="weapon"||!options.attack)return amount;
  const current=target.skillState?.supportItems;
  if(!current)return amount;
  const guard=current.effects.crimsonGuard;
  const def=active(match,"I0QY");
  const block=guard?.until>match.frame?def.block:current.guard?def[current.guard]:null;
  if(!block||block.chanceBasisPoints<10000&&match.random(1,10000)>block.chanceBasisPoints)return amount;
  return stoneSkinDamage(amount,block.reduction,block.minimum);
}

function onAttackHit(match,source,target,hit,damage) {
  const current=source.skillState?.supportItems,entry=current?.auras.B075;
  if(!entry||damage<=0||!source.hp||source.illusion||source.isIllusion||hit.secondary||hit.miss||hit.weapon?.weaponType!=="normal")return;
  if(source.team===target.team||target.kind==="structure"||!isOrganicUnit(match,target))return;
  const profile=match.data.itemCatalog[entry.id].attack;
  source.hp=Math.min(source.maxHp,source.hp+Math.floor(damage*profile.auras.B075.lifestealBasisPoints/10000));
  current.lifesteal={id:entry.id,source:entry.source,begin:match.frame,until:match.frame+ticks(profile.lifesteal.modelDurationMs)};
}

function visuals(match) {
  const result=[];
  function add(unit,entry,art,name,extra={}) {
    const stand=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
    const sequence=art.nativeSequences.stand&&match.frame>=stand?"stand":art.sequence;
    result.push({
      kind:art.id?"unit":"attachment",source:entry.source,target:art.id?0:unit.id,itemId:entry.id,
      key:["support",unit.id,name,entry.source,entry.begin,entry.serial??0].join(":"),
      x:unit.x,y:unit.y,height:art.height??0,scale:Number(art.scale??1),model:art.model,attachment:art.attachment,
      sequence,loop:sequence==="stand",begin:sequence==="stand"?stand:entry.begin,until:entry.until??null,
      deathOnRemove:Boolean(art.nativeSequences.death),...extra,
    });
  }
  for(const unit of match.units.values()) {
    const current=unit.skillState?.supportItems;
    if(!current)continue;
    for(const wave of current.waves)if(wave.until>match.frame)add(unit,wave,active(match,wave.id).wave,"wave");
    if(unit.hp<=0||unit.hidden)continue;
    if(current.gem) {
      const gem=active(match,"I0GH").gem;
      add(unit,{source:unit.id,id:gem.id,begin:current.gem.begin},gem.indicator,"gem",{audienceTeams:[unit.team],observers:true});
    }
    for(const entry of Object.values(current.effects)) {
      const def=active(match,entry.id),art=def.shieldArt??def.armorArt??def.slowArt;
      if(art&&entry.until>match.frame)add(unit,entry,art,def.type);
    }
    if(current.lifesteal?.until>match.frame) {
      const entry=current.lifesteal;
      add(unit,entry,match.data.itemCatalog[entry.id].attack.lifesteal,"lifesteal",{loop:false});
    }
    let receiver=false;
    const owners=new Set();
    for(const [buff,entry]of Object.entries(current.auras)) {
      const profile=match.data.itemCatalog[entry.id].attack;
      if(entry.source===unit.id&&profile?.ownerArt&&!owners.has(entry.id)) {
        owners.add(entry.id);
        for(const art of profile.ownerArt)add(unit,entry,art,"owner:"+art.model);
      }
      const art=profile?.art??auraFor(match,entry.id,buff).art;
      if(art&&!receiver) {
        add(unit,entry,art,"aura");
        receiver=true;
      }
    }
  }
  return result;
}

export const supportItems={
  canUse(match,source,target,def,order) {
    if(!types.has(def?.type))return true;
    if(order.type!=="use"||target!==source||source.hp<=0)return false;
    return def.type!=="drum"||source.inventory[order.arg]?.charges>0;
  },
  use(match,source,target,event) {
    const id=event.itemId,kind=event.effect?.type;
    if(!types.has(kind))return false;
    if(kind==="buckler"||kind==="mekansm")armor(match,source,id);
    else if(kind==="pipe"||kind==="crimsonGuard")shield(match,source,id);
    else if(kind==="drum")drum(match,source,id,event.slot);
    else if(kind==="shivasGuard")startWave(match,source,id);
    else if(kind==="dust")dust(match,source,id);
    return true;
  },
  onInventorySync(match,unit) {
    syncHolder(match,unit);
    refresh(match);
  },
  onTick,
  onAttackHit,
  onDeath,
  modifyStats,
  modifyDamage,
  visuals,
};
