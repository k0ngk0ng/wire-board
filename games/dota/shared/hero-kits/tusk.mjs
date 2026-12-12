import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyPause,removePause,applyStun,defaultFlyHeight,isPaused,setFlyHeight}from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";

function ability(match,slot){
 const spec=match.data.heroes.tusk;
 return match.data.abilities[slot===5?spec.auxiliaryAbilities[0].abilityId:spec.abilities[slot]];
}
function state(hero){
 hero.skillState??={};
 return hero.skillState.tusk??={serial:0,shards:[],snowball:null,sigils:[],punch:null,lifts:[],slows:[],effects:[]};
}
function squared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function classified(match,unit,kind){return Boolean(unit.kind===kind||unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function grant(unit,id,rank=1){
 unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=rank;
}
function buff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function remove(unit,id){
 if(unit.nativeAbilities)unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 if(unit.skillState?.nativeAbilityLevels)delete unit.skillState.nativeAbilityLevels[id];
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function spawn(match,hero,key,point,id,options={}){
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[key],[point.x/fixed,point.y/fixed],{ability:id,controllable:false,...options});
 delete unit.definition;
 unit.idleAggro=false;
 unit.skillState??={};
 if(!unit.controllable)unit.pathingDisabled=true;
 return unit;
}
function victims(match,hero,point,radius,spell){
 return [...match.units.values()].filter(unit=>alive(unit)&&unit.team!==hero.team&&within(unit,point,radius)&&!classified(match,unit,"structure")&&
  !hasUnitAbility(match,unit,spell.excludedMarker)&&(!classified(match,unit,"ancient")||spell.ancientExceptions.includes(match.blueprint(unit).id))).sort((a,b)=>a.id-b.id);
}
function stun(match,target,duration,buffId){
 return alive(target)&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target)&&applyStun(match,target,duration,buffId);
}
function slow(target,hero,abilityId,buffId,until,move,attack=0){
 buff(target,buffId);
 target.skillState.slows??=[];
 target.skillState.slows.push({source:hero.id,ability:abilityId,stackGroup:buffId,buff:buffId,until,moveBasisPoints:move,attackBasisPoints:attack});
}
function clearSlow(target,hero,id,buffId){
 if(!target)return;
 remove(target,buffId);
 if(target.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(entry=>entry.source!==hero.id||entry.ability!==id);
}

function effectArt(match,entry){
 const spell=ability(match,entry.slot);
 return entry.index===null?spell[entry.name]:spell[entry.name][entry.index];
}
function effect(match,hero,slot,name,unit,options={}){
 const current=state(hero),entry={serial:++current.serial,slot,name,index:options.index??null,target:options.ground?0:unit.id,x:unit.x,y:unit.y,begin:match.frame,sustained:options.until!==undefined,releaseAt:null};
 const art=effectArt(match,entry);
 entry.until=options.until??match.frame+ticks(art.modelDurationMs);
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,sequence:art.sequence,attachment:options.ground?"origin":art.attachment,persistent:true,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed),durationMs:entry.until===Number.MAX_SAFE_INTEGER?0:(entry.until-entry.begin)*50});
 return entry.serial;
}
function release(match,hero,serial){
 const entry=state(hero).effects.find(value=>value.serial===serial);
 if(!entry||entry.releaseAt!==null)return;
 entry.releaseAt=match.frame;
 entry.until=match.frame+ticks(effectArt(match,entry).nativeSequences.death?.durationMs??0);
}
function impact(match,hero,slot,unit,ground=false){
 for(const index of ability(match,slot).impacts.keys())effect(match,hero,slot,"impacts",unit,{ground,index});
}
function visuals(match,hero){
 const values=[];
 for(const entry of hero.skillState?.tusk?.effects??[]){
  if(entry.until<=match.frame)continue;
  const art=effectArt(match,entry),target=match.units.get(entry.target),ground=!alive(target);
  let sequence=art.sequence,begin=entry.begin,loop=false;
  if(entry.releaseAt!==null){
   sequence="death";
   begin=entry.releaseAt;
  }else if(entry.sustained&&art.nativeSequences.stand){
   const birth=ticks(art.nativeSequences.birth?.durationMs??0);
   if(match.frame>=entry.begin+birth){sequence="stand";begin+=birth;loop=true;}
  }
  values.push({
   kind:ground?"ground":"attachment",key:["tusk",hero.id,entry.serial,sequence].join(":"),source:hero.id,target:ground?0:target.id,
   skill:entry.slot,model:art.model,sequence,begin,loop,attachment:ground?"origin":art.attachment,
   until:entry.until===Number.MAX_SAFE_INTEGER?null:entry.until,x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,
  });
 }
 return values;
}

function shards(match,hero,order){
 const spell=ability(match,0),[left,bottom,right,top]=spell.mapBounds,projectile=spawn(match,hero,spell.projectile,hero,spell.id);
 const point=worldPoint(Math.max(left,Math.min(right,order.x)),Math.max(bottom,Math.min(top,order.y)));
 projectile.facing=Math.round(Math.atan2(point.y-hero.y,point.x-hero.x)*1000);
 projectile.skillState.tuskSpeed=Math.round(spell.stepFixed*1000000/(fixed*spell.periodUs));
 state(hero).shards.push({projectile:projectile.id,...point,nextUs:match.frame*50000+spell.periodUs,hit:[],complete:false});
}
function wall(match,hero,point,angle){
 const spell=ability(match,0),definition=spell.wall,ids=[];
 const x=point.x+Math.round(spell.originOffset*fixed*Math.cos(angle)),y=point.y+Math.round(spell.originOffset*fixed*Math.sin(angle));
 for(const degrees of spell.angles){
  const direction=angle+degrees*Math.PI/180;
  const position={x:x+Math.round(spell.wallRadius*fixed*Math.cos(direction)),y:y+Math.round(spell.wallRadius*fixed*Math.sin(direction))};
  ids.push(match.destructibles.createTemporary(definition,{source:hero.id,...position,facingMilliDegrees:Math.round(-direction*180000/Math.PI)||0,
   scaleBasisPoints:definition.scaleBasisPoints,variation:definition.variation,durationMs:definition.durationMs}));
 }
 match.emit("tuskIceWall",{source:hero.id,skill:0,ids,x,y});
}
function shardStep(match,hero,entry,atUs){
 const spell=ability(match,0),projectile=match.units.get(entry.projectile),rank=spell.levels[hero.skills[0]-1];
 if(!alive(projectile)){entry.complete=true;return;}
 const angle=Math.atan2(entry.y-projectile.y,entry.x-projectile.x);
 const point={x:projectile.x+Math.round(Math.cos(angle)*spell.stepFixed),y:projectile.y+Math.round(Math.sin(angle)*spell.stepFixed)};
 for(const target of victims(match,hero,point,spell.radius,spell)){
  if(entry.hit.includes(target.id))continue;
  entry.hit.push(target.id);
  impact(match,hero,0,target);
  const amount=match.damage(hero,target,rank.damageHundredths,"magic",spell.damageProfile);
  match.emit("tuskShardHit",{source:hero.id,target:target.id,skill:0,amount,atUs,rank:rank.rank});
 }
 Object.assign(projectile,point);
 if(squared(entry,point)<(spell.arrival*fixed)**2){
  entry.complete=true;
  projectile.hidden=true;
  projectile.pathingDisabled=false;
  match.killNoReward(hero,projectile,"ice-shards-end");
  wall(match,hero,point,angle);
 }
}

function eligible(match,hero,target,manual){
 const spell=ability(match,1);
 if(!alive(target)||target.hidden||target.team!==hero.team)return false;
 if(!classified(match,target,"hero")&&target.ownerActor!==hero.actor)return false;
 if(manual)return target!==hero&&squared(hero,target)<(spell.manualRadius*fixed)**2&&match.visibleTo(hero.team,target);
 if(!within(hero,target,spell.autoLoadRadius)||classified(match,target,"structure")||hasUnitAbility(match,target,spell.marker))return false;
 if(classified(match,target,"ancient")&&!spell.ancientExceptions.includes(match.blueprint(target).id))return false;
 const disabled=target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[spell.disableHelpKey]||match.playerNativeBooleans?.[target.ownerActor??target.actor]?.[spell.disableHelpKey];
 return target===hero||!disabled;
}
function load(match,hero,entry,target){
 if(entry.units.includes(target.id))return;
 const spell=ability(match,1);
 entry.units.push(target.id);
 impact(match,hero,1,target,true);
 if(target===hero)return;
 target.hidden=true;
 target.invulnerable=true;
 grant(target,spell.marker);
 applyPause(match,target,{source:hero.id,ability:spell.id,token:entry.token});
 match.unitBodies.invalidate();
 match.emit("tuskSnowLoad",{source:hero.id,skill:1,target:target.id,passengers:entry.units.length-1});
}
function gather(match,hero,entry){
 for(const target of match.units.values())if(!entry.units.includes(target.id)&&eligible(match,hero,target,false))load(match,hero,entry,target);
}
function smartTargetOrder(match,hero,target){
 const entry=hero.skillState?.tusk?.snowball;
 if(hero.key!=="tusk"||!entry||entry.rolling||entry.units.includes(target?.id)||!eligible(match,hero,target,true))return null;
 return {type:"cast",arg:5,target:target.id};
}
function snowball(match,hero,target){
 const spell=ability(match,1),current=state(hero);
 const ball=spawn(match,hero,spell.projectile,hero,spell.id),caster=spawn(match,hero,spell.proxy,hero,spell.stun);
 ball.skillState.nativeTimeScaleMilli=spell.timeScaleMilli;
 ball.facing=hero.facing;
 grant(caster,spell.stun);
 const entry=current.snowball={token:"snow:"+hero.id+":"+(++current.serial),ball:ball.id,proxy:caster.id,target:target.id,x:hero.x,y:hero.y,rolling:false,
  nextUs:match.frame*50000+spell.periodUs,evaluations:0,units:[],hit:[]};
 match.retainScriptUnit(target.id,entry.token);
 load(match,hero,entry,hero);
 gather(match,hero,entry);
 hero.invulnerable=true;
 hero.idleAggro=false;
 grant(hero,spell.loadAbility);
 grant(hero,spell.release);
}
function launch(match,hero,entry,atUs){
 if(!entry||entry.rolling)return;
 const spell=ability(match,1),ball=match.units.get(entry.ball);
 entry.rolling=true;
 entry.evaluations=0;
 entry.passengers=entry.units.length-1;
 entry.speedMilli=Math.round(Math.max(spell.minimumSpeed,match.stats(hero).speed)*spell.speedRatio/10)+entry.passengers*spell.passengerSpeed*1000;
 entry.stepFixed=Math.round(entry.speedMilli*spell.periodUs*fixed/1000000000);
 entry.nextUs=atUs+spell.periodUs;
 hero.skillState.nativeOpacityByte=0;
 hero.idleAggro=false;
 if(ball)ball.skillState.tuskSpeed=Math.round(entry.speedMilli/1000);
 match.emit("tuskSnowLaunch",{source:hero.id,target:entry.target,skill:1,passengers:entry.passengers,speedMilli:entry.speedMilli,atUs});
}
function unload(match,hero,entry,point){
 const spell=ability(match,1),current=state(hero),ball=match.units.get(entry.ball),enemy=match.units.get(entry.target);
 current.snowball=null;
 match.releaseScriptUnit(entry.target,entry.token);
 for(const id of entry.units){
  const unit=match.units.get(id);
  if(!unit)continue;
  if(unit!==hero){
   unit.hidden=false;
   remove(unit,spell.marker);
   removePause(match,unit,entry.token);
  }
  unit.invulnerable=false;
  if(!alive(unit))continue;
  if(unit.kind==="hero")match.transport(unit,point.x,point.y);
  else{unit.x=point.x;unit.y=point.y;}
  impact(match,hero,1,unit,true);
 }
 hero.skillState.nativeOpacityByte=255;
 hero.idleAggro=true;
 remove(hero,spell.loadAbility);
 if(alive(ball))match.killNoReward(hero,ball,"snowball-end");
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 if(alive(hero)&&alive(enemy)&&match.visibleTo(hero.team,enemy))match.forceAttack(hero,enemy);
 match.emit("tuskSnowEnd",{source:hero.id,target:entry.target,skill:1,passengers:entry.units.length-1,steps:entry.evaluations});
}
function snowHits(match,hero,entry,ball,atUs){
 const spell=ability(match,1),rank=spell.levels[hero.skills[1]-1],caster=match.units.get(entry.proxy);
 const radius=spell.radius+Math.round(spell.radiusPerSecond*entry.evaluations*spell.periodUs*fixed/1000000)/fixed;
 match.destructibles.killSquare(ball.x,ball.y,spell.treeExtent);
 for(const target of victims(match,hero,ball,radius,spell)){
  if(entry.hit.includes(target.id))continue;
  entry.hit.push(target.id);
  const raw=rank.damageHundredths+rank.passengerDamageHundredths*entry.passengers;
  const amount=match.damage(hero,target,raw,"magic",spell.damageProfile);
  if(caster){
   grant(caster,spell.stun,rank.stunLevel);
   caster.x=target.x;
   caster.y=target.y;
  }
  const stunned=stun(match,target,rank.stunMs,spell.stunBuff);
  match.emit("tuskSnowHit",{source:hero.id,target:target.id,skill:1,amount,raw,atUs,stunMs:stunned?rank.stunMs:0});
 }
}
function snowStep(match,hero,entry,atUs){
 const spell=ability(match,1),ball=match.units.get(entry.ball),target=match.units.get(entry.target);
 if(!alive(ball)||!target||!alive(hero)){unload(match,hero,entry,ball??entry);return;}
 entry.evaluations++;
 entry.nextUs+=spell.periodUs;
 const scale=Math.min(spell.scaleMax,spell.scaleBase+Math.round(entry.evaluations*spell.periodUs*spell.scalePerSecond/1000000));
 ball.skillState.tuskScale=Math.round(scale*10000/spell.scaleBase);
 if(!entry.rolling){
  hero.x=entry.x;
  hero.y=entry.y;
  gather(match,hero,entry);
  if(entry.evaluations===spell.loadEvaluations)launch(match,hero,entry,atUs);
  return;
 }
 const angle=Math.atan2(target.y-ball.y,target.x-ball.x);
 ball.x+=Math.round(Math.cos(angle)*entry.stepFixed);
 ball.y+=Math.round(Math.sin(angle)*entry.stepFixed);
 ball.facing=Math.round((angle-Math.PI)*1000);
 for(const id of entry.units){
  const passenger=match.units.get(id);
  if(passenger){passenger.x=ball.x;passenger.y=ball.y;}
 }
 match.unitBodies.invalidate();
 const end=squared(ball,target)<(spell.stopSteps*entry.stepFixed)**2||entry.evaluations===spell.travelEvaluations;
 if(end||entry.evaluations%spell.scanPeriod===0)snowHits(match,hero,entry,ball,atUs);
 if(end)unload(match,hero,entry,ball);
}

function sigil(match,hero,rank){
 const spell=ability(match,2),angle=hero.facing/1000;
 const point={x:hero.x+Math.round(rank.aoe*fixed*Math.cos(angle)),y:hero.y+Math.round(rank.aoe*fixed*Math.sin(angle))};
 const unit=spawn(match,hero,rank.unit,point,spell.id,{controllable:true,durationMs:rank.durationMs,timedLifeBuff:spell.buff});
 unit.skillState.fixedHitPoints={...spell.fixedHitPoints};
 state(hero).sigils.push({unit:unit.id,rank:rank.rank,followAt:match.frame+ticks(spell.followMs),following:false,targets:[],
  effect:effect(match,hero,2,"auraEffect",unit,{until:unit.expires}),complete:false});
}
function clearSigilTarget(match,hero,entry,record){
 const rank=ability(match,2).levels[entry.rank-1];
 clearSlow(match.units.get(record.id),hero,rank.aura,rank.buff);
 release(match,hero,record.effect);
}
function endSigil(match,hero,entry){
 if(entry.complete)return;
 entry.complete=true;
 for(const record of entry.targets)clearSigilTarget(match,hero,entry,record);
 release(match,hero,entry.effect);
}
function updateSigil(match,hero,entry){
 const unit=match.units.get(entry.unit),spell=ability(match,2),rank=spell.levels[entry.rank-1];
 if(!alive(unit)||unit.expires<=match.frame){endSigil(match,hero,entry);return;}
 if(entry.followAt===match.frame){
  entry.following=true;
  unit.idleAggro=false;
  unit.order=null;
  match.emit("tuskSigilFollow",{source:hero.id,target:unit.id,skill:2});
 }
 if(entry.following&&(unit.idleAggro||unit.order&&!unit.order.sigilFollow))entry.following=false;
 if(entry.following&&alive(hero)&&!isPaused(match,unit)&&!within(hero,unit,hero.radius+unit.radius)){
  unit.order={type:"move",sigilFollow:hero.id,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)};
  match.go(unit,hero.x/fixed,hero.y/fixed);
 }
 const next=[];
 for(const target of match.units.values()){
  if(!alive(target)||target.team===hero.team||!within(unit,target,spell.radius)||classified(match,target,"structure")||classified(match,target,"ancient")||isLocustUnit(match,target))continue;
  const previous=entry.targets.find(value=>value.id===target.id);
  if(previous&&hasUnitAbility(match,target,rank.buff)){next.push(previous);continue;}
  if(previous)clearSigilTarget(match,hero,entry,previous);
  slow(target,hero,rank.aura,rank.buff,unit.expires,rank.moveSlowBasisPoints,rank.attackSlowBasisPoints);
  next.push({id:target.id,effect:effect(match,hero,2,"buffEffect",target,{until:unit.expires})});
 }
 for(const record of entry.targets)if(!next.some(value=>value.id===record.id))clearSigilTarget(match,hero,entry,record);
 entry.targets=next;
}

function clearBooks(match,hero){
 for(const book of ability(match,3).books){remove(hero,book.id);remove(hero,book.nested);}
}
function arm(match,hero){
 const current=state(hero),spell=ability(match,3),until=match.frame+ticks(spell.armMs);
 if(current.punch)release(match,hero,current.punch.effect);
 clearBooks(match,hero);
 current.punch={until,target:0,targetUntil:0,effect:effect(match,hero,3,"weapon",hero,{until})};
}
function attackStart(match,hero,target){
 const punch=hero.skillState?.tusk?.punch;
 if(!punch||hero.team===target.team||punch.target===target.id||classified(match,target,"structure"))return;
 const spell=ability(match,3);
 clearBooks(match,hero);
 punch.target=target.id;
 punch.targetUntil=match.frame+ticks(spell.targetMs);
 punch.book=target.hp*10000>target.maxHp*spell.threshold?0:1;
 const book=spell.books[punch.book];
 grant(hero,book.id);
 grant(hero,book.nested);
}
function attackRoll(match,hero,target,hit){
 const punch=hero.skillState?.tusk?.punch;
 if(!punch||punch.target!==target.id||punch.targetUntil<=match.frame)return;
 const book=ability(match,3).books[punch.book];
 if(!hasUnitAbility(match,hero,book.nested))return;
 const baseAmount=hit.amount;
 hit.amount=Math.floor(baseAmount*book.criticalBasisPoints/10000);
 hit.critical=book.criticalBasisPoints;
 if(book.neverMiss)hit.neverMiss=true;
 match.emit("critical",{source:hero.id,target:target.id,skill:3,baseAmount,amount:hit.amount,multiplierBasisPoints:hit.critical});
}
function punchDamage(match,hero,target,amount){
 const current=hero.skillState?.tusk,punch=current?.punch;
 if(!punch||punch.target!==target.id||punch.targetUntil<=match.frame)return;
 const spell=ability(match,3);
 if(amount<=spell.minimumExclusive)return;
 release(match,hero,punch.effect);
 current.punch=null;
 current.clearBooksAt=match.frame+ticks(spell.bookMs);
 const proxy=spawn(match,hero,ability(match,1).proxy,target,spell.stun);
 grant(proxy,spell.stun);
 const stunned=stun(match,target,spell.stunMs,spell.stunBuff);
 match.emit("tuskPunch",{source:hero.id,target:target.id,textTarget:hero.id,skill:3,stunned,amount,text:spell.text,floatingText:spell.floatingText});
 match.emit("skillSound",{source:hero.id,target:target.id,skill:3,key:spell.soundKey,global:false,x:target.x/fixed,y:target.y/fixed,z:0,volume:127});
 impact(match,hero,3,target);
 const until=match.frame+ticks(spell.periodUs*spell.landing/1000);
 current.lifts.push({target:target.id,beginUs:match.frame*50000,evaluation:0,complete:false,fly:!spell.noFly.includes(match.blueprint(target).id),
  effect:effect(match,hero,3,"lift",target,{until})});
}
function lift(match,hero,entry,now){
 const target=match.units.get(entry.target),spell=ability(match,3);
 if(!alive(target)){release(match,hero,entry.effect);entry.complete=true;return;}
 while(!entry.complete&&entry.beginUs+(entry.evaluation+1)*spell.periodUs<=now){
  entry.evaluation++;
  if(entry.evaluation===1)match.forceAttack(hero,target);
  if(entry.evaluation<spell.landing){
   if(entry.fly)setFlyHeight(match,target,spell.height*Math.min(entry.evaluation,spell.landing-entry.evaluation)/spell.apex);
   continue;
  }
  if(entry.fly)setFlyHeight(match,target,defaultFlyHeight(match,target));
  release(match,hero,entry.effect);
  entry.complete=true;
  const until=match.frame+ticks(spell.levels[hero.skills[3]-1].slowMs);
  grant(target,spell.slowBook);
  grant(target,spell.slowAbility);
  slow(target,hero,spell.slowAbility,spell.slowBuff,until,spell.moveSlowBasisPoints);
  state(hero).slows.push({target:target.id,until});
 }
}
function updatePunch(match,hero,current,now){
 const punch=current.punch,spell=ability(match,3);
 if(punch?.until<=match.frame){
  clearBooks(match,hero);
  release(match,hero,punch.effect);
  current.punch=null;
 }else if(punch?.target&&punch.targetUntil<=match.frame){
  clearBooks(match,hero);
  punch.target=0;
 }
 if(current.clearBooksAt&&current.clearBooksAt<=match.frame){
  current.clearBooksAt=0;
  clearBooks(match,hero);
 }
 for(const entry of current.lifts)lift(match,hero,entry,now);
 current.lifts=current.lifts.filter(entry=>!entry.complete);
 current.slows=current.slows.filter(entry=>{
  const unit=match.units.get(entry.target);
  if(!unit)return false;
  if(alive(unit)&&entry.until>match.frame&&hasUnitAbility(match,unit,spell.slowBuff))return true;
  clearSlow(unit,hero,spell.slowAbility,spell.slowBuff);
  remove(unit,spell.slowAbility);
  remove(unit,spell.slowBook);
  return false;
 });
}
function onTick(match,hero){
 const current=hero.skillState?.tusk;
 if(!current)return;
 const now=match.frame*50000;
 for(const entry of current.shards)while(!entry.complete&&entry.nextUs<=now){
  const atUs=entry.nextUs;
  entry.nextUs+=ability(match,0).periodUs;
  shardStep(match,hero,entry,atUs);
 }
 current.shards=current.shards.filter(entry=>!entry.complete);
 while(current.snowball&&current.snowball.nextUs<=now)snowStep(match,hero,current.snowball,current.snowball.nextUs);
 for(const entry of current.sigils)updateSigil(match,hero,entry);
 current.sigils=current.sigils.filter(entry=>!entry.complete);
 updatePunch(match,hero,current,now);
 for(const entry of current.effects){
  const target=match.units.get(entry.target);
  if(target){entry.x=target.x;entry.y=target.y;}
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}
function onUnitDeath(match,killer,unit){
 for(const hero of match.players){
  const current=hero?.skillState?.tusk;
  if(!current)continue;
  for(const entry of current.sigils)if(entry.unit===unit.id)endSigil(match,hero,entry);
  current.sigils=current.sigils.filter(entry=>!entry.complete);
  if(current.snowball&&(unit===hero||unit.id===current.snowball.ball))unload(match,hero,current.snowball,unit);
  for(const entry of current.lifts)if(entry.target===unit.id){
   if(entry.fly)setFlyHeight(match,unit,defaultFlyHeight(match,unit));
   release(match,hero,entry.effect);
   entry.complete=true;
  }
 }
}

export const tuskKit={
 target(slot){return ["point","unit","none","none",null,"none"][slot];},
 abilityAvailable(match,hero,slot){
  const entry=hero.skillState?.tusk?.snowball;
  return slot===5?Boolean(entry&&!entry.rolling):!entry;
 },
 canCast(match,hero,slot,target){
  if(slot===1)return alive(target)&&target.team!==hero.team&&!target.invulnerable&&!classified(match,target,"structure")&&!isMagicImmune(match,target)&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target);
  return !target&&[0,2,3,5].includes(slot);
 },
 controlOrder(match,hero,order){
  const entry=hero.skillState?.tusk?.snowball;
  if(!entry||["learn","sell","buy"].includes(order.type))return;
  if(order.type!=="cast"||order.arg!==5||entry.rolling)return false;
  if(!order.target)return;
  const target=match.units.get(order.target);
  if(!smartTargetOrder(match,hero,target)||isPaused(match,hero)||hero.stunUntil>match.frame)return false;
  load(match,hero,entry,target);
  return true;
 },
 smartTargetOrder,
 onCast(match,hero,order,rank){
  if(order.arg===0)shards(match,hero,order);
  else if(order.arg===1)snowball(match,hero,match.units.get(order.target));
  else if(order.arg===2)sigil(match,hero,rank);
  else if(order.arg===3)arm(match,hero);
  else if(order.arg===5)launch(match,hero,state(hero).snowball,match.frame*50000);
 },
 onAttackStart:attackStart,
 onAttackRoll:attackRoll,
 onDamage:punchDamage,
 onTick,
 onUnitDeath,
 modifyUnitStats(match,hero,unit,stats){
  if(unit.ownerHeroId!==hero.id)return stats;
  const speed=unit.skillState?.tuskSpeed,scale=unit.skillState?.tuskScale;
  return speed||scale?{...stats,speed:speed??stats.speed,modelScaleBasisPoints:scale??stats.modelScaleBasisPoints}:stats;
 },
 aiOrder(match,hero,target){
  if(match.canCast(hero,5))return {actor:hero.actor,type:"cast",arg:5,target:0};
  if(!alive(target)||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  for(const slot of [3,2,1,0]){
   if(!match.canCast(hero,slot,slot===1?target:undefined))continue;
   if(!within(hero,target,slot===3?400:slot===2?ability(match,2).radius:match.rank(hero,slot).castRange))continue;
   if(slot===0)return {actor:hero.actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   return {actor:hero.actor,type:"cast",arg:slot,target:slot===1?target.id:0};
  }
  return null;
 },
 visuals,
};
