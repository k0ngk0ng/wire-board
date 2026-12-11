import {ticks}from "./simulation-units.mjs";

function profileFor(match,unit){
 const definition=unit.definition??match.blueprint(unit),profile=match.data.globalEntry??definition.globalEntryProfile;
 return profile?.schema===1&&profile.unitTypes.includes(definition.id??unit.key)?profile:null;
}

function inside(unit,profile){const [left,bottom,right,top]=profile.rect.boundsFixed256;return unit.x>=left&&unit.x<=right&&unit.y>=bottom&&unit.y<=top;}

export function applyTimedLife(match,unit,durationMs,buff="",options={}){
 if(!unit||!Number.isSafeInteger(durationMs)||durationMs<=0||typeof buff!=="string")return false;const until=match.frame+ticks(durationMs);if(!Number.isSafeInteger(until))return false;
 unit.expires=until;unit.skillState??={};unit.skillState.nativeTimedLife={source:options.source??"script",buff,durationMs,begin:match.frame,until};
 if(buff){unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(buff))unit.skillState.buffs.push(buff);}return true;
}

export function applyGlobalEntry(match,unit){
 const profile=profileFor(match,unit);if(!profile||match.globalEntryRegistered===false||!inside(unit,profile))return false;
 unit.skillState??={};unit.skillState.globalEntry??={trigger:profile.trigger,inside:true,applications:0,lastAppliedFrame:0,lastActions:[]};const state=unit.skillState.globalEntry;state.lastActions=[];
 for(const action of profile.actions){
  if(action.kind==="hidden")unit.hidden=action.value;
  else if(action.kind==="pathing")unit.pathingDisabled=!action.value;
  else if(action.kind==="invulnerable")unit.invulnerable=action.value;
  else if(action.kind==="timedLife")applyTimedLife(match,unit,action.durationMs,action.buff,{source:"AG2"});
  else throw Error("Unknown original global unit entry action");
  state.lastActions.push(action.kind);
 }
 state.inside=true;state.applications++;state.lastAppliedFrame=match.frame;match.unitBodies?.invalidate();if(match.vision){match.vision.updated=-1;match.vision.update(match,true);}return true;
}

export function updateUnitEntry(match,unit){
 const profile=profileFor(match,unit);if(!profile)return false;unit.skillState??={};unit.skillState.globalEntry??={trigger:profile.trigger,inside:false,applications:0,lastAppliedFrame:0,lastActions:[]};
 const state=unit.skillState.globalEntry,entered=inside(unit,profile),previous=state.inside;state.inside=entered;
 return entered&&!previous?applyGlobalEntry(match,unit):false;
}

export function updateGlobalEntries(match){for(const unit of match.units.values())updateUnitEntry(match,unit);}
