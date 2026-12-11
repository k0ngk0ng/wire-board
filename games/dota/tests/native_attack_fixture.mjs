import {heroKit}from "../shared/hero-kits/registry.mjs";

export function nativeAttackData(original){
 const data=structuredClone(original),id=data.heroes.sniper.abilities[0],ability=data.abilities[id];
 ability.target="unit";ability.levels=ability.levels.map(rank=>({...rank,mana:12,cooldownMs:0,castRange:625}));return data;
}

export function installNativeAttackFixture(){
 const kit=heroKit("sniper"),defender=heroKit("sven"),keys=["target","canCast","attackAbility","onCast","onAttackRoll","onAttackHit","onAttackImpact","onAttackStart","onSpellStart","onSpellEffect","onSpellEndCast","unitDefinition","modifyStats"],saved=Object.fromEntries(keys.map(key=>[key,kit[key]])),savedEvasion=defender.evasionBasisPoints;
 kit.target=command=>command===0?"unit":saved.target(command);
 kit.canCast=(match,source,command,target)=>command===0?Boolean(target&&target.hp>0&&target.team!==source.team&&match.visibleTo(source.team,target)):saved.canCast?.(match,source,command,target)??true;
 kit.attackAbility=(match,source,command)=>command===0?{spellStart:Boolean(source.skillState?.nativeAttackFixture?.spellStart)}:null;
 kit.onCast=(match,source,order,rank)=>{if(order.arg===0)match.emit("fixtureOrdinaryCast",{source:source.id});else saved.onCast?.(match,source,order,rank);};
 kit.onAttackStart=(match,source,target)=>match.emit("fixtureAttackStart",{source:source.id,target:target.id});
 kit.onSpellStart=(match,source,context)=>{const {kind,...fields}=context;if(source.key==="sniper")match.emit("fixtureSpellStart",{source:source.id,...fields,spellKind:kind});};
 kit.onSpellEffect=(match,source,context)=>{const {kind,...fields}=context;if(source.key==="sniper")match.emit("fixtureSpellEffect",{source:source.id,...fields,spellKind:kind});};
 kit.onSpellEndCast=(match,source,context)=>{const {kind,...fields}=context;if(source.key==="sniper")match.emit("fixtureSpellEnd",{source:source.id,...fields,spellKind:kind});};
 kit.modifyStats=(match,source,stats)=>{const raw=source.skillState?.nativeAttackFixture?.rawDamageHundredths;return {...saved.modifyStats?.(match,source,stats)??stats,manaRegen:0,hpRegen:0,...(Number.isSafeInteger(raw)?{min:Math.floor(raw/100),max:Math.floor(raw/100),damageRemainderHundredths:raw-Math.floor(raw/100)*100}:{})};};
 kit.unitDefinition=(match,source,base)=>source.skillState?.nativeAttackFixture?.melee?{...base,attackProjectileSpeed:0,projectile:null,weaponVisual:match.data.heroes.sven.weaponVisual}:base;
 kit.onAttackRoll=(match,source,target,hit)=>{
  const manual=hit.attackAbility?.manual&&hit.attackAbility.command===0,state=source.skillState?.nativeAttackFixture;if(!manual&&!state?.auto)return;
  if(!manual){if(source.mana<1200)return;source.mana-=1200;}
  hit.fixtureAttack={manual:Boolean(manual),rank:manual?hit.attackAbility.rank:source.skills[0]};
  hit.projectile={model:match.data.heroes.luna.projectile,speed:750,arcBasisPoints:1500,homing:true,weaponVisual:{...match.data.heroes.sniper.weaponVisual,launchZ:91,impactZ:73}};
  match.emit("fixtureAttackRelease",{source:source.id,target:target.id,manual:Boolean(manual),costPaid:Boolean(hit.attackAbility?.costPaid)});
 };
 kit.onAttackHit=(match,source,target,hit,damage)=>{if(hit.fixtureAttack)match.emit("fixtureAttackHit",{source:source.id,target:target.id,damage,manual:hit.fixtureAttack.manual});};
 kit.onAttackImpact=(match,source,target,hit,damage)=>match.emit("fixtureAttackImpact",{source:source.id,target:target.id,damage,miss:hit.miss});
 defender.evasionBasisPoints=(match,target,source,hit)=>target.skillState?.fixtureEvasion?10000:savedEvasion?.(match,target,source,hit)??0;
 return ()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete kit[key];else kit[key]=value;}if(savedEvasion===undefined)delete defender.evasionBasisPoints;else defender.evasionBasisPoints=savedEvasion;};
}
