import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";
import {applyPause,removePause}from "../status.mjs";
import {reveal}from "../unit-position.mjs";
import {setAbilityCooldown,clearAbilityCooldown}from "../cooldowns.mjs";
import {heroIllusionDefinition,heroIllusionDamage}from "../hero-illusions.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.shadowDemon??={serial:0,disruptions:[],curses:[],shots:[],poisons:[],purges:[],images:[],flashes:[],charges:null};
}

function ability(match,slot){
 const hero=match.data.heroes.shadowDemon;
 return match.data.abilities[slot===5?hero.auxiliaryAbilities[0].abilityId:hero.abilities[slot]];
}

function squared(a,b){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy;
}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function heroUnit(match,target){return target.kind==="hero"||match.blueprint(target).unitTypes?.includes("hero");}
function actor(unit){return unit.ownerActor??unit.actor;}

function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function remove(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(entry=>entry!==id);
}
function integer(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;
}

function disableHelp(match,hero,target){
 const key=ability(match,0).disableHelpKey;
 return target!==hero&&target.team===hero.team&&Boolean(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[key]||match.playerNativeBooleans?.[actor(target)]?.[key]);
}

function candidate(match,hero,target){
 if(target.team===hero.team||target.hidden||target.hp<=0||target.kind==="structure"||isLocustUnit(match,target)||isMagicImmune(match,target))return false;
 const native=match.blueprint(target),definition=ability(match,2);
 if(native.targetTypes?.includes("structure")||native.unitTypes?.includes("structure")||hasUnitAbility(match,target,definition.excludedAbility))return false;
 return !target.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id);
}

function flash(match,hero,slot,part,point){
 const current=state(hero),art=ability(match,slot)[part];
 current.flashes.push({serial:++current.serial,slot,part,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function hiddenDamage(match,source,target,amount,profile){
 const key=ability(match,0).hiddenKey,hidden=target.skillState?.nativeIntegers?.[key]===1;
 if(hidden)target.invulnerable=false;
 try{return match.damage(source,target,amount,"magic",profile);}
 finally{if(hidden&&target.skillState?.nativeIntegers?.[key]===1)target.invulnerable=true;}
}

function disrupt(match,hero,target){
 if(captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),definition=ability(match,0),viewer=definition.viewer;
 const serial=++current.serial,token="shadowDemon:"+hero.id+":"+serial;
 const radius=viewer.sight[match.isNight()?"night":"day"];
 reveal(match,target,target,radius,viewer.durationMs,{fly:viewer.fly,ability:definition.id});
 if(hero.team!==target.team)reveal(match,hero,target,radius,viewer.durationMs,{fly:viewer.fly,ability:definition.id});
 applyPause(match,target,{token,source:hero.id,ability:definition.id});
 target.hidden=true;target.invulnerable=true;
 integer(target,definition.hiddenKey,1);
 hero.skillState.nativeHandles??={};hero.skillState.nativeHandles[definition.targetKey]=target.id;
 current.disruptions.push({target:target.id,serial,token,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(definition.durationMs)});
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function imagePoint(match,target,index){
 const start=target.facing/1000+(index%2===0?1:-1)*Math.PI/2;
 const guest={...target,id:match.nextId,hp:1};
 for(let radius=target.radius*2+8;radius<=168;radius+=24){
  for(let turn=0;turn<8;turn++){
   const angle=start+turn*Math.PI/4;
   const x=target.x+Math.round(radius*fixed*Math.cos(angle)),y=target.y+Math.round(radius*fixed*Math.sin(angle));
   if(match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
  }
 }
 return [target.x/fixed,target.y/fixed];
}

function releaseDisruption(match,hero,entry,death){
 if(entry.done)return;
 entry.done=true;
 const current=state(hero),target=match.units.get(entry.target),definition=ability(match,0);
 if(!target)return;
 integer(target,definition.hiddenKey,2);
 target.hidden=false;target.invulnerable=false;
 removePause(match,target,entry.token);
 if(target.skillState?.nativeHandles)delete target.skillState.nativeHandles[definition.targetKey];
 match.unitBodies.invalidate();match.vision.updated=-1;
 if(death||target.hp<=0)return;
 match.emit("selectUnit",{source:hero.id,target:target.id,audienceActor:actor(target),additive:false});
 match.emit("skillSound",{source:hero.id,target:target.id,skill:0,key:definition.soundKey,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 const images=definition.images,profile=images.levels[hero.skills[0]-1],blueprint=heroIllusionDefinition(match,target,profile);
 for(let i=0;i<images.count;i++){
  const image=match.spawnSummoned(hero,blueprint,imagePoint(match,target,i),{ability:images.id,durationMs:profile.durationMs,timedLifeBuff:images.buff,controllable:true});
  Object.assign(image,{illusion:true,level:target.level,properName:target.properName,facing:target.facing,hp:target.hp,maxHp:target.maxHp,mana:target.mana,maxMana:target.maxMana});
  image.skillState.shadowDemonImage={source:hero.id,target:target.id,incomingBasisPoints:profile.incomingBasisPoints};
  current.images.push(image.id);
  if(target.team===hero.team)match.emit("selectUnit",{source:hero.id,target:image.id,audienceActor:actor(hero),additive:true});
  else image.order={type:"attack",target:target.id};
 }
}

function soulCatcher(match,hero,order){
 const current=state(hero),definition=ability(match,1),point=worldPoint(order.x,order.y);
 const pool=[...match.units.values()].filter(unit=>within(unit,point,definition.radius)&&candidate(match,hero,unit));
 const special=match.units.get(hero.skillState.nativeHandles?.[ability(match,0).targetKey]);
 if(special&&special.hp>0&&special.team!==hero.team&&squared(special,point)<(definition.radius*fixed)**2&&!pool.includes(special))pool.push(special);
 flash(match,hero,1,"effect",point);
 if(!pool.length)return;
 const target=pool[match.random(0,pool.length-1)];
 current.curses.push({serial:++current.serial,target:target.id,begin:match.frame,until:match.frame+ticks(definition.durationMs),busy:false});
}

function amplify(match,source,target,amount){
 const definition=ability(match,1);
 if(amount<=definition.minimumHundredths)return;
 for(const hero of match.players){
  if(hero?.key!=="shadowDemon")continue;
  for(const entry of hero.skillState?.shadowDemon?.curses??[]){
   if(entry.target!==target.id||entry.busy||entry.until<=match.frame)continue;
   const rank=definition.levels[hero.skills[1]-1],raw=Math.floor(amount*rank.bonusBasisPoints/10000);
   entry.busy=true;
   try{
    const extra=match.damage(source,target,raw,"pure",definition.damageProfile);
    match.emit("shadowDemonAmplify",{source:source.id,target:target.id,owner:hero.id,skill:1,raw,amount:extra});
   }finally{entry.busy=false;}
  }
 }
}

function launch(match,hero,order){
 const current=state(hero),definition=ability(match,2),angle=Math.atan2(order.y*fixed-hero.y,order.x*fixed-hero.x);
 current.shots.push({serial:++current.serial,x:hero.x,y:hero.y,dx:Math.round(definition.step*fixed*Math.cos(angle)),dy:Math.round(definition.step*fixed*Math.sin(angle)),
  facing:Math.round(angle*1000),begin:match.frame,nextMs:match.frame*50+definition.periodMs,evaluations:0,members:[]});
 add(hero,definition.release);
}

function poisonHit(match,hero,unit){
 const current=state(hero),definition=ability(match,2);
 let entry=current.poisons.find(item=>item.target===unit.id&&!item.done);
 if(!entry){
  entry={serial:++current.serial,target:unit.id,begin:match.frame,count:0};
  current.poisons.push(entry);
 }
 entry.count++;entry.until=match.frame+ticks(definition.durationMs);
 integer(unit,definition.stackKey,entry.count);
 unit.skillState.nativeRealMs??={};unit.skillState.nativeRealMs[definition.expiresKey]=entry.until*50;
 match.emit("shadowDemonPoisonStack",{source:hero.id,target:unit.id,skill:2,text:"+"+entry.count,floatingText:definition.stackText});
 match.damage(hero,unit,definition.impactHundredths,"magic",definition.damageProfile);
}

function advanceShots(match,hero,current){
 const definition=ability(match,2),native=match.data.summonedUnits[definition.missile];
 const [left,bottom,right,top]=definition.boundsFixed;
 for(const shot of current.shots){
  while(!shot.done&&shot.nextMs<=match.frame*50){
   shot.nextMs+=definition.periodMs;
   if(++shot.evaluations===definition.endEvaluation){shot.done=true;break;}
   shot.x=Math.max(left,Math.min(right,shot.x+shot.dx));shot.y=Math.max(bottom,Math.min(top,shot.y+shot.dy));
   for(const target of [...match.units.values()]){
    if(shot.members.includes(target.id)||!within(shot,target,definition.radius)||!candidate(match,hero,target))continue;
    shot.members.push(target.id);poisonHit(match,hero,target);
   }
  }
  if(!shot.done)reveal(match,hero,shot,native.sight[match.isNight()?"night":"day"],50,{ability:definition.id,fly:native.movementType==="fly"});
 }
 current.shots=current.shots.filter(shot=>!shot.done);
}

function releasePoison(match,hero,entry,reason){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),definition=ability(match,2);
 if(!target)return;
 integer(target,definition.stackKey,0);
 target.skillState.nativeRealMs[definition.expiresKey]=0;
 if(reason==="death"||target.hp<=0)return;
 const rank=definition.levels[hero.skills[2]-1],count=entry.count;
 const raw=rank.stackHundredths*2**(Math.min(count,definition.stackLimit)-1)+Math.max(0,count-definition.stackLimit)*definition.excessHundredths;
 const amount=hiddenDamage(match,hero,target,raw,definition.damageProfile);
 match.emit("shadowDemonPoisonRelease",{source:hero.id,target:target.id,skill:2,text:Math.trunc(raw/100)+"!",floatingText:definition.releaseText,reason,count,rank:rank.rank,raw,amount});
}

function syncScepter(match,hero){
 if(!hero.skills?.[3])return;
 const current=state(hero),definition=ability(match,3),scepter=definition.scepter;
 const upgraded=hero.inventory?.some(item=>item&&scepter.itemIds.includes(item.id));
 if(upgraded&&!current.charges){
  remove(hero,definition.normalAbility);
  add(hero,scepter.ability);add(hero,scepter.chargeIds[scepter.maximum]);
  current.charges={count:scepter.maximum,next:match.frame+ticks(scepter.periodMs),remaining:scepter.rechargeSteps};
  integer(hero,scepter.nativeKey,scepter.maximum);
  clearAbilityCooldown(hero,3,match.frame);
 }else if(!upgraded){
  if(current.charges){
   remove(hero,scepter.chargeIds[current.charges.count]);remove(hero,scepter.ability);
   current.charges=null;integer(hero,scepter.nativeKey,0);clearAbilityCooldown(hero,3,match.frame);
  }
  add(hero,definition.normalAbility);
 }
}

function setCharges(match,hero,entry,count){
 const scepter=ability(match,3).scepter;
 remove(hero,scepter.chargeIds[entry.count]);entry.count=count;
 add(hero,scepter.chargeIds[count]);integer(hero,scepter.nativeKey,count);
 if(!count)setAbilityCooldown(hero,3,match.frame,entry.next+(entry.remaining-1)*ticks(scepter.periodMs));
 if(count===1&&hero.cooldowns[3]<=match.frame)clearAbilityCooldown(hero,3,match.frame);
}

function advanceCharges(match,hero,entry){
 const scepter=ability(match,3).scepter;
 while(entry.next<=match.frame){
  entry.next+=ticks(scepter.periodMs);
  if(entry.count>=scepter.maximum)continue;
  if(--entry.remaining>0)continue;
  entry.remaining=scepter.rechargeSteps;
  setCharges(match,hero,entry,entry.count+1);
 }
}

function purgeRank(match,hero,rank){
 if(!rank.rank)return rank;
 const definition=ability(match,3),charges=hero.skillState?.shadowDemon?.charges;
 const id=charges?definition.scepter.chargeIds[charges.count]:definition.normalAbility;
 const nativeRank=charges?1:rank.rank;
 return {...match.data.abilities[id].levels[nativeRank-1],nativeAbility:id,nativeRank,rank:rank.rank};
}

function removePositive(unit){
 for(const field of ["speedBonuses","attackBonuses","armorBonuses","attackPercentBonuses","slows","spellDamageModifiers"]){
  const values=unit.skillState?.[field];if(!values)continue;
  unit.skillState[field]=values.filter(entry=>{
   if(!entry.buff||entry.dispellable===false||entry.positive===false)return true;
   const positive=entry.positive===true||field==="speedBonuses"&&(entry.moveBasisPoints>0||entry.attackBasisPoints>0)||field==="attackBonuses"&&entry.damageHundredths>0||field==="armorBonuses"&&entry.armorHundredths>0||field==="attackPercentBonuses"&&entry.damageBasisPoints>0;
   if(!positive)return true;
   remove(unit,entry.buff);return false;
  });
 }
 if(unit.warcryUntil)unit.warcryUntil=0;
 if(unit.itemRegeneration)delete unit.itemRegeneration;
}

function purgeSlow(match,target,entry,rank){
 const slow=target.skillState?.slows?.find(value=>value.token===entry.token);
 if(!slow)return;
 const elapsed=match.frame-entry.begin,duration=entry.until-entry.begin;
 const current=steps=>Math.floor(10000*(steps-Math.floor(elapsed*steps/duration))/steps);
 slow.moveBasisPoints=current(rank.movementSteps);slow.attackBasisPoints=current(rank.attackSteps);
}

function purge(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,3))return;
 const current=state(hero),definition=ability(match,3),native=match.data.abilities[definition.normalAbility].levels[rank.rank-1];
 let proxyId=0;
 if(current.charges){
  if(!current.charges.count)return;
  proxyId=match.nextId++;
  setCharges(match,hero,current.charges,current.charges.count-1);
 }
 removePositive(target);
 const serial=++current.serial,token="shadowDemon:"+hero.id+":purge:"+serial;
 const pauseMs=heroUnit(match,target)?native.heroPauseMs:native.unitPauseMs;
 const entry={serial,token,target:target.id,rank:rank.rank,proxyId,begin:match.frame,until:match.frame+ticks(native.durationMs),pauseUntil:match.frame+ticks(pauseMs),x:target.x,y:target.y};
 current.purges.push(entry);
 if(pauseMs)applyPause(match,target,{token,ability:definition.normalAbility,source:hero.id});
 add(target,definition.buff.id);target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,token,ability:definition.normalAbility,stackGroup:definition.buff.id,buff:definition.buff.id,until:entry.until});
 purgeSlow(match,target,entry,native);
}

function advancePurges(match,hero,current){
 const definition=ability(match,3),normal=match.data.abilities[definition.normalAbility];
 for(const entry of current.purges){
  const target=match.units.get(entry.target);
  if(!target){entry.done=true;continue;}
  if(entry.pauseUntil<=match.frame)removePause(match,target,entry.token);
  if(entry.until>match.frame){
   if(target.hp>0)purgeSlow(match,target,entry,normal.levels[entry.rank-1]);
   continue;
  }
  entry.done=true;
  target.skillState.slows=target.skillState.slows?.filter(slot=>slot.token!==entry.token)??[];
  if(!current.purges.some(other=>!other.done&&other.target===entry.target))remove(target,definition.buff.id);
  const rank=entry.proxyId?entry.rank:hero.skills[3],raw=normal.levels[rank-1].damageHundredths;
  const native=match.data.summonedUnits[definition.proxy];
  const source=entry.proxyId?{id:entry.proxyId,kind:"proxy",key:native.id,definition:native,ownerActor:actor(hero),ownerHeroId:hero.id,team:hero.team,x:entry.x,y:entry.y,hp:native.hp*100,maxHp:native.hp*100,skillState:{}}:hero;
  const amount=hiddenDamage(match,source,target,raw,definition.damageProfile);
  match.emit("shadowDemonPurgeHit",{source:source.id,owner:hero.id,target:target.id,skill:3,rank,raw,amount});
 }
 current.purges=current.purges.filter(entry=>!entry.done);
}

function death(match,hero,unit){
 const current=hero.skillState?.shadowDemon;
 if(!current)return;
 for(const entry of current.disruptions)if(entry.target===unit.id)releaseDisruption(match,hero,entry,true);
 for(const entry of current.poisons)if(entry.target===unit.id)releasePoison(match,hero,entry,"death");
 for(const entry of current.purges)if(entry.target===unit.id)removePause(match,unit,entry.token);
 if(current.images.includes(unit.id)){
  flash(match,hero,0,"imageDeath",unit);
  current.images=current.images.filter(id=>id!==unit.id);
 }
}

function visuals(match,hero){
 const current=hero.skillState?.shadowDemon,result=[];
 if(!current)return result;
 const prefix="shadowDemon:"+hero.id+":";
 function model(entry,slot,art,kind,target,loop){
  result.push({key:prefix+entry.serial,kind,source:hero.id,target:target?.id??0,skill:slot,x:target?.x??entry.x,y:target?.y??entry.y,
   begin:entry.begin,until:entry.until,model:art.model,attachment:art.attachment,sequence:art.sequence,loop,deathOnRemove:loop&&Boolean(art.nativeSequences?.death)});
 }
 for(const entry of current.flashes)model(entry,entry.slot,ability(match,entry.slot)[entry.part],"ground",null,false);
 for(const entry of current.disruptions)if(!entry.done)model(entry,0,ability(match,0).effect,"ground",null,true);
 for(const entry of current.curses){
  const unit=match.units.get(entry.target);
  if(unit?.hp>0)model(entry,1,ability(match,1).curse,"attachment",unit,true);
 }
 for(const shot of current.shots){
  const spell=ability(match,2),native=match.data.summonedUnits[spell.missile];
  result.push({kind:"projectile",key:prefix+shot.serial,source:hero.id,target:0,skill:2,x:shot.x,y:shot.y,model:native.model,scale:Number(native.modelScale),height:native.defaultFlyHeight,
   begin:shot.begin,until:shot.begin+ticks(spell.periodMs*spell.endEvaluation),sequence:"birth",facingMilliRadians:shot.facing,loop:true,deathOnRemove:true});
 }
 for(const entry of current.poisons){
  const unit=match.units.get(entry.target),poison=ability(match,2);
  if(unit?.hp>0&&!entry.done)model(entry,2,heroUnit(match,unit)?poison.heroMark:poison.unitMark,"attachment",unit,true);
 }
 for(const entry of current.purges){
  const unit=match.units.get(entry.target);
  if(unit?.hp>0)model(entry,3,ability(match,3).buff,"attachment",unit,true);
 }
 return result;
}

export const shadowDemonKit={
 target(slot){return ["unit","point","point","unit","passive","none"][slot];},
 abilityAvailable(match,hero,slot){return slot!==5||hasUnitAbility(match,hero,ability(match,2).release);},
 abilityPresentation(match,hero,slot){
  const charges=hero.skillState?.shadowDemon?.charges;
  if(slot!==3||!charges)return;
  const active=match.data.abilities[ability(match,3).scepter.chargeIds[charges.count]];
  return {icon:active.icon,name:active.name,description:active.description};
 },
 canCast(match,hero,slot,target){
  if(slot===1||slot===2||slot===5)return !target;
  if(!target||target.hp<=0||target.hidden||!match.visibleTo(hero.team,target)||isLocustUnit(match,target))return false;
  if(slot===0)return heroUnit(match,target)&&!target.invulnerable&&!disableHelp(match,hero,target)&&(target.team===hero.team||!isMagicImmune(match,target));
  return slot===3&&target.team!==hero.team&&target.kind!=="structure"&&hero.skillState?.shadowDemon?.charges?.count!==0;
 },
 modifyRank(match,hero,slot,rank){return slot===3?purgeRank(match,hero,rank):rank;},
 modifySummonDamage(match,hero,source,target,amount,type){
  const image=target.skillState?.shadowDemonImage;
  return image?heroIllusionDamage(amount,type,image.incomingBasisPoints):amount;
 },
 onLearn(match,hero,slot){if(slot===3&&!hero.illusion)syncScepter(match,hero);},
 onInventorySync(match,hero){if(hero.key==="shadowDemon")syncScepter(match,hero);},
 onCast(match,hero,order,rank){
  if(order.arg===0)disrupt(match,hero,match.units.get(order.target));
  if(order.arg===1)soulCatcher(match,hero,order);
  if(order.arg===2)launch(match,hero,order);
  if(order.arg===3)purge(match,hero,match.units.get(order.target),rank);
  if(order.arg===5){
   const current=state(hero);
   for(const entry of current.poisons)releasePoison(match,hero,entry,"manual");
   current.poisons=current.poisons.filter(entry=>!entry.done);
  }
 },
 onBeforeLifeDamage:amplify,
 onUnitDeath(match,killer,unit){for(const hero of match.players)if(hero?.key==="shadowDemon")death(match,hero,unit);},
 onTick(match,hero){
  const current=hero.skillState?.shadowDemon;
  if(!current)return;
  if(current.charges)advanceCharges(match,hero,current.charges);
  if(current.disruptions.length){
   for(const entry of current.disruptions)if(entry.until<=match.frame)releaseDisruption(match,hero,entry,false);
   current.disruptions=current.disruptions.filter(entry=>!entry.done);
  }
  if(current.curses.length)current.curses=current.curses.filter(entry=>entry.until>match.frame);
  if(current.shots.length)advanceShots(match,hero,current);
  if(current.poisons.length){
   for(const entry of current.poisons)if(match.frame>entry.until)releasePoison(match,hero,entry,"timer");
   current.poisons=current.poisons.filter(entry=>!entry.done);
  }
  if(current.purges.length)advancePurges(match,hero,current);
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||!match.visibleTo(hero.team,target)||hero.skillState?.channel)return null;
  const actorId=actor(hero),poisons=hero.skillState?.shadowDemon?.poisons;
  if(poisons?.some(entry=>entry.target===target.id&&entry.count>=5)&&match.canCast(hero,5))return {actor:actorId,type:"cast",arg:5,target:0};
  for(const slot of [1,2,3,0]){
   if(!hero.skills[slot]||!within(hero,target,match.rank(hero,slot).castRange))continue;
   if(slot===1||slot===2){
    if(match.canCast(hero,slot))return {actor:actorId,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   }else if(match.canCast(hero,slot,target))return {actor:actorId,type:"cast",arg:slot,target:target.id};
  }
  return null;
 },
 visuals,
};
