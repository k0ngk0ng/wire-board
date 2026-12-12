import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {applyDisarm} from "../disarm.mjs";
import {applyRoot} from "../status.mjs";
import {hasUnitAbility,captureSpellBlock,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {broadcastHeroKits} from "./registry.mjs";

function state(hero){
  return hero.skillState.oracle??={serial:0,cast:null,roots:[],edicts:[],latest:null,flames:[],promises:[],arts:[]};
}

function owners(match){
  return match.players.filter(hero=>hero?.key==="oracle");
}

function ability(match,slot){
  return match.data.abilities[match.data.heroes.oracle.abilities[slot]];
}

function within(a,b,radius){
  return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
}

function proxy(match,hero,id,point,spell,durationMs=0,timedLifeBuff=""){
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{ability:spell,durationMs,timedLifeBuff});
  unit.idleAggro=false;
  unit.skillState??={};
  return unit;
}

function flag(unit,key){
  return unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key]??0;
}

function add(target,id){
  target.skillState??={};
  const list=target.skillState.buffs??=[];
  if(!list.includes(id))list.push(id);
}

function remove(target,id){
  for(const owner of [target,target.skillState])if(owner){
    for(const field of ["buffs","nativeBuffs","abilities","nativeAbilities"]){
      const list=owner[field];
      if(Array.isArray(list))owner[field]=list.filter(value=>value!==id);
      else if(list&&typeof list==="object")delete list[id];
    }
    if(owner.nativeAbilityLevels)delete owner.nativeAbilityLevels[id];
  }
}

function cleanse(match,target,definition,negative){
  const promise=ability(match,3);
  const dynamic=match.players.some(unit=>unit&&match.blueprint(unit).id===promise.dynamicHero);
  const ids=new Set([...definition.purgeIds,...(dynamic?[...promise.dynamicIds,promise.dynamicBuff]:[])]);
  if(negative)ids.add(promise.removedBuff);
  const current=target.skillState;
  for(const key of ["slows","armorBonuses","attackBonuses","attackPercentBonuses","speedBonuses","roots","hexes","sleeps","taunts","silences","disarms","blinds","invisibility"]){
    if(!current?.[key])continue;
    current[key]=current[key].filter(entry=>{
      if(ids.has(entry.ability)||ids.has(entry.buff)||ids.has(entry.stackGroup))return false;
      if(negative||!entry.buff||entry.dispellable===false)return true;
      const bonus=entry.positive||key==="speedBonuses"||entry.armorHundredths>0||entry.damageHundredths>0||entry.damageBasisPoints>0;
      if(bonus)ids.add(entry.buff);
      return !bonus;
    });
  }
  if(!negative){target.warcryUntil=0;target.warcryArmor=0;}
  const intrinsic=match.blueprint(target).nativeAbilityIds??[];
  for(const id of ids){
    if(intrinsic.includes(id)){
      target.removedNativeAbilities??=[];
      if(!target.removedNativeAbilities.includes(id))target.removedNativeAbilities.push(id);
    }
    remove(target,id);
  }
  if(ids.has(target.stunBuff)){target.stunUntil=0;target.stunBuffUntil=0;delete target.stunBuff;}
  if(ids.has(target.sleepBuff)){target.sleepUntil=0;delete target.sleepBuff;}
}

function art(match,hero,slot,field,unit,attached,durationMs=null){
  const current=state(hero),model=ability(match,slot)[field];
  const sequence=durationMs===null&&model.nativeSequences.death?"death":model.sequence;
  current.arts.push({
    serial:++current.serial,slot,field,x:unit.x,y:unit.y,target:attached?unit.id:0,
    begin:match.frame,until:match.frame+ticks(durationMs??model.nativeSequences[sequence].durationMs),sequence,persistent:durationMs!==null
  });
}

function prepare(match,hero,target){
  const current=state(hero),token="oracle:fortune:"+hero.id+":"+(++current.serial);
  current.cast={target:target.id,token,begin:match.frame,ready:false,x:target.x,y:target.y};
  match.retainScriptUnit(target.id,token);
  art(match,hero,0,"areaEffect",target,false);
}

function channel(match,hero,target,rank){
  const current=state(hero);
  if(!current.cast)return;
  current.cast.ready=!captureSpellBlock(match,hero,target,0);
  match.beginChannel(hero,{ability:ability(match,0).id,slot:0,target:target.id,durationMs:rank.channelMs,animation:"attack"});
}

function eligible(match,hero,unit,definition){
  if(unit.hp<=0||unit.team===hero.team||unit.kind==="structure"||unit.removed||hasUnitAbility(match,unit,definition.excludedMarker))return false;
  const original=match.blueprint(unit);
  return !unit.ancient&&!original.unitTypes?.includes("ancient")||definition.allowedAncientTypes.includes(original.id);
}

function endEdict(match,hero,entry){
  if(entry.complete)return;
  entry.complete=true;
  const definition=ability(match,1),target=match.units.get(entry.target);
  state(owners(match)[0]).latest=null;
  if(!target)return;
  const current=target.skillState;
  current.spellResistances=(current.spellResistances??[]).filter(row=>row.source!==hero.id||row.serial!==entry.serial);
  const count=Math.max(0,flag(target,definition.counterKey)-1);
  current.nativeIntegers[definition.counterKey]=count;
  if(!count)remove(target,definition.disarm);
  if(!current.spellResistances.some(row=>row.ability===definition.resistance))remove(target,definition.resistance);
  if(!current.spellResistances.some(row=>row.source===hero.id&&row.ability===definition.resistance)){
    current.disarms=(current.disarms??[]).filter(row=>row.source!==hero.id||row.ability!==definition.id);
  }
}

function purgeEdict(match,target){
  const coordinator=state(owners(match)[0]),definition=ability(match,1);
  if(!coordinator.latest||!hasUnitAbility(match,target,definition.resistance))return;
  const owner=match.units.get(coordinator.latest.owner);
  const entry=owner?.skillState?.oracle?.edicts.find(item=>item.serial===coordinator.latest.serial);
  if(entry)endEdict(match,owner,entry);
}

function purge(match,hero,caster,target,purgeRank){
  const current=state(hero),definition=ability(match,0);
  if(target.invulnerable||isMagicImmune(match,target)||isLocustUnit(match,target))return;
  cleanse(match,target,definition,false);
  broadcastHeroKits(match,"onSpellEffect",caster,{kind:"unit",ability:definition.purge,nativeRank:purgeRank,target:target.id});
  const duration=(target.kind==="hero"?definition.purgeDurationsMs:definition.unitPurgeDurationsMs)[purgeRank-1];
  if(applyRoot(match,target,duration,definition.buff.id,{source:hero.id,ability:definition.purge,disableAttack:false})){
    current.roots=current.roots.filter(entry=>entry.target!==target.id);
    current.roots.push({target:target.id,until:match.frame+ticks(duration)});
    art(match,hero,0,"purgeEffect",target,true);
  }
}

function release(match,hero,event){
  const current=hero?.skillState?.oracle,entry=current?.cast;
  if(!entry||event.ability!==ability(match,0).id)return;
  current.cast=null;
  const center=match.units.get(entry.target)??entry;
  match.releaseScriptUnit(entry.target,entry.token);
  if(!entry.ready)return;
  const definition=ability(match,0),rank=definition.levels[hero.skills[0]-1];
  const elapsed=Math.min(definition.maxMs,(match.frame-entry.begin)*50);
  const purgeRank=Math.max(1,Math.floor(elapsed*definition.ranksPerSecond/1000));
  const caster=proxy(match,hero,definition.proxy,hero,definition.purge);
  caster.facing=hero.facing;
  caster.skillState.nativeAbilityLevels={[definition.purge]:purgeRank};
  caster.skillState.nativeOrder="purge";
  proxy(match,hero,definition.sightProxy,center,definition.id,definition.sightDurationMs,definition.sightBuff);
  const targets=[...match.units.values()].filter(unit=>within(center,unit,definition.radius)&&eligible(match,hero,unit,definition));
  for(const target of targets){
    art(match,hero,0,"effect",target,true,definition.effectDurationMs);
    purge(match,hero,caster,target,purgeRank);
    purgeEdict(match,target);
    const amount=match.damage(hero,target,rank.damageHundredths,"magic",definition.damageProfile);
    match.emit("oracleFortuneHit",{source:hero.id,target:target.id,skill:0,amount,purgeRank,elapsed,proxy:caster.id});
  }
}

function edict(match,hero,target,rank){
  if(captureSpellBlock(match,hero,target,1))return;
  const current=state(hero),definition=ability(match,1),serial=++current.serial;
  const entry={serial,target:target.id,begin:match.frame,until:match.frame+ticks(rank.durationMs),busy:false,complete:false};
  current.edicts.push(entry);
  state(owners(match)[0]).latest={owner:hero.id,serial};
  add(target,definition.disarm);
  add(target,definition.resistance);
  target.skillState.nativeIntegers??={};
  target.skillState.nativeIntegers[definition.counterKey]=flag(target,definition.counterKey)+1;
  const resistances=target.skillState.spellResistances??=[];
  resistances.push({serial,source:hero.id,ability:definition.resistance,until:entry.until,damageTakenBasisPoints:definition.damageTakenBasisPoints});
  applyDisarm(match,target,rank.durationMs,definition.disarm,{source:hero.id,ability:definition.id,allowMagicImmune:true});
}

function flames(match,hero,target,rank){
  if(captureSpellBlock(match,hero,target,2))return;
  const current=state(hero),definition=ability(match,2);
  current.flames.push({serial:++current.serial,target:target.id,begin:match.frame,next:match.frame+ticks(definition.periodMs),count:0,until:match.frame+ticks((definition.pulses+1)*definition.periodMs)});
  let raw=rank.damageHundredths;
  const factor=target.kind==="hero"?definition.heroFactorBasisPoints:10000;
  if(target.team===hero.team&&target.hp*10000<=raw*factor){
    raw=Math.max(0,Math.round(target.hp*10000/definition.allyDivisorBasisPoints)-definition.allyMarginHundredths);
  }
  const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
  match.emit("oracleFlamesHit",{source:hero.id,target:target.id,skill:2,raw,amount});
}

function heal(match,hero,entry){
  const target=match.units.get(entry.target),definition=ability(match,2);
  if(!target||target.hp<=0)return false;
  if(match.frame<entry.next)return true;
  if(entry.count>=definition.pulses)return false;
  const before=target.hp;
  const amount=definition.levels[hero.skills[2]-1].healHundredths;
  target.hp=Math.min(target.maxHp,target.hp+amount);
  entry.count++;
  entry.next+=ticks(definition.periodMs);
  match.emit("oracleFlamesHeal",{source:hero.id,target:target.id,skill:2,amount:target.hp-before,index:entry.count});
  return true;
}

function onSpellEffect(match,caster,event){
  const definition=ability(match,2);
  for(const owner of owners(match)){
    const current=owner.skillState?.oracle;
    if(current?.flames.length)current.flames=current.flames.filter(entry=>entry.count<definition.pulses&&(event.ability!==definition.purge||event.target!==entry.target));
  }
}

function promise(match,hero,target,rank){
  const current=state(hero),definition=ability(match,3);
  cleanse(match,target,definition,true);
  const serial=++current.serial,begin=match.frame,until=begin+Math.ceil(rank.settlementUs/50000);
  const token="oracle:promise:"+hero.id+":"+serial;
  for(const marker of definition.invisibility)add(target,marker);
  target.skillState.invisibility??=[];
  target.skillState.invisibility.push({source:hero.id,ability:definition.id,token,enabled:false,until});
  current.promises.push({
    serial,token,target:target.id,rank:rank.rank,begin,until,nextUs:begin*50000+definition.periodUs,count:0,
    life:target.hp,maxLife:target.maxHp,healing:0,recovery:0,records:[],complete:false
  });
}

function guard(match,hero,entry,source,target,amount){
  const definition=ability(match,3);
  if(amount<=definition.minimumDamageHundredths||amount>=definition.maximumDamageHundredths)return;
  const owner=source.ownerHeroId??source.owner??source.id;
  entry.records.push({source:source.id,owner,amount});
  if(source.kind!=="hero"&&match.units.has(source.id))match.retainScriptUnit(source.id,entry.token);
  const before=target.hp,deficit=target.maxHp-before;
  if(before>definition.guardAboveHundredths){
    if(amount<=deficit)target.hp+=amount;
    else if(amount>=before){
      target.hp=target.maxHp;
      entry.recovery+=amount-deficit;
    }else entry.recovery+=amount;
  }
  match.emit("oraclePromiseDelay",{source:hero.id,target:target.id,skill:3,attacker:source.id,amount});
}

function beforeLifeDamage(match,source,target,amount){
  if(!amount)return;
  for(const hero of owners(match)){
    const current=hero.skillState?.oracle;
    if(!current||!current.edicts.length&&!current.promises.length)continue;
    const listeners=[...current.edicts,...current.promises].filter(entry=>!entry.complete&&!entry.busy&&entry.target===target.id).sort((a,b)=>a.serial-b.serial);
    for(const entry of listeners){
      if(target.hp<=0||entry.complete)break;
      if(entry.records){
        guard(match,hero,entry,source,target,amount);
        continue;
      }
      if(entry.until<=match.frame)continue;
      const definition=ability(match,1);
      entry.busy=true;
      const raw=Math.round(amount*definition.extraDamageBasisPoints/10000);
      const extra=match.damage(source,target,raw,"pure",definition.damageProfile);
      entry.busy=false;
      match.emit("oracleEdictDamage",{source:hero.id,target:target.id,attacker:source.id,skill:1,amount:extra});
    }
  }
}

function settle(match,hero,target,entry,definition){
  let healing=entry.healing*definition.healingFactor;
  const total=healing;
  for(let i=0;i<=entry.records.length&&target.hp>0;i++){
    const restored=Math.min(target.maxHp-target.hp,healing);
    target.hp+=restored;
    healing-=restored;
    const record=entry.records[i];
    if(!record)break;
    const attacker=match.units.get(record.source)??match.units.get(record.owner);
    let amount=record.amount;
    if(record.source===hero.id||flag(target,definition.graveKey)===1){
      amount=Math.min(amount,target.hp-definition.survivalHundredths);
    }
    target.hp=Math.max(definition.minimumLifeHundredths,target.hp-amount);
    if(target.hp<definition.survivalHundredths&&attacker){
      const execution=proxy(match,attacker,definition.executeProxy,{x:0,y:0},definition.id);
      match.executeUnit(execution,target,{purge:true,removeAbilities:[definition.executeRemovedAbility],nativeDamageProfile:definition.executeProfile});
    }
  }
  match.emit("oraclePromiseEnd",{source:hero.id,target:target.id,skill:3,records:entry.records.length,healing:total,unused:healing,sourceAtUs:entry.nextUs});
}

function endPromise(match,hero,entry,dead){
  if(entry.complete)return;
  entry.complete=true;
  const target=match.units.get(entry.target),definition=ability(match,3);
  if(target){
    const visibility=target.skillState.invisibility??[];
    target.skillState.invisibility=visibility.filter(item=>item.token!==entry.token);
    if(!target.skillState.invisibility.some(item=>item.ability===definition.id)){
      for(const id of definition.invisibility)remove(target,id);
    }
    if(!dead&&target.hp>0)settle(match,hero,target,entry,definition);
  }
  for(const id of new Set(entry.records.map(record=>record.source)))match.releaseScriptUnit(id,entry.token);
}

function tickPromise(match,hero,entry){
  if(entry.complete)return false;
  const target=match.units.get(entry.target),definition=ability(match,3);
  if(!target||target.hp<=0){endPromise(match,hero,entry,true);return false;}
  if(entry.recovery){
    target.hp=Math.min(target.maxHp,target.hp+entry.recovery);
    entry.recovery=0;
  }
  const invisible=target.skillState.invisibility?.find(item=>item.token===entry.token);
  if(invisible&&match.frame>=entry.begin+ticks(definition.fadeMs))invisible.enabled=true;
  const maximum=definition.levels[entry.rank-1].evaluations;
  while(entry.nextUs<=match.frame*50000){
    if(entry.count>maximum){endPromise(match,hero,entry,false);return false;}
    entry.count++;
    entry.nextUs+=definition.periodUs;
    if(target.maxHp!==entry.maxLife){
      entry.maxLife=target.maxHp;
      entry.life=target.hp;
    }
    if(target.hp>entry.life&&flag(target,definition.noHealKey)!==1)entry.healing+=target.hp-entry.life;
    target.hp=entry.life;
  }
  return true;
}

function updateRoot(match,hero,entry){
  const target=match.units.get(entry.target),definition=ability(match,0);
  if(!target)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,definition.buff.id))return true;
  const remaining=(target.skillState?.roots??[]).filter(row=>row.ability!==definition.purge||row.source!==hero.id);
  target.skillState.roots=remaining;
  if(!remaining.some(row=>row.buff===definition.buff.id))remove(target,definition.buff.id);
  return false;
}

function tick(match,hero){
  const current=hero.skillState?.oracle;
  if(!current)return;
  current.roots=current.roots.filter(entry=>updateRoot(match,hero,entry));
  for(const entry of current.edicts)if(entry.until<=match.frame)endEdict(match,hero,entry);
  current.edicts=current.edicts.filter(entry=>!entry.complete);
  current.flames=current.flames.filter(entry=>heal(match,hero,entry));
  current.promises=current.promises.filter(entry=>tickPromise(match,hero,entry));
  current.arts=current.arts.filter(entry=>entry.until>match.frame&&(!entry.target||match.units.get(entry.target)?.hp>0));
}

function death(match,killer,victim){
  for(const hero of owners(match)){
    const current=hero.skillState?.oracle;
    if(!current)continue;
    if(current.cast?.target===victim.id){current.cast.x=victim.x;current.cast.y=victim.y;}
    for(const entry of current.edicts)if(entry.target===victim.id)endEdict(match,hero,entry);
    for(const entry of current.promises)if(entry.target===victim.id)endPromise(match,hero,entry,true);
    current.flames=current.flames.filter(entry=>entry.target!==victim.id);
    current.arts=current.arts.filter(entry=>entry.target!==victim.id);
  }
}

function visuals(match,hero){
  const current=hero.skillState?.oracle,result=[];
  if(!current)return result;
  function draw(entry,slot,field,persistent){
    if(entry.complete||entry.until<=match.frame)return;
    const model=ability(match,slot)[field];
    const stand=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
    const loop=Boolean(persistent&&model.nativeSequences.stand&&match.frame>=stand);
    const sequence=loop?"stand":entry.sequence??model.sequence;
    result.push({
      kind:entry.target?"attachment":"ground",source:hero.id,target:entry.target,skill:slot,
      key:"oracle:"+hero.id+":"+entry.serial+":"+field+":"+sequence,
      model:model.model,attachment:model.attachment,x:entry.x,y:entry.y,
      begin:loop?stand:entry.begin,until:entry.until,sequence,loop,deathOnRemove:loop&&Boolean(model.nativeSequences.death)
    });
  }
  for(const entry of current.arts)draw(entry,entry.slot,entry.field,entry.persistent);
  for(const entry of current.edicts){draw(entry,1,"effect",true);draw(entry,1,"overhead",true);}
  for(const entry of current.flames)draw(entry,2,"effect",true);
  for(const entry of current.promises)draw(entry,3,"effect",true);
  return result;
}

function computer(match,hero,target){
  const cast=(slot,unit)=>unit&&match.canCast(hero,slot,unit)&&within(hero,unit,match.rank(hero,slot).castRange)?{actor:hero.actor,type:"cast",arg:slot,target:unit.id}:null;
  const friends=match.players.filter(unit=>unit?.team===hero.team&&unit.hp>0).sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id);
  for(const unit of friends){
    if(unit.hp*3<unit.maxHp&&!hasUnitAbility(match,unit,ability(match,3).invisibility[0])){
      const save=cast(3,unit);
      if(save)return save;
    }
    if(unit.hp*2<unit.maxHp){
      const heal=hasUnitAbility(match,unit,ability(match,1).resistance)?cast(2,unit):cast(1,unit);
      if(heal)return heal;
    }
  }
  if(!target||!match.visibleTo(hero.team,target))return null;
  const purge=cast(0,target);
  if(purge)return purge;
  if(target.kind==="hero"&&!hasUnitAbility(match,target,ability(match,1).resistance)){
    return cast(2,target)??cast(1,target);
  }
  return null;
}

export const oracleKit={
  target(){return "unit";},
  canCast(match,hero,slot,target){
    if(!target||target.hp<=0||target.kind==="structure"||target.invulnerable||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
    const friend=target.team===hero.team;
    if(!friend&&isMagicImmune(match,target))return false;
    if(slot===0)return !friend;
    if(slot===1)return isOrganicUnit(match,target);
    const heroClass=target.kind==="hero"||target.isIllusion||target.illusion;
    return Boolean(heroClass&&(slot===2||slot===3&&friend));
  },
  onCastStart(match,hero,order){
    if(order.arg===0)prepare(match,hero,match.units.get(order.target));
    return true;
  },
  onCast(match,hero,order,rank){
    const target=match.units.get(order.target);
    if(order.arg===0)channel(match,hero,target,rank);
    else if(order.arg===1)edict(match,hero,target,rank);
    else if(order.arg===2)flames(match,hero,target,rank);
    else if(order.arg===3)promise(match,hero,target,rank);
  },
  onSpellEndCast:release,
  onSpellEffect,
  onBeforeLifeDamage:beforeLifeDamage,
  onUnitDeath:death,
  onTick:tick,
  aiOrder:computer,
  visuals
};
