import {uniformDraw}from "../evasion.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility}from "../spell-protection.mjs";

const randomScale=8388608;

export function learnHeadshot(match,hero,slot){
 if(slot!==1||hero.skills[1]!==1||hero.illusion||hero.isIllusion||match.hero(hero.actor)!==hero)return;
 hero.skillState.headshot??={gateUntil:0,watches:[],removals:[]};
}

function expireGate(match,hero,state,profile){
 if(state.gateUntil&&state.gateUntil<=match.frame){
  hero.skillState.nativeIntegers[profile.gateKey]=profile.gateExpired;
  state.gateUntil=0;
 }
}

export function watchHeadshot(match,source,target){
 const state=source.skillState?.headshot;
 if(!state||source.illusion||source.isIllusion||match.hero(source.actor)!==source||!source.skills[1])return;
 const profile=match.data.abilities.A03S.headshot;
 expireGate(match,source,state,profile);
 const gate=source.skillState.nativeIntegers?.[profile.gateKey]??source.nativeIntegers?.[profile.gateKey];
 if(gate===profile.gateActive||target.kind==="structure"||target.structure||match.blueprint(target).unitTypes?.includes("structure"))return;
 const marker=profile.excludedMarker;
 const level=target.skillState?.nativeAbilityLevels?.[marker]??target.nativeAbilityLevels?.[marker]??target.abilityLevels?.[marker];
 if(level===undefined?hasUnitAbility(match,target,marker):level>0)return;
 const chance=match.rank(source,1).chanceBasisPoints;
 if(uniformDraw(match,randomScale)*10000>=chance*randomScale)return;
 source.skillState.nativeIntegers??={};
 source.skillState.nativeIntegers[profile.gateKey]=profile.gateActive;
 state.gateUntil=match.frame+ticks(profile.gateMs);
 state.watches.push({target:target.id,until:match.frame+ticks(profile.watchMs)});
}

function slow(match,source,target,rank,profile){
 const values=target.skillState??={};
 const markers=values.buffs??=[];
 for(const id of [profile.book,profile.aura,profile.buff,profile.marker])if(!markers.includes(id))markers.push(id);
 const entries=values.slows??=[];
 const until=match.frame+ticks(profile.removeMs);
 const current=entries.find(entry=>entry.buff===profile.buff);
 if(current)current.until=Math.min(current.until,until);
 else entries.push({source:source.id,ability:profile.aura,buff:profile.buff,stackGroup:profile.buff,
  moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints,until});
 source.skillState.headshot.removals.push({target:target.id,dueMs:match.frame*50+profile.removeMs});
}

export function triggerHeadshot(match,source,target,amount){
 const state=source.skillState?.headshot;
 if(!state?.watches.length||amount<=0||match.hero(source.actor)!==source)return;
 let hits=0;
 for(const watch of state.watches)if(watch.target===target.id&&watch.until>match.frame)hits++;
 if(!hits)return;
 state.watches=state.watches.filter(watch=>watch.target!==target.id&&watch.until>match.frame);
 const profile=match.data.abilities.A03S.headshot;
 for(let i=0;i<hits;i++){
  const rank=match.rank(source,1);
  source.skillState.headshotUntilMs=match.frame*50+rank.durationMs;
  match.damage(source,target,rank.damage*100,rank.damageType,profile.damageProfile);
  if(target.hp<=0||target.removed)break;
  if(!profile.excludedSlows.includes(match.blueprint(target).id??target.key))slow(match,source,target,rank,profile);
 }
}

function removeSlow(target,profile){
 const values=target.skillState;
 if(!values)return;
 const ids=[profile.book,profile.aura,profile.buff,profile.marker];
 if(values.buffs)values.buffs=values.buffs.filter(id=>!ids.includes(id));
 if(values.slows)values.slows=values.slows.filter(entry=>entry.buff!==profile.buff);
 delete values.headshotUntilMs;
}

export function clearHeadshot(match,killer,target){
 const profile=match.data.abilities.A03S.headshot;
 if(!profile)return;
 for(const hero of match.players){
  const state=hero?.skillState?.headshot;
  if(state?.removals.length)state.removals=state.removals.filter(entry=>entry.target!==target.id);
 }
 if(target.skillState?.slows?.some(entry=>entry.buff===profile.buff)||target.skillState?.buffs?.includes?.(profile.book))removeSlow(target,profile);
}

export function updateHeadshot(match,hero){
 const state=hero.skillState?.headshot;
 if(!state)return;
 const profile=match.data.abilities.A03S.headshot;
 expireGate(match,hero,state,profile);
 while(state.watches[0]?.until<=match.frame)state.watches.shift();
 while(state.removals[0]?.dueMs<=match.frame*50){
  const {target:id,dueMs}=state.removals.shift();
  const target=match.units.get(id);
  if(!target)continue;
  if(target.hp<=0||(target.skillState?.headshotUntilMs??0)<dueMs)removeSlow(target,profile);
  else{
   const entry=target.skillState?.slows?.find(value=>value.buff===profile.buff);
   if(entry)entry.until=Number.MAX_SAFE_INTEGER;
  }
 }
}
