import {ticks}from "./simulation-units.mjs";

const unitsPerHour=400,period=24*unitsPerHour,dawn=6*unitsPerHour,dusk=18*unitsPerHour;

function validFrame(value){return Number.isSafeInteger(value)&&value>=0;}
function validPhase(value){return validFrame(value)&&value<period;}
function wrapped(value){return (value%period+period)%period;}

function naturalTime(match,frame){
 const opening=match.draft?.opening;
 if(opening&&frame<opening.waveAt){
  const rule=match.data.rules.setupModes.opening;
  return wrapped(dawn+Math.floor((frame-match.started)*rule.dayScaleMilli/rule.waveScaleMilli));
 }
 return wrapped(dawn+frame%period-(opening?.waveAt??match.started??0)%period);
}

export function solarTimeAt(match){
 const clock=match.solarClock;
 if(!clock)return naturalTime(match,match.frame);
 if(match.frame<clock.until)return clock.overrideTime;
 return wrapped(clock.baseTime+match.frame%period-clock.until%period);
}

export function isSolarNight(time){return time<dawn||time>=dusk;}

export function solarSightChanged(match){
 const clock=match.solarClock;
 if(clock&&match.frame<clock.until)return false;
 if(clock&&match.frame===clock.until)return isSolarNight(clock.baseTime)!==isSolarNight(clock.overrideTime);
 const phase=solarTimeAt(match);
 return phase===dawn||phase===dusk;
}

export function timeOverrideFor(match,source){
 const clock=match.solarClock;
 if(!clock||clock.source!==source||clock.until<=match.frame)return null;
 return {phase:isSolarNight(clock.overrideTime)?"night":"day",begin:clock.begin,until:clock.until};
}

export function setTimeOverride(match,{durationMs,hour,source}){
 if(!validFrame(match.frame)||!Number.isSafeInteger(durationMs)||durationMs<=0||!Number.isInteger(hour)||hour<0||hour>=24||!Number.isSafeInteger(source)||source<=0)
  throw Error("Invalid original time-of-day override");
 const until=match.frame+ticks(durationMs);
 if(!validFrame(until))throw Error("Time-of-day override exceeds the supported frame range");
 const previous=match.solarClock;
 const baseTime=previous&&previous.until>match.frame?previous.baseTime:solarTimeAt(match);
 match.solarClock={begin:match.frame,until,source,baseTime,overrideTime:hour*unitsPerHour};
 match.vision?.update?.(match,true);
 return match.solarClock;
}

export function restoreSolarClock(checkpoint,players){
 if(Object.hasOwn(checkpoint,"solarClock")){
  const clock=checkpoint.solarClock;
  if(clock===null)return null;
  if(!clock||!validFrame(clock.begin)||clock.begin>checkpoint.frame||!validFrame(clock.until)||clock.until<=clock.begin||!Number.isSafeInteger(clock.source)||clock.source<=0||!validPhase(clock.baseTime)||!validPhase(clock.overrideTime))
   throw Error("Invalid original time-of-day checkpoint");
  return {begin:clock.begin,until:clock.until,source:clock.source,baseTime:clock.baseTime,overrideTime:clock.overrideTime};
 }
 let active=null;
 for(const hero of players){
  if(!hero)continue;
  const luna=hero.skillState?.luna;
  const legacy=luna?{begin:luna.nightBegin,until:luna.nightUntil}:hero.skillState?.nightStalker?.darkness;
  if(!legacy||!validFrame(legacy.begin)||legacy.begin>checkpoint.frame||!validFrame(legacy.until)||legacy.until<=checkpoint.frame)continue;
  if(!active||legacy.begin>=active.begin)active={begin:legacy.begin,until:legacy.until,source:hero.id,baseTime:naturalTime(checkpoint,legacy.until),overrideTime:0};
 }
 return active;
}
