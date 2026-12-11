import {distance,fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {highGroundMissChance}from "./attack-rules.mjs";

function modelPath(value){return typeof value==="string"?value:value?.model??null;}

export function captureAttackProjectile(match,source,target,hit,stats=match.stats(source)){
 const definition=match.blueprint(source),destination=match.blueprint(target),captured=structuredClone(hit.projectile??{}),visual={...definition.weaponVisual,...captured.weaponVisual};
 const sourceHeight=(source.skillState?.nativeFlyHeightFixed??definition.defaultFlyHeightFixed??0)/fixed,targetHeight=(target.skillState?.nativeFlyHeightFixed??destination.defaultFlyHeightFixed??0)/fixed;
 return {...captured,model:modelPath(captured.model??definition.projectile),speed:captured.speed??stats.projectile,arcBasisPoints:captured.arcBasisPoints??visual.arcBasisPoints??0,launchX:captured.launchX??visual.launchX??0,launchY:captured.launchY??visual.launchY??0,launchZ:captured.launchZ??(visual.launchZ??0)+sourceHeight,impactZ:captured.impactZ??(captured.weaponVisual?.impactZ??destination.weaponVisual?.impactZ??60)+targetHeight,scale:captured.scale??visual.scale??1,facingMilliRadians:captured.facingMilliRadians??source.facing??0};
}

export function launchAttackBounce(match,source,previousTarget,nextTarget,hit,options={}){
 if(!nextTarget||nextTarget.hp<=0)throw Error("Attack bounce target is missing or dead");
 const speed=options.speed??hit.projectile?.speed??match.stats(source).projectile;
 const chance=highGroundMissChance(match,source,nextTarget);
 const projectile=captureAttackProjectile(match,source,nextTarget,{projectile:options.projectile??hit.projectile}),launchZ=hit.projectile?.impactZ??match.blueprint(previousTarget).weaponVisual?.impactZ??60;projectile.speed=speed;projectile.launchZ=launchZ;
 const hasWeapon=Object.hasOwn(options,"weapon")||Object.hasOwn(hit,"weapon"),weapon=Object.hasOwn(options,"weapon")?options.weapon:hit.weapon;
 const shot={kind:"attack",source:source.id,target:nextTarget.id,secondary:true,amount:Math.floor(hit.amount*(options.damageBasisPoints??10000)/10000),x:previousTarget.x,y:previousTarget.y,begin:match.frame,at:match.frame+(speed?Math.max(1,ticks(distance(previousTarget,nextTarget)*1000/speed)):0),launchZ,speed,projectile,attackType:weapon?.attackType??hit.attackType,...(hasWeapon?{weapon:structuredClone(weapon)}:{}),bounce:structuredClone(options.bounce??{}),miss:chance>0&&match.random(1,match.data.attackRules.rollScale)<=chance};
 if(speed)match.effects.push(shot);else match.impact(shot);
 return shot;
}
