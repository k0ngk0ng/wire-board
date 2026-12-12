import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {applyBlind} from "../blind.mjs";
import {uniformDraw} from "../evasion.mjs";
import {isHexed} from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit,isMagicImmune,isWardUnit} from "../spell-protection.mjs";
import {initializeNativeBashPrd,rollNativeBash,nativeBashMeleePlan,applyNativeBashStunLease,syncNativeBashStunLease} from "../native-bash.mjs";

const clock=match=>match.frame*50000;
const skill=(match,slot)=>match.data.abilities[match.data.heroes.trollWarlord.abilities[slot]];
const axesDefinition=(match,command)=>match.data.abilities[command===5?skill(match,1).rangedAbility:skill(match,1).meleeAbility];
const bash=match=>match.data.abilities[skill(match,0).bash];
const living=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const sameRange=(a,b,radius)=>(a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
const illusion=unit=>Boolean(unit.illusion||unit.isIllusion);
const isMelee=unit=>Boolean(unit.skillState?.trollWarlord?.melee);

function state(hero){
 hero.skillState??={};
 return hero.skillState.trollWarlord??={sequence:0,melee:false,mode:0,nextModeUs:0,axes:[],debuffs:[],effects:[],trances:[],fervor:null};
}

function ability(unit,id,active,rank=1){
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.nativeAbilities??=[];
 if(active){
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
  unit.skillState.nativeAbilityLevels[id]=rank;
 }else{
  unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
  delete unit.skillState.nativeAbilityLevels[id];
 }
}

function buff(unit,id,active){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(active){
  if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
 }else{
  for(const holder of [unit,unit.skillState])for(const name of ["buffs","nativeBuffs"]){
   if(Array.isArray(holder[name]))holder[name]=holder[name].filter(value=>value!==id);
  }
 }
}

function allowed(match,unit,definition){
 if(!living(unit)||unit.kind==="structure"||isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.excludedMarker))return false;
 const model=match.blueprint(unit);
 return !model.unitTypes?.includes("structure")&&(!(unit.ancient||model.unitTypes?.includes("ancient"))||definition.allowedAncientTypes.includes(model.type??model.id));
}

function effect(match,hero,target,slot,art,persistent=false){
 const current=state(hero),id=++current.sequence;
 const sequence=!persistent&&art.sequence==="stand"&&art.nativeSequences.death?"death":art.sequence;
 const stand=Object.keys(art.nativeSequences).find(key=>key.startsWith("stand"));
 const until=persistent?null:match.frame+ticks(art.nativeSequences[sequence].durationMs);
 current.effects.push({id,target:target.id,slot,begin:match.frame,until,model:art.model,attachment:art.attachment,sequence,x:target.x,y:target.y,
  stand:persistent?stand??"":"",standAt:match.frame+ticks(art.nativeSequences.birth?.durationMs??0),deathFrames:ticks(art.nativeSequences.death?.durationMs??0)});
 return id;
}

function release(match,hero,id){
 const entry=state(hero).effects.find(value=>value.id===id);
 if(!entry||entry.until!==null)return;
 entry.until=match.frame+entry.deathFrames;
 entry.begin=match.frame;
 entry.sequence="death";
 entry.stand="";
}

function visual(match,hero,entry){
 const unit=match.units.get(entry.target),hold=entry.stand&&match.frame>=entry.standAt;
 const sequence=hold?entry.stand:entry.sequence;
 return {kind:unit?"attachment":"ground",key:"trollWarlord:"+hero.id+":"+entry.id+":"+sequence,source:hero.id,target:unit?.id??0,
  x:entry.x,y:entry.y,skill:entry.slot,model:entry.model,attachment:entry.attachment,sequence,loop:Boolean(hold),begin:hold?entry.standAt:entry.begin,
  until:entry.until,allowDead:true};
}

function switchForm(match,hero){
 const current=state(hero),definition=skill(match,0);
 current.melee=!current.melee;
 ability(hero,definition.bash,current.melee,hero.skills[0]);
 if(current.melee)initializeNativeBashPrd(hero,definition.bash);
 else delete hero.skillState.nativeBashPrd[definition.bash];
 buff(hero,definition.removeBuff,false);
 match.updateVitals(hero);
 hero.hp=Math.max(100,hero.hp);
 match.unitBodies.invalidate();
 match.emit("trollForm",{source:hero.id,skill:0,melee:current.melee,form:match.blueprint(hero).id});
}

function rollBash(match,hero,target,hit){
 if(!isMelee(hero)||illusion(hero)||hit.secondary||hit.weapon?.weaponType!=="normal"||!living(hero)||!living(target)||
  hero.team===target.team||target.invulnerable||target.kind==="structure"||isHexed(match,hero)||isWardUnit(match,target)||isLocustUnit(match,target))return;
 const definition=bash(match),rank=hero.skills[0];
 if(!rank||!hasUnitAbility(match,hero,definition.id)||!match.blueprint(target).targetTypes?.includes("ground"))return;
 const random={nativeRandomWord(channel){
  if(channel!==definition.nativeProducer.channel)throw Error("Unexpected native Bash random channel");
  return uniformDraw(match,4294967296);
 }};
 const roll=rollNativeBash(random,hero,{ability:definition.id,chanceBasisPoints:definition.levels[rank-1].chanceBasisPoints});
 hit.bashRoll={ability:definition.id,rank,success:roll.success,consumed:false};
}

function hitBash(match,hero,target,hit){
 const roll=hit.bashRoll;
 if(!roll||roll.consumed||hit.miss||!roll.success||!living(target)||target.invulnerable||!isMelee(hero))return;
 roll.consumed=true;
 const definition=bash(match),level=definition.levels[roll.rank-1],eventAtUs=clock(match);
 const plan=nativeBashMeleePlan(definition,roll.rank,{sourceUnitFlags:hero.nativeUnitFlags??0,heroicTarget:target.kind==="hero"||illusion(target),
  atUs:eventAtUs,retainedStunUntilUs:Math.max(target.stunUntil??0,target.stunBuffUntil??0)*50000});
 const stun=applyNativeBashStunLease(match,target,plan,{eventAtUs});
 const amount=plan.packet?match.damage(hero,target,level.nativeDamageHundredths,"magic",{origin:"weapon",attack:false,ranged:false,attackType:"ATTACK_TYPE_NORMAL",
  damageType:"DAMAGE_TYPE_FORCE",nativeDamageFlags:plan.packet.nativeDamageFlags,nativeRawDamageBits:plan.packet.rawDamageBits}):0;
 match.emit("bashImpact",{source:hero.id,target:target.id,skill:7,rank:roll.rank,ability:definition.id,eventAtUs,amount,stunBuff:stun.applied?definition.buff.id:null,
  attackTypeIndex:plan.packet?.attackTypeIndex??null,damageTypeId:plan.packet?.damageTypeIndex??null,rawDamageBits:plan.packet?.rawDamageBits??0});
}

function setSpeed(unit,source,id,value,until,buffId=null){
 unit.skillState.speedBonuses=(unit.skillState.speedBonuses??[]).filter(bonus=>bonus.ability!==id||bonus.source!==source);
 if(value)unit.skillState.speedBonuses.push({source,ability:id,attackBasisPoints:value,buff:buffId,until});
}

function fervorStart(match,hero,target){
 if(hero.key!=="trollWarlord"||!hero.skills[2])return;
 const definition=skill(match,2),current=state(hero),integers=hero.skillState.nativeIntegers??={};
 if((integers[definition.gateKey]??hero.nativeIntegers?.[definition.gateKey])===1)return;
 const token="trollWarlord:"+hero.id+":fervor",old=current.fervor;
 const same=old?.target===target.id;
 const stacks=same?Math.min(definition.maximum,old.stacks+1):0;
 const rank=stacks?1+stacks+definition.maximum*(hero.skills[2]-1):1;
 if(!same){
  if(old)match.releaseScriptUnit(old.target,token);
  match.retainScriptUnit(target.id,token);
 }
 ability(hero,definition.marker,true,rank);
 setSpeed(hero,hero.id,definition.marker,definition.speedBasisPoints[rank-1],Number.MAX_SAFE_INTEGER);
 integers[definition.gateKey]=1;
 current.fervor={target:target.id,stacks,rank,gateUs:clock(match)+definition.gateUs};
}

function startModes(match,hero){
 const current=state(hero),definition=skill(match,1);
 const flags=hero.skillState.nativeIntegers??={};
 flags[definition.meleeFlag]=2;
 flags[definition.rangedFlag]=2;
 for(const id of [definition.meleeAbility,definition.rangedAbility])ability(hero,id,true);
 current.nextModeUs=clock(match)+definition.periodUs;
}

function updateMode(match,hero,current){
 if(!current.nextModeUs||current.nextModeUs>clock(match))return;
 const definition=skill(match,1),melee=isMelee(hero),id=melee?definition.meleeAbility:definition.rangedAbility;
 current.nextModeUs+=definition.periodUs;
 current.mode=melee?6:5;
 hero.skillState.nativeIntegers[definition.meleeFlag]=melee?1:2;
 hero.skillState.nativeIntegers[definition.rangedFlag]=melee?2:1;
 hero.skillState.nativeAbilityLevels[id]=hero.skills[1];
}

function summon(match,hero,key,sourceAbility,facing){
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[key],[hero.x/fixed,hero.y/fixed],{ability:sourceAbility,controllable:false});
 unit.facing=facing;
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 unit.skillState??={};
 return unit;
}

function startAxes(match,hero,order,rank){
 const definition=axesDefinition(match,order.arg),ranged=order.arg===5;
 const point=ranged?worldPoint(order.x,order.y):hero;
 const base=Math.atan2(point.y-hero.y,point.x-hero.x);
 const entry={slot:order.arg,x:hero.x,y:hero.y,rank:rank.rank,blades:[],hit:[],evaluation:0,nextUs:clock(match)+definition.periodUs};
 for(let i=0;i<definition.count;i++){
  const direction=ranged?base+(definition.firstMilliDegrees+i*definition.stepMilliDegrees)*Math.PI/180000:0;
  const unit=summon(match,hero,definition.axe,definition.id,Math.round(direction*1000));
  unit.skillState.axeSpeed=Math.round(definition.step*1000000/definition.periodUs);
  entry.blades.push({id:unit.id,cos:Math.round(Math.cos(direction)*1000000),sin:Math.round(Math.sin(direction)*1000000)});
 }
 const carrier=summon(match,hero,definition.proxy,definition.debuff.ability,0);
 ability(carrier,definition.debuff.ability,true);
 entry.proxy=carrier.id;
 state(hero).axes.push(entry);
}

function endDebuff(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const victim=match.units.get(entry.target);
 if(victim){
  buff(victim,entry.buff,false);
  if(entry.slot===5)victim.skillState.slows=(victim.skillState.slows??[]).filter(value=>value.buff!==entry.buff);
  else victim.skillState.blinds=(victim.skillState.blinds??[]).filter(value=>value.buff!==entry.buff);
 }
 release(match,hero,entry.effect);
}

function applyDebuff(match,hero,victim,slot,definition,rank){
 const current=state(hero),debuff=definition.debuff,marker=debuff.buff.id;
 if(victim.invulnerable||isMagicImmune(match,victim)||isWardUnit(match,victim)||slot===6&&!isOrganicUnit(match,victim))return;
 for(const old of current.debuffs)if(old.target===victim.id&&old.slot===slot)endDebuff(match,hero,old);
 const duration=victim.kind==="hero"?rank.debuffMs:rank.unitDebuffMs;
 const until=match.frame+ticks(duration);
 if(slot===6){
  if(!applyBlind(match,victim,duration,marker,{source:hero.id,ability:debuff.ability,missBasisPoints:rank.missBasisPoints}))return;
 }else{
  buff(victim,marker,true);
  victim.skillState.slows??=[];
  victim.skillState.slows.push({source:hero.id,ability:debuff.ability,buff:marker,stackGroup:marker,moveBasisPoints:rank.moveBasisPoints,until});
 }
 current.debuffs.push({target:victim.id,slot,buff:marker,until,effect:effect(match,hero,victim,slot,debuff.buff,true),done:false});
}

function bladeHit(match,hero,victim,entry,definition,due){
 const rank=definition.levels[entry.rank-1],carrier=match.units.get(entry.proxy);
 entry.hit.push(victim.id);
 if(living(carrier)){
  carrier.team=victim.team;
  carrier.ownerActor=victim.ownerActor??victim.actor??victim.team;
  carrier.ownerHeroId=victim.ownerHeroId??victim.id;
  carrier.owner=carrier.ownerHeroId;
  ability(carrier,definition.debuff.ability,true,entry.rank);
  applyDebuff(match,hero,victim,entry.slot,definition,rank);
 }
 const raw=rank.damageHundredths,amount=match.damage(hero,victim,raw,"magic",definition.damageProfile);
 effect(match,hero,victim,entry.slot,definition.impact);
 match.emit("trollAxeHit",{source:hero.id,target:victim.id,skill:entry.slot,rank:rank.rank,raw,amount,sourceAtUs:due});
}

function moveBlade(match,hero,entry,blade,index,definition){
 const unit=match.units.get(blade.id);
 if(!living(unit))return null;
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256,margin=definition.margin*fixed;
 const ranged=entry.slot===5,origin=ranged?entry:hero;
 const step=ranged?entry.evaluation:Math.min(entry.evaluation,definition.lastEvaluation-1);
 const radius=definition.step*(ranged?step:Math.min(step,definition.outwardEnd*2-step))*fixed;
 const angle=ranged?0:(step*definition.turnMilliDegrees+index*definition.separationMilliDegrees)*Math.PI/180000;
 const dx=ranged?radius*blade.cos/1000000:radius*Math.cos(angle);
 const dy=ranged?radius*blade.sin/1000000:radius*Math.sin(angle);
 const x=Math.max(left+margin,Math.min(right-margin,origin.x+Math.round(dx)));
 const y=Math.max(bottom+margin,Math.min(top-margin,origin.y+Math.round(dy)));
 if(!ranged)unit.skillState.axeSpeed=Math.round(Math.hypot(unit.x-x,unit.y-y)*1000000/(definition.periodUs*fixed));
 unit.x=x;
 unit.y=y;
 return unit;
}

function updateAxes(match,hero,entry){
 const definition=axesDefinition(match,entry.slot);
 while(entry.nextUs<=clock(match)){
  const due=entry.nextUs;
  entry.evaluation++;
  entry.nextUs+=definition.periodUs;
  const units=entry.blades.map((blade,index)=>moveBlade(match,hero,entry,blade,index,definition));
  for(const unit of units){
   if(!unit)continue;
   for(const victim of match.units.values()){
    if(victim.team===hero.team||!living(victim)||!sameRange(unit,victim,definition.radius)||entry.hit.includes(victim.id)||!allowed(match,victim,definition))continue;
    bladeHit(match,hero,victim,entry,definition,due);
   }
  }
  if(entry.evaluation===definition.lastEvaluation){
   for(const unit of [...units,match.units.get(entry.proxy)])if(living(unit))match.killNoReward(null,unit,"whirling-axes");
   return false;
  }
 }
 match.vision.updated=-1;
 return true;
}

function castTrance(match,hero,rank){
 const current=state(hero),definition=skill(match,3),until=match.frame+ticks(definition.durationUs/1000);
 for(const ally of match.players){
  if(!ally||ally.team!==hero.team||illusion(ally)||!sameRange({x:0,y:0},ally,definition.radius)||!allowed(match,ally,definition))continue;
  ability(ally,definition.book,true,rank.rank);
  ability(ally,definition.art,true);
  ability(ally,rank.aura,true);
  buff(ally,definition.buff.id,true);
  setSpeed(ally,hero.id,definition.book,rank.speedBasisPoints,until,definition.buff.id);
  const effects=definition.hands.map(art=>effect(match,hero,ally,3,art,true));
  current.trances.push({target:ally.id,aura:rank.aura,effects,until,done:false});
 }
}

function endTrance(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const ally=match.units.get(entry.target),definition=skill(match,3);
 if(ally){
  for(const id of [definition.book,definition.art,entry.aura])ability(ally,id,false);
  buff(ally,definition.buff.id,false);
  setSpeed(ally,hero.id,definition.book,0,match.frame);
 }
 for(const id of entry.effects)release(match,hero,id);
}

export const trollWarlordKit={
 target(slot){return slot===5?"point":[1,2,7].includes(slot)?"passive":"none";},
 abilityAvailable(match,hero,command){
  if(command===1)return false;
  if(command===5||command===6)return hero.skillState?.trollWarlord?.mode===command;
  if(command===7)return isMelee(hero);
  return true;
 },
 canCast(match,hero,command,target){
  return !target&&!illusion(hero)&&[0,3,5,6].includes(command);
 },
 abilityPresentation(match,hero,command){
  if(command===0&&isMelee(hero)){
   const definition=skill(match,0);
   return {icon:definition.rangedIcon,name:definition.rangedName,description:definition.rangedDescription};
  }
 },
 unitDefinition(match,hero,base){
  if(!isMelee(hero))return base;
  const rage=skill(match,0);
  return {...base,...rage.forms[rage.levels[hero.skills[0]-1].form]};
 },
 modifyUnitStats(match,hero,unit,stats){
  if(unit.ownerHeroId!==hero.id||unit.skillState?.axeSpeed===undefined)return stats;
  return {...stats,speed:unit.skillState.axeSpeed};
 },
 onLearn(match,hero,slot){
  if(illusion(hero))return;
  if(slot===0&&isMelee(hero))ability(hero,skill(match,0).bash,true,hero.skills[0]);
  if(slot===1&&hero.skills[1]===1)startModes(match,hero);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)switchForm(match,hero);
  if(order.arg===3)castTrance(match,hero,rank);
  if(order.arg===5||order.arg===6)startAxes(match,hero,order,rank);
 },
 onAttackStart:fervorStart,
 onAttackRoll:rollBash,
 onBeforeAttackDamage:hitBash,
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.trollWarlord;
   if(!current)continue;
   for(const entry of current.debuffs)if(entry.target===victim.id)endDebuff(match,hero,entry);
   for(const entry of current.trances)if(entry.target===victim.id)endTrance(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.trollWarlord;
  if(!current)return;
  for(const unit of match.units.values())if(unit.skillState?.nativeBashStunAlias)syncNativeBashStunLease(match,unit);
  updateMode(match,hero,current);
  if(current.fervor?.gateUs&&current.fervor.gateUs<=clock(match)){
   hero.skillState.nativeIntegers[skill(match,2).gateKey]=2;
   current.fervor.gateUs=0;
  }
  if(current.axes.length)current.axes=current.axes.filter(entry=>updateAxes(match,hero,entry));
  if(current.debuffs.length)current.debuffs=current.debuffs.filter(entry=>{
   const target=match.units.get(entry.target);
   if(!entry.done&&living(target)&&entry.until>match.frame&&hasUnitAbility(match,target,entry.buff))return true;
   endDebuff(match,hero,entry);
   return false;
  });
  if(current.trances.length)current.trances=current.trances.filter(entry=>{
   if(!entry.done&&living(match.units.get(entry.target))&&entry.until>match.frame)return true;
   endTrance(match,hero,entry);
   return false;
  });
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until===null||entry.until>match.frame;
  });
 },
 visuals(match,hero){
  return (hero.skillState?.trollWarlord?.effects??[]).filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));
 },
 aiOrder(match,hero,target){
  if(!living(target)||!match.visibleTo(hero.team,target))return null;
  const near=sameRange(hero,target,180),bladeTarget=target.kind!=="structure"&&!isMagicImmune(match,target)&&!isWardUnit(match,target);
  if(match.canCast(hero,3)&&sameRange(hero,target,500)&&(target.kind==="hero"||target.kind==="structure"))return {type:"cast",arg:3};
  if(bladeTarget&&match.canCast(hero,5)&&sameRange(hero,target,match.rank(hero,5).castRange))return {type:"groundCast",arg:5,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(bladeTarget&&match.canCast(hero,6)&&sameRange(hero,target,425))return {type:"cast",arg:6};
  if(match.canCast(hero,0)&&(isMelee(hero)?!sameRange(hero,target,340):near))return {type:"cast",arg:0};
  return null;
 },
};
