import {fixed}from "./navigation.mjs";
import {isLocustUnit,isWardUnit}from "./spell-protection.mjs";

function groundEnemy(match,source,unit){
 if(unit.team===source.team||unit.kind==="structure"||unit.kind==="proxy"||unit.hidden||unit.removed)return false;
 const def=match.blueprint(unit);
 if(def.targetTypes?.length&&!def.targetTypes.includes("ground")||def.movementType==="fly"||unit.structure)return false;
 return !isLocustUnit(match,unit)&&!isWardUnit(match,unit);
}

export function cleaveDamage(match,source,target,hit,radius,rate,show){
 if(hit.miss||!groundEnemy(match,source,target))return;
 const profile=match.data.abilities.A01K.cleave;
 const offset=radius*fixed,direction=(source.facing??0)/1000;
 const x=source.x+Math.round(offset*Math.cos(direction)),y=source.y+Math.round(offset*Math.sin(direction));
 const tolerance=Math.ceil(profile.boundaryToleranceMillionths*(profile.positionScale*fixed)**2/1000000);
 const amount=Math.round(hit.amount*rate/10000);
 const context={origin:"weapon",attack:true,ranged:false,attackType:hit.attackType,damageType:profile.damageType,damageTypeMask:profile.damageTypeMask};
 for(const other of match.units.values()){
  if(other.id===target.id||other.hp<=0||other.invulnerable||!groundEnemy(match,source,other))continue;
  const dx=other.x-x,dy=other.y-y,limit=(radius+Math.max(profile.minimumCollision,match.blueprint(other).collision??other.radius))*fixed;
  if(dx*dx+dy*dy>=limit*limit+tolerance)continue;
  show(other);
  match.damage(source,other,amount,"cleave",context);
 }
}
