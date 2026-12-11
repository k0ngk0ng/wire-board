import {fixed}from "./navigation.mjs";
import {launchAttackBounce}from "./attack-projectiles.mjs";
import {isWardUnit,isOrganicUnit,isLocustUnit}from "./spell-protection.mjs";

const aliases={enemies:"enemy",allies:"ally",friend:"ally",friends:"ally"};
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}

export function weaponTargetAllowed(match,source,target,declared=match.blueprint(source).attackTargetTypes){
 if(isLocustUnit(match,target))return false;
 const types=(declared??[]).map(value=>aliases[value]??value);if(!types.length)return true;
 const hero=target.kind==="hero",allied=source.team===target.team,definition=match.blueprint(target),native=definition.targetTypes??[],ward=isWardUnit(match,target),organic=isOrganicUnit(match,target),relation=types.filter(value=>["enemy","ally","neutral"].includes(value));
 if(relation.length&&!(allied&&relation.includes("ally")||!allied&&relation.includes("enemy")||target.team<0&&relation.includes("neutral")))return false;
 if(types.includes("hero")&&!types.includes("nonhero")&&!hero||types.includes("nonhero")&&!types.includes("hero")&&hero)return false;
 if(types.includes("organic")&&!types.includes("mechanical")&&!organic||types.includes("mechanical")&&!types.includes("organic")&&organic)return false;
 const categories=types.filter(value=>["ground","air","structure","ward","debris","item","tree"].includes(value));if(!categories.length)return true;
 const classes=target.kind==="structure"?["structure"]:ward?["ward"]:native.length?native:[definition.movementType==="fly"?"air":"ground"];
 return categories.some(value=>classes.includes(value));
}

export function bounceWeaponAttack(match,source,previous,hit){
 const definition=Object.hasOwn(hit,"weapon")?hit.weapon:match.blueprint(source),rules=definition?.weaponBounce;if(definition?.weaponType!=="mbounce"||!rules||hit.miss)return;
 const chain=hit.weaponBounce??{index:0,visited:[previous.id]};if(chain.index+1>=rules.maximumTargets)return;
 const targets=[...match.units.values()].filter(target=>!chain.visited.includes(target.id)&&match.canAttack(source,target)&&weaponTargetAllowed(match,source,target,rules.targetTypes)&&match.visibleTo(source.team,target)&&squared(previous,target)<=(rules.radius*fixed)**2).sort((a,b)=>squared(previous,a)-squared(previous,b)||a.id-b.id),target=targets[0];if(!target)return;
 const shot=launchAttackBounce(match,source,previous,target,hit,{damageBasisPoints:rules.retainedDamageBasisPoints,weapon:definition});shot.weaponBounce={index:chain.index+1,visited:[...chain.visited,target.id]};shot.disjointable=true;shot.targetGeneration=target.disjointGeneration??0;
 match.emit("weaponBounce",{source:source.id,target:target.id,previous:previous.id,index:shot.weaponBounce.index,maximumTargets:rules.maximumTargets,amount:shot.amount,begin:shot.begin,at:shot.at});
}
