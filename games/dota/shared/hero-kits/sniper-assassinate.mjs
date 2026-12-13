import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {captureSpellBlock}from "../spell-protection.mjs";

function warningHero(match,target){
 const actor=target.ownerActor??target.actor;
 const hero=Number.isSafeInteger(actor)?match.hero(actor):null;
 return hero?.team===target.team&&hero.hp>0?hero:null;
}

export function beginAssassinate(match,hero,order){
 if(order.arg!==3)return;
 const target=match.units.get(order.target);
 if(!target||!hero.skillState.spellCast)return false;
 const profile=match.data.abilities.A04P.assassinate;
 const until=match.frame+ticks(profile.timeoutMs);
 const warning=warningHero(match,target);
 const record={source:hero.id,team:hero.team,ability:hero.skillState.spellCast.ability,until};
 hero.skillState.assassinate={target:target.id,warning:warning?.id??0,begin:match.frame,until};
 const state=target.skillState??={};
 (state.directSightReveals??=[]).push({...record,shareVision:true});
 (state.trueSightReveals??=[]).push({...record});
 if(warning){
  const buffs=warning.skillState.buffs??=[];
  if(!buffs.includes(profile.targetBuff))buffs.push(profile.targetBuff);
 }
 match.vision.update(match,true);
}

function clearAim(match,hero){
 const aim=hero.skillState?.assassinate;
 if(!aim)return;
 delete hero.skillState.assassinate;
 const target=match.units.get(aim.target),warning=match.units.get(aim.warning);
 const spell=match.data.abilities.A04P;
 for(const field of ["directSightReveals","trueSightReveals"]){
  const entries=target?.skillState?.[field];
  if(entries)target.skillState[field]=entries.filter(entry=>entry.source!==hero.id||entry.ability!==spell.id&&entry.ability!==spell.variants[0].id);
 }
 if(warning&&!match.players.some(unit=>unit?.skillState?.assassinate?.warning===warning.id)){
  warning.skillState.buffs=warning.skillState.buffs?.filter(id=>id!==spell.assassinate.targetBuff)??[];
 }
 match.vision.update(match,true);
}

export function endAssassinate(match,caster,event){
 if(caster.key==="sniper"&&event.kind==="hero"&&event.slot===3)clearAim(match,caster);
}

export function updateAssassinate(match,hero){
 const aim=hero.skillState?.assassinate;
 if(!aim)return;
 const target=match.units.get(aim.target);
 if(!target||target.hp<=0||target.hidden||target.removed){
  match.clearOrder(hero,"invalidated");
  clearAim(match,hero);
 }else if(!hero.skillState.spellCast||match.frame>=aim.until)clearAim(match,hero);
}

export function assassinateDeath(match,target){
 for(const hero of match.players){
  if(hero?.skillState?.assassinate?.target!==target.id)continue;
  match.clearOrder(hero,"target-death");
  clearAim(match,hero);
 }
}

export function launchAssassinate(match,source,order,rank){
 const cast=source.skillState?.spellCast;
 if(cast)cast.backswingUntil=match.frame+ticks(match.blueprint(source).castBackswingMs);
 const spell=match.data.abilities.A04P;
 launchSpellProjectile(match,source,order,rank,{homing:spell.homing,speed:spell.projectileSpeed,impactSteps:1});
}

export function impactAssassinate(match,source,target,hit,rank){
 if(!target||target.hp<=0||target.removed||target.invulnerable||hit.blocked||captureSpellBlock(match,source,target,hit.skill))return;
 applyStun(match,target,rank.stunMs,match.data.abilities.A04P.stunBuff);
 match.damage(source,target,hit.amount,rank.damageType);
 match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,ability:hit.ability,projectile:hit.projectile,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

export function assassinateVisuals(match,hero){
 const aim=hero.skillState?.assassinate;
 if(!aim||aim.until<=match.frame)return [];
 const spell=match.data.abilities.A04P;
 return [{key:"assassinate:"+hero.id+":"+aim.begin,source:hero.id,target:aim.target,skill:3,model:spell.aimEffect,
  attachment:spell.assassinate.attachment,sequence:"stand",loop:true,begin:aim.begin,deathOnRemove:true,audienceTeam:hero.team,observers:true}];
}
