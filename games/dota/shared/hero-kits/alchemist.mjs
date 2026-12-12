import {fixed}from "../navigation.mjs";
import {worldPoint,ticks}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isLocustUnit,isOrganicUnit}from "../spell-protection.mjs";

const frameUs=50000;
const now=match=>match.frame*frameUs;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.alchemist.abilities[slot]];
const ordered=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const within=(left,right,radius)=>(left.x-right.x)**2+(left.y-right.y)**2<=(fixed*radius)**2;
const owners=match=>match.players.filter(unit=>unit?.key==="alchemist");
const heroType=(match,unit)=>unit.kind==="hero"||unit.illusion||unit.isIllusion||match.blueprint(unit).unitTypes?.includes("hero");

function state(hero){
 hero.skillState??={};
 return hero.skillState.alchemist??={serial:0,pools:[],debuffs:[],brew:null,shots:[],effects:[],goldTimers:[],totalGold:0,rage:null};
}

function buff(unit,id,enabled){
 unit.skillState??={};unit.skillState.buffs=(unit.skillState.buffs??[]).filter(value=>value!==id);
 if(enabled)unit.skillState.buffs.push(id);
}

function spawn(match,owner,definition,point,abilityId,level){
 const proxy=match.spawnSummoned(owner,definition,[point.x/fixed,point.y/fixed],{ability:abilityId,controllable:false});
 proxy.idleAggro=false;proxy.pathingDisabled=true;proxy.invulnerable=true;
 proxy.skillState??={};proxy.skillState.nativeAbilityLevels={[abilityId]:level};
 return proxy;
}

function removeArmor(match,hero,unit){
 const definition=ability(match,0);
 if(!unit)return;
 unit.skillState.armorBonuses=(unit.skillState.armorBonuses??[]).filter(row=>row.ability!==definition.id||row.source!==hero.id);
 buff(unit,definition.buff.id,false);
}

function acidVictim(match,hero,target,definition){
 return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!isLocustUnit(match,target)&&!hasUnitAbility(match,target,definition.excludedMarker)&&match.blueprint(target).id!==definition.excludedType;
}

function acidAura(match,hero,current){
 const definition=ability(match,0),members=new Map(current.debuffs.map(row=>[row.target,row]));
 for(const pool of current.pools){
  const proxy=match.units.get(pool.unit),level=definition.levels[pool.rank-1];
  if(!proxy||proxy.hp<=0||pool.removed)continue;
  for(const unit of match.units.values()){
   if(!within(proxy,unit,level.armorRadius)||!acidVictim(match,hero,unit,definition))continue;
   const previous=members.get(unit.id);
   const entry={target:unit.id,rank:level.rank,begin:previous?.begin??match.frame,until:match.frame+ticks(level.lingerMs)};
   members.set(unit.id,entry);
   if(!hasUnitAbility(match,unit,definition.buff.id))buff(unit,definition.buff.id,true);
   unit.skillState??={};unit.skillState.armorBonuses??=[];
   let bonus=unit.skillState.armorBonuses.find(item=>item.source===hero.id&&item.ability===definition.id);
   if(!bonus){
    bonus={source:hero.id,ability:definition.id,stackGroup:definition.buff.id,buff:definition.buff.id,positive:false};
    unit.skillState.armorBonuses.push(bonus);
   }
   bonus.armorHundredths=level.armorHundredths;bonus.until=entry.until;
  }
 }
 current.debuffs=[];
 for(const row of members.values()){
  const unit=match.units.get(row.target);
  if(!unit||unit.hp<=0||row.until<=match.frame||!hasUnitAbility(match,unit,definition.buff.id))removeArmor(match,hero,unit);
  else current.debuffs.push(row);
 }
}

function acidSpray(match,hero,order,level){
 const current=state(hero),definition=ability(match,0),point=worldPoint(order.x,order.y);
 const proxy=spawn(match,hero,definition.proxy,point,definition.effectAbility,level.rank);
 current.pools.push({unit:proxy.id,rank:level.rank,counter:definition.initialCounter,next:match.frame+ticks(definition.periodMs)});
 acidAura(match,hero,current);
 match.emit("alchemistAcid",{source:hero.id,unit:proxy.id,skill:0,rank:level.rank,...point});
}

function acidTick(match,hero,pool){
 const definition=ability(match,0),proxy=match.units.get(pool.unit);
 if(!proxy||proxy.hp<=0||pool.counter>definition.lastCounter){
  pool.removed=true;
  if(proxy?.hp>0)match.killNoReward(hero,proxy,"acid-expiry");
  return;
 }
 const rank=hero.skills[0],rawHundredths=definition.levels[rank-1].damageHundredths,hits=[];
 for(const target of ordered(match)){
  if(!within(proxy,target,definition.damageRadius)||!acidVictim(match,hero,target,definition))continue;
  const amount=match.damage(hero,target,rawHundredths,"physical",definition.damageProfile);
  hits.push({target:target.id,amount});
 }
 match.emit("alchemistAcidDamage",{source:hero.id,unit:proxy.id,skill:0,rank,counter:pool.counter,rawHundredths,hits});
 pool.counter++;pool.next+=ticks(definition.periodMs);
}

function blastVictim(match,hero,target,definition){
 if(target.hp<=0||target.team===hero.team||target.kind==="structure"||isLocustUnit(match,target)||hasUnitAbility(match,target,ability(match,0).excludedMarker))return false;
 const row=match.blueprint(target);
 return !(target.ancient||row.unitTypes?.includes("ancient"))||definition.ancientExceptions.includes(row.id);
}

function explode(match,hero,primary,chargedMs,reason){
 const current=state(hero),definition=ability(match,1),rank=hero.skills[1],level=definition.levels[rank-1];
 const rawHundredths=Math.floor(level.damageHundredths*chargedMs/definition.maximumMs);
 const stun=definition.stun,requested=level.stunMs*chargedMs;
 const tier=stun.tiers.find(row=>requested>=row.minimumMs*definition.maximumMs)??stun.tiers.at(-1);
 const origin={x:primary.x,y:primary.y},dummy=spawn(match,hero,definition.proxy,origin,stun.ability,tier.rank);
 const victims=ordered(match).filter(unit=>within(origin,unit,definition.radius)&&blastVictim(match,hero,unit,definition));
 if(match.blueprint(primary).id!==definition.projectile.id&&!victims.includes(primary))victims.push(primary);
 const hits=[];
 for(const unit of victims){
  const amount=match.damage(hero,unit,rawHundredths,"physical",ability(match,0).damageProfile);
  const proxy=spawn(match,unit,definition.proxy,unit,stun.ability,tier.rank);
  const duration=heroType(match,unit)?tier.heroDurationMs:tier.durationMs;
  const applied=!isMagicImmune(match,unit)&&isOrganicUnit(match,unit)&&!isLocustUnit(match,unit)&&applyStun(match,unit,duration,stun.buff.id);
  hits.push({target:unit.id,amount,duration,applied,proxy:proxy.id,stunRank:tier.rank});
 }
 current.effects.push({...origin,serial:++current.serial,begin:match.frame,until:match.frame+ticks(definition.explosion.nativeSequences.death.durationMs)});
 match.emit("alchemistExplosion",{source:hero.id,skill:1,target:primary.id,proxy:dummy.id,chargedMs,rank,reason,rawHundredths,hits,...origin});
}

function detonate(match,hero,reason){
 const current=state(hero);
 if(!current.brew)return;
 current.brew=null;
 explode(match,hero,hero,ability(match,1).maximumMs,reason);
}

function countdown(match,hero,brew){
 const definition=ability(match,1),age=(match.frame-brew.begin)*50,remaining=definition.maximumMs-age;
 brew.evaluation++;brew.next+=ticks(definition.periodMs);
 if(remaining>=0){
  const label=definition.labels.find(row=>remaining>row.greaterThanMs)?.value??"0.0";
  match.emit("alchemistCountdown",{source:hero.id,target:hero.id,textTarget:hero.id,skill:1,text:label,floatingText:definition.text,audienceTeams:[hero.team],observers:true});
  brew.color=brew.evaluation%2;
 }else brew.color=2;
 if(age>definition.maximumMs+definition.graceMs)detonate(match,hero,"timeout");
}

function startBrew(match,hero){
 const current=state(hero);
 current.brew={serial:++current.serial,begin:match.frame,evaluation:0,next:match.frame,color:1};
 countdown(match,hero,current.brew);
}

function throwConcoction(match,hero,target){
 const current=state(hero),definition=ability(match,1),brew=current.brew;
 if(!brew||!target)return;
 current.brew=null;
 if(captureSpellBlock(match,hero,target,5))return;
 const chargedMs=Math.min(definition.maximumMs,(match.frame-brew.begin)*50);
 const projectile=spawn(match,hero,definition.projectile,hero,definition.throw,1);
 projectile.facing=hero.facing;
 const token="alchemist:shot:"+hero.id+":"+brew.serial;
 match.retainScriptUnit(target.id,token);
 current.shots.push({unit:projectile.id,token,target:target.id,chargedMs,nextUs:now(match)+definition.motionUs});
 current.effects.push({target:hero.id,serial:++current.serial,begin:match.frame,until:match.frame+ticks(match.data.abilities[definition.throw].effect.modelDurationMs)});
 match.emit("alchemistThrow",{source:hero.id,skill:1,unit:projectile.id,target:target.id,chargedMs});
}

function moveShot(match,hero,shot){
 const definition=ability(match,1),unit=match.units.get(shot.unit),target=match.units.get(shot.target);
 shot.nextUs+=definition.motionUs;
 if(unit?.hp>0&&target){
  const angle=Math.atan2(target.y-unit.y,target.x-unit.x);
  unit.facing=Math.round(angle*1000);
  unit.x+=Math.round(definition.step*fixed*Math.cos(angle));
  unit.y+=Math.round(definition.step*fixed*Math.sin(angle));
  if(!within(unit,target,definition.arrival))return;
 }
 shot.removed=true;
 if(unit?.hp>0)match.killNoReward(hero,unit,"concoction-impact");
 if(target)explode(match,hero,target,shot.chargedMs,"impact");
 match.releaseScriptUnit(shot.target,shot.token);
}

function goldCount(hero,key,value){
 hero.skillState.nativeIntegers??={};
 hero.skillState.nativeIntegers[key]=value;
}

function greed(match,hero,target){
 if(!hero.skills[2]||target.team===hero.team||target.kind==="structure"||target.illusion||target.isIllusion)return;
 const definition=ability(match,2),level=definition.levels[hero.skills[2]-1],current=state(hero);
 const amount=Math.min(level.maximumGold,level.baseGold+definition.extraGold*current.goldTimers.length);
 current.goldTimers.push(match.frame+ticks(definition.durationMs));
 goldCount(hero,definition.key,current.goldTimers.length);
 hero.gold+=amount;current.totalGold+=amount;
 match.emit("alchemistGold",{source:hero.id,skill:2,target:target.id,textTarget:target.id,amount,total:current.totalGold,text:"+"+amount,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed),floatingText:definition.text,audienceActor:hero.actor,observers:false});
}

function rage(match,hero,level){
 const current=state(hero),definition=ability(match,3);
 const morph=ticks(level.morphMs),activeAt=match.frame+morph,revertAt=activeAt+ticks(level.durationMs);
 current.rage={rank:level.rank,activeAt,revertAt,endAt:revertAt+morph};
 hero.animationOverride={alchemist:true,sequence:"morph",begin:match.frame,until:activeAt};
 buff(hero,definition.buff.id,true);
 match.emit("alchemistMorph",{source:hero.id,skill:3,rank:level.rank,activeAt,revertAt});
}

function endRage(match,hero,current){
 if(!current.rage)return;
 current.rage=null;
 if(hero.animationOverride?.alchemist)delete hero.animationOverride;
 buff(hero,ability(match,3).buff.id,false);
}

function tick(match,hero,current){
 for(const pool of current.pools)if(pool.next<=match.frame)acidTick(match,hero,pool);
 if(current.pools.length||current.debuffs.length)acidAura(match,hero,current);
 current.pools=current.pools.filter(row=>!row.removed);
 if(current.brew?.next<=match.frame)countdown(match,hero,current.brew);
 for(const shot of current.shots)while(!shot.removed&&shot.nextUs<=now(match))moveShot(match,hero,shot);
 current.shots=current.shots.filter(entry=>!entry.removed);
 current.effects=current.effects.filter(row=>row.until>match.frame);
 if(current.goldTimers[0]<=match.frame){
  current.goldTimers=current.goldTimers.filter(until=>until>match.frame);
  goldCount(hero,ability(match,2).key,current.goldTimers.length);
 }
 const rage=current.rage;
 if(!rage)return;
 if(rage.endAt<=match.frame||hero.hp<=0)endRage(match,hero,current);
 else if(rage.revertAt===match.frame)hero.animationOverride={alchemist:true,sequence:"morph",begin:match.frame,until:rage.endAt};
 else if(rage.activeAt===match.frame&&hero.animationOverride?.alchemist)delete hero.animationOverride;
}

function visuals(match,hero){
 const current=hero.skillState?.alchemist,rows=[];
 if(!current)return rows;
 const definition=ability(match,1),key="alchemist:"+hero.id+":";
 if(current.brew){
  const art=definition.marker,brew=current.brew;
  rows.push({kind:"attachment",key:key+"range:"+brew.serial,source:hero.id,target:hero.id,skill:1,model:art.model,attachment:art.attachment,sequence:"stand",loop:true,begin:brew.begin,until:brew.begin+ticks(definition.maximumMs+definition.graceMs+definition.periodMs),audienceActor:hero.actor,audienceTeams:[hero.team],observers:false});
 }
 for(const row of current.debuffs){
  const art=ability(match,0).buff;
  rows.push({kind:"attachment",key:key+"acid:"+row.target,source:hero.id,target:row.target,skill:0,model:art.model,attachment:art.attachment,sequence:"stand",loop:true,begin:row.begin,until:row.until,deathOnRemove:true});
 }
 for(const row of current.effects){
  const art=row.target?match.data.abilities[definition.throw].effect:definition.explosion;
  rows.push({kind:row.target?"attachment":"ground",key:key+"effect:"+row.serial,source:hero.id,target:row.target??0,skill:1,model:art.model,attachment:art.attachment,sequence:row.target?art.sequence:"death",loop:false,begin:row.begin,until:row.until,x:row.x??hero.x,y:row.y??hero.y,height:0});
 }
 return rows;
}

export const alchemistKit={
 target(slot){return ["point","none","passive","none",null,"unit"][slot];},
 abilityAvailable(match,hero,slot){
  const charging=Boolean(hero.skillState?.alchemist?.brew);
  return slot===1?!charging:slot===5?charging:true;
 },
 canCast(match,hero,slot,target){
  if(slot===5)return Boolean(target&&target.hp>0&&target.team!==hero.team&&heroType(match,target)&&isOrganicUnit(match,target)&&!isMagicImmune(match,target)&&!target.invulnerable&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target));
  return slot===0||slot===1||slot===3;
 },
 onCast(match,hero,order,level){
  if(order.arg===0)acidSpray(match,hero,order,level);
  if(order.arg===1)startBrew(match,hero);
  if(order.arg===3)rage(match,hero,level);
  if(order.arg===5)throwConcoction(match,hero,match.units.get(order.target));
 },
 unitDefinition(match,hero,base){
  const current=hero.skillState?.alchemist;
  if(!current)return base;
  const vertexColor=current.brew?ability(match,1).colors[current.brew.color]:base.vertexColor;
  if(!current.rage||current.rage.activeAt>match.frame)return current.brew?{...base,vertexColor}:base;
  const form=ability(match,3).forms[current.rage.rank-1];
  return {...base,...form,vertexColor,baseAttackTimeMs:form.attackTimeMs,baseAttackPointMs:form.attackPointMs,animationProperties:["alternate"]};
 },
 onUnitDeath(match,killer,target,context){
  if(killer?.key==="alchemist"&&!context?.noRewards)greed(match,killer,target);
  for(const hero of owners(match)){
   const current=hero.skillState?.alchemist;
   if(!current)continue;
   if(hero===target){detonate(match,hero,"death");endRage(match,hero,current);}
   const index=current.debuffs.findIndex(row=>row.target===target.id);
   if(index>=0){removeArmor(match,hero,target);current.debuffs.splice(index,1);}
  }
 },
 onTick(match,hero){if(hero.skillState?.alchemist)tick(match,hero,hero.skillState.alchemist);},
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||target.kind==="structure"||!match.visibleTo(hero.team,target))return null;
  const brew=hero.skillState?.alchemist?.brew;
  if(brew){
   if((match.frame-brew.begin)*50>=4500&&match.canCast(hero,5,target))return {type:"cast",actor:hero.actor,arg:5,target:target.id};
   return null;
  }
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {type:"groundCast",actor:hero.actor,arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,1)&&heroType(match,target)&&within(hero,target,match.data.abilities[ability(match,1).throw].levels[0].castRange))return {type:"cast",actor:hero.actor,arg:1};
  if(match.canCast(hero,3)&&within(hero,target,600))return {type:"cast",actor:hero.actor,arg:3};
  return null;
 },
 visuals,
};
