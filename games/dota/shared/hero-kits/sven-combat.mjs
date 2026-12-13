import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isWardUnit}from "../spell-protection.mjs";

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

function groundEnemy(match,source,unit){
 if(unit.team===source.team||unit.kind==="structure"||unit.kind==="proxy"||unit.hidden||unit.removed)return false;
 const def=match.blueprint(unit);
 if(def.targetTypes?.length&&!def.targetTypes.includes("ground")||def.movementType==="fly"||unit.structure)return false;
 return !isLocustUnit(match,unit)&&!isWardUnit(match,unit);
}

export function cleaveAttack(match,source,target,hit){
 if(!source.skills[1]||hit.miss||!groundEnemy(match,source,target))return;
 const profile=match.data.abilities.A01K.cleave,rank=match.rank(source,1);
 const offset=profile.forwardOffset*fixed,direction=(source.facing??0)/1000;
 const x=source.x+Math.round(offset*Math.cos(direction)),y=source.y+Math.round(offset*Math.sin(direction));
 const tolerance=Math.ceil(profile.boundaryToleranceMillionths*(profile.positionScale*fixed)**2/1000000);
 const amount=Math.round(hit.amount*rank.damageBasisPoints/10000);
 const context={origin:"weapon",attack:true,ranged:false,attackType:hit.attackType,damageType:profile.damageType,damageTypeMask:profile.damageTypeMask};
 for(const other of match.units.values()){
  if(other.id===target.id||other.hp<=0||other.invulnerable||!groundEnemy(match,source,other))continue;
  const dx=other.x-x,dy=other.y-y,limit=(rank.aoe+Math.max(profile.minimumCollision,match.blueprint(other).collision??other.radius))*fixed;
  if(dx*dx+dy*dy>=limit*limit+tolerance)continue;
  show(match,source,other,1,"cleave",profile.effect);
  match.damage(source,other,amount,"cleave",context);
 }
}
