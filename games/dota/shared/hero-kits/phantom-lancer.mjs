import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {isPaused,applyPause,removePause}from "../status.mjs";
import {heroIllusionDamage,heroIllusionDefinition}from "../hero-illusions.mjs";
import {setAbilityCooldown}from "../cooldowns.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.phantomLancer.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.phantomLancer??={serial:0,flights:[],slows:[],dodges:[],doppels:[],effects:[],rush:null};
}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function squared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function structure(match,target){return Boolean(target.kind==="structure"||target.structure||match.blueprint(target).unitTypes?.includes("structure"));}
function buff(unit,id,enabled=true){
 unit.skillState??={};
 const current=unit.skillState.buffs??=[];
 if(enabled&&!current.includes(id))current.push(id);
 if(!enabled)unit.skillState.buffs=current.filter(value=>value!==id);
}
function grant(unit,id,rank){
 unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=rank;
}
function spawn(match,owner,unitId,point,id){
 const unit=match.spawnSummoned(owner,match.data.summonedUnits[unitId],[point.x/fixed,point.y/fixed],{ability:id,controllable:false});
 delete unit.definition;
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 return unit;
}
function proxy(match,owner,target,id,level=1){
 const unit=spawn(match,owner,ability(match,0).proxy,target,id);
 grant(unit,id,level);
 return unit;
}
function images(match,hero){
 return [...match.units.values()].filter(unit=>alive(unit)&&unit.illusion&&unit.ownerActor===hero.actor).sort((a,b)=>a.id-b.id);
}
function copies(match,hero){
 return images(match,hero).filter(unit=>match.blueprint(unit).id===match.data.heroes.phantomLancer.id&&within(hero,unit,ability(match,0).radius));
}
function effect(match,hero,slot,name,unit,options={}){
 const current=state(hero),art=ability(match,slot)[name];
 const entry={serial:++current.serial,slot,name,target:options.ground?0:unit.id,x:unit.x,y:unit.y,loop:Boolean(options.until),begin:match.frame,until:options.until??match.frame+ticks(art.modelDurationMs)};
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,sequence:art.sequence,attachment:art.attachment,persistent:true,durationMs:(entry.until-entry.begin)*50,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed)});
 return entry.serial;
}
function visuals(match,hero){
 const result=[];
 for(const entry of hero.skillState?.phantomLancer?.effects??[]){
  if(entry.until<=match.frame)continue;
  const target=match.units.get(entry.target),ground=!alive(target),art=ability(match,entry.slot)[entry.name];
  result.push({
   kind:ground?"ground":"attachment",key:["phantomLancer",hero.id,entry.serial,entry.name].join(":"),source:hero.id,target:ground?0:target.id,
   skill:entry.slot,model:art.model,sequence:art.sequence,attachment:art.attachment,loop:entry.loop,begin:entry.begin,until:entry.until,
   x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,
  });
 }
 return result;
}
function image(match,hero,parent,point,definition,slot,target=null){
 const carrier=proxy(match,hero,point,definition.id),blueprint=heroIllusionDefinition(match,hero);
 blueprint.deathVisual={deathType:0,animations:[]};
 const copy=match.spawnSummoned(hero,blueprint,[point.x/fixed,point.y/fixed],{ability:definition.id,durationMs:definition.durationMs,timedLifeBuff:definition.buff,controllable:true});
 Object.assign(copy,{illusion:true,properName:hero.properName,hp:parent.hp,maxHp:parent.maxHp,mana:parent.mana,maxMana:parent.maxMana,nextAttack:match.frame+1});
 copy.skillState.lancerImage={outgoing:definition.outgoing,incoming:definition.incoming,parent:parent.id,slot};
 if(hero.skills[3]){
  const juxtapose=ability(match,3);
  grant(copy,juxtapose.id,hero.skills[3]);
  buff(copy,juxtapose.buff);
 }
 if(alive(target)&&match.visibleTo(hero.team,target))match.forceAttack(copy,target);
 if(slot===3)effect(match,hero,3,"spawn",parent);
 match.emit("phantomImage",{source:hero.id,parent:parent.id,target:target?.id??0,unit:copy.id,skill:slot,proxy:carrier.id,ability:definition.id,orderId:ability(match,3).orderId,expires:copy.expires});
 return copy;
}
function attackRoll(match,hero,unit,target,hit){
 const record=unit.skillState?.lancerImage;
 if(!record||unit.ownerHeroId!==hero.id)return;
 const base=hit.amount;
 hit.amount=Math.floor(base*record.outgoing/10000);
 match.emit("phantomImageRoll",{source:unit.id,target:target.id,skill:record.slot,base,amount:hit.amount});
}
function attackStart(match,attacker,target){
 const hero=attacker.kind==="hero"?attacker:attacker.illusion?match.units.get(attacker.ownerHeroId):null;
 if(hero?.key!=="phantomLancer"||target.team===hero.team||structure(match,target))return;
 const definition=ability(match,3);
 if(!hasUnitAbility(match,attacker,definition.buff))return;
 const level=attacker===hero?hero.skills[3]:attacker.skillState?.nativeAbilityLevels?.[definition.id];
 if(!level)return;
 const rank=definition.levels[level-1],roll=match.random(1,100),chance=attacker.illusion?definition.imageChance:rank.heroChance;
 const count=images(match,hero).filter(copy=>hasUnitAbility(match,copy,definition.buff)).length;
 const spawned=count<rank.cap&&!hasUnitAbility(match,attacker,definition.blockedBy)&&roll<=chance;
 if(spawned)image(match,hero,attacker,attacker,attacker.illusion?definition.childImage:definition.heroImage,3);
 match.emit("phantomJuxtapose",{source:attacker.id,target:target.id,skill:3,roll,chance,count,cap:rank.cap,spawned});
}

function lanceStart(match,hero,target,rank){
 const facing=Math.round(Math.atan2(target.y-hero.y,target.x-hero.x)*1000);
 for(const copy of copies(match,hero)){
  copy.facing=facing;
  copy.animationOverride={sequence:"spell",begin:match.frame,until:match.frame+ticks(match.blueprint(hero).castPointMs+rank.castTimeMs)};
 }
}
function launch(match,hero,caster,target,rank,real){
 const definition=ability(match,0),current=state(hero);
 const dart=spawn(match,hero,definition.projectile,caster,definition.id);
 dart.facing=Math.round(Math.atan2(target.y-caster.y,target.x-caster.x)*1000);
 dart.skillState??={};
 dart.skillState.lancerDart=true;
 match.retainScriptUnit(target.id,"lance:"+dart.id);
 current.flights.push({dart:dart.id,caster:caster.id,target:target.id,rank:rank.rank,real,admitted:true,nextUs:match.frame*50000+definition.periodUs,complete:false});
 match.emit("phantomLanceLaunch",{source:hero.id,caster:caster.id,missile:dart.id,target:target.id,skill:0,real});
}
function lance(match,hero,target,rank){
 const blocked=captureSpellBlock(match,hero,target,0);
 for(const copy of copies(match,hero))launch(match,hero,copy,target,rank,false);
 launch(match,hero,hero,target,rank,!blocked);
}
function endSlow(match,hero,entry){
 if(entry.complete)return;
 const target=match.units.get(entry.target),definition=ability(match,0);
 if(target){
  buff(target,definition.slow.id,false);
  target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.source!==hero.id||value.ability!==definition.cripple);
 }
 const visual=state(hero).effects.find(value=>value.serial===entry.effect);
 if(visual)visual.until=match.frame;
 entry.complete=true;
 match.emit("skillSoundStop",{source:hero.id,skill:0,key:definition.soundKey,token:entry.token});
}
function cripple(match,hero,target,rank){
 const definition=ability(match,0),current=state(hero),id=definition.slow.id;
 proxy(match,target,target,definition.cripple,rank.rank);
 if(!alive(target)||target.invulnerable||!isOrganicUnit(match,target)||isMagicImmune(match,target))return;
 for(const entry of current.slows)if(entry.target===target.id)endSlow(match,hero,entry);
 const until=match.frame+ticks(rank.slowMs),token=["lance",hero.id,target.id,match.frame].join(":");
 buff(target,id);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:definition.cripple,buff:id,stackGroup:id,until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});
 current.slows.push({target:target.id,until,token,effect:effect(match,hero,0,"slow",target,{until}),complete:false});
 match.emit("skillSound",{source:target.id,key:definition.soundKey,token,loop:true,global:false,x:target.x/fixed,y:target.y/fixed});
}
function stopFlight(match,hero,flight){
 if(flight.complete)return;
 flight.complete=true;
 match.releaseScriptUnit(flight.target,"lance:"+flight.dart);
 const dart=match.units.get(flight.dart);
 if(alive(dart))match.killNoReward(hero,dart,"phantom-lance-end");
}
function flightStep(match,hero,flight,atUs){
 const target=match.units.get(flight.target),dart=match.units.get(flight.dart),definition=ability(match,0),current=state(hero);
 if(!target||!alive(dart)){stopFlight(match,hero,flight);return;}
 const angle=Math.atan2(target.y-dart.y,target.x-dart.x);
 dart.x+=Math.round(Math.cos(angle)*definition.stepFixed);
 dart.y+=Math.round(Math.sin(angle)*definition.stepFixed);
 dart.facing=Math.round(angle*1000);
 const marker=target.skillState?.nativeIntegers?.[definition.dodgeKey]??target.nativeIntegers?.[definition.dodgeKey];
 if(marker===1||current.dodges.some(entry=>entry.target===target.id&&entry.untilUs>atUs))flight.admitted=false;
 if(squared(target,dart)>definition.stepFixed**2)return;
 let amount=0;
 if(flight.admitted){
  if(flight.real){
   const rank=definition.levels[flight.rank-1];
   cripple(match,hero,target,rank);
   amount=match.damage(hero,target,rank.damageHundredths,"magic",definition.damageProfile);
   if(alive(hero))image(match,hero,hero,target,rank.image,0,target);
  }
  effect(match,hero,0,"impact",target);
 }
 match.emit("phantomLanceImpact",{source:hero.id,target:target.id,skill:0,missile:dart.id,rank:flight.rank,real:flight.real,admitted:flight.admitted,amount,atUs});
 stopFlight(match,hero,flight);
}

function doppel(match,hero,order){
 const definition=ability(match,1),current=state(hero),point=worldPoint(order.x,order.y);
 const units=images(match,hero).filter(unit=>within(unit,point,definition.radius));
 const serial=++current.serial;
 current.doppels.push({serial,...point,ids:[...units.map(unit=>unit.id),hero.id],nextUs:match.frame*50000+definition.hideDelayMs*1000,hidden:false,complete:false,token:"doppel:"+hero.id+":"+serial});
}
function vanish(match,hero,entry){
 const definition=ability(match,1);
 entry.hidden=true;
 entry.nextUs+=definition.hiddenMs*1000;
 for(const id of entry.ids){
  const unit=match.units.get(id);
  if(!alive(unit))continue;
  unit.hidden=true;
  unit.invulnerable=true;
  applyPause(match,unit,{token:entry.token,source:hero.id,ability:definition.id});
  effect(match,hero,1,"disappear",unit,{ground:true});
 }
 match.unitBodies.invalidate();
 match.vision.update(match,true);
}
function shuffle(match,hero,entry){
 const definition=ability(match,1);
 match.reveal(hero,entry,definition.visionRadius,definition.visionMs,{ability:definition.id,fly:true});
 const trees=match.destructibles.killSquare(entry.x,entry.y,definition.treeExtent);
 for(const id of entry.ids){
  const unit=match.units.get(id);
  if(!unit)continue;
  removePause(match,unit,entry.token);
  unit.hidden=false;
  unit.invulnerable=false;
  unit.x=entry.x+match.random(0,definition.firstOffset)*fixed;
  unit.y=entry.y+match.random(0,definition.firstOffset)*fixed;
 }
 if(alive(hero))for(const native of definition.images)image(match,hero,hero,entry,native,1);
 const group=images(match,hero).filter(unit=>within(unit,entry,definition.radius));
 group.push(hero);
 for(const unit of group){
  unit.x=entry.x+(match.random(0,definition.spread)-definition.offset)*fixed;
  unit.y=entry.y+(match.random(0,definition.spread)-definition.offset)*fixed;
  if(unit.order?.type==="move")match.go(unit,unit.order.x,unit.order.y);
  effect(match,hero,1,"reappear",unit);
 }
 entry.complete=true;
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.emit("phantomDoppelReturn",{source:hero.id,skill:1,audienceActor:hero.actor,trees,ids:group.map(unit=>unit.id)});
}

function startRush(match,hero,tracker,enemy,atUs){
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 tracker.lastUs=atUs;
 tracker.pending=0;
 tracker.active={target:enemy.id,x:hero.x,y:hero.y,nextUs:atUs+definition.periodUs,steps:0,previousPathing:Boolean(hero.pathingDisabled)};
 hero.pathingDisabled=true;
 match.unitBodies.invalidate();
 match.forceAttack(hero,enemy);
 setAbilityCooldown(hero,2,match.frame,match.frame+ticks(rank.triggerCooldownMs));
 match.emit("phantomRush",{source:hero.id,target:enemy.id,skill:2,rank:rank.rank,atUs});
}
function endRush(match,hero,tracker){
 hero.pathingDisabled=tracker.active.previousPathing;
 tracker.active=null;
 match.unitBodies.invalidate();
}
function rushStep(match,hero,tracker,definition){
 const entry=tracker.active,target=match.units.get(entry.target);
 if(!alive(hero)||!alive(target)||squared(hero,target)<(definition.stopDistance*fixed)**2||entry.steps>=definition.maximumSteps){
  endRush(match,hero,tracker);
  return;
 }
 const angle=Math.atan2(target.y-hero.y,target.x-hero.x),[left,bottom,right,top]=definition.mapBounds;
 entry.x=Math.max(left*fixed,Math.min(right*fixed,entry.x+Math.round(definition.stepFixed*Math.cos(angle))));
 entry.y=Math.max(bottom*fixed,Math.min(top*fixed,entry.y+Math.round(definition.stepFixed*Math.sin(angle))));
 entry.steps++;
 hero.x=entry.x;
 hero.y=entry.y;
 hero.facing=Math.round(angle*1000);
 match.unitBodies.invalidate();
}
function updateRush(match,hero,tracker,now){
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 const target=hero.order?.type==="attack"?hero.order.target:0;
 if(tracker.order!==target){
  tracker.order=target;
  tracker.pending=target;
 }
 while(tracker.nextUs<=now){
  const atUs=tracker.nextUs;
  tracker.nextUs+=definition.periodUs;
  if(tracker.active){
   if(tracker.active.nextUs<=atUs){
    tracker.active.nextUs+=definition.periodUs;
    rushStep(match,hero,tracker,definition);
   }
   continue;
  }
  if(!tracker.pending||!alive(hero)||isPaused(match,hero)||atUs<=tracker.lastUs+rank.triggerCooldownMs*1000)continue;
  const enemy=match.units.get(tracker.pending);
  if(!alive(enemy)||enemy.team===hero.team){tracker.pending=0;continue;}
  const gap=squared(hero,enemy);
  if(gap>(definition.minimum*fixed)**2&&gap<(rank.maximum*fixed)**2&&match.visibleTo(hero.team,enemy))startRush(match,hero,tracker,enemy,atUs);
 }
}
function onTick(match,hero){
 const current=hero.skillState?.phantomLancer;
 if(!current)return;
 const now=match.frame*50000;
 if(current.rush)updateRush(match,hero,current.rush,now);
 for(const entry of current.flights)while(!entry.complete&&entry.nextUs<=now){
  const atUs=entry.nextUs;
  entry.nextUs+=ability(match,0).periodUs;
  flightStep(match,hero,entry,atUs);
 }
 current.flights=current.flights.filter(entry=>!entry.complete);
 current.dodges=current.dodges.filter(entry=>entry.untilUs>now);
 for(const entry of current.doppels)if(entry.nextUs<=now){
  if(entry.hidden)shuffle(match,hero,entry);
  else vanish(match,hero,entry);
 }
 current.doppels=current.doppels.filter(entry=>!entry.complete);
 for(const entry of current.slows){
  const unit=match.units.get(entry.target);
  if(!alive(unit)||entry.until<=match.frame||!hasUnitAbility(match,unit,ability(match,0).slow.id))endSlow(match,hero,entry);
 }
 current.slows=current.slows.filter(entry=>!entry.complete);
 for(const entry of current.effects){
  const target=match.units.get(entry.target);
  if(target){entry.x=target.x;entry.y=target.y;}
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

export const phantomLancerKit={
 target(slot){return ["unit","point","passive","passive"][slot];},
 canCast(match,hero,slot,target){
  if(slot===1)return true;
  return slot===0&&alive(target)&&target.team!==hero.team&&!target.invulnerable&&!structure(match,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target)&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target);
 },
 onLearn(match,hero,slot){
  if(slot===2&&hero.skills[2]===1)state(hero).rush={lastUs:0,nextUs:match.frame*50000+ability(match,2).periodUs,order:0,pending:0,active:null};
  if(slot===3)buff(hero,ability(match,3).buff);
 },
 onCastStart(match,hero,order,rank){if(order.arg===0)lanceStart(match,hero,match.units.get(order.target),rank);},
 onCast(match,hero,order,rank){
  if(order.arg===0)lance(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)doppel(match,hero,order);
 },
 onSpellEffect(match,caster,event){
  const definition=ability(match,0);
  if(!definition.dodgeAbilities.includes(event.ability))return;
  for(const hero of match.players)if(hero?.key==="phantomLancer")state(hero).dodges.push({target:caster.id,untilUs:match.frame*50000+definition.dodgeDurationMs*1000});
 },
 onAttackStart:attackStart,
 onOwnedAttackRoll:attackRoll,
 modifySummonDamage(match,owner,source,target,amount,type){
  const record=target.skillState?.lancerImage;
  return record?heroIllusionDamage(amount,type,record.incoming):amount;
 },
 modifyUnitStats(match,owner,unit,stats){
  if(unit.ownerHeroId===owner.id&&unit.skillState?.lancerDart)return {...stats,speed:ability(match,0).speed};
  if(unit===owner&&unit.skillState?.phantomLancer?.rush?.active)return {...stats,speed:ability(match,2).speed};
  return stats;
 },
 onMoveResolved(match,hero){
  const active=hero.skillState?.phantomLancer?.rush?.active;
  if(active){hero.x=active.x;hero.y=active.y;}
 },
 onUnitDeath(match,killer,unit){
  for(const hero of match.players)if(hero?.key==="phantomLancer"){
   const current=hero.skillState?.phantomLancer;
   if(!current)continue;
   if(unit.ownerHeroId===hero.id&&unit.skillState?.lancerImage)effect(match,hero,3,"death",unit,{ground:true});
   if(current.rush?.active&&(hero===unit||current.rush.active.target===unit.id))endRush(match,hero,current.rush);
   for(const entry of current.slows)if(entry.target===unit.id)endSlow(match,hero,entry);
  }
 },
 onTick,
 audioLoops(match,hero){
  const loops=[];
  for(const entry of hero.skillState?.phantomLancer?.slows??[]){
   const target=match.units.get(entry.target);
   if(!entry.complete&&alive(target)&&hasUnitAbility(match,target,ability(match,0).slow.id))loops.push({source:target.id,key:ability(match,0).soundKey,token:entry.token,x:target.x/fixed,y:target.y/fixed});
  }
  return loops;
 },
 aiOrder(match,hero,target){
  if(!alive(target)||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
  if(match.canCast(hero,1)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.actor,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 visuals,
};
