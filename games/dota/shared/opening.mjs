import {ticks,worldPoint}from "./simulation-units.mjs";

export function playerShare(match,actor){
 const team=match.playerTeams[actor];
 const size=match.playerTeams.filter(side=>team===side).length;
 if(!size)throw Error("DotA 开局席位无效");
 return Math.floor((match.data.rules.setupModes?.gold.team??4375)/size);
}

export function openingGold(match,actor){
 const hero=match.hero(actor);
 if(hero)return hero.gold;
 return match.draft?.opening?.balances[actor]??playerShare(match,actor);
}

export function hasScoreboard(match){
 return match.frame>=match.draft.opening.modeAt;
}

export function openingSeconds(match){
 const {modeAt,waveAt}=match.draft.opening,clock=match.data.topPanel.clock;
 if(match.frame>=waveAt){
  const elapsed=(match.frame-waveAt)*50;
  return Math.floor(Math.floor(elapsed/clock.initialPeriodMs)*clock.initialPeriodMs/1000);
 }
 if(match.options.preparationSeconds!==0)return Math.ceil((waveAt-match.frame)*50/1000);
 if(match.frame<modeAt){
  const elapsed=(match.frame-match.started)*50;
  if(elapsed<clock.initialPeriodMs)return 0;
  return Math.max(0,clock.initialSeconds-Math.ceil(Math.floor(elapsed/clock.initialPeriodMs)*clock.initialPeriodMs/1000));
 }
 const elapsed=(match.frame-modeAt)*50;
 const sample=Math.floor(elapsed/clock.lobbyPeriodMs)*clock.lobbyPeriodMs;
 if(sample===0)return 0;
 return Math.floor(((waveAt-modeAt)*50-sample)/1000);
}

export function activeBattle(match){
 return match.phase==="playing"||match.phase==="picking"&&Boolean(match.draft?.opening);
}

export function waveFrame(match){
 return match.draft?.opening?.waveAt??match.started;
}

export function originalSeat(match,actor){
 const team=match.teamOf(actor);
 return (team===0?1:7)+match.playerTeams.slice(0,actor).filter(side=>side===team).length;
}

export function prepareOpening(match){
 const {selection,preparationSeconds=60}=match.options;
 const rule=match.data.rules.setupModes.opening;
 const clock=match.data.topPanel.clock;
 const modeAt=match.frame+(selection==="normal"?ticks(clock.modeSeconds*1000):0);
 const waveAt=preparationSeconds===0?modeAt+ticks(rule.durationMs[selection]):match.frame+ticks(preparationSeconds*1000);
 const stockAt=match.frame+(selection==="sd"||selection==="ar"?0:ticks(rule.stockMs));
 const balances=match.playerTeams.map((_,actor)=>playerShare(match,actor));
 const draws=selection==="ar"?match.playerTeams.map((team,actor)=>{
  const slot=originalSeat(match,actor)-team;
  return modeAt+slot*ticks(match.data.rules.setupModes.arStepMs);
 }):[];
 match.neutrals.scheduleCamps((waveAt-match.started)*50);
 for(const [actor,team]of match.playerTeams.entries()){
  const points=selection==="ap"?rule.centers:[rule.centers[team]];
  for(const center of points)match.reveals.push({team,...worldPoint(...center),tavernOwner:actor,fly:false,radius:rule.sight,until:Number.MAX_SAFE_INTEGER});
 }
 return {modeAt,stockAt,waveAt,balances,draws};
}

export function openingTick(match){
 const opening=match.draft?.opening;
 if(!opening||match.phase==="ended"||match.frame>opening.waveAt)return;
 const {waveAt,modeAt,draws}=opening;
 const {openingHorn,setupModes}=match.data.rules;
 const rule=setupModes.opening,remaining=waveAt-match.frame;
 for(const [actor,frame]of draws.entries()){
  if(match.frame===frame&&!match.pick(actor,match.draft.slots[actor][0],true))throw Error("DotA 全随机英雄入场失败");
 }
 if(remaining===ticks(openingHorn.leadMs))match.emit("skillSound",{key:openingHorn.soundKey,global:true,volume:openingHorn.volume});
 const elapsed=match.frame-modeAt;
 const grace=ticks(rule.durationMs.ap-rule.penaltyBelowMs);
 if(match.options.selection==="ap"&&elapsed>grace&&remaining>0&&remaining<ticks(rule.penaltyBelowMs)&&elapsed%(rule.penaltyPollCount*ticks(match.data.topPanel.clock.lobbyPeriodMs))===0){
  for(const [actor,hero]of match.players.entries())if(!hero)opening.balances[actor]=Math.max(0,opening.balances[actor]-rule.penaltyGold);
 }
}

export function afterPick(match,actor){
 const opening=match.draft?.opening;
 if(!opening)return;
 match.reveals=match.reveals.filter(entry=>entry.tavernOwner!==actor);
 opening.balances[actor]=null;
 match.vision.update(match,true);
}
