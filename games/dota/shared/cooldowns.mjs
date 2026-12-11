const time=value=>Number.isSafeInteger(value)&&value>=0;

function abilitySlot(hero,slot){if(!Array.isArray(hero?.cooldowns)||!Number.isSafeInteger(slot)||slot<0||slot>=hero.cooldowns.length)throw Error("Invalid ability cooldown slot");}
function windowTime(begin,until){if(!time(begin)||!time(until)||until<begin)throw Error("Invalid cooldown time window");}

export function setAbilityCooldown(hero,slot,beginFrame,untilFrame){
 abilitySlot(hero,slot);windowTime(beginFrame,untilFrame);const value={beginFrame,untilFrame};hero.cooldowns[slot]=untilFrame;hero.skillState??={};hero.skillState.cooldowns??={};hero.skillState.cooldowns[slot]=value;return {...value};
}

export function clearAbilityCooldown(hero,slot,untilFrame){
 abilitySlot(hero,slot);if(untilFrame!==undefined&&!time(untilFrame))throw Error("Invalid cooldown reset deadline");if(untilFrame!==undefined)hero.cooldowns[slot]=untilFrame;if(hero.skillState?.cooldowns)delete hero.skillState.cooldowns[slot];
}

export function abilityCooldownWindow(hero,slot){
 const value=hero?.skillState?.cooldowns?.[slot],deadline=hero?.cooldowns?.[slot];return value&&time(deadline)&&time(value.beginFrame)&&time(value.untilFrame)&&value.untilFrame>=value.beginFrame&&value.untilFrame===deadline?{beginFrame:value.beginFrame,untilFrame:value.untilFrame}:null;
}

export function setItemCooldown(hero,group,beginMs,untilMs){
 if(!hero||typeof group!=="string"||!group)throw Error("Invalid item cooldown group");windowTime(beginMs,untilMs);const value={beginMs,untilMs};hero.itemCooldowns??={};hero.itemCooldowns[group]=untilMs;hero.skillState??={};hero.skillState.itemCooldowns??={};hero.skillState.itemCooldowns[group]=value;return {...value};
}

export function itemCooldownWindow(hero,group){
 const value=hero?.skillState?.itemCooldowns?.[group],deadline=hero?.itemCooldowns?.[group];return value&&time(deadline)&&time(value.beginMs)&&time(value.untilMs)&&value.untilMs>=value.beginMs&&value.untilMs===deadline?{beginMs:value.beginMs,untilMs:value.untilMs}:null;
}
