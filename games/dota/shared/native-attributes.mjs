const attributes=["STR","AGI","INT"];

export function nativeAttributeAdjustments(unit){return Object.fromEntries(attributes.map(attribute=>[attribute,unit?.skillState?.nativeAttributes?.[attribute]??0]));}

export function changeNativeAttributes(unit,changes){
 if(unit?.kind!=="hero"||!changes||typeof changes!=="object"||Array.isArray(changes))return false;const entries=Object.entries(changes);if(!entries.length||entries.some(([attribute,value])=>!attributes.includes(attribute)||!Number.isSafeInteger(value)))return false;
 const next=nativeAttributeAdjustments(unit);if(attributes.some(attribute=>!Number.isSafeInteger(next[attribute])))return false;
 for(const [attribute,value]of entries){const adjusted=next[attribute]+value;if(!Number.isSafeInteger(adjusted))return false;next[attribute]=adjusted;}
 if(entries.every(([,value])=>value===0))return true;unit.skillState??={};unit.skillState.nativeAttributes=next;return true;
}

function intelligenceDefinition(match,unit){return unit?.kind==="hero"?match.data.heroes[unit.key]??null:null;}
function cappedMana(value,maximum){return Math.max(0,Math.min(maximum,value));}

export function nativeIntelligence(match,unit,includeBonuses=false){
 const definition=intelligenceDefinition(match,unit);if(!definition||typeof includeBonuses!=="boolean")return 0;
 if(includeBonuses)return match.stats(unit).INT;
 return definition.attributesLevel1.INT+Math.floor((definition.attributeGainHundredths?.INT??definition.attributeGainTenths.INT*10)*(unit.level-1)/100)+nativeAttributeAdjustments(unit).INT;
}

export function setNativeIntelligence(match,unit,value,permanent=true){
 const definition=intelligenceDefinition(match,unit);if(!definition||!Number.isSafeInteger(value)||typeof permanent!=="boolean"||!Number.isSafeInteger(unit.mana)||!Number.isSafeInteger(unit.maxMana))return false;
 const previous=nativeIntelligence(match,unit,false),delta=value-previous,coefficient=definition.manaPerIntelligence;if(!Number.isSafeInteger(previous)||!Number.isSafeInteger(delta)||!Number.isSafeInteger(coefficient)||coefficient<0)return false;if(delta===0)return true;
 const manaDelta=Math.floor(delta*coefficient+0.5)*100,adjustment=nativeAttributeAdjustments(unit).INT+delta;if(!Number.isSafeInteger(manaDelta)||!Number.isSafeInteger(adjustment))return false;
 const stats=match.stats(unit),oldMaximum=Math.max(0,unit.maxMana),baseMaximum=stats.manaUnclamped<0&&unit.maxMana===stats.mana?stats.manaUnclamped:unit.maxMana,uncappedMaximum=baseMaximum+manaDelta,maximum=Math.max(0,uncappedMaximum);if(!Number.isSafeInteger(uncappedMaximum))return false;
 let current;
 if(permanent){const first=cappedMana(unit.mana+manaDelta,manaDelta<0?oldMaximum:maximum);current=cappedMana(first,maximum);}else{const numerator=maximum*unit.mana+oldMaximum*50,denominator=oldMaximum*100;if(!Number.isSafeInteger(numerator)||!Number.isSafeInteger(denominator))return false;current=cappedMana(oldMaximum>0?Math.floor(numerator/denominator)*100:0,maximum);}
 if(!Number.isSafeInteger(current)||!changeNativeAttributes(unit,{INT:delta}))return false;
 if(permanent&&manaDelta<0){unit.mana=cappedMana(unit.mana+manaDelta,oldMaximum);unit.maxMana=maximum;unit.mana=current;}else{unit.maxMana=maximum;unit.mana=current;}return true;
}

export function changeNativeIntelligence(match,unit,delta){if(!Number.isSafeInteger(delta))return false;const value=nativeIntelligence(match,unit,false)+delta;return Number.isSafeInteger(value)&&setNativeIntelligence(match,unit,value,true);}
