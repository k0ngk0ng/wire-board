import {rollBounty}from "./bounty-dice.mjs";
import {creditBuybackGold}from "./buyback.mjs";
import {bountyFeedback}from "./combat-feedback.mjs";

function army(unit){
 return (unit?.kind==="creep"||unit?.kind==="structure")&&
  (unit.team===0||unit.team===1)&&!Number.isSafeInteger(unit.ownerActor)&&
  !Number.isSafeInteger(unit.ownerHeroId)&&!Number.isSafeInteger(unit.owner);
}

export function payPlayer(match,actor,amount){
 if(!Number.isSafeInteger(amount)||amount<0||!Number.isInteger(actor)||actor<0||actor>=match.playerTeams.length)throw Error("Invalid bounty recipient or gold");
 if(amount===0)return;
 const hero=match.hero(actor);
 if(hero){
  hero.gold+=amount;
  creditBuybackGold(match,hero,amount);
  return;
 }
 const opening=match.draft.opening;
 if(!opening)throw Error("Missing player wallet during hero selection");
 opening.balances[actor]+=amount;
 opening.reliableGold??=match.playerTeams.map(()=>0);
 opening.reliableGold[actor]+=amount;
}

export function payTeam(match,side,amount){
 if(!amount)return;
 for(const [actor,team]of match.playerTeams.entries()){
  if(team===side)match.creditPlayerGold(actor,amount);
 }
}

export function payStructureAward(match,unit,denied){
 const rules=match.data.factionRewards.teamGold;
 if(unit.role==="tower")payTeam(match,1-unit.team,(denied?rules.towerDeny:rules.tower)[unit.tier]);
 if(unit.role==="barracks")payTeam(match,1-unit.team,rules.barracks[unit.barracksKind]);
}

export function nativeBounty(match,definition){
 const {bountyTable,factionRewards}=match.data;
 const type=factionRewards.structureTypes[definition.id]??definition.id;
 const dice=definition.bountyDice??factionRewards.bountyByType[type];
 if(definition.bountyMax===0)return 0;
 if(dice)return rollBounty(match.bountyState,dice,bountyTable);
 const min=definition.bountyMin??0,max=definition.bountyMax??min;
 if(!min||max===min)return min;
 return rollBounty(match.bountyState,{base:min-1,count:1,sides:max-min+1},bountyTable);
}

export function settleBounty(match,killer,unit,recipient,amount){
 if(!recipient||recipient.team===unit.team||unit.illusion||unit.isIllusion)return;
 if(recipient.kind==="hero"){
  recipient.gold+=amount;
  if(unit.kind==="creep"||unit.kind==="neutral"||unit.kind==="roshan")recipient.lastHits++;
  const feedback=bountyFeedback(match,killer,unit,recipient,amount);
  if(feedback){
   const {kind,...fields}=feedback;
   match.emit(kind,fields);
  }
 }else if(army(recipient))match.factionGold[recipient.team]+=amount;
}

export function settleUnitBounty(match,killer,unit,credited,definition){
 if(unit.illusion||unit.isIllusion||unit.team===credited.team)return;
 if(credited.kind!=="hero"&&!army(credited))return;
 settleBounty(match,killer,unit,credited,nativeBounty(match,definition));
}
