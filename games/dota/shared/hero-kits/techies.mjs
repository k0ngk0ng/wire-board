import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,isHexed,isPaused}from "../status.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";

function ability(match,slot){
 const spec=match.data.heroes.techies;
 return match.data.abilities[slot===5?spec.auxiliaryAbilities[0].abilityId:spec.abilities[slot]];
}
function state(hero){
 hero.skillState??={};
 return hero.skillState.techies??={sequence:0,wards:[],effects:[],manualDepth:0};
}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function within(a,b,radius){return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;}
function classified(match,unit,type){return Boolean(unit.kind===type||unit[type]||match.blueprint(unit).unitTypes?.includes(type));}
function hostile(unit,hero){return alive(unit)&&unit.team!==hero.team;}
function nativeTarget(match,unit,hero,spell){
 return hostile(unit,hero)&&!hasUnitAbility(match,unit,spell.excludedMarker);
}
function grantFocus(match,hero){
 const id=ability(match,5).id;
 hero.nativeAbilities??=[];
 if(!hero.nativeAbilities.includes(id))hero.nativeAbilities.push(id);
 hero.skillState.nativeAbilityLevels??={};
 hero.skillState.nativeAbilityLevels[id]=1;
}
function hasScepter(match,hero){
 const scepter=ability(match,3).scepter;
 return hasUnitAbility(match,hero,scepter.book)||hero.inventory?.some(item=>item&&scepter.itemIds.includes(item.id));
}
function effect(match,hero,slot,unit,options={}){
 const current=state(hero),art=ability(match,slot).effect;
 const entry={serial:++current.sequence,slot,target:options.attached?unit.id:0,x:unit.x,y:unit.y,begin:match.frame,releaseAt:null,sustained:!!options.duration,
  until:match.frame+ticks(options.duration??art.modelDurationMs)};
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,sequence:art.sequence,attachment:art.attachment,
  x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed),persistent:true,durationMs:(entry.until-entry.begin)*50});
}
function updateEffects(match,current){
 for(const entry of current.effects){
  const target=match.units.get(entry.target),spell=ability(match,entry.slot);
  if(target){entry.x=target.x;entry.y=target.y;}
  if(!entry.sustained||entry.releaseAt!==null)continue;
  if(match.frame<entry.until&&(!entry.target||alive(target)&&target.stunBuff===spell.buff&&target.stunUntil>match.frame))continue;
  entry.releaseAt=match.frame;
  entry.until=match.frame+ticks(spell.effect.nativeSequences.death?.durationMs??0);
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}
function visuals(match,hero){
 const result=[];
 for(const entry of hero.skillState?.techies?.effects??[]){
  if(entry.until<=match.frame)continue;
  const target=match.units.get(entry.target),art=ability(match,entry.slot).effect,ground=!alive(target);
  let begin=entry.begin,sequence=art.sequence,loop=false;
  if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;}
  else if(entry.sustained&&art.nativeSequences.stand){
   const birth=ticks(art.nativeSequences.birth?.durationMs??0);
   if(match.frame>=begin+birth){begin+=birth;sequence="stand";loop=true;}
  }
  result.push({
   kind:ground?"ground":"attachment",key:["techies",hero.id,entry.serial,sequence].join(":"),source:hero.id,target:ground?0:target.id,
   skill:entry.slot,model:art.model,attachment:art.attachment,x:ground?entry.x:target.x,y:ground?entry.y:target.y,
   begin,until:entry.until,sequence,loop,height:0,allowDead:true,
  });
 }
 return result;
}

function wards(match,hero,slot){
 return (hero.skillState?.techies?.wards??[]).map(id=>match.units.get(id)).filter(unit=>alive(unit)&&unit.ownerHeroId===hero.id&&unit.ownerActor===hero.actor&&unit.skillState.techiesWard.slot===slot);
}
function ownedAbility(match,hero,unit){
 if(!hero||hero.key!=="techies"||match.hero(hero.actor)!==hero||!alive(unit)||unit.kind!=="summoned"||!unit.controllable||
  unit.ownerActor!==hero.actor||unit.ownerHeroId!==hero.id||unit.team!==hero.team||unit.skillState?.techiesWard?.slot!==3)return null;
 const id=match.blueprint(unit).detonateAbility;
 return id&&hasUnitAbility(match,unit,id)?{command:0,abilityId:id}:null;
}
function place(match,hero,order,rank){
 const current=state(hero),slot=order.arg,definition=ability(match,slot),native=match.data.summonedUnits[rank.unit];
 const unit=match.spawnSummoned(hero,native,[order.x,order.y],{ability:rank.nativeAbility??definition.id,controllable:slot===3,durationMs:rank.durationMs});
 delete unit.definition;
 unit.idleAggro=false;
 unit.skillState??={};
 unit.skillState.techiesWard={slot,rank:rank.rank,activatedAt:match.frame+ticks(definition.activationMs??0),fadeAt:match.frame+ticks(definition.fadeMs),
  nextSpecial:slot===0?match.frame+ticks(definition.specialMs):0,complete:false};
 current.wards.push(unit.id);
 match.emit("techiesWard",{source:hero.id,target:unit.id,skill:slot,rank:rank.rank,unitType:unit.key});
 if(slot===0){
  const active=wards(match,hero,0);
  if(active.length>definition.maxPlaced)match.killNoReward(hero,active[0],"techies-cap");
 }else if(slot===3)grantFocus(match,hero);
 match.vision.update(match,true);
}
function retire(hero,unit){
 unit.skillState.techiesWard.complete=true;
 const current=state(hero);
 current.wards=current.wards.filter(id=>id!==unit.id);
}
function landBurst(match,hero,unit,entry){
 const spell=ability(match,0),rank=spell.levels[entry.rank-1],hits=[];
 if(!entry.special)effect(match,hero,0,unit);
 const group=[...match.units.values()].filter(target=>within(unit,target,spell.radius)&&nativeTarget(match,target,hero,spell)).sort((a,b)=>a.id-b.id);
 for(const target of group){
  const inner=classified(match,target,"structure")?spell.structureInner:spell.inner;
  const raw=within(unit,target,inner)?rank.damageHundredths:Math.floor(rank.damageHundredths/spell.outerDivisor);
  const amount=match.damage(unit,target,raw,"physical",spell.damageProfile);
  hits.push({id:target.id,raw,amount});
 }
 match.emit("techiesLandBurst",{source:hero.id,unit:unit.id,skill:0,rank:entry.rank,hits});
}
function landScan(match,hero,unit,entry){
 const spell=ability(match,0),special=entry.nextSpecial<=match.frame;
 if(special)entry.nextSpecial+=ticks(spell.specialMs);
 if(!special&&entry.activatedAt>match.frame)return;
 for(const target of match.units.values()){
  if(!hostile(target,hero))continue;
  if(special&&within(unit,target,spell.specialRadius)&&spell.specialTypes.includes(match.blueprint(target).id)){
   entry.special=true;
   match.killNoReward(hero,unit,"techies-special");
   return;
  }
  if(match.frame<entry.activatedAt||!within(unit,target,spell.captureRadius)||target.invulnerable||isLocustUnit(match,target)||
   classified(match,target,"structure")||match.blueprint(target).movementType==="fly"||hasUnitAbility(match,target,spell.excludedMarker))continue;
  match.killNoReward(hero,unit,"techies-land");
  return;
 }
}
function stasisScan(match,hero,unit,entry){
 if(entry.activatedAt>match.frame)return;
 const spell=ability(match,1),rank=spell.levels[entry.rank-1];
 const permitted=target=>hostile(target,hero)&&!target.invulnerable&&!isMagicImmune(match,target)&&!isLocustUnit(match,target)&&
  !classified(match,target,"structure")&&!match.blueprint(target).targetTypes?.includes("ward");
 if(![...match.units.values()].some(target=>within(unit,target,spell.captureRadius)&&permitted(target)))return;
 const targets=[];
 for(const target of match.units.values())if(within(unit,target,spell.radius)&&permitted(target)&&applyStun(match,target,rank.stunMs,spell.buff)){
  targets.push(target.id);
  effect(match,hero,1,target,{attached:true,duration:rank.stunMs});
 }
 match.emit("techiesStasis",{source:hero.id,unit:unit.id,skill:1,rank:entry.rank,targets,stunMs:rank.stunMs});
 match.killNoReward(hero,unit,"techies-stasis");
}
function remoteBurst(match,hero,unit,manual){
 const spell=ability(match,3),current=state(hero),native=match.data.abilities[match.blueprint(unit).detonateAbility],hits=[];
 effect(match,hero,3,unit,{duration:spell.effectMs});
 if(manual){
  match.reveal(hero,unit,spell.visionRadius,spell.visionMs,{ability:native.id,fly:true});
  current.manualDepth++;
 }
 try{
  const group=[...match.units.values()].filter(target=>within(unit,target,spell.radius)&&nativeTarget(match,target,hero,spell)&&!classified(match,target,"structure")).sort((a,b)=>a.id-b.id);
  for(const target of group){
   const amount=match.damage(unit,target,native.damageHundredths,"magic",spell.damageProfile);
   hits.push({id:target.id,amount});
  }
 }finally{
  if(manual)current.manualDepth--;
 }
 match.emit("techiesRemoteBurst",{source:hero.id,unit:unit.id,skill:3,manual,ability:native.id,hits});
}
function detonate(match,hero,unit){
 const descriptor=ownedAbility(match,hero,unit);
 if(!descriptor||unit.skillState.techiesWard.complete||unit.stunUntil>match.frame||isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit))return false;
 retire(hero,unit);
 remoteBurst(match,hero,unit,true);
 match.clearOrder(unit);
 unit.removed=true;
 unit.hp=0;
 match.units.delete(unit.id);
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 return true;
}
function focus(match,hero,order){
 const point=worldPoint(order.x,order.y),group=wards(match,hero,3),radius=ability(match,5).radius;
 for(const key of ability(match,3).units){
  for(const unit of group)if(unit.key===key&&within(point,unit,radius))detonate(match,hero,unit);
 }
}

function squadOrder(match,hero,order){
 if(order.arg!==2||!["cast","groundCast"].includes(order.type))return;
 const target=order.type==="cast"?match.units.get(order.target):undefined;
 if(!hero.skills[2]||!match.canCast(hero,2,target)||order.type==="cast"&&!target)return;
 const point=target??worldPoint(order.x,order.y),spell=ability(match,2);
 if((hero.x-point.x)**2+(hero.y-point.y)**2<(spell.responseRadius*fixed)**2)match.emit("skillSound",{source:hero.id,skill:2,key:spell.soundKey,x:point.x/fixed,y:point.y/fixed,z:0,volume:127});
}
function sacrifice(match,hero,rank){
 const spell=ability(match,2),hits=[];
 const group=[...match.units.values()].filter(target=>within(hero,target,spell.radius)&&nativeTarget(match,target,hero,spell)&&!classified(match,target,"structure")&&
  (!classified(match,target,"ancient")||spell.ancientExceptions.includes(match.blueprint(target).id))).sort((a,b)=>a.id-b.id);
 for(const target of group){
  const raw=within(hero,target,spell.inner)?rank.damageHundredths:rank.outerHundredths;
  const amount=match.damage(hero,target,raw,"physical",spell.damageProfile);
  hits.push({id:target.id,raw,amount});
 }
 effect(match,hero,2,hero);
 match.emit("techiesSquad",{source:hero.id,skill:2,hits});
 if(!alive(hero))return;
 const denies=hero.denies;
 hero.hp=0;
 match.death(hero,hero);
 hero.denies=denies;
}
function deathTerms(match,killer,victim){
 if(victim.key!=="techies"||killer?.team!==victim.team)return;
 const base=match.data.rules.heroRespawn.secondsAtLevel[victim.level-1];
 const seconds=Math.floor(base*ability(match,2).respawnBasisPoints/10000);
 return {respawnPreScaleAddMs:(seconds-base)*1000};
}
function onUnitDeath(match,killer,unit){
 const marker=unit.skillState?.techiesWard;
 if(marker&&!marker.complete){
  const hero=match.units.get(unit.ownerHeroId);
  if(!hero?.skillState?.techies?.wards.includes(unit.id))return;
  retire(hero,unit);
  if(marker.slot===0)landBurst(match,hero,unit,marker);
  if(marker.slot===3)remoteBurst(match,hero,unit,false);
 }
 if(unit.kind!=="hero"||!killer?.skillState?.techiesWard)return;
 const owner=match.units.get(killer.ownerHeroId);
 if(!owner?.skillState?.techies||owner.team===unit.team)return;
 if(state(owner).manualDepth>0)match.emit("skillSound",{source:owner.id,key:"techiesRemoteKill",global:true,x:unit.x/fixed,y:unit.y/fixed,z:0,volume:127});
 if(!within(owner,unit,1300)||!alive(owner)){
  const xp=unit.level<5?[100,120,160,220][unit.level-1]:unit.level*100-200;
  const dead=owner.hp===0;
  match.giveExperience(owner,xp);
  if(dead)owner.hp=0;
 }
}
function onTick(match,hero){
 const current=hero.skillState?.techies;
 if(!current)return;
 for(const id of [...current.wards]){
  const unit=match.units.get(id);
  if(!alive(unit)||unit.expires&&unit.expires<=match.frame)continue;
  const entry=unit.skillState.techiesWard;
  if(entry.fadeAt<=match.frame)unit.invisible=true;
  if(entry.slot===0)landScan(match,hero,unit,entry);
  if(entry.slot===1)stasisScan(match,hero,unit,entry);
 }
 updateEffects(match,current);
}
function retreat(match,hero){
 if(!match.canCast(hero,2,hero))return null;
 const spell=ability(match,2);
 if(match.players.some(target=>hostile(target,hero)&&within(hero,target,spell.inner)&&match.visibleTo(hero.team,target)))return {actor:hero.actor,type:"cast",arg:2,target:hero.id};
 return null;
}

export const techiesKit={
 target(slot){return ["point","point","unit-or-point","point",null,"point"][slot];},
 abilityAvailable(match,hero,slot){return slot!==5||hero.skills[3]>0&&hasUnitAbility(match,hero,ability(match,5).id);},
 canCast(match,hero,slot,target){
  if(slot!==2)return !target&&[0,1,3,5].includes(slot);
  return !target||target===hero||hostile(target,hero)&&!target.invulnerable&&!classified(match,target,"ancient")&&match.blueprint(target).movementType!=="fly"&&match.visibleTo(hero.team,target);
 },
 onLearn(match,hero,slot){if(slot===3&&hero.skills[3]===1&&!hero.illusion&&!hero.isIllusion)grantFocus(match,hero);},
 modifyRank(match,hero,slot,rank){
  if(slot===2)return {...rank,castRange:2*hero.radius+16};
  if(slot!==3||!rank.rank||!hasScepter(match,hero))return rank;
  const native=ability(match,3).scepter;
  return {...native.levels[rank.rank-1],nativeAbility:native.ability,nativeRank:rank.rank,scepter:true};
 },
 controlOrder:squadOrder,
 onCast(match,hero,order,rank){
  if(order.arg===2)sacrifice(match,hero,rank);
  else if(order.arg===5)focus(match,hero,order);
  else place(match,hero,order,rank);
 },
 ownedAbility,
 onOwnedAbilityOrder(match,hero,unit,command){return command===0&&detonate(match,hero,unit);},
 onTick,
 deathTerms,
 onUnitDeath,
 visuals,
 retreatAiOrder:retreat,
 aiOrder(match,hero,target){
  if(!hostile(target,hero)||!match.visibleTo(hero.team,target))return null;
  const point=arg=>({actor:hero.actor,type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  if(match.canCast(hero,5)&&!classified(match,target,"structure")&&wards(match,hero,3).some(unit=>within(unit,target,ability(match,3).radius)))return point(5);
  if(match.canCast(hero,3)&&!classified(match,target,"structure")&&within(hero,target,match.rank(hero,3).castRange))return point(3);
  for(const slot of [1,0])if(match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return point(slot);
  return null;
 },
};
