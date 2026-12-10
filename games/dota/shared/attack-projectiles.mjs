import {distance}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {highGroundMissChance}from "./attack-rules.mjs";

export function launchAttackBounce(match,source,previousTarget,nextTarget,hit,options={}){
 if(!nextTarget||nextTarget.hp<=0)throw Error("Attack bounce target is missing or dead");
 const speed=options.speed??match.stats(source).projectile;
 const chance=highGroundMissChance(match,source,nextTarget);
 const shot={kind:"attack",source:source.id,target:nextTarget.id,secondary:true,amount:Math.floor(hit.amount*(options.damageBasisPoints??10000)/10000),x:previousTarget.x,y:previousTarget.y,begin:match.frame,at:match.frame+(speed?Math.max(1,ticks(distance(previousTarget,nextTarget)*1000/speed)):0),launchZ:match.blueprint(previousTarget).weaponVisual?.impactZ??60,speed,bounce:structuredClone(options.bounce??{}),miss:chance>0&&match.random(1,match.data.attackRules.rollScale)<=chance};
 if(speed)match.effects.push(shot);else match.impact(shot);
 return shot;
}
