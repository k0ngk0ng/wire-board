import {fixed}from "./navigation.mjs";

export function cliffLevel(match,unit){
 const data=match.data.vision,step=128*fixed;
 const column=Math.max(0,Math.min(data.cornerWidth-1,Math.floor((unit.x-data.origin[0]*fixed)/step)));
 const row=Math.max(0,Math.min(data.cornerHeight-1,Math.floor((unit.y-data.origin[1]*fixed)/step)));
 return data.cornerLevels[row*data.cornerWidth+column];
}

export function highGroundMissChance(match,source,target){
 const rules=match.data.attackRules;
 if(!rules)return 0;
 const attack=match.blueprint(source),defense=match.blueprint(target);
 if(!rules.rangedWeaponTypes.includes(attack.weaponType)||attack.movementType==="fly"||defense.movementType==="fly"||defense.targetTypes?.includes("air")&&!defense.targetTypes.includes("ground"))return 0;
 return cliffLevel(match,source)<cliffLevel(match,target)?rules.highGroundMissBasisPoints:0;
}
