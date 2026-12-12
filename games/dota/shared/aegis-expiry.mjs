import {ticks}from "./simulation-units.mjs";

function expire(match,event){
 const aegis=match.data.roshan.aegis;
 if(event.itemId!==aegis.itemId)return;
 const sides=[[],[]];
 for(const [actor,team]of match.playerTeams.entries())sides[team].push(match.players[actor]);
 for(let i=0;i<5;i++)for(const side of sides){
  const hero=side[i];
  if(!hero)continue;
  const result=match.itemRules.expireAegis(hero,{nowMs:event.atMs});
  const effect=result.events.find(entry=>entry.type==="item-expire"&&entry.itemId===aegis.itemId)?.effect;
  if(!effect)continue;
  match.syncInventory(hero);
  hero.skillState.aegisExpiry={next:match.frame+ticks(effect.periodMs),remaining:effect.ticks};
 }
}

function restore(hero,rule){
 if(hero.hp<=0||hero.deathNotified)return;
 hero.hp=Math.min(hero.maxHp,hero.hp+Math.round(hero.maxHp*rule.maxHpBasisPointsPerTick/10000));
 hero.mana=Math.min(hero.maxMana,hero.mana+Math.round(hero.maxMana*rule.maxManaBasisPointsPerTick/10000));
}

function tick(match,hero){
 const timer=hero.skillState.aegisExpiry;
 if(match.frame<timer.next)return;
 const rule=match.data.roshan.aegis.expiryRegeneration;
 timer.remaining--;
 if(timer.remaining===0)delete hero.skillState.aegisExpiry;
 else timer.next+=ticks(rule.periodMs);
 restore(hero,rule);
}

function damaged(match,hero,amount){
 if(match.players[hero.actor]!==hero)return;
 const rule=match.data.roshan.aegis.expiryRegeneration;
 if(amount>0)delete hero.skillState.aegisExpiry;
 if(amount===0||rule.damageInterruptAlsoAppliesOneTick)restore(hero,rule);
}

export const aegisExpiry={expire,tick,damaged};
