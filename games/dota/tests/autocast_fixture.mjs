import {heroKit}from "../shared/hero-kits/registry.mjs";

export function autocastData(original,source){const abilities=[...original.heroes.sven.abilities];abilities[2]="A083";return {...original,heroes:{...original.heroes,sven:{...original.heroes.sven,abilities}},abilities:{...original.abilities,A083:source.ability}};}

export function installAutocastFixture(){
 const kit=heroKit("sven"),saved=Object.fromEntries(["target","canCast","onCast","onTick","onSpellStart","onSpellEffect","onSpellEndCast","abilityAvailable","autocastState","onAutocastOrder","abilityPresentation"].map(key=>[key,kit[key]]));
 kit.target=command=>command===2?"unit":saved.target(command);
 kit.abilityAvailable=(match,hero,command)=>command!==2||!hero.skillState?.autocastFixture?.hidden;
 kit.autocastState=(match,hero,command)=>command===2?{enabled:hero.skillState?.autocastFixture?.enabled??false}:null;
 kit.onAutocastOrder=(match,hero,command,enabled)=>{if(command!==2)return false;hero.skillState??={};hero.skillState.autocastFixture??={};hero.skillState.autocastFixture.enabled=enabled;return true;};
 kit.abilityPresentation=(match,hero,command)=>command===2?{icon:match.data.abilities.A083.autocast[hero.skillState?.autocastFixture?.enabled?"deactivateIcon":"activateIcon"]}:saved.abilityPresentation?.(match,hero,command)??null;
 kit.canCast=(match,hero,command,target)=>command===2?Boolean(target&&target.hp>0&&target.team===hero.team):saved.canCast(match,hero,command,target);
 kit.onCast=(match,hero,order,rank)=>{if(order.arg===2)match.emit("autocastFixtureEffect",{source:hero.id,target:order.target,skill:order.arg,rank:rank.rank});else saved.onCast(match,hero,order,rank);};
 for(const name of ["onSpellStart","onSpellEffect","onSpellEndCast"])kit[name]=(match,hero,context)=>{saved[name]?.(match,hero,context);match.emit("autocastFixtureEvent",{source:hero.id,event:name,slot:context.slot});};
 kit.onTick=(match,hero)=>{saved.onTick?.(match,hero);const state=hero.skillState?.autocastFixture;if(state?.enabled&&state.automatic&&hero.hp>0&&!hero.windup&&!hero.skillState?.channel&&hero.order?.type==="hold"&&match.canCast(hero,2,hero))match.command({actor:hero.actor,type:"cast",arg:2,target:hero.id});};
 return ()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete kit[key];else kit[key]=value;}};
}
