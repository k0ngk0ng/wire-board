import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun,isPaused,isHexed}from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isOrganicUnit,nativeTargetClassAllowed}from "../spell-protection.mjs";
import {retainScriptUnit,releaseScriptUnit}from "../script-unit-references.mjs";
import {launchAttackBounce}from "../attack-projectiles.mjs";
import {weaponTargetAllowed}from "../weapon-attacks.mjs";
import {rollBlind}from "../blind.mjs";
import {evasionBasisPoints,rollEvasion}from "../evasion.mjs";

const key="medusa";
const frameUs=50000;

function state(hero){
 hero.skillState??={};
 return hero.skillState.medusa??={serial:0,split:0,morph:null,shield:null,snakes:[],gaze:null,stones:[]};
}
function ability(match,slot){return match.data.abilities[match.data.heroes[key].abilities[slot]];}
function now(match){return match.frame*frameUs;}
function squared(a,b){const x=a.x-b.x,y=a.y-b.y;return x*x+y*y;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function addBuff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeBuff(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function level(unit,id,rank){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.nativeAbilities??=[];
 if(rank){
  unit.skillState.nativeAbilityLevels[id]=rank;
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 }else{
  delete unit.skillState.nativeAbilityLevels[id];
  unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 }
}
function sound(match,hero,target,skill,name){
 match.emit("skillSound",{source:hero.id,skill,target:target.id,key:key+name,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function changeForm(match,hero,rank){
 const current=state(hero),split=ability(match,0);
 if(current.split)level(hero,split.levels[current.split-1].barrage.id,0);
 current.split=rank;current.morph=null;
 if(rank)level(hero,split.levels[rank-1].barrage.id,1);
 match.emit("medusaSplit",{source:hero.id,skill:0,rank,form:match.blueprint(hero).id});
}

function splitAttack(match,hero,primary,hit){
 const active=hero.skillState?.medusa?.split;
 if(!active||hit.secondary)return;
 const rank=ability(match,0).levels[active-1],barrage=rank.barrage,weapon=match.blueprint(hero);
 hit.amount=Math.floor(hit.amount*rank.damageBasisPoints/10000);
 const targets=[...match.units.values()].filter(other=>other!==primary&&other.team!==hero.team&&other.hp>0&&!other.hidden&&within(hero,other,barrage.radius)&&match.canAttack(hero,other)&&weaponTargetAllowed(match,hero,other,barrage.targets)&&match.visibleTo(hero.team,other));
 targets.sort((a,b)=>squared(a,hero)-squared(b,hero)||a.id-b.id);
 const chosen=targets.slice(0,rank.targetCount-1);
 for(const target of chosen){
  const shot=launchAttackBounce(match,hero,hero,target,hit,{speed:barrage.projectile.speed,projectile:barrage.projectile});
  shot.launchZ=shot.projectile.launchZ=(hero.skillState?.nativeFlyHeightFixed??weapon.defaultFlyHeightFixed)/fixed+weapon.weaponVisual.launchZ;
  shot.disjointable=true;shot.targetGeneration=target.disjointGeneration??0;
  if(!shot.miss&&rollBlind(match,hero,shot)){shot.miss=true;shot.missReason="blind";}
  if(!shot.miss&&rollEvasion(match,target,evasionBasisPoints(match,target,hero,shot))){shot.miss=true;shot.missReason="evasion";}
 }
 match.emit("medusaSplitAttack",{source:hero.id,primary:primary.id,targets:chosen.map(unit=>unit.id),skill:0,rank:active,amount:hit.amount});
}

function setShield(match,hero,enabled){
 const current=state(hero),definition=ability(match,2);
 if(enabled){
  current.shield={begin:match.frame};
  addBuff(hero,definition.buff.id);
  sound(match,hero,hero,2,"Shield");
 }else{
  current.shield=null;
  removeBuff(hero,definition.buff.id);
 }
 match.emit("medusaShield",{source:hero.id,skill:2,enabled});
}
function shieldOrder(match,hero,op){
 if(op.type!=="cast"||op.arg!==2)return;
 if(op.target||!match.canCast(hero,2))return false;
 const current=state(hero),definition=ability(match,2);
 match.emit("cast",{source:hero.id,target:0,skill:2,ability:definition.id});
 match.notifySpellEffect(hero,{ability:definition.id,slot:2,target:0,kind:"hero"});
 setShield(match,hero,!current.shield);
 return true;
}
function absorb(match,source,hero,raw){
 if(!hero.skillState?.medusa?.shield||!raw)return raw;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 if(!rank||!hasUnitAbility(match,hero,definition.buff.id)||hero.mana<=0){
  setShield(match,hero,false);
  return raw;
 }
 const desired=Math.floor(raw*rank.absorbBasisPoints/10000);
 const available=Math.floor(hero.mana*rank.damagePerManaHundredths/100);
 const absorbed=Math.min(desired,available);
 const cost=desired>available?hero.mana:Math.min(hero.mana,Math.ceil(absorbed*100/rank.damagePerManaHundredths));
 hero.mana-=cost;
 match.emit("medusaShieldAbsorb",{source:hero.id,attacker:source.id,skill:2,raw,absorbed,cost});
 if(hero.mana===0)setShield(match,hero,false);
 return raw-absorbed;
}

function snakeSight(match,hero,entry){
 const definition=ability(match,1),proxy=definition.proxy;
 const existing=match.reveals.find(value=>value.proxy===entry.id&&value.ability===definition.id);
 if(entry.dead){
  if(existing)match.reveals=match.reveals.filter(value=>value!==existing);
 }else{
  const row=existing??{source:hero.id,team:hero.team,ability:definition.id,proxy:entry.id,from:entry.begin,fly:proxy.movementType==="fly"};
  Object.assign(row,{x:entry.x,y:entry.y,until:match.frame+2,radius:proxy.sight[match.isNight()?"night":"day"]});
  if(!existing)match.reveals.push(row);
 }
 match.vision.update(match,true);
}
function track(match,hero,entry,target){
 if(entry.target)releaseScriptUnit(match,entry.target,entry.token);
 entry.target=target.id;
 if(!retainScriptUnit(match,target.id,entry.token))throw Error("Mystic Snake failed to retain an active target");
 if(target!==hero)entry.visited.push(target.id);
}
function launchSnake(match,hero,target,rank){
 const current=state(hero),definition=ability(match,1);
 if(captureSpellBlock(match,hero,target,1))return;
 const id=match.nextId++,entry={id,token:"medusa:snake:"+hero.id+":"+id,x:hero.x,y:hero.y,facing:hero.facing,rank:rank.rank,begin:match.frame,nextUs:now(match)+definition.periodUs,visited:[],target:0,hits:0,drains:0,stolen:0,dead:0};
 track(match,hero,entry,target);
 current.snakes.push(entry);
 snakeSight(match,hero,entry);
 sound(match,hero,hero,1,"Snake");
 match.emit("medusaSnakeLaunch",{source:hero.id,target:target.id,skill:1,proxy:id,rank:rank.rank});
}
function snakeVisible(match,hero,target,definition){
 return !definition.invisibilityIds.some(id=>hasUnitAbility(match,target,id))||match.visibleTo(hero.team,target);
}
function nextTarget(match,hero,entry,previous,definition){
 let nearest=null,best=(definition.searchRadius*fixed)**2;
 for(const unit of match.units.values()){
  if(unit.hp<=0||unit.team!==previous.team||unit.kind==="structure"||unit.hidden||entry.visited.includes(unit.id))continue;
  const gap=squared(unit,previous);
  if(gap>best||gap===best&&nearest&&unit.id>nearest.id)continue;
  if(isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.excludedMarker)||match.blueprint(unit).unitTypes?.includes("structure")||!snakeVisible(match,hero,unit,definition))continue;
  nearest=unit;best=gap;
 }
 return nearest;
}
function snakeHit(match,hero,entry,target,atUs){
 const definition=ability(match,1),rank=definition.levels[entry.rank-1];
 if(snakeVisible(match,hero,target,definition)){
  const stone=hasUnitAbility(match,target,definition.stoneMarker),base=rank.damageHundredths*(10000+definition.growthBasisPoints*entry.hits);
  const rawHundredths=stone?Math.round(base/(definition.stoneBaseBasisPoints+definition.stoneRankBasisPoints*hero.skills[3])):Math.floor(base/10000);
  const amount=match.damage(hero,target,rawHundredths,stone?"pure":"magic",stone?definition.stoneDamage:definition.ordinaryDamage);
  entry.hits++;
  const requestedDrain=rank.drainHundredths+rank.extraDrainHundredths*entry.drains;
  const drain=Math.min(requestedDrain,Math.max(0,target.mana??0));
  if(drain){
   target.mana-=drain;
   entry.stolen+=drain;entry.drains++;
   sound(match,hero,target,1,"Drain");
  }
  match.emit("medusaSnakeHit",{source:hero.id,target:target.id,skill:1,rank:entry.rank,hit:entry.hits,rawHundredths,amount,requestedDrain,drain,stone,atUs});
 }
 const next=entry.hits<rank.maximumHits?nextTarget(match,hero,entry,target,definition):null;
 track(match,hero,entry,next??hero);
}
function updateSnake(match,hero,entry){
 const definition=ability(match,1);
 if(entry.dead)return match.frame<entry.dead+ticks(definition.proxy.deathMs);
 while(entry.nextUs<=now(match)){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  let target=match.units.get(entry.target);
  if(!target){track(match,hero,entry,hero);target=hero;}
  const dx=target.x-entry.x,dy=target.y-entry.y;
  const angle=Math.atan2(dy,dx),step=definition.step*fixed;
  entry.x+=Math.round(Math.cos(angle)*step);entry.y+=Math.round(Math.sin(angle)*step);
  entry.facing=Math.round(angle*1000);
  if(squared(entry,target)>=(definition.impactDistance*fixed)**2)continue;
  entry.x=target.x;entry.y=target.y;
  if(target===hero){
   const before=hero.mana;
   hero.mana=Math.min(hero.maxMana,before+entry.stolen);
   entry.dead=match.frame;
   releaseScriptUnit(match,hero.id,entry.token);
   match.emit("medusaSnakeReturn",{source:hero.id,skill:1,x:hero.x,y:hero.y,stolen:entry.stolen,before,returned:hero.mana-before,atUs});
   break;
  }
  snakeHit(match,hero,entry,target,atUs);
 }
 snakeSight(match,hero,entry);
 return true;
}

function lookingAt(hero,unit,definition){
 const facing=unit.skillState?.nativeFacingMilliDegrees??Math.round(unit.facing*180/Math.PI);
 const face=(facing%360000+360000)%360000;
 const direction=Math.round(Math.atan2(hero.y-unit.y,hero.x-unit.x)*180000/Math.PI);
 const bearing=(direction+360000)%360000,span=definition.angleDegrees*1000;
 const delta=Math.abs(face-bearing);
 return bearing!==0&&delta!==0&&Math.min(delta,360000-delta)<span;
}
function gazeCandidate(match,hero,target,definition){
 if(target.hp<=0||target.team===hero.team||target.hidden||target.kind==="structure"||!within(hero,target,definition.radius))return false;
 if(hasUnitAbility(match,target,definition.excludedMarker)||isLocustUnit(match,target))return false;
 const native=match.blueprint(target);
 if(native.unitTypes?.includes("structure")||(target.ancient||native.unitTypes?.includes("ancient"))&&!definition.ancientExceptions.includes(native.id))return false;
 return lookingAt(hero,target,definition);
}
function removeSlow(match,hero,target,definition){
 if(!target)return;
 level(target,definition.slowAbility,0);level(target,definition.slowMarker.id,0);removeBuff(target,definition.slowBuff.id);
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.source!==hero.id||value.ability!==definition.slowAbility);
 target.skillState.turnRateBasisPoints=10000;
 target.skillState.nativeReals[definition.counterKey]=0;
}
function applySlow(match,hero,target,definition,entry){
 level(target,definition.slowAbility,1);level(target,definition.slowMarker.id,1);addBuff(target,definition.slowBuff.id);
 target.skillState.turnRateBasisPoints=definition.turnBasisPoints;
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:definition.slowAbility,buff:definition.slowBuff.id,until:entry.until,moveBasisPoints:definition.moveBasisPoints,attackBasisPoints:definition.attackBasisPoints});
}
function cleanupStone(match,hero,entry){
 const unit=match.units.get(entry.target);
 if(!unit)return;
 const definition=ability(match,3);
 for(const id of [definition.stoneMarker.id,definition.book,definition.resistance.id])level(unit,id,0);
 unit.skillState.spellResistances=(unit.skillState.spellResistances??[]).filter(value=>value.source!==hero.id||value.ability!==definition.resistance.id);
}
function stone(match,hero,target,definition,atUs){
 if(target.isIllusion||target.illusion){
  match.killNoReward(hero,target,"stone-gaze");
  return;
 }
 const stun=definition.stun,proxy=match.spawnSummoned(target,stun.proxy,[target.x/fixed,target.y/fixed],{ability:stun.id});
 proxy.idleAggro=false;
 level(proxy,stun.id,1);
 const duration=target.kind==="hero"?stun.heroDurationMs:stun.durationMs;
 const stunned=nativeTargetClassAllowed(match,target,stun,1)&&applyStun(match,target,duration,stun.buff.id);
 const until=Math.ceil((atUs+definition.stoneDurationMs*1000)/frameUs);
 for(const id of [definition.stoneMarker.id,definition.book,definition.resistance.id])level(target,id,1);
 target.skillState.spellResistances??=[];
 target.skillState.spellResistances.push({source:hero.id,ability:definition.resistance.id,until,damageTakenBasisPoints:definition.resistance.damageTakenBasisPoints});
 const current=state(hero);
 current.stones.push({serial:++current.serial,target:target.id,begin:match.frame,until,busy:false});
 match.emit("medusaStone",{source:hero.id,target:target.id,skill:3,proxy:proxy.id,stunned,until,atUs});
}
function updateGaze(match,hero,entry){
 const definition=ability(match,3);
 while(entry.nextUs<=now(match)){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.periodUs;entry.evaluations++;
  for(const target of match.units.values()){
   if(!gazeCandidate(match,hero,target,definition))continue;
   target.skillState??={};target.skillState.nativeReals??={};
   const exposure=(target.skillState.nativeReals[definition.counterKey]??0)+definition.periodUs/1000;
   target.skillState.nativeReals[definition.counterKey]=exposure;
   if(!entry.viewers.some(value=>value.target===target.id))entry.viewers.push({target:target.id,begin:match.frame});
   if(!hasUnitAbility(match,target,definition.slowAbility))applySlow(match,hero,target,definition,entry);
   if(exposure===definition.thresholdMs)stone(match,hero,target,definition,atUs);
  }
  if(entry.evaluations*definition.periodUs>definition.durationMs*1000){
   for(const viewer of entry.viewers)removeSlow(match,hero,match.units.get(viewer.target),definition);
   state(hero).gaze=null;
   match.emit("medusaGazeEnd",{source:hero.id,skill:3,atUs,evaluations:entry.evaluations});
   break;
  }
 }
}
function beginGaze(match,hero){
 const definition=ability(match,3),current=state(hero);
 const gaze={begin:match.frame,until:match.frame+ticks(definition.durationMs),nextUs:now(match)+(definition.immediate?0:definition.periodUs),evaluations:0,viewers:[]};
 current.gaze=gaze;
 updateGaze(match,hero,gaze);
}
function amplify(match,source,target,amount){
 if(!amount)return;
 for(const hero of match.players){
  const current=hero?.skillState?.medusa;
  if(!current?.stones.length)continue;
  const entry=current.stones.find(value=>value.target===target.id&&!value.busy&&value.until>match.frame);
  if(!entry)continue;
  const definition=ability(match,3),rank=definition.levels[hero.skills[3]-1];
  const raw=Math.round(amount*rank.bonusBasisPoints/10000);
  const profile=definition.alternateMarkers.some(id=>hasUnitAbility(match,target,id))?definition.alternateDamage:definition.bonusDamage;
  entry.busy=true;
  try{
   const bonus=match.damage(source,target,raw,"pure",profile);
   match.emit("medusaStoneBonus",{source:hero.id,attacker:source.id,target:target.id,skill:3,amount:bonus,base:amount,rank:rank.rank});
  }finally{entry.busy=false;}
 }
}

function tick(match,hero){
 const current=hero.skillState?.medusa;
 if(!current)return;
 if(current.morph?.at<=match.frame)changeForm(match,hero,current.morph.rank);
 if(current.shield&&(hero.hp<=0||hero.mana<=0||!hasUnitAbility(match,hero,ability(match,2).buff.id)))setShield(match,hero,false);
 if(current.stones.length)current.stones=current.stones.filter(entry=>{
  if(entry.until>match.frame&&match.units.get(entry.target)?.hp>0)return true;
  cleanupStone(match,hero,entry);return false;
 });
 if(current.gaze)updateGaze(match,hero,current.gaze);
 if(current.snakes.length)current.snakes=current.snakes.filter(entry=>updateSnake(match,hero,entry));
}
function onDeath(match,killer,target){
 for(const hero of match.players){
  const current=hero?.skillState?.medusa;
  if(!current)continue;
  if(current.stones.length)current.stones=current.stones.filter(entry=>{
   if(entry.target!==target.id)return true;
   cleanupStone(match,hero,entry);
   return false;
  });
  if(hero!==target)continue;
  if(current.shield)setShield(match,hero,false);
  if(current.split||current.morph)changeForm(match,hero,0);
 }
}
function visuals(match,hero){
 const current=hero.skillState?.medusa,result=[];
 if(!current)return result;
 const prefix="medusa:"+hero.id+":";
 const attach=(id,slot,entry,name,art,point,sequence,loop=true)=>{
  result.push({key:prefix+name+":"+entry.begin+":"+id,source:hero.id,target:id,kind:"attachment",model:art.model,attachment:point??art.attachment,sequence:sequence??art.sequence,loop,begin:entry.begin,until:entry.until??null,skill:slot,deathOnRemove:Boolean(art.nativeSequences.death)});
 };
 if(current.shield)attach(hero.id,2,current.shield,"shield",ability(match,2).buff,null,"stand first");
 for(const entry of current.snakes){
  const proxy=ability(match,1).proxy;
  const sequence=entry.dead?"death":"stand",begin=entry.dead||entry.begin;
  result.push({kind:"unit",key:prefix+"snake:"+entry.id+":"+sequence,source:hero.id,target:0,skill:1,model:proxy.model,x:entry.x,y:entry.y,height:Math.round(proxy.defaultFlyHeightFixed/fixed),scale:Number(proxy.modelScale),sequence,loop:!entry.dead,begin,facingMilliRadians:entry.facing,vertexColor:proxy.vertexColor});
 }
 const gaze=ability(match,3);
 if(current.gaze){
  attach(hero.id,3,current.gaze,"caster",gaze.caster);
  for(const viewer of current.gaze.viewers){
   const unit=match.units.get(viewer.target);
   if(!(unit?.hp>0))continue;
   if(hasUnitAbility(match,unit,gaze.slowMarker.id))attach(viewer.target,3,viewer,"slow",gaze.slowMarker);
   if(hasUnitAbility(match,unit,gaze.slowBuff.id))attach(viewer.target,3,viewer,"aura",gaze.slowBuff);
  }
 }
 if(current.stones.length){
  const marker=gaze.stoneMarker,choices=Object.keys(marker.nativeSequences).filter(name=>name.startsWith("birth"));
  for(const entry of current.stones){
   attach(entry.target,3,entry,"stone-start",gaze.caster);
   for(const [index,point]of marker.attachments.entries())attach(entry.target,3,entry,"petrify:"+index,marker,point,choices[index%choices.length]);
  }
 }
 return result;
}

export const medusaKit={
 target(slot){return slot===1?"unit":"none";},
 canCast(match,hero,slot,target){
  if(slot===1)return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target));
  if(target)return false;
  if(slot===0)return !hero.skillState?.medusa?.morph;
  if(slot===2)return Boolean(hero.skillState?.medusa?.shield||hero.mana>0);
  return slot===3;
 },
 unitDefinition(match,hero,base){
  const active=hero.skillState?.medusa?.split;
  return active?{...base,...ability(match,0).levels[active-1].form}:base;
 },
 abilityPresentation(match,hero,slot){
  const current=hero.skillState?.medusa;
  if(slot===0||slot===2){
   const active=slot===0?current?.split:current?.shield;
   return active?{...ability(match,slot).off,active:true}:{active:false};
  }
 },
 controlOrder:shieldOrder,
 onCast(match,hero,order,rank){
  const current=state(hero);
  if(order.arg===0)current.morph={rank:current.split?0:rank.rank,at:match.frame+ticks(rank.durationMs)};
  if(order.arg===1)launchSnake(match,hero,match.units.get(order.target),rank);
  if(order.arg===3)beginGaze(match,hero);
 },
 onAttackRoll:splitAttack,
 modifyRawDamage:absorb,
 onBeforeLifeDamage:amplify,
 onUnitDeath:onDeath,
 onTick:tick,
 visuals,
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isPaused(match,hero)||isHexed(match,hero)||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor,current=hero.skillState?.medusa;
  if(!current?.shield&&hero.mana*4>hero.maxMana&&match.canCast(hero,2))return {actor,type:"cast",arg:2};
  if(target.kind==="hero"&&within(hero,target,ability(match,3).radius)&&match.canCast(hero,3))return {actor,type:"cast",arg:3};
  if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor,type:"cast",arg:1,target:target.id};
  if(!current?.split&&match.canCast(hero,0)){
   const rank=match.rank(hero,0);
   if(match.enemies(hero,rank.barrage.radius,false).some(unit=>unit.id!==target.id&&match.canAttack(hero,unit)&&match.visibleTo(hero.team,unit)))return {actor,type:"cast",arg:0};
  }
  return null;
 },
};
