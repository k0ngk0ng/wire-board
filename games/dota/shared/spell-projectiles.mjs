import {distance}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {abilityRank,spellSource}from "./ability-commands.mjs";

export function launchSpellProjectile(match,source,order,rank,options={}){
 const target=match.units.get(order.target);
 if(!target)throw Error("Accepted spell projectile target is missing");
 const resolved=spellSource(match,source,order.arg,rank),ability=resolved.ability,declared=ability.projectile??ability.nativeFunctions?.Missileart,projectile=typeof declared==="object"&&declared!==null?structuredClone(declared):{model:typeof declared==="string"&&declared!=="_"?declared.replaceAll("/","\\").toLowerCase().replace(/\.mdl$/,".mdx"):null};
 const speed=options.speed??projectile.speed??ability.projectileSpeed??ability.nativeSpeed??(ability.nativeFunctions?.Missilespeed!==undefined?Math.round(Number(ability.nativeFunctions.Missilespeed)):undefined)??match.data.heroes[source.key].spell?.projectileSpeed??0;
 const shot={kind:"spell",source:source.id,target:target.id,skill:order.arg,ability:ability.id,nativeRank:resolved.nativeRank,projectile,rank:rank.rank??abilityRank(match,source,order.arg),...(rank.nativeAbility!==undefined||rank.nativeRank!==undefined?{rankData:structuredClone(rank)}:{}),amount:options.amount??rank.damageHundredths??(rank.damage??0)*100,x:source.x,y:source.y,begin:match.frame,at:match.frame+Math.max(1,ticks(speed?distance(source,target)*1000/speed:0)),homing:options.homing??false,travelMs:0,speed,stepMs:options.stepMs??50,impactSteps:options.impactSteps??1};
 shot.disjointable=options.disjointable??(ability.nativeFields?.code==="AHtb"||ability.id==="A190");shot.targetGeneration=target.disjointGeneration??0;
 if(options.blocked)shot.blocked=true;
 if(speed===0)match.impact(shot);else match.effects.push(shot);
 return shot;
}
