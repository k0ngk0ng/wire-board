import {fixed}from "../navigation.mjs";
import {worldPoint}from "../simulation-units.mjs";
import {applyPause,removePause,applyStun,defaultFlyHeight,setFlyHeight}from "../status.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune}from "../spell-protection.mjs";

function squared(a,b){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy;
}

function classified(match,unit,kind){
 return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));
}

function eligible(match,hero,target,definition){
 if(target.hp<=0||target.team===hero.team||target.kind==="structure"||hasUnitAbility(match,target,definition.excludedMarker))return false;
 if(classified(match,target,"ancient")&&!definition.allowedAncientTypes.includes(match.blueprint(target).id??target.key))return false;
 const key=definition.excludedNativeIntegerKey;
 return !isMagicImmune(match,target)&&(target.skillState?.nativeIntegers?.[key]??target.nativeIntegers?.[key]??0)!==1;
}

export function castImpale(match,hero,order,rank,current,definition){
 const target=match.units.get(order.target),point=target??worldPoint(order.x,order.y),angle=Math.atan2(point.y-hero.y,point.x-hero.x);
 const dx=Math.round(Math.cos(angle)*1000000),dy=Math.round(Math.sin(angle)*1000000),skip=[];
 if(target&&captureSpellBlock(match,hero,target,0)&&!target.illusion&&!target.isIllusion)skip.push(target.id);
 current.waves.push({
  serial:++current.sequence,originX:hero.x,originY:hero.y,x:hero.x,y:hero.y,dx,dy,front:0,lastVisualX:hero.x,lastVisualY:hero.y,
  nextUs:match.frame*50000+definition.periodUs,damage:rank.damage,stunMs:rank.stunMs,hit:skip,complete:false,
 });
}

function beginLift(match,hero,target,wave,atUs,current,definition,effect){
 const serial=++current.sequence,token=`${hero.key}:${hero.id}:impale:${serial}`;
 const noFly=definition.lift.noFlyUnitTypes.includes(match.blueprint(target).id??target.key);
 const entry={
  serial,token,target:target.id,beginUs:atUs,nextUs:atUs+definition.lift.periodUs,evaluations:0,
  height:defaultFlyHeight(match,target),noFly,damage:wave.damage,stunMs:wave.stunMs,complete:false,
 };
 applyPause(match,target,{source:hero.id,ability:definition.id,token});
 effect(match,hero,target,0,definition.hitEffect,null,{x:target.x,y:target.y});
 current.lifts.push(entry);
 match.emit("impaleLift",{source:hero.id,target:target.id,skill:0,serial,sourceAtUs:atUs});
}

function waveStep(match,hero,wave,atUs,current,definition,effect){
 wave.front=Math.min(definition.length*fixed,wave.front+definition.stepFixed);
 wave.x=wave.originX+Math.round(wave.dx*wave.front/1000000);
 wave.y=wave.originY+Math.round(wave.dy*wave.front/1000000);
 const radiusSquared=(definition.radius*fixed)**2;
 for(const target of match.units.values()){
  if(squared(wave,target)>radiusSquared||wave.hit.includes(target.id)||!eligible(match,hero,target,definition))continue;
  wave.hit.push(target.id);
  beginLift(match,hero,target,wave,atUs,current,definition,effect);
 }
 if(squared(wave,{x:wave.lastVisualX,y:wave.lastVisualY})>=(definition.visualSpacing*fixed)**2){
  wave.lastVisualX=wave.x;wave.lastVisualY=wave.y;
  effect(match,hero,hero,0,definition.trailEffect,null,{x:wave.x,y:wave.y});
 }
 wave.complete=wave.front===definition.length*fixed;
}

function land(match,hero,entry,definition){
 const target=match.units.get(entry.target);
 entry.complete=true;
 if(!target)return;
 removePause(match,target,entry.token);
 if(!entry.noFly)setFlyHeight(match,target,defaultFlyHeight(match,target));
 const admitted=!isMagicImmune(match,target);
 const amount=admitted?match.damage(hero,target,entry.damage*100,"magic",definition.nativeDamageProfile):0;
 if(admitted&&!classified(match,target,"mechanical"))applyStun(match,target,entry.stunMs,definition.stun.buff.id);
 match.emit("impaleLand",{
  source:hero.id,target:target.id,skill:0,serial:entry.serial,evaluation:entry.evaluations,
  sourceAtUs:entry.beginUs+definition.lift.periodUs*entry.evaluations,damage:entry.damage,amount,stunMs:entry.stunMs,
 });
}

export function advanceImpale(match,hero,current,definition,effect){
 const nowUs=match.frame*50000;
 for(const wave of current.waves)while(!wave.complete&&wave.nextUs<=nowUs){
  const atUs=wave.nextUs;
  wave.nextUs+=definition.periodUs;
  waveStep(match,hero,wave,atUs,current,definition,effect);
 }
 current.waves=current.waves.filter(value=>!value.complete);
 for(const entry of current.lifts)while(!entry.complete&&entry.nextUs<=nowUs){
  entry.nextUs+=definition.lift.periodUs;
  entry.evaluations++;
  if(entry.evaluations>=definition.lift.landingEvaluation){
   land(match,hero,entry,definition);
   break;
  }
  if(!entry.noFly){
   entry.height=definition.lift.heightBase-(entry.evaluations-definition.lift.apexEvaluation)**2;
   const target=match.units.get(entry.target);
   if(target)setFlyHeight(match,target,entry.height);
  }
 }
 current.lifts=current.lifts.filter(value=>!value.complete);
}
