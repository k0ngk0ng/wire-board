import {heroKit}from "../shared/hero-kits/registry.mjs";
import {ticks}from "../shared/simulation-units.mjs";

const physicalFields=["baseAttackTimeMs","baseAttackPointMs","range","moveSpeed","attackProjectileSpeed","projectile","weaponType","weaponVisual","nativeAbilityIds"];

export function installUnitDefinitionFixture(){
 const kit=heroKit("sven"),ranged=heroKit("sniper"),rangedAttributes=ranged.modifyAttributes,saved=Object.fromEntries(["unitDefinition","modifyAttributes","onCast","onTick"].map(key=>[key,kit[key]]));
 kit.unitDefinition=(match,hero,base)=>{const state=hero.skillState?.unitDefinitionFixture;if(!state||state.until<=match.frame)return base;const form=match.data.heroes[state.form];return {...base,...Object.fromEntries(physicalFields.map(key=>[key,form[key]]))};};
 kit.modifyAttributes=(match,hero,attributes)=>{const state=hero.skillState?.unitDefinitionFixture;return state&&state.until>match.frame?{...attributes,AGI:attributes.AGI+state.agility}:attributes;};
 ranged.modifyAttributes=kit.modifyAttributes;
 kit.onCast=(match,hero,order,rank)=>{if(order.arg===2){hero.skillState??={};hero.skillState.unitDefinitionFixture={form:hero.skills[2]===2?"juggernaut":"sniper",agility:30,until:match.frame+ticks(750)};}else saved.onCast?.(match,hero,order,rank);};
 return ()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete kit[key];else kit[key]=value;}if(rangedAttributes===undefined)delete ranged.modifyAttributes;else ranged.modifyAttributes=rangedAttributes;};
}
