import {openingGold}from "./opening.mjs";

const pricesByRows=new WeakMap();

function itemPrices(rows){
 let prices=pricesByRows.get(rows);
 if(prices)return prices;
 prices=new Map();
 for(const row of rows){
  for(const id of [row.groundId,row.inventoryId,row.sharedId]){
   if(id&&!prices.has(id))prices.set(id,row.FU0??0);
  }
 }
 pricesByRows.set(rows,prices);
 return prices;
}

function eligibleHolder(unit,experience){
 if(!unit.inventory||unit.illusion||unit.isIllusion||unit.removed)return false;
 return unit.kind==="hero"||unit.hero===true||unit.definition?.unitTypes?.includes("hero")||
  experience.ancientExceptions.includes(unit.key)||experience.heroTypes.includes(unit.key);
}

function copiedBoot(data,unit,slot,item){
 if(!unit.skillState?.meepoClone||slot!==0||item.owner!==undefined)return false;
 return data.abilities[data.heroes.meepo.abilities[3]].bootPriority.includes(item.id);
}

export function heroWealth(match){
 const wealth=match.playerTeams.map((_,actor)=>openingGold(match,actor));
 const prices=itemPrices(match.data.itemRegistration.rows);
 for(const unit of match.units.values()){
  if(!eligibleHolder(unit,match.data.experience))continue;
  const actor=unit.ownerActor??unit.actor,hero=match.hero(actor);
  if(!hero||hero.team!==unit.team||(unit.ownerHeroId??unit.id)!==hero.id)continue;
  for(let slot=0;slot<6;slot++){
   const item=unit.inventory[slot];
   if(!item||(item.owner??hero.id)!==hero.id||copiedBoot(match.data,unit,slot,item))continue;
   wealth[actor]+=prices.get(item.id)??0;
  }
 }
 return wealth;
}
