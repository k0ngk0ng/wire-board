import {activeBattle}from "./opening.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";

function owner(match,hero){
 return hero?.kind==="hero"&&Number.isSafeInteger(hero.actor)&&match.players[hero.actor]===hero&&match.teamOf(hero.actor)===hero.team&&!hero.illusion&&!hero.isIllusion;
}

function state(hero){
 return hero.skillState.buyback??={reliableGold:0};
}

function tier(match,hero,definition){
 const price=definition.pricing;
 const seconds=Math.floor((match.frame-match.started)/ticks(1000));
 const minutes=Math.floor(seconds/price.minuteSeconds)-price.minuteOffset;
 const tenths=(price.base+minutes*price.perMinute)*10+hero.level*hero.level*price.levelSquaredTenths;
 const index=Math.max(price.first,Math.min(price.last,Math.trunc(tenths/(10*price.divisor))));
 return definition.tiers[index];
}

function restriction(match,hero,definition,remaining,cost){
 if(remaining)return "cooldown";
 if(hero.hp!==0)return "alive";
 if(hero.aegisPosition||hero.skillState?.nativeIntegers?.[definition.aegisFlag]===1)return "aegis";
 if(hero.skillState?.skeletonKing?.reincarnation)return "reincarnation";
 if(hero.skillState?.buybackBlockedForDeath)return "scythe";
 if(!hero.deathNotified||!Number.isSafeInteger(hero.respawn)||hero.respawn<=0)return "expired";
 if(!Number.isSafeInteger(hero.gold)||hero.gold<cost)return "gold";
 return null;
}

export function buybackOffer(match,hero){
 const definition=match.data.rules?.buyback;
 const hidden={visible:false,available:false,reason:"unavailable"};
 if(!definition||!activeBattle(match)||!owner(match,hero)||!Number.isSafeInteger(hero.level)||hero.level<1||hero.level>match.data.rules.maxHeroLevel)return hidden;
 const seat=(hero.team===0?1:7)+match.playerTeams.slice(0,hero.actor).filter(team=>team===hero.team).length;
 const seller=definition.sellers.find(entry=>entry.team===hero.team&&entry.seat===seat);
 if(!seller||hero.playerColor!==seat)return hidden;
 const current=hero.skillState?.buyback;
 const cooldownFrames=ticks(definition.cooldownMs);
 const remainingFrames=Math.max(0,(current?.cooldownUntil??0)-match.frame);
 const cooldownUntil=remainingFrames?current.cooldownUntil:0;
 const cooldownBegin=remainingFrames?current.cooldownBegin:0;
 const stock=tier(match,hero,definition);
 const row=remainingFrames?definition.cooldownUnit:stock;
 const reason=restriction(match,hero,definition,remainingFrames,stock.cost);
 return {
  visible:true,available:reason===null,reason,seller,x:seller.x,y:seller.y,seat,team:hero.team,cost:stock.cost,unitId:row.unitId,name:row.name,
  icon:definition.icon,disabledIcon:definition.disabledIcon,button:definition.button,hotkey:definition.hotkey,
  tip:row.tip??definition.tip,ubertip:row.ubertip??definition.ubertip,
  cooldownBegin,cooldownUntil,cooldownFrames,remainingFrames,
 };
}

function updateSight(match,hero,current,definition){
 if(!current.sightId)return;
 if(hero.hp<=0){
  match.reveals=match.reveals.filter(entry=>entry.buybackSource!==hero.id);
  delete current.sightId;
  delete current.sightAt;
  return;
 }
 if(match.frame<current.sightAt)return;
 const radius=definition.vision.dummies[current.sightId][match.isNight()?1:0];
 current.sightAt=match.frame+ticks(definition.sightPollMs);
 const sight=match.reveals.find(entry=>entry.buybackSource===hero.id);
 const entry={buybackSource:hero.id,team:hero.team,x:hero.x,y:hero.y,radius,fly:false,until:current.sightAt+1};
 if(sight)Object.assign(sight,entry);
 else match.reveals.push(entry);
}

function clearDeathState(hero,definition){
 hero.invulnerable=false;
 hero.pathingDisabled=false;
 delete hero.skillState.pauses;
 delete hero.skillState.nativeFlyHeightFixed;
 delete hero.skillState.buybackBlockedForDeath;
 const removed=new Set(definition.reviveCleanup);
 for(const source of [hero,hero.skillState]){
  for(const field of ["abilities","nativeAbilities","buffs","nativeBuffs","nativeAbilityLevels"]){
   const values=source[field];
   if(Array.isArray(values))source[field]=values.filter(id=>!removed.has(id));
   else if(values&&typeof values==="object")for(const id of Object.keys(values))if(removed.has(id))delete values[id];
  }
 }
}

export function buyback(match,hero){
 const offer=buybackOffer(match,hero);
 if(!offer.available)return false;
 const definition=match.data.rules.buyback,current=state(hero),originalRespawn=hero.respawn;
 const remaining=Math.max(0,originalRespawn-match.frame);
 const delayMs=Math.floor(remaining*definition.nextDeathBasisPoints/(ticks(1000)*10000))*1000;
 hero.gold-=offer.cost;
 current.reliableGold=Math.min(hero.gold,Math.max(0,current.reliableGold-offer.cost));
 current.goldLimit=hero.gold;
 current.incomeUntil=originalRespawn;
 current.delayMs=delayMs;
 current.cooldownBegin=match.frame;
 current.cooldownUntil=match.frame+offer.cooldownFrames;
 Object.assign(hero,worldPoint(...definition.respawnCenters[hero.team]),{
  hp:hero.maxHp,mana:hero.maxMana,respawn:0,deathNotified:false,idleAggro:true,action:"stand",actionAt:match.frame,
 });
 clearDeathState(hero,definition);
 match.unitBodies.placeAtFountain(hero);
 match.kit(hero.key)?.onRespawn?.(match,hero);
 const unitId=match.blueprint(hero).id;
 current.sightId=definition.vision.byUnit[unitId]??definition.vision.default;
 current.sightAt=match.frame;
 updateSight(match,hero,current,definition);
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.emit("buyback",{source:hero.id,actor:hero.actor,sellerSeat:offer.seller.seat,unitId:offer.unitId,cost:offer.cost,cooldownUntil:current.cooldownUntil,originalRespawn,delayMs});
 if(!definition.silentUnits.includes(unitId))match.emit("skillSound",{source:hero.id,target:hero.id,audienceActor:hero.actor,global:true,key:definition.soundKey});
 match.emit("respawn",{source:hero.id,buyback:true});
 return true;
}

export function buybackDeathDelayMs(match,hero){
 const current=hero?.skillState?.buyback;
 if(!current||!owner(match,hero)||hero.hp!==0)return 0;
 const delay=current.delayMs??0;
 delete current.delayMs;
 return delay;
}

export function buybackDeathLoss(match,hero,amount){
 const reliable=hero.skillState?.buyback?.reliableGold??0;
 return Math.min(Math.max(0,amount),Math.max(0,hero.gold-reliable));
}

export function creditBuybackGold(match,hero,amount){
 if(!match.data.rules?.buyback||!owner(match,hero)||!Number.isSafeInteger(amount)||amount<=0)return;
 const current=state(hero);
 current.reliableGold=Math.min(hero.gold,current.reliableGold+amount);
 if(current.incomeUntil>=match.frame)current.goldLimit+=amount;
}

export function buybackPawn(match,hero){
 const current=hero?.skillState?.buyback;
 if(current&&owner(match,hero)&&current.incomeUntil>=match.frame)current.goldLimit=hero.gold;
}

export function updateBuybacks(match){
 const definition=match.data.rules?.buyback;
 if(!definition||!activeBattle(match))return;
 const elapsed=match.frame-match.started;
 const poll=elapsed%ticks(definition.goldPollMs)===0,reliablePoll=elapsed%ticks(definition.reliablePollMs)===0;
 for(const hero of match.players){
  const current=hero?.skillState?.buyback;
  if(!current)continue;
  if(reliablePoll)current.reliableGold=Math.min(current.reliableGold,hero.gold);
  if(current.incomeUntil!==undefined){
   if(match.frame>current.incomeUntil){
    delete current.incomeUntil;
    delete current.goldLimit;
   }else if(poll){
    hero.gold=Math.min(hero.gold,current.goldLimit);
    current.goldLimit=hero.gold;
   }
  }
  if(current.cooldownUntil<=match.frame){
   delete current.cooldownBegin;
   delete current.cooldownUntil;
  }
  updateSight(match,hero,current,definition);
 }
}
