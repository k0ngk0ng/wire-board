import {heroKit}from "../shared/hero-kits/registry.mjs";

export function immediateOrderData(original,source,mapping=source.mapping,rank=source.ability.levels[0]){return {...original,heroes:{...original.heroes,sven:{...original.heroes.sven,auxiliaryAbilities:[structuredClone(mapping)]}},abilities:{...original.abilities,A2O9:{...source.ability,levels:[structuredClone(rank)]}}};}

export function installImmediateOrderFixture(){
 const kit=heroKit("sven"),saved=Object.fromEntries(["onAbilityOrder","abilityAvailable","onTick","onSpellStart","onSpellEffect","onSpellEndCast"].map(key=>[key,kit[key]]));
 kit.abilityAvailable=(match,hero,command)=>command!==5||!hero.skillState?.immediateFixture?.hidden;
 kit.onAbilityOrder=(match,hero,command)=>{if(command!==5||hero.skillState?.immediateFixture?.reject)return false;hero.skillState??={};hero.skillState.immediateFixture??={};hero.skillState.immediateFixture.pendingAt=match.frame+1;hero.skillState.immediateFixture.count=(hero.skillState.immediateFixture.count??0)+1;return true;};
 kit.onTick=(match,hero)=>{saved.onTick?.(match,hero);const state=hero.skillState?.immediateFixture;if(state?.pendingAt<=match.frame){delete state.pendingAt;match.wakeUp(hero);state.awake=true;}};
 for(const name of ["onSpellStart","onSpellEffect","onSpellEndCast"])kit[name]=(match,hero,context)=>{saved[name]?.(match,hero,context);match.emit("immediateFixtureSpellEvent",{source:hero.id,event:name});};
 return ()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete kit[key];else kit[key]=value;}};
}
