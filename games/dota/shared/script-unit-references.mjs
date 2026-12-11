function validId(value){return Number.isSafeInteger(value)&&value>0;}
function validToken(value){return typeof value==="string"&&value.length>0&&value.length<=256;}
function validUntil(value){return value===null||Number.isSafeInteger(value)&&value>=0;}
function references(match){const values=match.scriptUnitReferences;if(values===undefined)return [];if(!Array.isArray(values))throw Error("Script unit references must be a plain array");return values;}
function compare(a,b){return a.unitId-b.unitId||(a.token<b.token?-1:a.token>b.token?1:0);}
function active(match,entry){return match.units.has(entry.unitId)&&(entry.until===null||entry.until>match.frame);}

export function retainScriptUnit(match,unitId,token,until=null){
 if(!validId(unitId)||!validToken(token)||!validUntil(until)||until!==null&&until<=match.frame||match.units.get(unitId)?.id!==unitId)return false;
 const values=references(match),existing=values.find(entry=>entry.unitId===unitId&&entry.token===token);if(existing)return existing.until===until;
 match.scriptUnitReferences=[...values,{unitId,token,until}].sort(compare);return true;
}

export function releaseScriptUnit(match,unitId,token){
 if(!validId(unitId)||!validToken(token))return false;const values=references(match),next=values.filter(entry=>entry.unitId!==unitId||entry.token!==token);if(next.length===values.length)return false;match.scriptUnitReferences=next;return true;
}

export function isScriptUnitRetained(match,unitId){return validId(unitId)&&references(match).some(entry=>entry.unitId===unitId&&active(match,entry));}

export function updateScriptUnitReferences(match){const values=references(match),next=values.filter(entry=>active(match,entry)),removed=values.length-next.length;if(removed)match.scriptUnitReferences=next;return removed;}

export function restoreScriptUnitReferences(match,values){
 if(values===undefined){match.scriptUnitReferences=[];return match.scriptUnitReferences;}if(!Array.isArray(values))throw Error("Invalid script unit reference checkpoint");const seen=new Set(),next=[];
 for(const entry of values){if(!entry||typeof entry!=="object"||Array.isArray(entry)||Object.keys(entry).length!==3||!Object.hasOwn(entry,"unitId")||!Object.hasOwn(entry,"token")||!Object.hasOwn(entry,"until")||!validId(entry.unitId)||!validToken(entry.token)||!validUntil(entry.until))throw Error("Invalid script unit reference record");const key=JSON.stringify([entry.unitId,entry.token]);if(seen.has(key))throw Error("Duplicate script unit reference pair");seen.add(key);if(entry.until!==null&&entry.until<=match.frame)continue;if(match.units.get(entry.unitId)?.id!==entry.unitId)throw Error("Script unit reference checkpoint targets a missing unit");next.push({unitId:entry.unitId,token:entry.token,until:entry.until});}
 match.scriptUnitReferences=next.sort(compare);return match.scriptUnitReferences;
}
