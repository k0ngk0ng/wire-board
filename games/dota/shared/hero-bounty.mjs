import {bountyFeedback}from "./combat-feedback.mjs";
import {fixed}from "./navigation.mjs";
import {scriptExperience}from "./experience.mjs";
import {ticks}from "./simulation-units.mjs";

function heroOwner(match,unit){
 if(!unit)return null;
 const owner=unit.kind==="hero"?unit:match.units.get(unit.ownerHeroId??unit.owner)??match.hero(unit.ownerActor);
 return owner?.kind==="hero"&&owner.team===unit.team&&match.hero(owner.actor)===owner?owner:null;
}

function contributors(match,team,victim){
 const rule=match.data.topPanel.assists,history=match.recentHeroDamage;
 const latest=new Map();
 for(let i=history.length-1;i>=0&&i>=history.length-rule.maxEntries;i--){
  const record=history[i],actor=record[1];
  if((match.frame-record[0])*50>=rule.durationMs)break;
  if(record[2]!==(victim.actor??victim.ownerActor)||actor<0||latest.has(actor)||match.teamOf(actor)!==team)continue;
  latest.set(actor,record);
 }
 const players=match.players.filter(player=>player&&player.team===team&&latest.has(player.actor));
 return {players,latest};
}

export function payHeroAward(match,source,victim,actor,amount,reason){
 match.creditPlayerGold(actor,amount);
 const player=match.hero(actor);
 if(!player)return;
 const feedback=bountyFeedback(match,source,victim,player,amount);
 if(!feedback)return;
 const {kind,...event}=feedback;
 if(reason!=="heroKill"){
  Object.assign(event,{target:player.id,textTarget:player.id,x:player.x/fixed,y:player.y/fixed,origin:"recipient-captured"});
  event.effect.attachment="overhead";
  if(player.hp<=50)event.effect.model="";
 }
 match.emit(kind,{...event,reason});
}

function share(match,source,victim,actors,amount,reason){
 if(!actors.length)return;
 const gold=Math.floor(amount/actors.length);
 for(const actor of actors)payHeroAward(match,source,victim,actor,gold,reason);
}

export function updateKillAnnouncements(match){
 const pending=match.killAnnouncements.pending;
 while(pending.length&&pending[0].at<=match.frame){
  const {source,key,audienceTeam}=pending.shift();
  match.emit("skillSound",{source,key,global:true,...(audienceTeam===undefined?{}:{audienceTeam,observers:false})});
 }
}

function announceKill(match,team,killer,source){
 const rule=match.data.rules.killAnnouncements;
 if(!rule)return;
 const {teamKills,pending}=match.killAnnouncements;
 teamKills[1-team]=0;
 teamKills[team]++;
 const at=match.frame+ticks(rule.delayMs);
 if(teamKills[team]>=rule.teamThreshold)pending.push({at,source:source.id,key:"ownage",audienceTeam:team});
 if(!killer)return;
 const {streak,multiKill}=killer.skillState;
 if(streak>=3)match.emit("skillSound",{source:killer.id,key:rule.streak[Math.min(streak-3,rule.streak.length-1)],global:true});
 if(multiKill>=2)pending.push({at,source:killer.id,key:rule.multiple[Math.min(multiKill-2,rule.multiple.length-1)]});
}

function addKill(match,hero){
 const state=hero.skillState;
 hero.kills++;
 state.streak=(state.streak??0)+1;
 state.bestStreak=Math.max(state.bestStreak??0,state.streak);
 state.multiKill=state.multiKillUntil>match.frame?state.multiKill+1:1;
 state.multiKillUntil=match.frame+ticks(match.data.rules.killAnnouncements?.multiKillWindowMs??18000);
 if(state.multiKill===2)state.doubleKills=(state.doubleKills??0)+1;
 if(state.multiKill>=3)state.multiKills=(state.multiKills??0)+1;
}

export function settleHeroBounty(match,credited,victim,rawKiller=credited,actual=victim){
 const team=credited?.team;
 if(team!==0&&team!==1)return credited;
 let killer=heroOwner(match,credited);
 if(team===victim.team){
  if(killer?.skillState.multiKillUntil>match.frame)killer.skillState.multiKillUntil=match.frame+ticks(match.data.rules.killAnnouncements?.multiKillWindowMs??18000);
  return credited;
 }
 const {players,latest}=contributors(match,team,victim);
 if(!killer&&rawKiller&&players.length===1)killer=players[0];
 const final=killer??credited;
 const source=rawKiller?.team===team?rawKiller:final;
 const streak=victim.skillState.streak??0;
 const amount=200+9*actual.level+60*Math.max(0,Math.min(8,streak-2));
 match.factionKills[team]++;
 if(killer){
  addKill(match,killer);
  payHeroAward(match,source,actual,killer.actor,amount,"heroKill");
 }else{
  match.factionGold[team]+=amount;
  const actors=players.length?players.map(player=>player.actor):match.playerTeams.flatMap((side,actor)=>side===team?[actor]:[]);
  share(match,source,victim,actors,amount,"armyShare");
 }
 for(const player of players){
  if(player===killer)continue;
  player.assists++;
  latest.get(player.actor)[1]=-1;
  match.emit("assist",{source:player.id,target:victim.id,killer:final.id});
 }
 announceKill(match,team,killer,source);
 victim.skillState.streak=0;
 settleFirstBlood(match,rawKiller,victim);
 return final;
}

export function settleFirstBlood(match,rawKiller,victim){
 const team=rawKiller?.team;
 if((team!==0&&team!==1)||team===victim.team||victim.illusion||victim.isIllusion)return;
 if(!match.firstBloodClaimed){
  const owner=heroOwner(match,rawKiller);
  const actors=owner?[owner.actor]:contributors(match,team,victim).players.map(player=>player.actor);
  if(actors.length){
   match.firstBloodClaimed=true;
   const rule=match.data.rules.killAnnouncements,gold=rule?.firstBloodGold??150;
   share(match,rawKiller,victim,actors,gold,"firstBlood");
   match.emit("firstBlood",{actors,gold,until:match.frame+ticks(rule?.firstBloodText?.durationMs??10000)});
   match.emit("skillSound",{source:rawKiller.id,key:"firstBlood",global:true});
  }
 }
}

export function grantNearby(match,killer,victim,award){
 if(!award)return;
 for(const unit of award.recipients){
  scriptExperience(match,unit,award.experience);
  payHeroAward(match,killer,victim,unit.ownerActor??unit.actor,award.gold,"nearby");
 }
}
