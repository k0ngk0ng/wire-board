import {distance,fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";
import {castImpale,advanceImpale}from "./impale.mjs";

function ability(match,slot){
 return match.data.abilities[match.data.heroes.nyxAssassin.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.nyxAssassin??={sequence:0,waves:[],lifts:[],effects:[],beams:[],shells:[],refunds:[],vendetta:null,strike:null};
}

function mark(hero,id){
 hero.skillState.buffs??=[];
 if(!hero.skillState.buffs.includes(id))hero.skillState.buffs.push(id);
}

function unmark(hero,id){
 hero.skillState.buffs=(hero.skillState.buffs??[]).filter(value=>value!==id);
}

function effect(match,hero,target,slot,art,until=null,point=null){
 const current=state(hero),position=point??target;
 current.effects.push({
  serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,model:art.model,
  sequence:art.sequence,attachment:art.attachment,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),
 });
}

function burnTarget(match,hero,target){
 return Boolean(target&&target.kind==="hero"&&target.hp>0&&target.team!==hero.team&&!target.invulnerable&&!target.ancient&&
  !match.blueprint(target).unitTypes?.includes("ancient")&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target));
}

function manaBurn(match,hero,target,rank){
 if(!burnTarget(match,hero,target)||captureSpellBlock(match,hero,target,1))return;
 const definition=ability(match,1),current=state(hero),intelligence=match.getHeroInt(target,true);
 const burnt=Math.max(0,Math.min(Math.trunc(intelligence*rank.multiplierBasisPoints/10000),Math.trunc(target.mana/100)));
 target.mana-=burnt*100;
 const amount=match.damage(hero,target,burnt*100,"magic",definition.nativeDamageProfile);
 const period=definition.lightningPeriodMs,duration=(Math.floor(definition.lightningLifetimeMs/period)+1)*period;
 current.beams.push({serial:++current.sequence,target:target.id,begin:match.frame,until:match.frame+ticks(duration)});
 const text=definition.floatingText;
 match.emit("nyxManaBurn",{
  source:hero.id,target:target.id,textTarget:target.id,skill:1,burnt,intelligence,amount,text:"-"+burnt,
  floatingText:text,color:text.colorRgba,colorEncoding:"rgba",lifetimeMs:text.lifetimeMs,fadeMs:text.fadeMs,
 });
 effect(match,hero,target,1,definition.effect);
}

function shellSource(match,attacker,definition){
 const actor=attacker.actor??attacker.ownerActor;
 const owner=Number.isSafeInteger(actor)?match.hero(actor):null;
 if(!owner||owner.team!==attacker.team)return null;
 return hasUnitAbility(match,attacker,definition.proxyId)?owner:attacker;
}

function compensate(match,hero,amount,definition){
 if(hero.hp<=definition.minimumLife)return;
 const missing=hero.maxHp-hero.hp;
 if(amount<=missing){
  hero.hp+=amount;
  return;
 }
 const lethal=amount>=hero.hp;
 if(lethal)hero.hp=hero.maxHp;
 state(hero).refunds.push({at:match.frame+Math.max(1,ticks(definition.refundDelayMs)),amount:lethal?amount-missing:amount});
}

function reflect(match,attacker,hero,amount){
 const current=hero.skillState?.nyxAssassin;
 if(!current?.shells.length||attacker.team===hero.team)return;
 const definition=ability(match,2);
 if(amount<=definition.minimumExclusive||amount>=definition.maximumExclusive)return;
 const source=shellSource(match,attacker,definition);
 if(!source)return;
 for(const shell of current.shells){
  if(shell.until<=match.frame||shell.sources.includes(source.id))continue;
  shell.sources.push(source.id);
  compensate(match,hero,amount,definition);
  if(source.hp<=0||source.removed||isMagicImmune(match,source))continue;
  const rank=definition.levels[hero.skills[2]-1];
  if(isOrganicUnit(match,source))applyStun(match,source,rank.stunMs,definition.stunBuff);
  const returned=match.damage(hero,source,amount,"pure",definition.nativeDamageProfile);
  match.emit("nyxReflect",{source:hero.id,target:source.id,skill:2,amount:returned,incoming:amount,rank:rank.rank});
 }
}

function clearVendetta(match,hero){
 const current=hero.skillState?.nyxAssassin,wind=current?.vendetta;
 if(!wind)return;
 const definition=ability(match,3);
 unmark(hero,definition.buff.id);
 for(const key of ["speedBonuses","invisibility"]){
  hero.skillState[key]=(hero.skillState[key]??[]).filter(entry=>entry.source!==hero.id||entry.ability!==definition.id);
 }
 if(wind.previousPhasing<wind.until&&hero.skillState.unitCollisionPhasingUntil===wind.until){
  if(wind.previousPhasing>match.frame)hero.skillState.unitCollisionPhasingUntil=wind.previousPhasing;
  else delete hero.skillState.unitCollisionPhasingUntil;
 }
 current.vendetta=null;
 match.unitBodies.invalidate();
}

function conceal(match,hero,wind){
 const entry=hero.skillState.invisibility.find(item=>item.ability===ability(match,3).id&&item.source===hero.id);
 if(!entry||entry.enabled)return;
 entry.enabled=true;
 wind.previousPhasing=hero.skillState.unitCollisionPhasingUntil??0;
 if(wind.previousPhasing<wind.until)hero.skillState.unitCollisionPhasingUntil=wind.until;
 match.unitBodies.invalidate();
}

function vendetta(match,hero,rank){
 clearVendetta(match,hero);
 const definition=ability(match,3),current=state(hero),until=match.frame+ticks(rank.durationMs);
 const common={source:hero.id,ability:definition.id,buff:definition.buff.id,until};
 current.vendetta={rank:rank.rank,fadeAt:match.frame+ticks(rank.fadeMs),until};
 mark(hero,definition.buff.id);
 hero.skillState.speedBonuses??=[];
 hero.skillState.speedBonuses.push({...common,moveBasisPoints:rank.moveBasisPoints});
 hero.skillState.invisibility??=[];
 hero.skillState.invisibility.push({...common,enabled:false});
 if(!rank.fadeMs)conceal(match,hero,current.vendetta);
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:"nyxAssassinWindWalk"});
}

export const nyxAssassinKit={
 target(slot){return ["point","unit","none","none"][slot];},
 canCast(match,hero,slot,target){
  if(slot===1)return burnTarget(match,hero,target);
  return !target&&[0,2,3].includes(slot);
 },
 onCast(match,hero,order,rank){
  const current=state(hero);
  if(order.arg===0)castImpale(match,hero,order,rank,current,ability(match,0));
  else if(order.arg===1)manaBurn(match,hero,match.units.get(order.target),rank);
  else if(order.arg===2){
   const definition=ability(match,2);
   current.shells.push({begin:match.frame,until:match.frame+ticks(definition.durationMs),sources:[]});
   mark(hero,definition.marker);
  }else if(order.arg===3)vendetta(match,hero,rank);
 },
 onBeforeLifeDamage(match,source,target,amount){
  if(target.key==="nyxAssassin")reflect(match,source,target,amount);
 },
 onSpellStart(match,hero){
  if(hero.key!=="nyxAssassin")return;
  clearVendetta(match,hero);
  if(hero.skillState?.nyxAssassin)state(hero).strike=null;
 },
 onAttackStart(match,hero,target){
  if(hero.key!=="nyxAssassin")return;
  const current=state(hero),wind=current.vendetta;
  current.strike=null;
  if(!wind||wind.fadeAt>match.frame)return;
  const rank=ability(match,3).levels[wind.rank-1];
  if(hero.windup?.type==="attack"&&hero.windup.target===target.id&&target.team!==hero.team&&target.kind!=="structure"&&rank.backstabEnabled){
   current.strike={target:target.id,at:hero.windup.at,amount:rank.backstabDamage*100,rank:rank.rank};
  }
  clearVendetta(match,hero);
 },
 onAttackRoll(match,hero,target,hit){
  const current=hero.skillState?.nyxAssassin;
  if(!current?.strike||hit.secondary)return;
  const strike=current.strike;
  current.strike=null;
  if(strike.target===target.id&&strike.at<=match.frame)hit.nyxBackstab=strike;
 },
 onBeforeAttackDamage(match,hero,target,hit){
  const strike=hit.nyxBackstab;
  if(!strike||hit.secondary)return;
  hit.amount+=strike.amount;
  match.emit("nyxBackstab",{source:hero.id,target:target.id,skill:3,amount:strike.amount,rank:strike.rank});
 },
 onTick(match,hero){
  const current=hero.skillState?.nyxAssassin;
  if(!current)return;
  if(current.waves.length||current.lifts.length)advanceImpale(match,hero,current,ability(match,0),effect);
  while(current.refunds.length&&current.refunds[0].at<=match.frame){
   const refund=current.refunds.shift();
   if(hero.hp>0)hero.hp=Math.min(hero.maxHp,hero.hp+refund.amount);
  }
  if(current.shells.length){
   current.shells=current.shells.filter(entry=>entry.until>match.frame);
   if(!current.shells.length)unmark(hero,ability(match,2).marker);
  }
  if(current.strike&&(hero.windup?.type!=="attack"||hero.windup.at!==current.strike.at||hero.windup.target!==current.strike.target))current.strike=null;
  const wind=current.vendetta;
  if(wind){
   if(wind.until<=match.frame||!hasUnitAbility(match,hero,ability(match,3).buff.id))clearVendetta(match,hero);
   else if(wind.fadeAt<=match.frame)conceal(match,hero,wind);
  }
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
  current.beams=current.beams.filter(entry=>entry.until>match.frame);
 },
 onUnitDeath(match,killer,hero){
  const current=hero.skillState?.nyxAssassin;
  if(!current)return;
  clearVendetta(match,hero);
  current.strike=null;
  current.refunds=[];
  if(current.shells.length){
   current.shells=[];
   unmark(hero,ability(match,2).marker);
  }
 },
 aiOrder(match,hero,target){
  const actor=hero.actor??hero.team,current=hero.skillState?.nyxAssassin;
  if(!target||!match.visibleTo(hero.team,target)||current?.vendetta)return null;
  const gap=distance(hero,target);
  if(!isMagicImmune(match,target)){
   if(match.canCast(hero,0)&&gap<=match.rank(hero,0).castRange)return {actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   if(target.mana>=100&&match.canCast(hero,1,target)&&gap<=match.rank(hero,1).castRange)return {actor,type:"cast",arg:1,target:target.id};
  }
  if(match.canCast(hero,2)&&!current?.shells.length&&gap<=match.stats(target).range+hero.radius)return {actor,type:"cast",arg:2};
  if(match.canCast(hero,3))return {actor,type:"cast",arg:3};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.nyxAssassin,result=[];
  if(!current)return result;
  for(const entry of current.effects){
   const target=match.units.get(entry.target),ground=!target||target.hp<=0;
   result.push({
    kind:ground?"ground":"attachment",key:`nyx:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,
    model:entry.model,attachment:entry.attachment,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,
    x:entry.x,y:entry.y,height:0,allowDead:true,
   });
  }
  for(const beam of current.beams){
   const target=match.units.get(beam.target),settings=ability(match,1).lightning;
   if(!target)continue;
   result.push({
    kind:"lightning",key:`nyx:${hero.id}:burn:${beam.serial}`,source:hero.id,target:target.id,skill:1,
    type:settings.type,texture:settings.texture,settings,begin:beam.begin,until:beam.until,
    x:hero.x,y:hero.y,tx:target.x,ty:target.y,sourceHeight:match.blueprint(hero).weaponVisual.launchZ,targetHeight:match.blueprint(target).weaponVisual.impactZ,
   });
  }
  const shell=current.shells.at(-1);
  if(shell)for(const art of ability(match,2).attachments){
   const born=shell.begin+ticks(art.nativeSequences.birth.durationMs),sustained=match.frame>=born;
   const sequence=sustained?"stand":art.sequence;
   result.push({
    kind:"attachment",key:`nyx:${hero.id}:shell:${shell.begin}:${art.attachment}:${sequence}`,source:hero.id,target:hero.id,skill:2,
    model:art.model,attachment:art.attachment,sequence,loop:sustained,begin:sustained?born:shell.begin,until:shell.until,deathOnRemove:sustained,
   });
  }
  return result;
 },
};
