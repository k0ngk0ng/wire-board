import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {transport}from "../unit-position.mjs";
import {applyRoot}from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";

function ability(match,slot){
 const hero=match.data.heroes.pitLord;
 return match.data.abilities[slot===5?hero.auxiliaryAbilities[0].abilityId:hero.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.pitLord??={serial:0,storms:[],burns:[],pits:[],roots:[],aura:null,rift:null,followers:[],flashes:[],gates:[]};
}

function squared(a,b){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy;
}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}

function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function setInteger(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function spatialSound(match,hero,point,slot,key,token){
 match.emit("skillSound",{source:hero.id,skill:slot,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),global:false,key,token,loop:Boolean(token)});
}

function position(point,distance,angle){
 return {x:point.x+Math.round(distance*fixed*Math.cos(angle)),y:point.y+Math.round(distance*fixed*Math.sin(angle))};
}

function structure(match,unit){
 return unit.kind==="structure"||match.blueprint(unit).targetTypes?.includes("structure");
}

function groupMember(match,unit){
 if(!unit||unit.hp<=0||structure(match,unit)||isLocustUnit(match,unit))return false;
 const definition=ability(match,1),native=match.blueprint(unit);
 if(hasUnitAbility(match,unit,definition.excludedAbility))return false;
 return !unit.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id);
}

function proxy(match,hero,storm){
 const definition=match.data.summonedUnits[ability(match,0).proxy];
 return {id:storm.id,kind:"proxy",key:definition.id,definition,x:storm.x,y:storm.y,ownerActor:hero.actor,ownerHeroId:hero.id,team:hero.team,hp:definition.hp*100,maxHp:definition.hp*100,skillState:{}};
}

function firestorm(match,hero,order,rank){
 const current=state(hero),fire=ability(match,0),serial=++current.serial;
 const storm={serial,id:match.nextId++,token:"pitLord:"+hero.id+":storm:"+serial,...worldPoint(order.x,order.y),rank:rank.rank,next:match.frame+ticks(rank.periodMs),wave:0};
 current.storms.push(storm);
 spatialSound(match,hero,storm,0,fire.loopKey,storm.token);
}

function fireVictim(match,hero,target){
 return target.hp>0&&hero.team!==target.team&&!target.invulnerable&&!structure(match,target)&&!isLocustUnit(match,target)&&!isMagicImmune(match,target)&&isOrganicUnit(match,target);
}

function fireWave(match,hero,storm){
 const fire=ability(match,0),rank=fire.levels[storm.rank-1],current=state(hero),caster=proxy(match,hero,storm);
 const targets=[...match.units.values()].filter(unit=>within(storm,unit,rank.radius)&&fireVictim(match,hero,unit));
 const raw=targets.length*rank.waveHundredths>rank.capHundredths?Math.floor(rank.capHundredths/targets.length):rank.waveHundredths;
 storm.wave++;
 for(const target of targets){
  const amount=match.damage(caster,target,raw,"magic");
  match.emit("pitLordWaveHit",{source:hero.id,target:target.id,proxy:storm.id,skill:0,rank:storm.rank,raw,amount,wave:storm.wave});
  if(target.hp<=0)continue;
  const prior=current.burns.find(entry=>entry.target===target.id&&!entry.done);
  const burn=prior??{serial:++current.serial,target:target.id,begin:match.frame,next:match.frame+ticks(rank.periodMs)};
  Object.assign(burn,{id:storm.id,x:storm.x,y:storm.y,rank:storm.rank,until:match.frame+ticks(rank.burnMs)});
  if(!prior)current.burns.push(burn);
  add(target,fire.burn.id);
 }
 for(let i=0;i<rank.shards;i++){
  const angle=2*Math.PI*(i-1)/(rank.shards-1)+storm.wave*0.5;
  const point=position(storm,i===0?0:rank.radius*2/3,angle);
  flash(match,hero,0,"effect",point);
 }
 spatialSound(match,hero,storm,0,fire.soundKey);
}

function advanceFire(match,hero,current){
 const fire=ability(match,0);
 for(const burn of current.burns){
  const target=match.units.get(burn.target);
  if(!target||!fireVictim(match,hero,target)||!hasUnitAbility(match,target,fire.burn.id)){burn.done=true;continue;}
  if(match.frame>=burn.next){
   const rank=fire.levels[burn.rank-1],raw=rank.burnHundredths;
   burn.next+=ticks(rank.periodMs);
   const amount=match.damage(proxy(match,hero,burn),target,raw,"magic");
   match.emit("pitLordBurn",{source:hero.id,target:target.id,skill:0,raw,amount,rank:burn.rank});
  }
 }
 for(const storm of current.storms){
  if(match.frame<storm.next)continue;
  const rank=fire.levels[storm.rank-1];
  fireWave(match,hero,storm);
  if(storm.wave===rank.waves){
   match.emit("skillSoundStop",{source:hero.id,skill:0,key:fire.loopKey,token:storm.token});
   storm.done=true;
  }
  storm.next+=ticks(rank.periodMs);
 }
 current.storms=current.storms.filter(storm=>!storm.done);
 current.burns=current.burns.filter(burn=>{
  if(!burn.done&&burn.until>match.frame)return true;
  if(!current.burns.some(other=>other!==burn&&other.target===burn.target&&!other.done&&other.until>match.frame))remove(match.units.get(burn.target),fire.burn.id);
  return false;
 });
}

function pit(match,hero,order){
 const current=state(hero),definition=ability(match,1),point=worldPoint(order.x,order.y);
 const interval=ticks(definition.periodMs);
 current.pits.push({serial:++current.serial,...point,begin:match.frame,next:match.frame+interval,until:match.frame+definition.checks*interval,members:[]});
 spatialSound(match,hero,point,1,definition.soundKey);
}

function ensnare(match,hero,unit,entry){
 const definition=ability(match,1),rank=definition.levels[hero.skills[1]-1];
 const flying=match.blueprint(unit).movementType==="fly",art=definition.roots[flying?0:1];
 const duration=unit.kind==="hero"?rank.rootMs:rank.unitRootMs,owner=unit.ownerActor??unit.actor??unit.team;
 entry.members.push(unit.id);
 if(applyRoot(match,unit,duration,art.id,{source:unit.id,ability:definition.rootAbility,disableAttack:false})){
  const current=state(hero);
  current.roots=current.roots.filter(root=>root.target!==unit.id);
  current.roots.push({serial:++current.serial,target:unit.id,buff:art.id,begin:match.frame,until:match.frame+ticks(duration)});
 }
 const amount=match.damage(hero,unit,definition.damageHundredths,"magic",definition.damageProfile);
 match.emit("pitLordPitHit",{source:hero.id,target:unit.id,skill:1,rank:rank.rank,proxyOwnerActor:owner,amount});
}

function advancePits(match,hero,current){
 const definition=ability(match,1);
 for(const entry of current.pits){
  if(entry.next>match.frame)continue;
  entry.next+=ticks(definition.periodMs);
  for(const unit of [...match.units.values()]){
   if(unit.team===hero.team||entry.members.includes(unit.id)||!within(unit,entry,definition.radius)||!groupMember(match,unit))continue;
   ensnare(match,hero,unit,entry);
  }
 }
 current.pits=current.pits.filter(entry=>entry.until>match.frame);
 current.roots=current.roots.filter(root=>{
  const unit=match.units.get(root.target);
  if(unit?.hp>0&&root.until>match.frame&&hasUnitAbility(match,unit,root.buff))return true;
  if(unit?.skillState?.roots){
   unit.skillState.roots=unit.skillState.roots.filter(value=>value.ability!==definition.rootAbility||value.until>match.frame&&unit.hp>0&&hasUnitAbility(match,unit,root.buff));
   if(!unit.skillState.roots.some(value=>value.buff===root.buff))remove(unit,root.buff);
  }
  return false;
 });
}

function syncAura(match,hero,aura){
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1],buff=definition.buff.id;
 const active=[];
 if(hero.hp>0)for(const target of match.units.values()){
  if(target.team===hero.team||target.hp<=0||target.invulnerable||!within(hero,target,rank.aoe)||structure(match,target)||isLocustUnit(match,target))continue;
  const existing=aura.affected.find(entry=>entry.target===target.id);
  const prior=target.skillState?.attackPercentBonuses?.find(entry=>entry.ability===definition.id&&entry.source===hero.id);
  add(target,buff);
  if(prior)prior.damageBasisPoints=rank.damageBasisPoints;
  else{
   target.skillState.attackPercentBonuses??=[];
   target.skillState.attackPercentBonuses.push({source:hero.id,ability:definition.id,buff,stackGroup:buff,until:Number.MAX_SAFE_INTEGER,damageBasisPoints:rank.damageBasisPoints});
  }
  active.push(existing??{target:target.id,begin:match.frame});
 }
 for(const previous of aura.affected){
  if(active.some(entry=>entry.target===previous.target))continue;
  const target=match.units.get(previous.target),values=target?.skillState?.attackPercentBonuses;
  if(values)target.skillState.attackPercentBonuses=values.filter(entry=>entry.ability!==definition.id||entry.source!==hero.id);
  if(!target?.skillState?.attackPercentBonuses?.some(entry=>entry.buff===buff))remove(target,buff);
 }
 aura.affected=active;
}

function deathCredit(match,hero,aura,unit){
 const definition=ability(match,2),native=match.blueprint(unit);
 if(unit===hero){aura.bonuses=[];setInteger(hero,definition.nativeKey,0);syncAura(match,hero,aura);return;}
 if(hero.hp<=0||unit.team===hero.team||unit.illusion||unit.isIllusion||definition.excludedTypes.includes(native.id)||hasUnitAbility(match,unit,ability(match,1).excludedAbility)||!within(hero,unit,definition.deathRadius))return;
 const bonus=unit.kind==="hero"||native.unitTypes?.includes("hero")?definition.heroBonus:definition.unitBonus;
 const until=match.frame+ticks(definition.levels[hero.skills[2]-1].bonusMs);
 aura.bonuses.push({target:unit.id,bonus,until});
 setInteger(hero,definition.nativeKey,(hero.skillState.nativeIntegers?.[definition.nativeKey]??0)+bonus);
}

function advanceAura(match,hero,aura){
 const definition=ability(match,2);
 syncAura(match,hero,aura);
 if(aura.bonuses.some(bonus=>bonus.until<=match.frame)){
  aura.bonuses=aura.bonuses.filter(bonus=>bonus.until>match.frame);
  setInteger(hero,definition.nativeKey,aura.bonuses.reduce((sum,entry)=>sum+entry.bonus,0));
 }
 if(match.frame<aura.next)return;
 aura.next+=ticks(definition.periodMs);
 const total=hero.skillState.nativeIntegers?.[definition.nativeKey]??0;
 if(aura.previous===total)return;
 aura.previous=total;
 let value=0;
 for(const [index,entry]of definition.damageAbilities.entries()){
  if(Math.floor(total/2**index)%2===1){value+=entry.amount;add(hero,entry.id);}
  else remove(hero,entry.id);
 }
 hero.skillState.attackBonuses=(hero.skillState.attackBonuses??[]).filter(entry=>entry.ability!==definition.id);
 if(value)hero.skillState.attackBonuses.push({ability:definition.id,source:hero.id,stackGroup:definition.id,damageHundredths:value*100,until:Number.MAX_SAFE_INTEGER});
 match.emit("pitLordAtrophy",{source:hero.id,skill:2,total,value});
}

function destinationAllowed(match,hero,target){
 return Boolean(target&&target.hp>0&&hero.team===target.team&&target.ownerHeroId===undefined&&(target.kind==="structure"||target.kind==="creep")&&!isLocustUnit(match,target)&&!hasUnitAbility(match,target,ability(match,1).excludedAbility));
}

function destination(match,hero,order){
 if(order.target)return match.units.get(order.target);
 const point=worldPoint(order.x,order.y),definition=ability(match,3);
 let nearest=null;
 for(const target of match.units.values()){
  if(!destinationAllowed(match,hero,target)||!within(point,target,definition.searchRadius))continue;
  if(!nearest||squared(target,point)<squared(nearest,point))nearest=target;
 }
 return nearest;
}

function riftError(match,hero,reason){
 const definition=ability(match,3),error=definition.errors[reason],style=definition.errorStyle;
 match.emit("interfaceError",{source:hero.id,target:hero.id,skill:3,text:error.text,lifetimeMs:style.durationMs,color:style.color,nativePositionHundredths:style.position,audienceActor:hero.actor});
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:style.sound,global:true,audienceActor:hero.actor});
 return false;
}

function castStart(match,hero,order){
 if(order.arg!==3)return true;
 if(destinationAllowed(match,hero,destination(match,hero,order)))return true;
 return riftError(match,hero,order.target?"direct":"point");
}

function startRift(match,hero,order,rank){
 const target=destination(match,hero,order);
 if(!destinationAllowed(match,hero,target)){riftError(match,hero,"release");return;}
 const current=state(hero),definition=ability(match,3);
 const entry={serial:++current.serial,target:target.id,begin:match.frame,until:match.frame+ticks(rank.delayMs),marker:true};
 current.rift=entry;
 add(hero,ability(match,5).id);
 target.skillState??={};target.skillState.pitLordPeon={source:hero.id,serial:entry.serial};
 current.followers.push({serial:entry.serial,nextMs:match.frame*50+definition.followMs,count:0,limit:rank.followLimit});
}

function flash(match,hero,slot,part,point){
 const current=state(hero),art=ability(match,slot)[part],sequence=art.nativeSequences.death?"death":art.sequence;
 current.flashes.push({serial:++current.serial,slot,part,sequence,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs)});
}

function relocate(match,hero,anchor){
 const current=state(hero),definition=ability(match,3),origin={x:hero.x,y:hero.y},point={x:anchor.x,y:anchor.y};
 flash(match,hero,3,"portal",origin);flash(match,hero,3,"portal",point);
 const group=[...match.units.values()].filter(unit=>unit.team===hero.team&&(unit.kind==="hero"||match.blueprint(unit).unitTypes?.includes("hero"))&&within(origin,unit,definition.radius)&&groupMember(match,unit));
 for(const unit of group){
  flash(match,hero,3,"arrival",unit);
  setInteger(unit,definition.cameraKey,1);
  current.gates.push({target:unit.id,until:match.frame+ticks(definition.cameraGateMs)});
  transport(match,unit,point.x,point.y);
  match.emit("cameraPan",{source:unit.id,audienceActor:unit.actor??unit.ownerActor,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),minimumDistance:0});
  flash(match,hero,3,"arrival",unit);
 }
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function endRift(match,hero,reason){
 const current=state(hero),entry=current.rift;
 if(!entry)return;
 current.rift=null;
 const target=match.units.get(entry.target);
 if(target?.skillState?.pitLordPeon?.serial===entry.serial)delete target.skillState.pitLordPeon;
 if(reason==="target"||reason==="caster")riftError(match,hero,reason);
 if(reason==="complete"&&target)relocate(match,hero,target);
 match.emit("pitLordRiftEnd",{source:hero.id,target:entry.target,skill:3,reason});
}

function riftEvent(match,hero,event){
 const current=hero.skillState?.pitLord,entry=current?.rift;
 if(!current)return;
 const cancelled=event?.ability===ability(match,5).id;
 if(event)for(const follow of current.followers){
  if(cancelled)follow.done=true;
  else follow.count++;
 }
 if(!entry)return;
 entry.marker=false;
 const target=match.units.get(entry.target);
 if(!target||target.hp<=0)endRift(match,hero,"target");
 else if(hero.hp<=0)endRift(match,hero,"caster");
 else if(cancelled)endRift(match,hero,"cancel");
 else if(!event)endRift(match,hero,"complete");
}

function advanceRift(match,hero,current){
 const definition=ability(match,3);
 if(current.rift?.until<=match.frame)riftEvent(match,hero);
 for(const follow of current.followers){
  while(!follow.done&&follow.nextMs<=match.frame*50){
   follow.count++;follow.nextMs+=definition.followMs;
   if(follow.count>follow.limit)follow.done=true;
   else if(follow.count>definition.showAfter&&!follow.begin)follow.begin=match.frame;
  }
 }
 current.followers=current.followers.filter(follow=>!follow.done);
 for(const gate of current.gates)if(gate.until<=match.frame){
  const target=match.units.get(gate.target);if(target)setInteger(target,definition.cameraKey,2);
 }
 current.gates=current.gates.filter(gate=>gate.until>match.frame);
}

function death(match,hero,unit){
 const current=hero.skillState?.pitLord;
 if(!current)return;
 for(const burn of current.burns)if(burn.target===unit.id){burn.done=true;remove(unit,ability(match,0).burn.id);}
 if(current.rift?.target===unit.id)endRift(match,hero,"target");
 if(current.aura)deathCredit(match,hero,current.aura,unit);
}

function visuals(match,hero){
 const current=hero.skillState?.pitLord,result=[];
 if(!current)return result;
 const prefix="pitLord:"+hero.id+":";
 function display(slot,art,key,point,begin,until,attached=true){
  if(!point||attached&&point.hp<=0)return;
  const hasBirth=art.nativeSequences.birth&&art.nativeSequences.stand;
  const stand=hasBirth?begin+ticks(art.nativeSequences.birth.durationMs):begin;
  const born=match.frame>=stand;
  result.push({key:prefix+key+(born?":stand":":birth"),kind:attached?"attachment":"ground",source:hero.id,target:attached?point.id:0,skill:slot,
   x:point.x,y:point.y,begin:born?stand:begin,until,model:art.model,attachment:art.attachment,sequence:born?"stand":"birth",loop:born,deathOnRemove:born&&Boolean(art.nativeSequences.death)});
 }
 for(const entry of current.flashes){
  const art=ability(match,entry.slot)[entry.part];
  result.push({kind:"ground",key:prefix+entry.serial,source:hero.id,target:0,skill:entry.slot,x:entry.x,y:entry.y,begin:entry.begin,until:entry.until,model:art.model,sequence:entry.sequence,loop:false});
 }
 for(const entry of current.burns)if(!entry.done)display(0,ability(match,0).burn,entry.serial,match.units.get(entry.target),entry.begin,entry.until);
 for(const entry of current.pits){
  const definition=ability(match,1);
  for(let i=1;i<=definition.markers;i++)display(1,definition.effect,entry.serial+":marker:"+i,position(entry,definition.markerRadius,i*2*Math.PI/definition.markers),entry.begin,entry.until,false);
 }
 for(const entry of current.roots)display(1,ability(match,1).roots.find(art=>art.id===entry.buff),entry.serial,match.units.get(entry.target),entry.begin,entry.until);
 if(current.aura&&hero.hp>0){
  const definition=ability(match,2);
  display(2,definition.caster,"caster",hero,current.aura.begin,Number.MAX_SAFE_INTEGER);
  for(const entry of current.aura.affected)display(2,definition.buff,"aura:"+entry.target,match.units.get(entry.target),entry.begin,Number.MAX_SAFE_INTEGER);
 }
 const rift=current.rift;
 if(rift?.marker)display(3,ability(match,3).effect,rift.serial,match.units.get(rift.target),rift.begin,rift.until);
 for(const follower of current.followers)if(!follower.done&&follower.begin){
  const definition=ability(match,3),unit=match.data.summonedUnits[definition.followUnit];
  result.push({kind:"unit",key:prefix+follower.serial+":follow",source:hero.id,target:0,skill:3,x:hero.x,y:hero.y,begin:follower.begin,until:Math.ceil((follower.nextMs+definition.followMs*(follower.limit-follower.count))/50),model:unit.model,scale:Number(unit.modelScale),sequence:"stand",loop:true,deathOnRemove:true});
 }
 return result;
}

function retreat(match,hero){
 if(!hero.skills[3]||hero.hp*3>hero.maxHp||hero.skillState?.pitLord?.rift)return null;
 const destination=match.structures.filter(unit=>destinationAllowed(match,hero,unit)&&!within(hero,unit,ability(match,3).radius)&&match.canCast(hero,3,unit))
  .sort((a,b)=>Number(b.role==="ancient")-Number(a.role==="ancient")||squared(hero,b)-squared(hero,a)||a.id-b.id)[0];
 return destination?{actor:hero.actor,type:"cast",arg:3,target:destination.id}:null;
}

export const pitLordKit={
 target(slot){return ["point","point","passive","unit-or-point","passive","none"][slot];},
 abilityAvailable(match,hero,slot){
  const active=Boolean(hero.skillState?.pitLord?.rift);
  return slot===5?active:slot===3?!active:true;
 },
 canCast(match,hero,slot,target){
  if(slot===3)return !target||destinationAllowed(match,hero,target);
  return slot===0||slot===1;
 },
 onLearn(match,hero,slot){
  if(slot!==2||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=ability(match,2);
  current.aura??={begin:match.frame,next:match.frame+ticks(definition.periodMs),affected:[],bonuses:[],previous:0};
  syncAura(match,hero,current.aura);
 },
 onCastStart:castStart,
 onCast(match,hero,order,rank){
  if(order.arg===0)firestorm(match,hero,order,rank);
  if(order.arg===1)pit(match,hero,order);
  if(order.arg===3)startRift(match,hero,order,rank);
 },
 onAbilityOrder(match,hero,slot){
  if(slot!==5||!hero.skillState?.pitLord?.rift)return false;
  match.notifySpellEffect(hero,{ability:ability(match,5).id,kind:"hero",slot,target:0,nativeRank:1});
  return true;
 },
 onSpellEffect(match,caster,event){
  if(caster.key==="pitLord"&&caster.skillState?.pitLord)riftEvent(match,caster,event);
 },
 onUnitDeath(match,killer,victim){for(const hero of match.players)if(hero?.key==="pitLord")death(match,hero,victim);},
 onTick(match,hero){
  const current=hero.skillState?.pitLord;
  if(!current)return;
  if(current.storms.length||current.burns.length)advanceFire(match,hero,current);
  if(current.pits.length||current.roots.length)advancePits(match,hero,current);
  if(current.aura)advanceAura(match,hero,current.aura);
  if(current.rift||current.followers.length||current.gates.length)advanceRift(match,hero,current);
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||hero.skillState?.channel)return null;
  const escape=retreat(match,hero);
  if(escape)return escape;
  for(const slot of [1,0]){
   if(!hero.skills[slot]||!match.canCast(hero,slot)||!within(hero,target,match.rank(hero,slot).castRange))continue;
   return {actor:hero.actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  return null;
 },
 retreatAiOrder:retreat,
 audioLoops(match,hero){
  return (hero.skillState?.pitLord?.storms??[]).map(storm=>({source:hero.id,key:ability(match,0).loopKey,token:storm.token,x:Math.round(storm.x/fixed),y:Math.round(storm.y/fixed),global:false}));
 },
 visuals,
};
