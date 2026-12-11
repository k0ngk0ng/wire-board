import {heroKit}from "../shared/hero-kits/registry.mjs";
import {launchSpellProjectile}from "../shared/spell-projectiles.mjs";

export function installFixedRankFixture(){
 const kit=heroKit("sven"),saved={canCast:kit.canCast,onCast:kit.onCast,onImpact:kit.onImpact,abilityAvailable:kit.abilityAvailable};
 kit.abilityAvailable=(match,hero,command)=>command!==5||hero.inventory.some(entry=>entry?.id==="I0R7");
 kit.canCast=(match,hero,command,target)=>command>=5?Boolean(target&&target.hp>0&&target.team!==hero.team):saved.canCast(match,hero,command,target);
 kit.onCast=(match,hero,order,rank)=>{if(order.arg>=5){match.emit("fixtureEffect",{source:hero.id,skill:order.arg,rank:rank.rank,mana:rank.mana});launchSpellProjectile(match,hero,order,rank,{speed:200});}else saved.onCast(match,hero,order,rank);};
 kit.onImpact=(match,hero,target,hit,rank)=>{if(hit.skill>=5)match.emit("fixtureImpact",{source:hero.id,target:target.id,skill:hit.skill,rank:rank.rank});else saved.onImpact(match,hero,target,hit,rank);};
 return ()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete kit[key];else kit[key]=value;}};
}

export function fixedRankData(original,source,mapping=source.auxiliaryAbilities){return {...original,heroes:{...original.heroes,sven:{...original.heroes.sven,auxiliaryAbilities:structuredClone(mapping)}},abilities:{...original.abilities,A2KQ:source.ability}};}
