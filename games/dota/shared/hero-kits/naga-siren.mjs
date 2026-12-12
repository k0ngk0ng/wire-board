import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";
import {applyRoot,applyPause,removePause}from "../status.mjs";
import {heroIllusionDefinition,heroIllusionDamage}from "../hero-illusions.mjs";
import {reveal}from "../unit-position.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.nagaSiren??={serial:0,split:null,gate:0,previousTarget:0,nets:[],roots:[],armor:[],song:null,flashes:[]};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.nagaSiren.abilities[slot]];}
function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}
function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function remove(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function owner(unit){return unit.ownerActor??unit.actor;}
function isImage(unit,hero){return unit.hp>0&&(unit.illusion||unit.isIllusion)&&owner(unit)===hero.actor;}

function enemy(match,hero,target,structures){
 if(target.hp<=0||target.team===hero.team||target.hidden||isLocustUnit(match,target)||isMagicImmune(match,target))return false;
 const filters=ability(match,2),native=match.blueprint(target);
 if(!structures&&(target.kind==="structure"||native.targetTypes?.includes("structure")||native.unitTypes?.includes("structure")))return false;
 if(hasUnitAbility(match,target,filters.excludedAbility))return false;
 return !target.ancient&&!native.unitTypes?.includes("ancient")||filters.allowedAncients.includes(native.id);
}

function flash(match,hero,slot,part,point,attached=false,from=null){
 const current=state(hero),art=ability(match,slot)[part];
 const duration=from?Math.min(art.modelDurationMs,Math.ceil(Math.hypot(point.x-from.x,point.y-from.y)/fixed*1000/art.speed)):art.modelDurationMs;
 current.flashes.push({serial:++current.serial,slot,part,x:point.x,y:point.y,target:attached?point.id:0,begin:match.frame,until:match.frame+Math.max(1,ticks(duration)),
  ...(from?{fromX:from.x,fromY:from.y}:null)});
}

function split(match,hero,rank){
 const current=state(hero),spell=ability(match,0),token="nagaSiren:"+hero.id+":split:"+(++current.serial);
 current.gate=match.frame+ticks(spell.disjointMs);
 hero.skillState.nativeIntegers??={};hero.skillState.nativeIntegers[spell.disjointKey]=1;
 match.disjoint(hero);
 current.split={token,rank:rank.rank,until:match.frame+ticks(rank.splitMs),hidden:Boolean(hero.hidden),invulnerable:Boolean(hero.invulnerable),pathing:Boolean(hero.pathingDisabled)};
 reveal(match,hero,hero,match.sight(hero),rank.splitMs,{fly:false,ability:spell.id});
 hero.invulnerable=true;hero.pathingDisabled=true;hero.hidden=true;
 applyPause(match,hero,{source:hero.id,token,ability:spell.id});
 match.unitBodies.invalidate();match.vision.updated=-1;
 flash(match,hero,0,"caster",hero);
}

function imagePosition(match,hero,rank,index){
 const guest={...hero,id:match.nextId};
 for(let radius=hero.radius*2+24;radius<=rank.aoe;radius+=24){
  for(let rotation=0;rotation<12;rotation++){
   const angle=hero.facing/1000+2*Math.PI*(index/rank.images+rotation/12);
   const x=hero.x+Math.round(radius*fixed*Math.cos(angle)),y=hero.y+Math.round(radius*fixed*Math.sin(angle));
   if(match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
  }
 }
 return [hero.x/fixed,hero.y/fixed];
}

function endSplit(match,hero,current){
 const entry=current.split;
 if(!entry)return;
 current.split=null;
 hero.hidden=entry.hidden;hero.invulnerable=entry.invulnerable;hero.pathingDisabled=entry.pathing;
 removePause(match,hero,entry.token);
 match.unitBodies.invalidate();match.vision.updated=-1;
 if(hero.hp<=0)return;
 const spell=ability(match,0),rank=spell.levels[entry.rank-1],definition=heroIllusionDefinition(match,hero,rank);
 for(let index=0;index<rank.images;index++){
  const image=match.spawnSummoned(hero,definition,imagePosition(match,hero,rank,index),{ability:spell.id,controllable:true,durationMs:rank.durationMs,timedLifeBuff:spell.buff});
  Object.assign(image,{illusion:true,hp:hero.hp,maxHp:hero.maxHp,mana:hero.mana,maxMana:hero.maxMana,level:hero.level,properName:hero.properName,facing:hero.facing});
  image.skillState.nagaSirenImage={source:hero.id,rank:rank.rank,incomingBasisPoints:rank.incomingBasisPoints};
  flash(match,hero,0,"missile",image,false,hero);flash(match,hero,0,"targetArt",image,true);
  match.emit("nagaSirenImage",{source:hero.id,target:image.id,skill:0,rank:rank.rank,until:image.expires});
 }
}

function netImages(match,hero){
 const net=ability(match,1);
 return [...match.units.values()].filter(unit=>isImage(unit,hero)&&match.blueprint(unit).id===net.illusionType&&within(hero,unit,net.illusionRadius));
}

function prepareNet(match,hero){
 const prior=match.units.get(state(hero).previousTarget);
 const facing=Math.round(Math.atan2((prior?.y??0)-hero.y,(prior?.x??0)-hero.x)*1000);
 for(const image of netImages(match,hero)){
  image.facing=facing;
  image.animationOverride={sequence:"spell",begin:match.frame,until:match.frame+ticks(match.blueprint(hero).castPointMs),loop:false};
 }
}

function ensnare(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const current=state(hero);current.previousTarget=target.id;
 for(const caster of [hero,...netImages(match,hero)]){
  current.nets.push({serial:++current.serial,source:caster.id,target:target.id,generation:target.disjointGeneration,
   x:caster.x,y:caster.y,facing:Math.round(Math.atan2(target.y-caster.y,target.x-caster.x)*1000),begin:match.frame,rank:rank.rank});
 }
}

function netImpact(match,hero,target,entry){
 const spell=ability(match,1),rank=spell.levels[entry.rank-1],current=state(hero);
 const native=match.blueprint(target),air=native.movementType==="fly",buff=air?spell.air.id:spell.ground.id;
 const duration=target.kind==="hero"||native.unitTypes?.includes("hero")?rank.rootMs:rank.unitRootMs;
 if(!applyRoot(match,target,duration,buff,{source:hero.id,ability:spell.proxyAbility,disableAttack:false}))return;
 current.roots=current.roots.filter(root=>root.target!==target.id);
 current.roots.push({serial:++current.serial,target:target.id,buff,begin:match.frame,until:match.frame+ticks(duration)});
 match.emit("nagaSirenNetHit",{source:entry.source,target:target.id,skill:1,rank:entry.rank,owner:hero.id,ability:spell.proxyAbility,buff,durationMs:duration});
}

function advanceNets(match,hero,current){
 const spell=ability(match,1),step=Math.round(spell.missile.speed*fixed/20);
 for(const net of current.nets){
  const target=match.units.get(net.target);
  if(!target||target.hp<=0||target.disjointGeneration!==net.generation){net.done=true;continue;}
  const dx=target.x-net.x,dy=target.y-net.y,distance=Math.round(Math.hypot(dx,dy));
  net.facing=Math.round(Math.atan2(dy,dx)*1000);
  if(distance<=step){net.done=true;netImpact(match,hero,target,net);}
  else{net.x+=Math.round(step*dx/distance);net.y+=Math.round(step*dy/distance);}
 }
 current.nets=current.nets.filter(entry=>!entry.done);
 current.roots=current.roots.filter(root=>{
  const target=match.units.get(root.target);
  if(target?.hp>0&&root.until>match.frame&&hasUnitAbility(match,target,root.buff))return true;
  if(target?.skillState?.roots)target.skillState.roots=target.skillState.roots.filter(entry=>entry.source!==hero.id||entry.ability!==spell.proxyAbility);
  if(!target?.skillState?.roots?.some(entry=>entry.buff===root.buff&&entry.until>match.frame))remove(target,root.buff);
  return false;
 });
}

function endArmor(match,hero,entry){
 const target=match.units.get(entry.target),spell=ability(match,2),rank=spell.levels[entry.rank-1];
 if(!target)return;
 for(const id of [rank.book,rank.armorAbility,spell.markerAbility])remove(target,id);
 if(target.skillState?.armorBonuses)target.skillState.armorBonuses=target.skillState.armorBonuses.filter(value=>value.source!==hero.id||value.ability!==rank.armorAbility);
}

function degrade(match,hero,target,rank){
 const current=state(hero),spell=ability(match,2);
 const previous=current.armor.find(entry=>entry.target===target.id);
 if(previous){
  endArmor(match,hero,previous);current.armor=current.armor.filter(value=>value!==previous);
 }
 for(const id of [rank.book,rank.armorAbility,spell.markerAbility])add(target,id);
 const until=match.frame+ticks(spell.durationMs);
 current.armor.push({serial:++current.serial,target:target.id,rank:rank.rank,begin:match.frame,until});
 target.skillState.armorBonuses??=[];
 target.skillState.armorBonuses.push({source:hero.id,ability:rank.armorAbility,stackGroup:spell.id,armorHundredths:rank.armorHundredths,until});
}

function tide(match,hero,rank){
 const spell=ability(match,2),units=[...match.units.values()],origins=units.filter(unit=>isImage(unit,hero)),hit=new Set();
 origins.push(hero);
 for(const source of origins){
  flash(match,hero,2,"effect",source);
  for(const target of units){
   if(hit.has(target.id)||!within(source,target,spell.radius)||!enemy(match,hero,target,false))continue;
   hit.add(target.id);
   const amount=match.damage(hero,target,rank.damageHundredths,"magic",spell.damageProfile);
   if(target.hp>0&&!spell.armorExclusions.includes(match.blueprint(target).id))degrade(match,hero,target,rank);
   flash(match,hero,2,"hit",target,true);
   match.emit("nagaSirenTideHit",{source:hero.id,origin:source.id,target:target.id,skill:2,amount,rank:rank.rank,raw:rank.damageHundredths});
  }
 }
}

function song(match,hero){
 const current=state(hero),spell=ability(match,3);
 current.song={serial:++current.serial,begin:match.frame,next:match.frame+ticks(spell.periodMs),count:0,canCancel:false,members:[]};
}

function lull(match,hero,entry,target){
 const spell=ability(match,3),serial=++state(hero).serial,token="nagaSiren:"+hero.id+":song:"+serial;
 const row={serial,target:target.id,token,begin:match.frame,invulnerable:Boolean(target.invulnerable)};
 entry.members.push(row);
 match.clearOrder(target,"sleep");
 for(const buff of spell.buffs)add(target,buff);
 target.skillState.sleeps??=[];
 target.skillState.sleeps.push({source:hero.id,ability:spell.sleepAbility,buff:spell.sleep.id,token,until:match.frame+ticks(spell.sleepMs)});
 target.invulnerable=true;target.action="stand";
 flash(match,hero,3,"sleepSpecial",target,true);
 match.emit("nagaSirenSleep",{source:hero.id,target:target.id,skill:3,proxyOwnerActor:owner(target)??target.team,ability:spell.sleepAbility});
 match.emit("skillSound",{source:target.id,skill:3,key:spell.soundKey,token,loop:true,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function wake(match,member){
 if(member.complete)return;
 member.complete=true;
 const target=match.units.get(member.target),spell=ability(match,3);
 if(target){
  const other=(target.skillState?.sleeps??[]).filter(entry=>entry.token!==member.token&&entry.until>match.frame);
  if(target.skillState)target.skillState.sleeps=other;
  for(const id of spell.buffs)if(!other.some(entry=>entry.buff===id))remove(target,id);
  if(!other.length)target.invulnerable=member.invulnerable;
 }
 match.emit("skillSoundStop",{source:member.target,skill:3,key:spell.soundKey,token:member.token});
}

function endSong(match,hero){
 const current=state(hero);
 if(!current.song)return;
 for(const member of current.song.members)wake(match,member);
 current.song=null;
 match.emit("nagaSirenSongEnd",{source:hero.id,skill:3});
}

function sampleSong(match,hero,event){
 const entry=hero.skillState?.nagaSiren?.song;
 if(!entry)return;
 const spell=ability(match,3);
 entry.count++;
 if(entry.count===spell.cancelEvaluation){entry.canCancel=true;add(hero,spell.cancel);}
 if(hero.hp<=0||entry.count>=spell.endEvaluation||event?.ability===spell.cancel){endSong(match,hero);return;}
 const present=new Set();
 for(const target of match.units.values()){
  if(!within(hero,target,spell.radius)||!enemy(match,hero,target,true))continue;
  present.add(target.id);
  if(!entry.members.some(member=>member.target===target.id))lull(match,hero,entry,target);
 }
 for(const member of entry.members)if(!present.has(member.target))wake(match,member);
 entry.members=entry.members.filter(member=>!member.complete);
}

function death(match,hero,target){
 const current=hero.skillState?.nagaSiren;
 if(!current)return;
 if(hero===target){endSong(match,hero);endSplit(match,hero,current);}
 if(target.skillState?.nagaSirenImage?.source===hero.id)flash(match,hero,0,"death",target);
 for(const member of current.song?.members??[])if(member.target===target.id)wake(match,member);
 current.armor=current.armor.filter(entry=>{
  if(entry.target!==target.id)return true;
  endArmor(match,hero,entry);return false;
 });
}

function visuals(match,hero){
 const current=hero.skillState?.nagaSiren,result=[];
 if(!current)return result;
 const prefix="nagaSiren:"+hero.id+":";
 function attachment(slot,art,key,target,begin,until){
  if(!target||target.hp<=0)return;
  const stand=art.nativeSequences.birth?begin+ticks(art.nativeSequences.birth.durationMs):begin,born=match.frame>=stand;
  result.push({kind:"attachment",source:hero.id,target:target.id,skill:slot,key:prefix+key+":"+born,model:art.model,
   sequence:born?"stand":"birth",attachment:art.attachment.split(",")[0],loop:born,deathOnRemove:born&&Boolean(art.nativeSequences.death),
   begin:born?stand:begin,until,x:target.x,y:target.y});
 }
 for(const entry of current.flashes){
  const art=ability(match,entry.slot)[entry.part],target=match.units.get(entry.target),projectile=entry.fromX!==undefined;
  if(entry.target&&!target?.hp)continue;
  const duration=entry.until-entry.begin,elapsed=match.frame-entry.begin;
  const x=projectile?entry.fromX+Math.round((entry.x-entry.fromX)*elapsed/duration):target?.x??entry.x;
  const y=projectile?entry.fromY+Math.round((entry.y-entry.fromY)*elapsed/duration):target?.y??entry.y;
  result.push({kind:projectile?"projectile":target?"attachment":"ground",source:hero.id,target:entry.target,skill:entry.slot,key:prefix+entry.serial,
   model:art.model,attachment:art.attachment,sequence:art.sequence,loop:false,x,y,begin:entry.begin,until:entry.until,
   ...(projectile?{height:55,facingMilliRadians:Math.round(Math.atan2(entry.y-entry.fromY,entry.x-entry.fromX)*1000)}:null)});
 }
 for(const net of current.nets){
  const art=ability(match,1).missile;
  result.push({kind:"projectile",source:hero.id,target:0,key:prefix+net.serial,skill:1,model:art.model,x:net.x,y:net.y,height:60,
   facingMilliRadians:net.facing,sequence:"stand",loop:true,begin:net.begin,until:match.frame+1,deathOnRemove:true});
 }
 for(const root of current.roots){
  const spell=ability(match,1),target=match.units.get(root.target);
  attachment(1,root.buff===spell.air.id?spell.air:spell.ground,root.serial,target,root.begin,root.until);
 }
 for(const entry of current.armor)attachment(2,ability(match,2).marker,entry.serial,match.units.get(entry.target),entry.begin,entry.until);
 if(current.song){
  const spell=ability(match,3),entry=current.song,until=match.frame+ticks((spell.endEvaluation-entry.count)*spell.periodMs);
  attachment(3,spell.caster,"caster:"+entry.serial,hero,entry.begin,until);
  attachment(3,spell.effect,"song:"+entry.serial,hero,entry.begin,until);
  for(const member of entry.members)if(!member.complete)attachment(3,spell.sleep,member.serial,match.units.get(member.target),member.begin,until);
 }
 return result;
}

function defensiveOrder(match,hero){
 if(hero.hp*3>hero.maxHp||!hero.skills[3]||!match.canCast(hero,3)||hero.skillState?.nagaSiren?.song)return null;
 return {actor:hero.actor,type:"cast",arg:3,target:0};
}

export const nagaSirenKit={
 target(slot){return slot===1?"unit":"none";},
 abilityAvailable(match,hero,slot){
  if(slot!==3&&slot!==5)return true;
  const active=hero.skillState?.nagaSiren?.song;
  if(slot===5)return Boolean(active?.canCancel);
  const spell=ability(match,3),disabled=hero.skillState?.nativeIntegers?.[spell.disableKey]??0;
  return !active?.canCancel&&(disabled===0||disabled===spell.availableValue);
 },
 canCast(match,hero,slot,target){
  if(slot===1)return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target));
  if(slot===3)return !hero.skillState?.nagaSiren?.song;
  return slot===0||slot===2||slot===5&&Boolean(hero.skillState?.nagaSiren?.song?.canCancel);
 },
 modifySummonDamage(match,hero,source,target,amount,type){
  const image=target.skillState?.nagaSirenImage;
  return image?heroIllusionDamage(amount,type,image.incomingBasisPoints):amount;
 },
 onCastStart(match,hero,order){if(order.arg===1)prepareNet(match,hero);return true;},
 onCast(match,hero,order,rank){
  if(order.arg===0)split(match,hero,rank);
  if(order.arg===1)ensnare(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)tide(match,hero,rank);
  if(order.arg===3)song(match,hero);
 },
 onSpellEffect(match,caster,event){if(caster.key==="nagaSiren")sampleSong(match,caster,event);},
 onUnitDeath(match,killer,target){for(const hero of match.players)if(hero?.key==="nagaSiren")death(match,hero,target);},
 onTick(match,hero){
  const current=hero.skillState?.nagaSiren;
  if(!current)return;
  if(current.gate&&current.gate<=match.frame){
   hero.skillState.nativeIntegers[ability(match,0).disjointKey]=2;current.gate=0;
  }
  if(current.split?.until<=match.frame)endSplit(match,hero,current);
  if(current.nets.length||current.roots.length)advanceNets(match,hero,current);
  if(current.armor.length)current.armor=current.armor.filter(entry=>{
   const unit=match.units.get(entry.target);
   if(unit?.hp>0&&entry.until>match.frame&&hasUnitAbility(match,unit,ability(match,2).levels[entry.rank-1].book))return true;
   endArmor(match,hero,entry);return false;
  });
  if(current.song?.next<=match.frame){
   current.song.next+=ticks(ability(match,3).periodMs);sampleSong(match,hero);
  }
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||hero.skillState?.nagaSiren?.song)return null;
  const defense=defensiveOrder(match,hero);if(defense)return defense;
  if(hero.skills[1]&&match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.actor,type:"cast",arg:1,target:target.id};
  for(const slot of [0,2])if(hero.skills[slot]&&match.canCast(hero,slot)&&within(hero,target,slot===0?ability(match,1).illusionRadius:ability(match,2).radius))return {actor:hero.actor,type:"cast",arg:slot,target:0};
  return null;
 },
 retreatAiOrder:defensiveOrder,
 audioLoops(match,hero){
  const result=[];
  for(const member of hero.skillState?.nagaSiren?.song?.members??[]){
   const target=match.units.get(member.target);
   if(target?.hp>0&&!member.complete)result.push({source:target.id,token:member.token,key:ability(match,3).soundKey,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  }
  return result;
 },
 visuals,
};
