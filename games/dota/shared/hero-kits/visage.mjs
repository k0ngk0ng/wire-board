import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyPause,removePause,isPaused,isHexed,applyStun}from "../status.mjs";
import {hasUnitAbility,isOrganicUnit,isMagicImmune,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.visage.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.visage??={serial:0,boons:[],soul:null,cloak:null,familiars:[],flights:[],effects:[],stomps:[],settling:false};
}
function owners(match){return match.players.filter(hero=>hero?.key==="visage");}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.deathNotified);}
function playerSource(match,unit){return unit.kind==="hero"||Number.isSafeInteger(unit.ownerActor)&&unit.ownerActor>=0&&Boolean(match.hero(unit.ownerActor));}
function squared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function upgraded(match,hero){return hero.inventory.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id));}
function nativeInteger(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;
}
function buff(target,id){
 target.skillState??={};target.skillState.buffs??=[];
 if(!target.skillState.buffs.includes(id))target.skillState.buffs.push(id);
}
function removeBuff(target,id){
 if(!target?.skillState)return;
 for(const key of ["buffs","slows","speedBonuses"])if(target.skillState[key])target.skillState[key]=target.skillState[key].filter(row=>row!==id&&row.buff!==id);
}
function grant(unit,id,rank=1){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState.nativeAbilityLevels[id]=rank;
}
function revoke(unit,id){
 if(unit.nativeAbilities?.includes(id))unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 if(unit.skillState?.nativeAbilityLevels)delete unit.skillState.nativeAbilityLevels[id];
}
function heal(unit,amount){
 const hp=unit.hp;
 if(hp>0)unit.hp=Math.min(unit.maxHp,hp+amount);
 return unit.hp-hp;
}
function proxy(match,hero,id,at,spell,rank){
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[at.x/fixed,at.y/fixed],{ability:spell});
 unit.idleAggro=false;unit.invulnerable=true;unit.pathingDisabled=true;
 grant(unit,spell,rank);
 return unit;
}
function effect(match,hero,slot,name,point,target=0){
 const current=state(hero),art=ability(match,slot)[name],begin=match.frame,until=begin+ticks(art.modelDurationMs);
 current.effects.push({serial:++current.serial,slot,name,x:point.x,y:point.y,target,begin,until});
 match.emit("skillEffect",{source:hero.id,skill:slot,target,model:art.model,sequence:art.sequence,attachment:art.attachment,phase:name,persistent:true,durationMs:art.modelDurationMs,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
}
function chill(match,hero,target,rank){
 const current=state(hero),definition=ability(match,0),blocked=captureSpellBlock(match,hero,target,0);
 const carrier=proxy(match,hero,definition.proxy,hero,definition.helper,rank.rank);
 for(const unit of blocked?[hero]:[target,hero]){
  const friendly=unit===hero,id=friendly?definition.boon:definition.debuff;
  const until=match.frame+ticks(friendly?rank.bonusMs:rank.durationMs);
  current.boons=current.boons.filter(entry=>entry.target!==unit.id);
  removeBuff(unit,id);buff(unit,id);
  const collection=friendly?"speedBonuses":"slows";
  unit.skillState[collection]??=[];
  unit.skillState[collection].push({source:hero.id,ability:friendly?definition.helper:definition.id,buff:id,moveBasisPoints:friendly?rank.moveBonus:rank.moveSlow,attackBasisPoints:friendly?rank.attackBonus:rank.attackSlow,until});
  current.boons.push({target:unit.id,id,friendly,begin:match.frame,until});
 }
 match.emit("visageChill",{source:hero.id,target:target.id,proxy:carrier.id,skill:0,rank:rank.rank,blocked});
}
function indicator(match,hero){
 const definition=ability(match,1),soul=hero.skillState?.visage?.soul;
 const count=soul?.display??0;
 return count>=3&&count<=5&&count===hero.skills[1]+2?definition.fullIndicators[count-3]:definition.indicators[count];
}
function syncSoul(match,hero){
 const current=state(hero),soul=current.soul,definition=ability(match,1),rank=hero.skills[1];
 if(!soul||!rank)return;
 soul.charges=Math.min(definition.levels[rank-1].cap,Math.max(0,Math.floor((soul.amount-1)/(definition.perCharge*100))));
 nativeInteger(hero,definition.countKey,soul.charges);
 const display=soul.resetUntil>match.frame?0:soul.charges,full=soul.charges===definition.levels[rank-1].cap;
 if(soul.display===display&&soul.full===full&&soul.rank===rank)return;
 if(soul.icon)revoke(hero,soul.icon);
 if(soul.display>0)revoke(hero,definition.orbs[soul.display-1].id);
 soul.display=display;soul.full=full;soul.rank=rank;soul.updated=match.frame;
 soul.icon=indicator(match,hero).id;grant(hero,soul.icon);
 if(display)grant(hero,definition.orbs[display-1].id);
 if(full)grant(hero,definition.hands.id);else revoke(hero,definition.hands.id);
}
function initSoul(match,hero){
 const current=state(hero);
 current.soul??={charges:0,amount:0,entries:[],display:-1,full:false,rank:0,icon:null,updated:match.frame,resetUntil:0};
 syncSoul(match,hero);
}
function collect(match,hero,source,target,amount){
 const current=hero.skillState?.visage,soul=current?.soul;
 if(!soul||current.settling||!alive(hero)||target.kind!=="hero"||target.illusion||source===target)return;
 const definition=ability(match,1);
 if(amount<=definition.lower*100||amount>=definition.upper*100||squared(hero,target)>=(definition.radius*fixed)**2||definition.excludedVictims.includes(match.blueprint(target).id))return;
 if(!playerSource(match,source)&&match.blueprint(source).id!==definition.neutral)return;
 soul.entries.push({amount,until:match.frame+ticks(definition.lifeMs)});soul.amount+=amount;syncSoul(match,hero);
}
function assumption(match,hero,target){
 const current=state(hero),soul=current.soul,definition=ability(match,1);
 const missile=proxy(match,hero,definition.missile,hero,definition.id,hero.skills[1]);
 missile.facing=hero.facing;
 const raw=(definition.damageBase+soul.charges*definition.damagePerCharge)*100;
 current.flights.push({unit:missile.id,target:target.id,raw,nextMs:match.frame*50+definition.periodMs,complete:false});
 effect(match,hero,1,"effect",hero,hero.id);
 match.emit("visageAssumption",{source:hero.id,target:target.id,skill:1,unit:missile.id,charges:soul.charges,raw});
 soul.entries=[];soul.amount=0;soul.resetUntil=match.frame+ticks(definition.suppressedMs);
 nativeInteger(hero,definition.suppressionKey,1);syncSoul(match,hero);
}
function fly(match,hero,entry){
 const current=state(hero),definition=ability(match,1),missile=match.units.get(entry.unit),target=match.units.get(entry.target);
 if(!alive(missile)||!alive(target)){
  entry.complete=true;match.killNoReward(null,missile,"visage-flight-cancel");return;
 }
 const step=definition.speed*fixed*definition.periodMs/1000,angle=Math.atan2(target.y-missile.y,target.x-missile.x);
 missile.x+=Math.round(step*Math.cos(angle));missile.y+=Math.round(step*Math.sin(angle));missile.facing=Math.round(angle*1000);
 entry.nextMs+=definition.periodMs;
 if(squared(missile,target)>step*step)return;
 entry.complete=true;
 match.killNoReward(null,missile,"visage-soul-arrival");
 const friendly=target.team===hero.team;
 current.settling=true;
 try{
  const amount=friendly?heal(target,entry.raw):match.damage(hero,target,entry.raw,"magic",definition.damageProfile);
  match.emit("visageSoulArrival",{source:hero.id,target:target.id,skill:1,amount,friendly});
 }finally{current.settling=false;}
}
function updateSoul(match,hero){
 const current=state(hero),soul=current.soul,definition=ability(match,1);
 if(soul){
  if(soul.resetUntil&&soul.resetUntil<=match.frame){
   soul.resetUntil=0;nativeInteger(hero,definition.suppressionKey,2);
  }
  while(soul.entries.length&&soul.entries[0].until<=match.frame)soul.amount-=soul.entries.shift().amount;
  syncSoul(match,hero);
 }
 for(const entry of current.flights)while(!entry.complete&&entry.nextMs<=match.frame*50)fly(match,hero,entry);
 current.flights=current.flights.filter(entry=>!entry.complete);
}
function applyLayers(match,hero,count){
 const current=state(hero).cloak,definition=ability(match,2),rank=hero.skills[2];
 if(current.shown){
  const previous=definition.levels[current.rank-1].layers[current.shown-1];
  for(const id of [previous.book,previous.armorId,previous.resistId])revoke(hero,id);
 }
 current.shown=count;current.rank=rank;
 if(count){
  const selected=definition.levels[rank-1].layers[count-1];
  for(const id of [selected.book,selected.armorId,selected.resistId])grant(hero,id);
 }
 nativeInteger(hero,definition.countKey,current.layers);
 match.emit("visageCloak",{source:hero.id,skill:2,rank,layers:current.layers,shown:count});
}
function initCloak(match,hero){
 const current=state(hero),definition=ability(match,2);
 current.cloak??={rank:0,layers:definition.maxLayers,shown:0,timers:[]};
 applyLayers(match,hero,definition.maxLayers);
}
function layer(match,hero){
 const cloak=hero.skillState?.visage?.cloak;
 return cloak?.shown?ability(match,2).levels[cloak.rank-1].layers[cloak.shown-1]:null;
}
function stripLayer(match,hero,source,amount){
 const current=hero.skillState?.visage?.cloak;
 if(!current||source===hero||!playerSource(match,source))return;
 const definition=ability(match,2);
 if(amount<=definition.minimumDamage*100)return;
 current.layers=Math.max(0,current.layers-1);
 applyLayers(match,hero,current.layers);
 current.timers.push(match.frame+ticks(definition.restoreMs));
}
function refreshCloak(match,hero){
 const current=state(hero).cloak;
 while(current?.timers.length&&current.timers[0]<=match.frame){
  current.timers.shift();current.layers=Math.min(ability(match,2).maxLayers,current.layers+1);
  applyLayers(match,hero,current.layers);
 }
}
function familiarBonus(match,unit,amount){
 const definition=ability(match,3),record=unit.skillState.familiar;
 record.charges=amount;
 const damage=definition.levels[record.rank-1].perCharge*amount;
 unit.skillState.attackBonuses=(unit.skillState.attackBonuses??[]).filter(entry=>entry.ability!==definition.id);
 if(damage)unit.skillState.attackBonuses.push({source:unit.ownerHeroId,ability:definition.id,damageHundredths:damage*100,until:Number.MAX_SAFE_INTEGER});
 for(const bit of definition.bits){
  if(damage&bit.bonus)grant(unit,bit.id);else revoke(unit,bit.id);
 }
}
function summon(match,hero,rank){
 const current=state(hero),definition=ability(match,3),values=definition.levels[rank.rank-1];
 for(const id of current.familiars)match.killNoReward(null,match.units.get(id),"visage-resummon");
 current.familiars=[];
 for(let i=0;i<(rank.scepter?3:2);i++){
  const [x,y]=definition.offsets[i],body=match.data.summonedUnits[values.fliers[i]];
  const unit=match.spawnSummoned(hero,body,[hero.x/fixed+x,hero.y/fixed+y],{ability:rank.nativeAbility??definition.id,controllable:true});
  unit.facing=hero.facing;unit.order=null;unit.magicImmune=true;
  unit.skillState??={};
  unit.skillState.familiar={index:i,rank:rank.rank,charges:0,attackTicks:0,next:match.frame+ticks(definition.periodMs),cooldown:0,stone:null};
  familiarBonus(match,unit,definition.initial);
  current.familiars.push(unit.id);
  effect(match,hero,3,"effect",unit,unit.id);
  match.emit("selectUnit",{source:hero.id,audienceActor:hero.actor,target:unit.id,additive:true});
 }
 match.emit("visageSummon",{source:hero.id,ownerActor:hero.actor,skill:3,rank:rank.rank,units:[...current.familiars]});
}
function ownedAbility(match,hero,unit){
 const record=unit?.skillState?.familiar;
 if(!record||unit.ownerHeroId!==hero.id||unit.ownerActor!==hero.actor||unit.team!==hero.team||!unit.controllable||!alive(unit))return null;
 return {command:0,abilityId:ability(match,3).levels[record.rank-1].commands[record.index],rank:1,target:"none",until:record.cooldown};
}
function startStone(match,hero,unit,command){
 const descriptor=ownedAbility(match,hero,unit);
 if(!descriptor||descriptor.command!==command||descriptor.until>match.frame||unit.skillState.familiar.stone||unit.stunUntil>match.frame||isPaused(match,unit)||isHexed(match,unit))return false;
 const record=unit.skillState.familiar,form=match.data.abilities[descriptor.abilityId],token="visage:"+hero.id+":stone:"+unit.id;
 const at=match.frame+ticks(form.castMs);
 match.clearOrder(unit,"stone-form");
 record.stone={token,ability:descriptor.abilityId,begin:match.frame,at,until:at+ticks(form.durationMs),landed:false,priorAggro:unit.idleAggro};
 record.cooldown=match.frame+ticks(form.cooldownMs);
 applyPause(match,unit,{token,source:unit.id,ability:descriptor.abilityId});
 unit.animationOverride={begin:match.frame,until:at,sequence:"Morph",loop:false,whilePaused:true};
 unit.skillState.nativeTimeScaleMilli=Math.round(match.blueprint(unit).nativeSequences.morph.durationMs*1000/form.castMs);
 match.emit("visageStoneStart",{source:hero.id,target:unit.id,skill:3,ability:descriptor.abilityId,until:record.stone.until});
 return true;
}
function setBody(match,unit,id){
 const next=match.data.summonedUnits[id],hp=next.hp*100;
 unit.key=id;unit.definition=structuredClone(next);unit.radius=next.collision;
 unit.hp=Math.min(hp,Math.max(100,unit.hp+hp-unit.maxHp));unit.maxHp=hp;
 unit.invulnerable=next.nativeAbilityIds.includes("Avul");
 unit.magicImmune=next.nativeAbilityIds.includes("Amim");
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
}
function updateStone(match,hero,unit){
 const record=unit.skillState.familiar,stone=record.stone;
 if(!stone)return;
 const definition=ability(match,3),rank=definition.levels[record.rank-1],form=match.data.abilities[stone.ability];
 const height=match.data.summonedUnits[form.flight].defaultFlyHeightFixed;
 if(!stone.landed&&match.frame<stone.at){
  const count=ticks(form.landMs);
  unit.skillState.nativeFlyHeightFixed=Math.min(height,Math.round(height*(stone.at-match.frame)/count));
  return;
 }
 if(!stone.landed){
  stone.landed=true;
  const dummy=proxy(match,hero,definition.proxy,unit,definition.stomp,record.rank);
  state(hero).stomps.push({at:stone.at+ticks(rank.stompDelayMs),unit:unit.id,proxy:dummy.id,x:unit.x,y:unit.y,rank:record.rank});
  setBody(match,unit,form.stone);unit.skillState.nativeFlyHeightFixed=0;
  unit.skillState.nativeTimeScaleMilli=1000;
  unit.animationOverride={sequence:"Stand",begin:match.frame,until:stone.until,loop:true,whilePaused:true};
  match.emit("visageStone",{source:hero.id,target:unit.id,skill:3,proxy:dummy.id});
 }
 const rise=ticks(form.takeoffMs),start=stone.until-rise;
 if(match.frame>=stone.until){
  setBody(match,unit,form.flight);delete unit.skillState.nativeFlyHeightFixed;delete unit.skillState.nativeTimeScaleMilli;
  delete unit.animationOverride;removePause(match,unit,stone.token);unit.idleAggro=stone.priorAggro;record.stone=null;
  match.emit("visageReturn",{source:hero.id,target:unit.id,skill:3});
 }else if(match.frame>=start){
  unit.animationOverride={sequence:"Morph",begin:start,until:stone.until,loop:false,whilePaused:true};
  unit.skillState.nativeTimeScaleMilli=Math.round(match.blueprint(unit).nativeSequences["morph alternate"].durationMs*1000/form.takeoffMs);
  unit.skillState.nativeFlyHeightFixed=Math.round(height*(match.frame-start)/rise);
 }
}
function stomp(match,hero,entry){
 const definition=ability(match,3),rank=definition.levels[entry.rank-1],dummy=match.units.get(entry.proxy);
 if(!alive(dummy))return;
 const hits=[];
 for(const unit of [...match.units.values()]){
  if(!alive(unit)||unit.team===hero.team||unit.kind==="structure"||unit.invulnerable||!within(entry,unit,rank.stompRadius)||isLocustUnit(match,unit)||isMagicImmune(match,unit))continue;
  const types=match.blueprint(unit).targetTypes??[];
  if(!types.includes("ground"))continue;
  applyStun(match,unit,rank.stunMs,definition.stompBuff);
  const amount=match.damage(dummy,unit,rank.damage*100,"magic",{creditHero:hero.id});
  hits.push({target:unit.id,amount});
 }
 effect(match,hero,3,"stompArt",entry);
 match.emit("visageStomp",{source:hero.id,skill:3,unit:entry.unit,proxy:entry.proxy,rank:entry.rank,hits});
}
function updateFamiliars(match,hero){
 const current=state(hero),definition=ability(match,3);
 current.familiars=current.familiars.filter(id=>alive(match.units.get(id)));
 for(const id of current.familiars){
  const unit=match.units.get(id),record=unit.skillState.familiar;
  if(record.stone)updateStone(match,hero,unit);
  if(record.next>match.frame)continue;
  record.next+=ticks(definition.periodMs);record.attackTicks++;
  if(record.stone?.landed){
   familiarBonus(match,unit,definition.initial);
   heal(unit,definition.levels[record.rank-1].healHundredths);
  }else if(record.attackTicks%definition.rechargeCount===0)familiarBonus(match,unit,Math.min(definition.initial,record.charges+1));
 }
 for(const entry of current.stomps)if(entry.at<=match.frame)stomp(match,hero,entry);
 current.stomps=current.stomps.filter(entry=>entry.at>match.frame);
}
function tick(match,hero){
 const current=state(hero);
 if(!hero.illusion&&hero.skills[1]&&!current.soul)initSoul(match,hero);
 if(!hero.illusion&&hero.skills[2]&&!current.cloak)initCloak(match,hero);
 current.boons=current.boons.filter(entry=>{
  const target=match.units.get(entry.target);
  if(alive(target)&&entry.until>match.frame&&hasUnitAbility(match,target,entry.id))return true;
  removeBuff(target,entry.id);return false;
 });
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
 updateSoul(match,hero);refreshCloak(match,hero);updateFamiliars(match,hero);
}
function visuals(match,hero){
 const current=hero.skillState?.visage,result=[];
 if(!current)return result;
 function attach(slot,unit,art,begin,until,token){
  if(!alive(unit)||!art?.model)return;
  const birth=ticks(art.nativeSequences.birth?.durationMs??0),loop=Boolean(art.nativeSequences.stand&&match.frame>=begin+birth),sequence=loop?"stand":art.sequence;
  result.push({kind:"attachment",key:["visage",hero.id,slot,token,begin,sequence].join(":"),source:hero.id,target:unit.id,skill:slot,
   model:art.model,attachment:art.attachment,sequence,loop,begin:loop?begin+birth:begin,until,deathOnRemove:loop&&Boolean(art.nativeSequences.death)});
 }
 for(const entry of current.effects){
  const art=ability(match,entry.slot)[entry.name];
  result.push({kind:entry.target?"attachment":"ground",key:"visage:"+hero.id+":effect:"+entry.serial,source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:art.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y});
 }
 for(const entry of current.boons){
  const unit=match.units.get(entry.target);
  if(unit&&hasUnitAbility(match,unit,entry.id))attach(0,unit,entry.friendly?ability(match,0).boonArt:ability(match,0).debuffArt,entry.begin,entry.until,entry.id+":"+unit.id);
 }
 const soul=current.soul,definition=ability(match,1);
 if(soul?.display)for(const [i,art]of definition.orbs[soul.display-1].art.entries())attach(1,hero,art,soul.updated,null,"orb:"+i);
 if(soul?.full)for(const [i,art]of definition.hands.art.entries())attach(1,hero,art,soul.updated,null,"hand:"+i);
 return result;
}
function aiOrder(match,hero,target){
 if(!target||!match.visibleTo(hero.team,target))return null;
 const current=hero.skillState?.visage;
 if(match.canCast(hero,3)&&!current?.familiars.length&&within(hero,target,1000))return {actor:hero.actor,type:"cast",arg:3,target:0};
 if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
 if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange)&&(current?.soul?.charges||target.kind==="hero"))return {actor:hero.actor,type:"cast",arg:1,target:target.id};
 for(const id of current?.familiars??[]){
  const unit=match.units.get(id);
  if(!alive(unit)||isPaused(match,unit))continue;
  if(match.ownedAbility(hero.actor,id)?.until<=match.frame&&within(unit,target,ability(match,3).levels[unit.skillState.familiar.rank-1].stompRadius)&&(unit.hp*3<unit.maxHp||unit.skillState.familiar.charges===0))return {actor:hero.actor,type:"unitAbilityOrder",arg:0,unit:id};
  if(unit.order?.target!==target.id&&match.canAttack(unit,target,true))return {actor:hero.actor,type:"unitAttack",unit:id,target:target.id};
 }
 return null;
}
export const visageKit={
 target(slot){return ["unit","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){return slot===3||slot<2&&Boolean(match.spellTarget(hero,target)&&!isLocustUnit(match,target)&&(slot===1||isOrganicUnit(match,target)));},
 onLearn(match,hero,slot){
  if(hero.illusion)return;
  if(slot===1)initSoul(match,hero);
  if(slot===2)initCloak(match,hero);
 },
 abilityAvailable(match,hero,slot){return slot!==5||Boolean(hero.skills[1]&&indicator(match,hero).button);},
 abilityPresentation(match,hero,slot){
  if(slot!==5||!hero.skills[1])return undefined;
  const selected=indicator(match,hero);
  return {icon:selected.icon,name:selected.name};
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank,scepter:true};
 },
 modifyStats(match,hero,stats){
  const active=layer(match,hero);
  return active?{...stats,armor100:stats.armor100+active.armor*100}:stats;
 },
 modifyIncomingDamage(match,source,hero,amount,type){
  if(type!=="magic")return amount;
  const innate=ability(match,2).baseMultiplier,active=layer(match,hero),display=indicator(match,hero);
  const natural=Math.floor(amount*innate/10000),adjusted=Math.floor(natural*(active?.damageTakenBasisPoints??10000)/10000);
  return Math.floor(adjusted*display.damageTakenBasisPoints/10000);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)chill(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)assumption(match,hero,match.units.get(order.target));
  if(order.arg===3)summon(match,hero,rank);
 },
 onDamage(match,source,target,amount){
  if(target.key==="visage"&&target.kind==="hero")stripLayer(match,target,source,amount);
  if(target.kind==="hero")for(const hero of owners(match))collect(match,hero,source,target,amount);
 },
 onAttackStart(match,unit){
  const record=unit.skillState?.familiar;
  if(record&&!record.stone)familiarBonus(match,unit,Math.max(0,record.charges-1));
 },
 onUnitDeath(match,killer,target){
  if(target.key!=="visage"||target.kind!=="hero")return;
  const soul=target.skillState?.visage?.soul;
  if(soul){soul.entries=[];soul.amount=0;syncSoul(match,target);}
 },
 onTick:tick,
 ownedAbility,
 onOwnedAbilityOrder:startStone,
 visuals,
 aiOrder
};
