import {distance}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {abilityCommand}from "./ability-commands.mjs";

export function launchSpellProjectile(match,source,order,rank,options={}){
 const target=match.units.get(order.target);
 if(!target)throw Error("Accepted spell projectile target is missing");
 const command=abilityCommand(match,source,order.arg),ability=match.data.abilities[command.abilityId];
 const speed=options.speed??ability.projectileSpeed??match.data.heroes[source.key].spell?.projectileSpeed??0;
 const shot={kind:"spell",source:source.id,target:target.id,skill:order.arg,rank:source.skills[command.rankSlot],amount:options.amount??rank.damageHundredths??(rank.damage??0)*100,x:source.x,y:source.y,begin:match.frame,at:match.frame+Math.max(1,ticks(speed?distance(source,target)*1000/speed:0)),homing:options.homing??false,travelMs:0,speed,stepMs:options.stepMs??50,impactSteps:options.impactSteps??1};
 shot.disjointable=options.disjointable??(ability.nativeFields?.code==="AHtb"||ability.id==="A190");shot.targetGeneration=target.disjointGeneration??0;
 if(options.blocked)shot.blocked=true;
 if(speed===0)match.impact(shot);else match.effects.push(shot);
 return shot;
}
