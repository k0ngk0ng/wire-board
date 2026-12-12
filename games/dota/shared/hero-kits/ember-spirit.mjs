import {fixed,distance}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyRoot}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,isLocustUnit}from "../spell-protection.mjs";

const damageProfile={attack:true,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE"};

function ability(match,slot){
 const hero=match.data.heroes.emberSpirit;
 return match.data.abilities[slot===5?hero.auxiliaryAbilities[0].abilityId:hero.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.emberSpirit??={sequence:0,bolas:[],chains:[],effects:[],remnants:[],fist:null,guard:null,dash:null,charges:0,recharge:null,refunds:[]};
}

function mark(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function integer(unit,key,value){
 unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function squared(a,b){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy;
}

function within(a,b,radius){
 return squared(a,b)<=(radius*fixed)**2;
}

function victim(match,hero,target,slot){
 if(!target||target.team===hero.team||target.hp<=0||target.kind==="structure"||isLocustUnit(match,target))return false;
 const definition=ability(match,0),native=match.blueprint(target);
 if(hasUnitAbility(match,target,definition.excludeId)||native.unitTypes?.includes("structure"))return false;
 if(slot<2&&!match.visibleTo(hero.team,target))return false;
 if(slot===1)return true;
 if(slot===0&&isMagicImmune(match,target))return false;
 return !target.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id??target.key);
}

function spawn(match,hero,key,point,slot,options={}){
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[key],[point.x/fixed,point.y/fixed],{ability:ability(match,slot).id,controllable:false,...options});
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 unit.facing=hero.facing;
 unit.skillState??={};
 return unit;
}

function burst(match,hero,point,slot,art,duration=null){
 const current=state(hero),sequence=art.nativeSequences.death?"death":art.sequence;
 current.effects.push({
  serial:++current.sequence,slot,target:point.id??0,model:art.model,attachment:art.attachment,sequence:duration?art.sequence:sequence,
  begin:match.frame,until:match.frame+ticks(duration??art.nativeSequences[sequence].durationMs),x:point.x,y:point.y,
 });
}

function stepToward(unit,goal,step,overshoot=false){
 const dx=goal.x-unit.x,dy=goal.y-unit.y,length=Math.round(Math.hypot(dx,dy));
 if(!overshoot&&length<step){unit.x=goal.x;unit.y=goal.y;return true;}
 unit.x+=length?Math.round(dx*step/length):step;
 unit.y+=length?Math.round(dy*step/length):0;
 unit.facing=Math.round(Math.atan2(dy,dx)*1000);
 return false;
}

function chains(match,hero){
 const definition=ability(match,0),current=state(hero);
 const targets=[...match.units.values()].filter(unit=>within(hero,unit,definition.radius)&&victim(match,hero,unit,0));
 for(let n=0;n<definition.maximum&&targets.length;n++){
  const [target]=targets.splice(match.random(0,targets.length-1),1);
  const proxy=spawn(match,hero,definition.proxy,hero,0);
  current.bolas.push({unit:proxy.id,target:target.id,nextMs:match.frame*50+definition.flightMs});
 }
}

function bolaStep(match,hero,current,shot,definition){
 const target=match.units.get(shot.target),proxy=match.units.get(shot.unit),at=shot.nextMs;
 shot.nextMs+=definition.flightMs;
 if(!proxy?.hp){shot.done=true;return;}
 if(target?.hp>0){
  const step=Math.round(definition.speed*definition.flightMs*fixed/1000);
  stepToward(proxy,target,step,true);
  if(squared(proxy,target)>step*step)return;
 }
 shot.done=true;
 match.killNoReward(null,proxy,"chains-end");
 if(!target?.hp)return;
 const rank=definition.levels[hero.skills[0]-1];
 const caster=spawn(match,target,definition.caster,target,0);
 mark(caster,definition.ensnare);
 caster.skillState.nativeAbilityLevels={[definition.ensnare]:rank.rank};
 if(target.skillState?.channel)match.endChannel(target,"ensnare");
 const rooted=applyRoot(match,target,rank.durationMs,definition.buff.id,{source:hero.id,ability:definition.id,disableAttack:false});
 current.chains.push({serial:++current.sequence,target:target.id,begin:match.frame,until:match.frame+ticks(rank.durationMs),rooted,count:0,nextMs:at});
}

function chainTick(match,hero,entry,definition){
 const target=match.units.get(entry.target);
 if(!target?.hp){entry.done=true;return;}
 const rank=definition.levels[hero.skills[0]-1];
 if(entry.rooted&&(entry.until<=match.frame||!hasUnitAbility(match,target,definition.buff.id))){
  entry.rooted=false;
  if(!target.skillState.roots?.some(value=>value.buff===definition.buff.id&&value.until>match.frame))remove(target,definition.buff.id);
 }
 while(entry.count<rank.pulses&&entry.nextMs<=match.frame*50){
  entry.count++;
  entry.nextMs+=definition.damageMs;
  const amount=match.damage(hero,target,rank.damageHundredths,"magic",damageProfile);
  match.emit("searingChainsTick",{source:hero.id,target:target.id,skill:0,count:entry.count,amount});
 }
 entry.done=!entry.rooted&&entry.count>=rank.pulses;
}

function purgeMovement(match,hero,definition){
 for(const id of definition.cleanse)remove(hero,id);
 for(const key of ["roots","hexes"]){
  const values=hero.skillState[key];
  if(values)hero.skillState[key]=values.filter(entry=>!definition.cleanse.includes(entry.buff));
 }
}

function endFist(match,hero,current,definition,returnHome){
 const entry=current.fist;
 if(!entry)return;
 current.fist=null;
 integer(hero,definition.activeKey,2);
 purgeMovement(match,hero,definition);
 remove(hero,definition.speedBook);remove(hero,definition.penalty);
 for(const rank of definition.levels)remove(hero,rank.bonusAbility);
 if(returnHome&&hero.hp>0&&!current.dash){hero.x=entry.x;hero.y=entry.y;}
 if(!current.dash){hero.pathingDisabled=entry.pathing;hero.invulnerable=entry.protected;}
 match.units.delete(entry.origin);
 match.reveals=match.reveals.filter(reveal=>reveal.ability!==definition.id||reveal.source!==hero.id);
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function fistStep(match,hero,current,definition){
 const entry=current.fist;
 if(!entry||entry.next>match.frame)return;
 if(!entry.targets.length||current.dash||hero.hp<=0){endFist(match,hero,current,definition,true);return;}
 entry.next+=ticks(definition.periodMs);
 const target=match.units.get(entry.targets.shift());
 if(!target?.hp)return;
 purgeMovement(match,hero,definition);
 const angle=match.random(0,359999)*Math.PI/180000;
 hero.x=target.x+Math.round(definition.offset*fixed*Math.cos(angle));
 hero.y=target.y+Math.round(definition.offset*fixed*Math.sin(angle));
 hero.facing=Math.round(Math.atan2(target.y-hero.y,target.x-hero.x)*1000);
 hero.action="attack";hero.actionAt=match.frame;
 burst(match,hero,hero,1,definition.effect);
 const rank=definition.levels[hero.skills[1]-1];
 const id=target.kind==="hero"||target.illusion||target.isIllusion?rank.bonusAbility:definition.penalty;
 mark(hero,id);entry.strike=id;
 if(!hero.windup&&hero.stunUntil<=match.frame){
  const ordinaryAttack=hero.nextAttack;
  hero.nextAttack=match.frame;
  const started=match.attack(hero,target,match.stats(hero));
  if(started&&hero.windup?.type==="attack"&&hero.windup.target===target.id){
   hero.windup=null;
   match.launchAttack(hero,target);
  }
  hero.nextAttack=ordinaryAttack;
 }
 entry.strike=null;remove(hero,id);
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function fist(match,hero,order,rank){
 const current=state(hero),definition=ability(match,1),point=worldPoint(order.x,order.y);
 const origin=spawn(match,hero,definition.origin,hero,1);
 origin.skillState.nativeOpacityByte=definition.originOpacity;
 const targets=[...match.units.values()].filter(unit=>within(point,unit,rank.radius)&&victim(match,hero,unit,1)).map(unit=>unit.id);
 current.fist={origin:origin.id,targets,next:match.frame,x:hero.x,y:hero.y,pathing:Boolean(hero.pathingDisabled),protected:Boolean(hero.invulnerable)};
 match.reveal(hero,point,definition.vision,(targets.length+1)*definition.periodMs,{ability:definition.id});
 integer(hero,definition.activeKey,1);
 mark(hero,definition.speedBook);
 hero.pathingDisabled=true;hero.invulnerable=true;hero.idleAggro=false;
 fistStep(match,hero,current,definition);
}

function endGuard(match,hero,current,definition){
 if(!current.guard)return;
 for(const id of [...definition.markers,...definition.remove])remove(hero,id);
 current.guard=null;
}

function guard(match,hero,rank){
 const definition=ability(match,2),current=state(hero),caster=spawn(match,hero,definition.caster,hero,2);
 mark(caster,definition.shell);
 caster.skillState.nativeAbilityLevels={[definition.shell]:rank.rank};
 mark(hero,definition.markers[0]);
 current.guard={begin:match.frame,until:match.frame+ticks(rank.durationMs),remaining:rank.capacity,next:match.frame+ticks(definition.periodMs)};
}

function shielded(match,hero,definition,entry){
 return entry&&entry.until>match.frame&&entry.remaining>0&&definition.markers.some(id=>hasUnitAbility(match,hero,id));
}

function guardTick(match,hero,current){
 const definition=ability(match,2),entry=current.guard;
 if(!shielded(match,hero,definition,entry)){endGuard(match,hero,current,definition);return;}
 if(entry.next>match.frame)return;
 entry.next+=ticks(definition.periodMs);
 const rank=definition.levels[hero.skills[2]-1];
 for(const target of match.units.values()){
  if(!within(hero,target,definition.radius)||!victim(match,hero,target,2))continue;
  burst(match,hero,target,2,definition.burn);
  const amount=match.damage(hero,target,rank.damageHundredths,"magic",damageProfile);
  match.emit("flameGuardTick",{source:hero.id,target:target.id,skill:2,amount});
 }
}

function changeCharges(hero,current,definition,charges){
 if(current.recharge)remove(hero,definition.variants[current.charges].id);
 current.charges=charges;
 integer(hero,definition.chargeKey,charges);
 mark(hero,definition.variants[charges].id);
}

function placeRemnant(match,hero,order){
 const definition=ability(match,3),current=state(hero);
 if(!current.charges)return;
 const point=worldPoint(order.x,order.y);
 const unit=spawn(match,hero,definition.proxy,hero,3,{durationMs:definition.durationMs,timedLifeBuff:definition.timedBuff});
 unit.invulnerable=true;
 unit.skillState.nativeOpacityByte=definition.opacityByte;
 unit.skillState.nativeTimeScaleMilli=definition.timeScaleMilli;
 unit.action="walk";
 unit.actionAt=match.frame;
 unit.facing=Math.round(Math.atan2(point.y-hero.y,point.x-hero.x)*1000);
 current.remnants.push({unit:unit.id,point,nextMs:match.frame*50+definition.periodMs,begin:match.frame,arrived:false});
 integer(hero,definition.countKey,current.remnants.length);
 changeCharges(hero,current,definition,current.charges-1);
}

function updateRemnants(match,hero,current){
 const definition=ability(match,3),recharge=current.recharge;
 if(recharge.next<=match.frame){
  recharge.next+=ticks(definition.pollMs);
  if(current.charges<definition.initial&&--recharge.remaining<=0){
   recharge.remaining=definition.refillTicks;
   changeCharges(hero,current,definition,current.charges+1);
  }
 }
 for(const entry of current.remnants){
  const unit=match.units.get(entry.unit);
  if(!unit?.hp||entry.arrived)continue;
  const step=Math.round(match.stats(hero).speed*definition.moveBasisPoints*definition.periodMs*fixed/10000000);
  while(entry.nextMs<=match.frame*50&&!entry.arrived){
   entry.nextMs+=definition.periodMs;
   if(squared(unit,entry.point)<(2*fixed)**2||stepToward(unit,entry.point,step)){
    unit.action="stand";unit.actionAt=match.frame;
    entry.arrived=true;
   }else unit.action="walk";
  }
 }
}

function selectLeg(match,hero,current,definition){
 const dash=current.dash;
 let far=-1,unit;
 for(const entry of current.remnants){
  const candidate=match.units.get(entry.unit);
  if(!candidate?.hp)continue;
  const gap=squared(dash.point,candidate);
  if(gap>far){unit=candidate;far=gap;}
 }
 if(!unit)return false;
 dash.unit=unit.id;
 const distanceFixed=Math.sqrt(squared(hero,unit));
 dash.step=Math.round(Math.max(definition.speed*fixed/1000,distanceFixed/definition.maxMs)*definition.periodMs);
 return true;
}

function endDash(match,hero,current){
 const dash=current.dash;
 if(!dash)return;
 current.dash=null;
 const definition=ability(match,5);
 hero.pathingDisabled=dash.pathing;
 hero.invulnerable=dash.protected;
 remove(hero,definition.marker);
 integer(hero,ability(match,1).dashKey,2);
 hero.action="stand";hero.actionAt=match.frame;
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function activate(match,hero,order){
 const current=state(hero),definition=ability(match,5);
 if(!current.remnants.length||current.dash||hero.skillState.nativeIntegers?.[ability(match,1).dashKey]===1){
  current.refunds.push({at:match.frame+1,amount:definition.refund*100});
  return;
 }
 if(current.fist)endFist(match,hero,current,ability(match,1),false);
 current.dash={point:worldPoint(order.x,order.y),begin:match.frame,nextMs:match.frame*50+definition.periodMs,pathing:Boolean(hero.pathingDisabled),protected:Boolean(hero.invulnerable)};
 hero.pathingDisabled=true;hero.invulnerable=true;hero.idleAggro=false;
 mark(hero,definition.marker);integer(hero,ability(match,1).dashKey,1);
 if(!selectLeg(match,hero,current,definition))endDash(match,hero,current);
}

function dashStep(match,hero,current,definition){
 const dash=current.dash,target=match.units.get(dash.unit);
 dash.nextMs+=definition.periodMs;
 if(hero.hp<=0||!target?.hp){endDash(match,hero,current);return;}
 const reached=stepToward(hero,target,dash.step);
 hero.action="walk";
 match.killTreesInSquare(hero.x,hero.y,definition.treeRadius);
 match.unitBodies.invalidate();match.vision.updated=-1;
 if(!reached)return;
 const rank=definition.levels[hero.skills[3]-1];
 match.killNoReward(null,target,"fire-remnant");
 burst(match,hero,{x:hero.x,y:hero.y},5,definition.explosion,definition.explosionMs);
 remove(hero,definition.marker);
 let victims=0,amount=0;
 for(const unit of match.units.values()){
  if(!within(hero,unit,definition.radius)||!victim(match,hero,unit,5))continue;
  victims++;
  amount+=match.damage(hero,unit,rank.damageHundredths,"magic",damageProfile);
  burst(match,hero,unit,5,definition.burn);
 }
 match.emit("fireRemnantExplosion",{source:hero.id,unit:target.id,skill:5,x:hero.x,y:hero.y,victims,amount});
 if(selectLeg(match,hero,current,definition))mark(hero,definition.marker);
 else endDash(match,hero,current);
}

function sustained(match,hero,result,slot,target,art,token,begin){
 const birth=begin+ticks(art.nativeSequences.birth?.durationMs??0);
 const stand=Boolean(art.nativeSequences.stand&&match.frame>=birth);
 const sequence=stand?"stand":art.sequence;
 result.push({
  kind:"attachment",key:`ember:${hero.id}:${token}:${sequence}`,target,source:hero.id,skill:slot,model:art.model,
  attachment:art.attachment,sequence,loop:stand,begin:stand?birth:begin,deathOnRemove:stand,
 });
}

export const emberSpiritKit={
 target(slot){return [1,3,5].includes(slot)?"point":"none";},
 abilityAvailable(match,hero,slot){return slot!==5||hero.skills[3]>0;},
 canCast(match,hero,slot,target){
  if(target)return false;
  const current=hero.skillState?.emberSpirit;
  if(slot===3)return Boolean(current?.charges);
  if(slot===5)return true;
  if(slot===1)return !current?.dash&&!current?.fist;
  return slot===0||slot===2;
 },
 onLearn(match,hero,slot){
  if(slot!==3||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=ability(match,3);
  mark(hero,ability(match,5).id);
  hero.skillState.nativeAbilityLevels??={};
  hero.skillState.nativeAbilityLevels[ability(match,5).id]=hero.skills[3];
  if(current.recharge)return;
  changeCharges(hero,current,definition,definition.initial);
  integer(hero,definition.countKey,0);
  current.recharge={next:match.frame+ticks(definition.pollMs),remaining:definition.firstTicks};
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank)return rank;
  const variant=ability(match,3).variants[hero.skillState?.emberSpirit?.charges??0];
  return {...rank,nativeAbility:variant.id,nativeRank:1};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==3||!hero.skills[3])return;
  const definition=ability(match,3),variant=definition.variants[hero.skillState?.emberSpirit?.charges??0];
  return {icon:variant.icon,name:variant.name,description:definition.description};
 },
 unitDefinition(match,hero,base){
  const current=hero.skillState?.emberSpirit;
  if(current?.dash)return {...base,vertexColor:[255,0,0]};
  if(!current?.fist)return base;
  const form=ability(match,1).form;
  return {...base,id:form.id,moveSpeed:form.moveSpeed,baseAttackTimeMs:form.attackTimeMs,baseAttackPointMs:form.attackPointMs};
 },
 presentation(match,hero){
  const current=hero.skillState?.emberSpirit;
  const definition=current?.dash?ability(match,3):current?.fist?ability(match,1):null;
  if(definition)return {opacityByte:definition.opacityByte,timeScaleMilli:definition.timeScaleMilli};
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)chains(match,hero);
  else if(order.arg===1)fist(match,hero,order,rank);
  else if(order.arg===2)guard(match,hero,rank);
  else if(order.arg===3)placeRemnant(match,hero,order);
  else if(order.arg===5)activate(match,hero,order);
 },
 onAttackRoll(match,hero,target,hit){
  const strike=hero.skillState?.emberSpirit?.fist?.strike;
  if(!strike||hit.secondary)return;
  const definition=ability(match,1),baseAmount=hit.amount;
  hit.amount=strike===definition.penalty?Math.floor(baseAmount*definition.nonheroFactor/10000):baseAmount+definition.levels[hero.skills[1]-1].bonus*100;
  match.emit("sleightStrike",{source:hero.id,target:target.id,skill:1,baseAmount,amount:hit.amount});
 },
 modifyIncomingDamage(match,source,hero,amount,type){
  const current=hero.skillState?.emberSpirit;
  if(type!=="magic"||!current?.guard)return amount;
  const definition=ability(match,2),entry=current.guard;
  if(!shielded(match,hero,definition,entry))return amount;
  const absorbed=Math.min(entry.remaining,amount);
  entry.remaining-=absorbed;
  if(!entry.remaining)endGuard(match,hero,current,definition);
  match.emit("flameGuardAbsorb",{source:hero.id,target:source.id,skill:2,absorbed,remaining:entry.remaining});
  return amount-absorbed;
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.emberSpirit;
   if(!current)continue;
   if(victim===hero){
    endGuard(match,hero,current,ability(match,2));endFist(match,hero,current,ability(match,1),false);endDash(match,hero,current);
   }
   if(victim.ability===ability(match,3).id&&victim.ownerHeroId===hero.id){
    current.remnants=current.remnants.filter(entry=>entry.unit!==victim.id);
    integer(hero,ability(match,3).countKey,current.remnants.length);
   }
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.emberSpirit;
  if(!current)return;
  const chains=ability(match,0);
  for(const shot of current.bolas)while(!shot.done&&shot.nextMs<=match.frame*50)bolaStep(match,hero,current,shot,chains);
  current.bolas=current.bolas.filter(entry=>!entry.done);
  for(const entry of current.chains)chainTick(match,hero,entry,chains);
  current.chains=current.chains.filter(entry=>!entry.done);
  if(current.fist)fistStep(match,hero,current,ability(match,1));
  if(current.guard)guardTick(match,hero,current);
  if(current.recharge)updateRemnants(match,hero,current);
  while(current.refunds.length&&current.refunds[0].at<=match.frame)hero.mana=Math.min(hero.maxMana,hero.mana+current.refunds.shift().amount);
  while(current.dash&&current.dash.nextMs<=match.frame*50)dashStep(match,hero,current,ability(match,5));
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  const current=hero.skillState?.emberSpirit;
  if(!target||!match.visibleTo(hero.team,target)||current?.dash)return null;
  const actor=hero.actor??hero.team,gap=distance(hero,target);
  const point=arg=>({actor,type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  if(match.canCast(hero,0)&&gap<=ability(match,0).radius&&victim(match,hero,target,0))return {actor,type:"cast",arg:0};
  if(current?.fist)return null;
  if(match.canCast(hero,2)&&gap<=ability(match,2).radius)return {actor,type:"cast",arg:2};
  if(match.canCast(hero,1)&&gap<=match.rank(hero,1).castRange)return point(1);
  if(current?.remnants.length&&match.canCast(hero,5))return point(5);
  if(match.canCast(hero,3)&&gap<=match.rank(hero,3).castRange)return point(3);
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.emberSpirit,result=[];
  if(!current)return result;
  for(const entry of current.effects){
   const ground=!match.units.get(entry.target)?.hp;
   result.push({kind:ground?"ground":"attachment",key:`ember:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,
    model:entry.model,attachment:entry.attachment,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0});
  }
  for(const entry of current.chains)if(entry.rooted)sustained(match,hero,result,0,entry.target,ability(match,0).buff,"chain:"+entry.serial,entry.begin);
  if(current.guard){
   const definition=ability(match,2);
   for(const art of [definition.effect,definition.buff])sustained(match,hero,result,2,hero.id,art,"guard:"+art.attachment+":"+current.guard.begin,current.guard.begin);
  }
  const effects=ability(match,3).effects;
  for(const entry of current.remnants)for(const art of effects)sustained(match,hero,result,3,entry.unit,art,"remnant:"+entry.unit+":"+art.attachment,entry.begin);
  if(current.dash)for(const art of effects)sustained(match,hero,result,5,hero.id,art,"dash:"+current.dash.begin+":"+art.attachment,current.dash.begin);
  return result;
 },
};
