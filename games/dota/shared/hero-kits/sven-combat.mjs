import {cleaveDamage}from "../native-cleave.mjs";
import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit}from "../spell-protection.mjs";

function show(match,source,target,skill,phase,art){
 const {model,sequence,attachment}=art;
 match.emit("skillEffect",{source:source.id,target:target.id,skill,phase,model,sequence,attachment});
}

function eligible(match,source,unit,profile){
 if(unit.team!==source.team||unit.hp<=0||unit.hidden||unit.removed||unit.kind==="structure"||unit.kind==="proxy")return false;
 const def=match.blueprint(unit),type=def.id??unit.key;
 if(unit.structure||def.unitTypes?.includes("structure")||profile.excludedUnitTypes.includes(type))return false;
 if((unit.ancient||def.unitTypes?.includes("ancient"))&&!profile.allowedAncientTypes.includes(type))return false;
 return !hasUnitAbility(match,unit,profile.excludedAbility)&&!isLocustUnit(match,unit);
}

function project(unit,books){
 unit.warcryUntil=0;
 unit.warcryArmor=0;
 if(!books.length){delete unit.skillState.warcry;return;}
 for(const book of books){
  unit.warcryUntil=Math.max(unit.warcryUntil,book.until);
  unit.warcryArmor+=book.armor;
 }
}

export function updateWarcry(match,unit){
 const state=unit.skillState.warcry;
 if(!unit.warcryUntil||unit.hp<=0){project(unit,[]);return;}
 if(!state.books.some(book=>book.until<=match.frame))return;
 state.books=state.books.filter(book=>book.until>match.frame);
 project(unit,state.books);
}

export function castWarcry(match,source,rank){
 const profile=match.data.abilities.A2IS.warcry,radius=profile.radius*fixed;
 for(const unit of match.units.values()){
  const dx=source.x-unit.x,dy=source.y-unit.y;
  if(dx*dx+dy*dy>radius*radius||!eligible(match,source,unit,profile))continue;
  unit.skillState??={};
  if(!unit.warcryUntil)delete unit.skillState.warcry;
  const state=unit.skillState.warcry??={begin:match.frame,books:[]};
  if(state.books.some(book=>book.id===rank.book))continue;
  state.books.push({id:rank.book,source:source.id,armor:rank.armorBonus,until:match.frame+ticks(rank.durationMs)});
  project(unit,state.books);
 }
 show(match,source,source,2,"warcry",profile.effect);
}

export function warcryVisuals(match,hero){
 const result=[],art=match.data.abilities.A2IS.warcry.buffEffect,duration=ticks(art.sequences.birth.durationMs);
 for(const unit of match.units.values()){
  const state=unit.skillState?.warcry;
  if(!state||unit.hp<=0||unit.warcryUntil<=match.frame||state.books[0].source!==hero.id)continue;
  const looping=match.frame>=state.begin+duration,phase=looping?"stand":"birth",begin=state.begin+(looping?duration:0);
  result.push({key:"warcry:"+unit.id+":"+state.begin,kind:"attachment",phase:"warcry",target:unit.id,source:hero.id,skill:2,model:art.model,attachment:art.attachment,
   sequence:art.sequences[phase].sequence,begin,until:unit.warcryUntil,loop:looping,ruleSequence:true,deathOnRemove:true});
 }
 return result;
}

export function cleaveAttack(match,source,target,hit){
 if(!source.skills[1])return;
 const rank=match.rank(source,1);
 cleaveDamage(match,source,target,hit,rank.aoe,rank.damageBasisPoints,other=>show(match,source,other,1,"cleave",match.data.abilities.A01K.cleave.effect));
}
