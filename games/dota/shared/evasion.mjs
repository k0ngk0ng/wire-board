const wordRange=4294967296;

function metadata(match){return match.data.abilities?.A03P;}

function nativeLevel(match,unit,id){
 if(unit.removedNativeAbilities?.includes(id))return 0;
 const explicit=unit.skillState?.nativeAbilityLevels?.[id]??unit.nativeAbilityLevels?.[id]??unit.abilityLevels?.[id];
 if(explicit!==undefined){if(!Number.isSafeInteger(explicit)||explicit<0)throw Error("Native ability level must be a nonnegative integer");return explicit;}
 const slots=match.data.heroes?.[unit.key]?.abilities??[],slot=slots.indexOf(id);if(slot>=0)return unit.skills?.[slot]??0;
 for(const record of [unit,unit.skillState])if(record)for(const key of ["abilities","nativeAbilities","buffs","nativeBuffs"]){const values=record[key];if(Array.isArray(values)&&values.includes(id)||values&&typeof values==="object"&&!Array.isArray(values)&&values[id])return 1;}
 return match.blueprint?.(unit)?.nativeAbilityIds?.includes(id)?1:0;
}

function marker(unit,id,enabled){
 unit.skillState??={};unit.skillState.buffs??=[];const values=unit.skillState.buffs;
 if(Array.isArray(values)){if(enabled&&!values.includes(id))values.push(id);else if(!enabled)unit.skillState.buffs=values.filter(value=>value!==id);}
 else if(enabled)values[id]=1;else delete values[id];
}

function relevantCounts(definition,unit){return definition.stacking.items.map(item=>(unit.inventory??[]).filter(entry=>entry&&item.inventoryIds.includes(entry.id)&&item.nativeItems?.[entry.id]?.class==="Permanent").length);}

function aggregate(match,unit,stored){
 const definition=metadata(match);if(!definition?.stacking)throw Error("Original GT1 evasion metadata is required");const stacking=definition.stacking,blur=nativeLevel(match,unit,definition.id);let remaining=Math.fround(1);
 if(blur){const chance=definition.levels[blur-1]?.evasionBasisPoints;if(!Number.isSafeInteger(chance))throw Error("Original Blur rank is unavailable");remaining=Math.fround(remaining*Math.fround((10000-chance)/10000));}
 const other=nativeLevel(match,unit,stacking.otherAbility),quantum=Math.fround(stacking.quantumBasisPoints/10000);if(other){const chance=Math.fround(quantum+Math.fround(quantum*other));remaining=Math.fround(remaining*Math.fround(1-chance));}
 for(const entry of unit.inventory??[]){const item=entry&&stacking.items.find(value=>value.inventoryIds.includes(entry.id));if(item)remaining=Math.fround(remaining*Math.fround(item.remainingBasisPoints/10000));}
 const level=Math.trunc(Math.fround(Math.fround(1-remaining)/quantum));stored.level=Math.max(0,Math.min(stacking.chanceBasisPoints.length,level));unit.skillState.nativeAbilityLevels??={};unit.skillState.nativeAbilityLevels[stacking.ability]=stored.level;marker(unit,stacking.container,stored.level>0);marker(unit,stacking.ability,stored.level>0);
}

export function uniformDraw(match,scale){
 if(!Number.isSafeInteger(scale)||scale<1||scale>wordRange)throw RangeError("Uniform draw scale must be an integer in1..2^32");const limit=Math.floor(wordRange/scale)*scale;let word;
 do{word=match.random(0,wordRange-1);if(!Number.isSafeInteger(word)||word<0||word>=wordRange)throw Error("Random source must return an unsigned32bit integer");}while(word>=limit);
 return word%scale;
}

function temporaryEvasion(match,target){
 const entries=target?.skillState?.evasionBonuses;
 if(!entries?.length||target.hp<=0)return 0;
 let chance=0;
 for(const entry of entries){
  if(!Number.isSafeInteger(entry.until)||typeof entry.ability!=="string"||!entry.ability||!Number.isSafeInteger(entry.evasionBasisPoints)||entry.evasionBasisPoints<0||entry.evasionBasisPoints>10000)throw Error("Invalid temporary evasion ability, lifetime or probability");
  if(entry.until>match.frame&&nativeLevel(match,target,entry.ability)>0)chance=Math.max(chance,entry.evasionBasisPoints);
 }
 return chance;
}

export function evasionBasisPoints(match,target,attacker,hit){
 if(hit?.neverMiss)return 0;let chance=temporaryEvasion(match,target);
 for(const entry of target.inventory??[])if(entry)for(const passive of match.data.itemCatalog?.[entry.id]?.passives??[])if(passive.type==="evasion")chance=Math.max(chance,passive.basisPoints);
 const definition=metadata(match);if(definition?.stacking){
  const rank=nativeLevel(match,target,definition.id);if(rank)chance=Math.max(chance,definition.levels[rank-1]?.evasionBasisPoints??0);
  const other=nativeLevel(match,target,definition.stacking.otherAbility);if(other)chance=Math.max(chance,definition.stacking.quantumBasisPoints*(other+1));
  const level=nativeLevel(match,target,definition.stacking.ability)||target.skillState?.nativeEvasionAggregate?.level||target.skillState?.phantomAssassin?.aggregateEvasionRank||0;chance=Math.max(chance,definition.stacking.chanceBasisPoints[level-1]??0);
 }
 if(!Number.isSafeInteger(chance))throw Error("Evasion probability must use integer basis points");return Math.max(0,Math.min(10000,chance));
}

export function rollEvasion(match,target,bp){
 if(!Number.isSafeInteger(bp)||bp<0||bp>10000)throw RangeError("Evasion probability must be integer basis points in0..10000");
 bp=Math.max(bp,temporaryEvasion(match,target));if(bp===0)return false;
 const profile=metadata(match)?.evasionRandom;if(!profile?.staticVerified||profile.drawScale!==8388608||profile.comparison!=="strict-less-than")throw Error("The original static evasion random profile is required");
 const threshold=Math.ceil(Math.fround(bp/10000)*profile.drawScale);return uniformDraw(match,profile.drawScale)<threshold;
}

export function syncNativeEvasion(match,unit){
 if(unit.key==="phantomAssassin")return false;const definition=metadata(match);if(!definition?.stacking)return false;
 const counts=relevantCounts(definition,unit),previous=unit.skillState?.nativeEvasionAggregate?.inventoryCounts??counts.map(()=>0);if(counts.every((count,index)=>count===previous[index]))return false;
 unit.skillState??={};const stored=unit.skillState.nativeEvasionAggregate??={inventoryCounts:previous,level:0,pendingAt:0},before=previous.reduce((sum,count)=>sum+count,0),after=counts.reduce((sum,count)=>sum+count,0);stored.inventoryCounts=counts;if(after<before)stored.pendingAt=match.frame+1;else aggregate(match,unit,stored);return true;
}

export function updateNativeEvasion(match,unit){
 if(unit.key==="phantomAssassin")return false;const stored=unit.skillState?.nativeEvasionAggregate;if(!stored?.pendingAt||stored.pendingAt>match.frame)return false;stored.pendingAt=0;aggregate(match,unit,stored);return true;
}
