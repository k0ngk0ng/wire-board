import {fixed,distance}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyPause,removePause,setFlyHeight,defaultFlyHeight}from "../status.mjs";
import {applyDisarm}from "../disarm.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";

function ability(match,slot){
 return match.data.abilities[match.data.heroes.batrider.abilities[slot]];
}

function state(hero){
 hero.skillState??={};
 return hero.skillState.batrider??={sequence:0,oil:[],effects:[],shots:[],pushes:[],fires:[],formUntil:0,heightAt:0,lasso:null};
}

function mark(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function setInteger(unit,key,value){
 unit.skillState??={};
 unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function squared(a,b){
 const x=a.x-b.x,y=a.y-b.y;
 return x*x+y*y;
}

function within(a,b,radius){
 return squared(a,b)<=(radius*fixed)**2;
}

function blocked(match,point){
 return ability(match,1).blockedRects.some(([left,bottom,right,top])=>point.x>=left&&point.x<=right&&point.y>=bottom&&point.y<=top);
}

function victim(match,hero,target){
 if(!target||target.team===hero.team||target.hp<=0||target.kind==="structure"||target.removed)return false;
 const definition=ability(match,0),native=match.blueprint(target);
 if(native.unitTypes?.includes("structure")||native.targetTypes?.includes("structure")||hasUnitAbility(match,target,definition.excludeId)||isLocustUnit(match,target))return false;
 return !target.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id??target.key);
}

function burst(match,hero,point,art,slot,sequence=art.sequence){
 const current=state(hero);
 current.effects.push({
  serial:++current.sequence,slot,model:art.model,sequence,target:point.id??0,attachment:art.attachment,
  begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs),x:point.x,y:point.y,
 });
}

function clearOil(match,entry){
 const target=match.units.get(entry.target),definition=ability(match,0);
 entry.done=true;
 if(!target)return;
 remove(target,entry.slowId);remove(target,definition.buff.id);
 setInteger(target,definition.stackKey,0);
 delete target.skillState.turnRateBasisPoints;
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.ability!==definition.id);
}

function oilStack(match,hero,target,rank){
 const current=state(hero),definition=ability(match,0);
 let entry=current.oil.find(value=>value.target===target.id&&!value.done);
 if(!entry){
  entry={target:target.id,stacks:0,next:match.frame+ticks(definition.turnPollMs)};
  current.oil.push(entry);
 }
 if(entry.slowId)remove(target,entry.slowId);
 entry.stacks=Math.min(definition.stackLimit,entry.stacks+1);
 entry.until=match.frame+ticks(definition.durationMs);
 const slow=rank.stacks[entry.stacks-1];
 entry.slowId=slow.id;
 mark(target,slow.id);mark(target,definition.buff.id);
 setInteger(target,definition.stackKey,entry.stacks);
 target.skillState.turnRateBasisPoints=definition.turnRateBasisPoints;
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.ability!==definition.id);
 target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff.id,moveBasisPoints:slow.slowBasisPoints,until:entry.until});
 burst(match,hero,target,definition.buff,0);
 if(target.kind==="hero"){
  const text=definition.floatingText;
  match.emit("napalmStack",{source:hero.id,target:target.id,skill:0,textTarget:target.id,text:entry.stacks+"!",floatingText:text,audienceTeam:hero.team,observers:true});
 }
}

function napalm(match,hero,order,rank){
 const point=worldPoint(order.x,order.y),definition=ability(match,0);
 for(const target of match.units.values()){
  if(within(point,target,definition.radius)&&victim(match,hero,target)&&!isMagicImmune(match,target))oilStack(match,hero,target,rank);
 }
 match.reveal(hero,point,definition.visionRadius,definition.visionMs,{ability:definition.id});
 for(const [x,y] of definition.offsets)burst(match,hero,{x:point.x+x*fixed,y:point.y+y*fixed},definition.effect,0);
}

function amplify(match,hero,target,amount,context){
 const current=hero.skillState?.batrider;
 if(!current?.oil.length||!hero.skills[0])return;
 const definition=ability(match,0);
 if(!context.firefly&&(amount<=definition.minimumExclusive||context.ignoreNapalm))return;
 const entry=current.oil.find(value=>value.target===target.id&&!value.done&&!value.applying&&value.until>match.frame);
 if(!entry)return;
 const rank=definition.levels[hero.skills[0]-1];
 let raw=rank.damageHundredths*entry.stacks;
 if(context.firefly)raw=Math.floor(raw*definition.fireflyFactor/10000);
 if(target.kind!=="hero")raw=Math.floor(raw*definition.nonHeroFactor/10000);
 entry.applying=true;
 burst(match,hero,target,definition.burn,0,"death");
 const damage=match.damage(hero,target,raw,"magic",definition.damageProfile);
 entry.applying=false;
 match.emit("napalmBurn",{source:hero.id,target:target.id,skill:0,stacks:entry.stacks,raw,amount:damage,firefly:Boolean(context.firefly)});
}

function spawn(match,hero,definition,key,point){
 const proxy=match.spawnSummoned(hero,match.data.summonedUnits[definition[key]],[point.x/fixed,point.y/fixed],{ability:definition.id,controllable:false});
 proxy.idleAggro=false;
 return proxy;
}

function flamebreak(match,hero,order,rank){
 const definition=ability(match,1),point=worldPoint(order.x,order.y),angle=Math.atan2(point.y-hero.y,point.x-hero.x);
 const proxy=spawn(match,hero,definition,"missile",hero);
 proxy.facing=Math.round(angle*1000);
 state(hero).shots.push({
  unit:proxy.id,rank:rank.rank,steps:0,point,nextMs:match.frame*50+definition.periodMs,
  dx:Math.round(Math.cos(angle)*definition.step*fixed),dy:Math.round(Math.sin(angle)*definition.step*fixed),
 });
}

function detonate(match,hero,shot,definition,atMs){
 const current=state(hero),rank=definition.levels[shot.rank-1],point=shot.point;
 const targets=[...match.units.values()].filter(target=>within(target,point,definition.radius)&&victim(match,hero,target)&&!isMagicImmune(match,target));
 for(const target of targets){
  const angle=Math.atan2(target.y-point.y,target.x-point.x);
  const total=Math.max(definition.minimumPush*fixed,definition.pushRadius*fixed-Math.round(Math.sqrt(squared(target,point))));
  const entry={
   target:target.id,steps:0,nextMs:atMs+definition.pushMs,x:target.x,y:target.y,
   dx:Math.round(total*Math.cos(angle)),dy:Math.round(total*Math.sin(angle)),
  };
  current.pushes.push(entry);
  match.damage(hero,target,rank.damageHundredths,"magic",definition.damageProfile);
 }
 shot.done=true;
 match.killNoReward(null,match.units.get(shot.unit),"flamebreak-impact");
 match.emit("flamebreakImpact",{source:hero.id,skill:1,rank:shot.rank,x:point.x,y:point.y,steps:shot.steps,victims:targets.length});
}

function advanceShot(match,hero,shot,definition){
 const proxy=match.units.get(shot.unit);
 if(!proxy?.hp){shot.done=true;return;}
 const [left,bottom,right,top]=definition.mapBounds;
 const atMs=shot.nextMs;
 shot.steps++;
 shot.nextMs+=definition.periodMs;
 proxy.x=Math.max(left*fixed,Math.min(right*fixed,proxy.x+shot.dx));
 proxy.y=Math.max(bottom*fixed,Math.min(top*fixed,proxy.y+shot.dy));
 if(squared(proxy,shot.point)<(definition.finishBelow*fixed)**2||shot.steps>definition.lastStep)detonate(match,hero,shot,definition,atMs);
}

function endPush(match,entry,definition){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target);
 if(target)match.killTreesInSquare(target.x,target.y,definition.treeRadius);
}

function advancePush(match,entry,definition){
 const target=match.units.get(entry.target);
 if(!target?.hp||entry.steps>=definition.pushCount){endPush(match,entry,definition);return;}
 const step=value=>Math.round(value*(entry.steps+1)/definition.pushDivisor)-Math.round(value*entry.steps/definition.pushDivisor);
 const point={x:entry.x+step(entry.dx),y:entry.y+step(entry.dy)};
 entry.steps++;
 entry.nextMs+=definition.pushMs;
 if(!blocked(match,point)){entry.x=point.x;entry.y=point.y;}
 if(target.kind==="hero")match.transport(target,entry.x,entry.y);
 else{target.x=entry.x;target.y=entry.y;}
 match.unitBodies.invalidate();
 match.vision.updated=-1;
}

function firefly(match,hero,rank){
 const current=state(hero),definition=ability(match,2);
 current.formUntil=match.frame+ticks(rank.durationMs);
 current.fires.push({begin:match.frame,step:0,points:[{x:hero.x,y:hero.y,begin:match.frame}]});
 mark(hero,definition.buff.id);
 setFlyHeight(match,hero,definition.form.defaultFlyHeight);
 match.unitBodies.invalidate();
 match.vision.updated=-1;
}

function land(match,hero){
 const current=state(hero),definition=ability(match,2);
 current.formUntil=0;
 remove(hero,definition.buff.id);
 setFlyHeight(match,hero,defaultFlyHeight(match,hero));
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 if(hero.hp>0&&!match.nav.walkable(hero.x/fixed,hero.y/fixed))match.transport(hero,hero.x,hero.y);
}

function pulse(match,hero,fire,definition){
 const targets=[];
 for(const target of match.units.values()){
  if(target.hp<=0||target.team===hero.team||!fire.points.some(point=>within(point,target,definition.radius)))continue;
  if(victim(match,hero,target))targets.push(target);
 }
 if(!targets.length)return;
 const rank=definition.levels[hero.skills[2]-1];
 const proxy=spawn(match,hero,definition,"proxy",{x:0,y:0});
 mark(proxy,definition.helperAbility);
 proxy.skillState.nativeAbilityLevels={[definition.helperAbility]:rank.rank};
 let amount=0;
 for(const target of targets)amount+=match.damage(hero,target,rank.damageHundredths,"magic",{...definition.damageProfile,firefly:true});
 match.emit("fireflyPulse",{source:hero.id,skill:2,rank:rank.rank,step:fire.step,victims:targets.length,amount});
}

function advanceFlight(match,hero,current){
 const definition=ability(match,2);
 if(current.formUntil&&current.formUntil<=match.frame)land(match,hero);
 if(current.heightAt&&current.heightAt<=match.frame){
  current.heightAt+=ticks(definition.heightPollMs);
  if(hero.hp>0)setFlyHeight(match,hero,defaultFlyHeight(match,hero));
 }
 for(const fire of current.fires){
  fire.step++;
  if(fire.step>definition.lastStep){fire.done=true;continue;}
  if(!within(hero,fire.points.at(-1),definition.newFireAbove))fire.points.push({x:hero.x,y:hero.y,begin:match.frame});
  if(fire.step%definition.pulseEvery===0)pulse(match,hero,fire,definition);
  if(hero.x!==fire.treeX||hero.y!==fire.treeY||match.destructibles.epoch!==fire.treeEpoch){
   match.killTreesInSquare(hero.x,hero.y,definition.treeRadius);
   fire.treeX=hero.x;fire.treeY=hero.y;fire.treeEpoch=match.destructibles.epoch;
  }
 }
 current.fires=current.fires.filter(entry=>!entry.done);
}

function loopSound(hero,entry){
 return {key:"batriderLasso",source:hero.id,target:entry.target,token:entry.token,skill:3,loop:true,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)};
}

function releaseLeash(match,hero,entry,definition){
 if(!entry.held)return;
 entry.held=false;
 const target=match.units.get(entry.target);
 if(target){
  removePause(match,target,entry.token);
  remove(target,definition.targetBuff);
 }
 match.emit("skillSoundStop",{...loopSound(hero,entry),loop:false});
}

function endLasso(match,hero,reason){
 const current=state(hero),entry=current.lasso;
 if(!entry)return;
 current.lasso=null;
 const definition=ability(match,3),target=match.units.get(entry.target);
 releaseLeash(match,hero,entry,definition);
 match.killNoReward(null,match.units.get(entry.unit),"lasso-"+reason);
 hero.skillState.disarms=(hero.skillState.disarms??[]).filter(value=>value.ability!==definition.id||value.source!==hero.id);
 const count=Math.max(0,(hero.skillState.nativeIntegers[definition.disarmKey]??1)-1);
 setInteger(hero,definition.disarmKey,count);
 if(!count)remove(hero,definition.disarmId);
 if(target){
  target.pathingDisabled=entry.previousPathing;
  match.killTreesInSquare(target.x,target.y,definition.treeRadius);
  match.unitBodies.invalidate();
 }
 match.emit("lassoEnd",{source:hero.id,target:entry.target,skill:3,reason});
}

function lasso(match,hero,target,rank){
 const current=state(hero),definition=ability(match,3);
 if(!target||captureSpellBlock(match,hero,target,3)||match.blueprint(target).id===definition.blockedTarget)return;
 if(current.lasso)endLasso(match,hero,"recast");
 const proxy=spawn(match,hero,definition,"proxy",hero);
 mark(proxy,definition.leash);mark(proxy,definition.soundBuff);
 proxy.skillState.nativeAbilityLevels={[definition.leash]:rank.rank};
 const token=`batrider:${hero.id}:lasso:${++current.sequence}`;
 const entry={
  token,unit:proxy.id,target:target.id,begin:match.frame,until:match.frame+ticks(rank.durationMs),
  x:hero.x,y:hero.y,previousPathing:Boolean(target.pathingDisabled),held:true,
 };
 current.lasso=entry;
 proxy.pathingDisabled=true;
 target.pathingDisabled=true;
 match.clearOrder(target,"lasso");
 applyPause(match,target,{source:hero.id,ability:definition.leash,token});
 mark(target,definition.targetBuff);
 applyDisarm(match,hero,rank.durationMs+definition.periodMs,"",{source:hero.id,ability:definition.id,allowMagicImmune:true,allowInvulnerable:true});
 mark(hero,definition.disarmId);
 setInteger(hero,definition.disarmKey,(hero.skillState.nativeIntegers?.[definition.disarmKey]??0)+1);
 match.emit("skillSound",loopSound(hero,entry));
 match.unitBodies.invalidate();
}

function advanceLasso(match,hero,entry){
 const definition=ability(match,3),target=match.units.get(entry.target),proxy=match.units.get(entry.unit);
 if(!target?.hp||!hero.hp||!proxy?.hp){endLasso(match,hero,"death");return;}
 if(match.frame>entry.until){endLasso(match,hero,"expired");return;}
 if(match.frame===entry.until)releaseLeash(match,hero,entry,definition);
 proxy.x=hero.x;proxy.y=hero.y;
 if(!within(hero,entry,definition.breakAbove)){endLasso(match,hero,"distance");return;}
 entry.x=hero.x;entry.y=hero.y;
 if(within(hero,target,definition.dragAbove))return;
 const angle=Math.atan2(target.y-hero.y,target.x-hero.x);
 const offset=definition.dragAbove*fixed;
 const point={x:hero.x+Math.round(Math.cos(angle)*offset),y:hero.y+Math.round(Math.sin(angle)*offset)};
 if(blocked(match,point))return;
 target.x=point.x;target.y=point.y;
 match.unitBodies.invalidate();
 match.vision.updated=-1;
}

function lassoTarget(match,hero,target){
 return Boolean(target&&target.hp>0&&target.team!==hero.team&&!target.invulnerable&&target.kind!=="structure"&&isOrganicUnit(match,target)&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target));
}

export const batriderKit={
 target(slot){return ["point","point","none","unit"][slot];},
 canCast(match,hero,slot,target){
  if(slot===3)return lassoTarget(match,hero,target);
  if(slot===2)return !target&&!(hero.skillState?.batrider?.formUntil>match.frame);
  return !target&&(slot===0||slot===1);
 },
 unitDefinition(match,hero,base){
  if(!hero.hp||!(hero.skillState?.batrider?.formUntil>match.frame))return base;
  const form=ability(match,2).form;
  return {...base,id:form.id,movementType:form.movementType,defaultFlyHeight:form.defaultFlyHeight,defaultFlyHeightFixed:form.defaultFlyHeightFixed};
 },
 onLearn(match,hero,slot){
  if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion)state(hero).heightAt=match.frame+ticks(ability(match,2).heightPollMs);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)napalm(match,hero,order,rank);
  else if(order.arg===1)flamebreak(match,hero,order,rank);
  else if(order.arg===2)firefly(match,hero,rank);
  else if(order.arg===3)lasso(match,hero,match.units.get(order.target),rank);
 },
 lifeDamageContext(match,source,target,raw,amount,type,options){
  return {firefly:Boolean(options.firefly),ignoreNapalm:Boolean(options.ignoreNapalm)};
 },
 onBeforeLifeDamage(match,source,target,amount,type,context){
  if(source.key==="batrider")amplify(match,source,target,amount,context);
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.batrider;
   if(!current)continue;
   for(const entry of current.oil)if(entry.target===victim.id&&!entry.done)clearOil(match,entry);
   for(const entry of current.pushes)if(entry.target===victim.id)endPush(match,entry,ability(match,1));
   if(current.formUntil&&victim.id===hero.id)land(match,hero);
   if(current.lasso&&(hero.id===victim.id||current.lasso.target===victim.id||current.lasso.unit===victim.id))endLasso(match,hero,"death");
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.batrider;
  if(!current)return;
  const oil=ability(match,0),blast=ability(match,1);
  for(const entry of current.oil){
   if(entry.done)continue;
   const target=match.units.get(entry.target);
   if(!target?.hp||entry.until<=match.frame){clearOil(match,entry);continue;}
   if(entry.next<=match.frame){
    entry.next+=ticks(oil.turnPollMs);
    target.skillState.turnRateBasisPoints=oil.turnRateBasisPoints;
   }
  }
  current.oil=current.oil.filter(entry=>!entry.done);
  for(const shot of current.shots)while(!shot.done&&shot.nextMs<=match.frame*50)advanceShot(match,hero,shot,blast);
  current.shots=current.shots.filter(entry=>!entry.done);
  for(const entry of current.pushes)while(!entry.done&&entry.nextMs<=match.frame*50)advancePush(match,entry,blast);
  current.pushes=current.pushes.filter(entry=>!entry.done);
  if(current.heightAt||current.fires.length)advanceFlight(match,hero,current);
  if(current.lasso)advanceLasso(match,hero,current.lasso);
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||hero.skillState?.batrider?.lasso)return null;
  const actor=hero.actor??hero.team,gap=distance(hero,target);
  if(match.canCast(hero,3,target)&&gap<=match.rank(hero,3).castRange)return {actor,type:"cast",arg:3,target:target.id};
  if(!victim(match,hero,target)||isMagicImmune(match,target))return null;
  if(match.canCast(hero,0)&&gap<=match.rank(hero,0).castRange)return {actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,2)&&gap<=ability(match,2).radius)return {actor,type:"cast",arg:2};
  if(match.canCast(hero,1)&&gap<=match.rank(hero,1).castRange)return {actor,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 audioLoops(match,hero){
  const entry=hero.skillState?.batrider?.lasso;
  return entry?.held?[loopSound(hero,entry)]:[];
 },
 visuals(match,hero){
  const current=hero.skillState?.batrider,result=[];
  if(!current)return result;
  for(const entry of current.effects){
   const target=match.units.get(entry.target),ground=!target||target.hp<=0;
   result.push({
    kind:ground?"ground":"attachment",key:`batrider:${hero.id}:burn:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,
    model:entry.model,attachment:entry.attachment,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0,
   });
  }
  for(const fire of current.fires)for(const [index,point] of fire.points.entries()){
   const art=ability(match,2).trail;
   result.push({kind:"ground",key:`batrider:${hero.id}:fire:${fire.begin}:${index}`,source:hero.id,target:0,skill:2,model:art.model,sequence:art.sequence,loop:true,...point,deathOnRemove:true});
  }
  const entry=current.lasso;
  if(entry){
   const definition=ability(match,3),art=definition.effect,target=match.units.get(entry.target),settings=definition.lightning;
   if(!target)return result;
   const born=entry.begin+ticks(art.nativeSequences.birth.durationMs),sustained=match.frame>=born;
   result.push({
    kind:"attachment",key:entry.token+(sustained?":stand":":birth"),source:hero.id,target:target.id,skill:3,model:art.model,attachment:art.attachment,
    begin:sustained?born:entry.begin,sequence:sustained?"stand":art.sequence,loop:sustained,deathOnRemove:sustained,
   });
   const proxy=match.units.get(entry.unit);
   if(entry.held&&proxy)result.push({
    kind:"lightning",key:entry.token+":leash",source:hero.id,target:target.id,skill:3,type:settings.type,texture:settings.texture,settings,
    x:proxy.x,y:proxy.y,tx:target.x,ty:target.y,sourceHeight:defaultFlyHeight(match,proxy),targetHeight:match.blueprint(target).weaponVisual.impactZ,
    begin:entry.begin,until:entry.until,
   });
  }
  return result;
 },
};
