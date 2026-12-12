import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,defaultFlyHeight,setFlyHeight}from "../status.mjs";
import {clearAbilityCooldown,setAbilityCooldown}from "../cooldowns.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";

function ability(match,slot){
 const spec=match.data.heroes.rubick;
 return match.data.abilities[slot===5?spec.auxiliaryAbilities[0].abilityId:spec.abilities[slot]];
}
function state(hero){
 hero.skillState??={};
 return hero.skillState.rubick??={serial:0,lifts:[],bolts:[],reductions:[],field:null,flights:[],effects:[],lightning:[],stolen:null,removals:[],delegates:[]};
}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function squared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function classified(match,unit,type){return Boolean(unit.kind===type||unit[type]||match.blueprint(unit).unitTypes?.includes(type));}
function integer(unit,key){return unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key]??0;}
function setInteger(unit,key,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;}
function raw(id){return [...id].reduce((value,char)=>value*256+char.charCodeAt(0),0);}
function grant(unit,id,rank=1){
 unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=rank;
}
function remove(unit,id){
 if(unit.nativeAbilities)unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 if(unit.skillState?.nativeAbilityLevels)delete unit.skillState.nativeAbilityLevels[id];
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function buff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function withScepter(match,hero){
 const scepter=ability(match,3).scepter;
 return hasUnitAbility(match,hero,scepter.book)||hero.inventory?.some(item=>item&&scepter.itemIds.includes(item.id));
}
function allowed(match,unit,spell){
 return alive(unit)&&!classified(match,unit,"structure")&&!hasUnitAbility(match,unit,spell.excludedMarker)&&
  (!classified(match,unit,"ancient")||spell.ancientExceptions.includes(match.blueprint(unit).id));
}
function spawn(match,owner,point,key,id,level){
 const unit=match.spawnSummoned(owner,match.data.summonedUnits[key],[point.x/fixed,point.y/fixed],{ability:id,controllable:false});
 delete unit.definition;
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 if(level)grant(unit,id,level);
 return unit;
}
function sound(match,hero,slot,key,point){
 match.emit("skillSound",{source:hero.id,skill:slot,key,x:point.x/fixed,y:point.y/fixed,z:0,volume:127,global:false});
}
function effect(match,hero,slot,name,point,ground=false,sustained=false){
 const current=state(hero),art=ability(match,slot)[name];
 const entry={serial:++current.serial,slot,name,target:ground?0:point.id,x:point.x,y:point.y,begin:match.frame,sustained,releaseAt:null,
  until:sustained?Number.MAX_SAFE_INTEGER:match.frame+ticks(art.modelDurationMs)};
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,persistent:true,sequence:art.sequence,
  durationMs:sustained?0:art.modelDurationMs,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
 return entry.serial;
}
function release(match,hero,serial){
 const entry=state(hero).effects.find(item=>item.serial===serial);
 if(!entry||entry.releaseAt!==null)return;
 entry.releaseAt=match.frame;
 entry.until=match.frame+ticks(ability(match,entry.slot)[entry.name].nativeSequences.death?.durationMs??0);
}
function nativeVisuals(match,hero,current){
 const result=[];
 for(const entry of current.effects){
  if(entry.until<=match.frame)continue;
  const art=ability(match,entry.slot)[entry.name],target=match.units.get(entry.target),ground=!alive(target),sequence=entry.releaseAt===null?art.sequence:"death";
  result.push({
   kind:ground?"ground":"attachment",key:["rubick",hero.id,entry.serial,sequence].join(":"),source:hero.id,target:ground?0:target.id,
   model:art.model,sequence,attachment:art.attachment,skill:entry.slot,begin:entry.releaseAt??entry.begin,until:entry.until===Number.MAX_SAFE_INTEGER?null:entry.until,
   loop:entry.sustained&&entry.releaseAt===null,x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,
  });
 }
 const settings=ability(match,1).lightning;
 for(const line of current.lightning)if(line.until>match.frame)result.push({
  ...line,kind:"lightning",key:["rubick",hero.id,"lightning",line.serial].join(":"),source:hero.id,skill:1,type:settings.type,texture:settings.texture,settings,
 });
 return result;
}

function clip(point,spell,margin){
 const [left,bottom,right,top]=spell.bounds;
 return {x:Math.max((left+margin)*fixed,Math.min((right-margin)*fixed,point.x)),y:Math.max((bottom+margin)*fixed,Math.min((top-margin)*fixed,point.y))};
}
function clampThrow(unit,point,spell){
 const length=Math.sqrt(squared(unit,point)),limit=spell.maximumDistance*fixed;
 return length<=limit?{x:point.x,y:point.y}:{x:unit.x+Math.round((point.x-unit.x)*limit/length),y:unit.y+Math.round((point.y-unit.y)*limit/length)};
}
function inRegion(point,spell){
 return spell.regions.some(([l,b,r,t])=>point.x>=l*fixed&&point.x<=r*fixed&&point.y>=b*fixed&&point.y<=t*fixed);
}
function landingPoint(point,spell){
 const origin=clip(point,spell,spell.margin);
 if(!inRegion(origin,spell))return origin;
 for(let i=1;i<=spell.regionLimit;i++)for(const [dx,dy] of [[1,1],[1,-1],[-1,1],[-1,-1]]){
  const next={x:origin.x+dx*spell.regionStep*i*fixed,y:origin.y+dy*spell.regionStep*i*fixed};
  if(!inRegion(next,spell))return clip(next,spell,spell.landingMargin);
 }
 return clip(origin,spell,spell.landingMargin);
}
function lift(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),spell=ability(match,0),land=ability(match,5);
 spawn(match,target,target,spell.proxy,spell.stun,rank.rank);
 applyStun(match,target,rank.stunMs,spell.stunBuff);
 target.pathingDisabled=true;
 grant(hero,land.id);
 match.unitBodies.invalidate();
 const entry={serial:++current.serial,target:target.id,point:{x:target.x,y:target.y},nextUs:match.frame*50000+spell.periodUs,count:0,
  moveAt:rank.evaluations-spell.descentSteps,oscillation:0,direction:1,fall:null,complete:false,fly:!spell.noFly.includes(match.blueprint(target).id),
  effect:effect(match,hero,0,"effect",target,false,true),marker:effect(match,hero,5,"marker",target,true,true)};
 current.lifts.push(entry);
 match.retainScriptUnit(target.id,"rubick-lift:"+hero.id+":"+entry.serial);
}
function activeLift(hero){return hero.skillState?.rubick?.lifts.find(entry=>!entry.fall&&!entry.complete);}
function chooseLanding(match,hero,order){
 const entry=activeLift(hero),target=match.units.get(entry?.target);
 if(!target)return;
 const spell=ability(match,0);
 entry.point=clampThrow(target,worldPoint(order.x,order.y),spell);
 release(match,hero,entry.marker);
 entry.marker=effect(match,hero,5,"marker",entry.point,true,true);
}
function beginFall(match,target,entry){
 entry.fall={x:target.x,y:target.y,count:0};
 entry.point=clampThrow(target,entry.point,ability(match,0));
}
function land(match,hero,target,entry){
 const spell=ability(match,0),rank=spell.levels[hero.skills[0]-1],point=landingPoint(entry.point,spell);
 match.forcePosition(target,point.x,point.y);
 const hit=[];
 for(const unit of [...match.units.values()]){
  if(unit===target||unit.team===hero.team||!within(unit,target,spell.landingRadius)||!allowed(match,unit,spell))continue;
  spawn(match,unit,unit,spell.proxy,spell.otherStun,rank.otherStunLevel);
  if(!isMagicImmune(match,unit)&&isOrganicUnit(match,unit)&&applyStun(match,unit,rank.otherStunMs,spell.otherBuff))hit.push(unit.id);
 }
 const trees=match.destructibles.killSquare(point.x,point.y,spell.treeExtent);
 effect(match,hero,0,"landing",point,true);
 release(match,hero,entry.effect);
 release(match,hero,entry.marker);
 if(entry.fly)setFlyHeight(match,target,defaultFlyHeight(match,target));
 target.pathingDisabled=false;
 match.unitBodies.invalidate();
 entry.complete=true;
 match.releaseScriptUnit(target.id,"rubick-lift:"+hero.id+":"+entry.serial);
 match.emit("rubickLand",{source:hero.id,target:target.id,skill:0,hit,trees,...point});
}
function liftStep(match,hero,entry){
 const spell=ability(match,0),target=match.units.get(entry.target);
 entry.nextUs+=spell.periodUs;
 if(!target){
  entry.complete=true;
  release(match,hero,entry.effect);
  release(match,hero,entry.marker);
  return;
 }
 if(entry.fall){
  const n=++entry.fall.count;
  if(n===spell.descentSteps){land(match,hero,target,entry);return;}
  const point=clip({x:entry.fall.x+Math.round((entry.point.x-entry.fall.x)*n/spell.descentSteps),
   y:entry.fall.y+Math.round((entry.point.y-entry.fall.y)*n/spell.descentSteps)},spell,spell.margin);
  target.x=point.x;
  target.y=point.y;
  if(entry.fly)setFlyHeight(match,target,spell.fallStart-spell.fallStep*n);
  return;
 }
 const disabled=target.stunUntil>match.frame&&spell.disableBuffs.includes(target.stunBuff)||
  spell.disableKeys.some(key=>integer(target,key)===1)||spell.disableBuffs.some(id=>hasUnitAbility(match,target,id));
 if(!alive(target)||!disabled){beginFall(match,target,entry);return;}
 target.pathingDisabled=true;
 entry.count++;
 entry.oscillation+=entry.direction*spell.oscillationStep;
 if(Math.abs(entry.oscillation)===spell.oscillationLimit)entry.direction*=-1;
 if(entry.fly)setFlyHeight(match,target,entry.count<spell.riseSteps?entry.count*spell.riseStep:spell.height+entry.oscillation);
 if(entry.count>entry.moveAt){
  if(entry.fly)setFlyHeight(match,target,spell.height);
  beginFall(match,target,entry);
 }
}

function fadeBolt(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,1))return;
 const spell=ability(match,1),current=state(hero);
 const proxy=spawn(match,hero,hero,ability(match,0).proxy,spell.native,rank.rank);
 sound(match,hero,1,spell.soundKey,hero);
 const first=Math.max(1,ticks(Math.round(Math.sqrt(squared(hero,target))*1000/(fixed*spell.speed))));
 current.bolts.push({
  caster:proxy.id,damage:{target:target.id,x:hero.x,y:hero.y,next:match.frame+first,amount:rank.damageHundredths,hit:[],complete:false},
  script:{target:target.id,next:match.frame+ticks(spell.scriptPeriodMs),hit:[],complete:false},
 });
}
function nextBolt(match,hero,entry,target,script){
 const spell=ability(match,1),radius=script?spell.scriptRadius:spell.nativeRadius;
 const candidates=[...match.units.values()].filter(unit=>unit.team!==hero.team&&within(unit,target,radius)&&!entry.hit.includes(unit.id)&&
  allowed(match,unit,spell)&&!isMagicImmune(match,unit)&&match.visibleTo(hero.team,unit)&&
  (script||!unit.invulnerable&&isOrganicUnit(match,unit)&&!isLocustUnit(match,unit)));
 return candidates.sort((a,b)=>squared(a,target)-squared(b,target)||a.id-b.id)[0];
}
function boltDamage(match,hero,bolt){
 const spell=ability(match,1),entry=bolt.damage,target=match.units.get(entry.target),caster=match.units.get(bolt.caster);
 if(!alive(target)||!caster){entry.complete=true;return;}
 entry.hit.push(target.id);
 const current=state(hero);
 current.lightning.push({serial:++current.serial,target:target.id,x:entry.x,y:entry.y,tx:target.x,ty:target.y,sourceHeight:60,targetHeight:match.blueprint(target).weaponVisual?.impactZ??60,
  begin:match.frame,until:match.frame+ticks(spell.lightning.durationMs)});
 const amount=match.damage(caster,target,entry.amount,"magic",{origin:"script",attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_LIGHTNING",attack:true,ranged:true});
 effect(match,hero,1,"effect",target);
 match.emit("rubickBoltDamage",{source:hero.id,proxy:caster.id,target:target.id,skill:1,index:entry.hit.length,raw:entry.amount,amount});
 const next=entry.hit.length<spell.maxDamageTargets&&nextBolt(match,hero,entry,target,false);
 if(!next){entry.complete=true;return;}
 entry.x=target.x;
 entry.y=target.y;
 entry.target=next.id;
 entry.amount=Math.floor(entry.amount*spell.retainedBasisPoints/10000);
 entry.next=match.frame+Math.max(1,ticks(Math.round(Math.sqrt(squared(target,next))*1000/(fixed*spell.speed))));
}
function clearReduction(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!target)return;
 remove(target,entry.id);
 if(target.skillState?.attackBonuses)target.skillState.attackBonuses=target.skillState.attackBonuses.filter(value=>value.source!==hero.id||value.ability!==entry.id);
}
function boltReduction(match,hero,entry){
 const spell=ability(match,1),target=match.units.get(entry.target);
 if(!target){entry.complete=true;return;}
 entry.hit.push(target.id);
 const rank=spell.levels[hero.skills[1]-1],isHero=classified(match,target,"hero"),current=state(hero);
 const id=isHero?rank.heroAbility:rank.unitAbility,amount=isHero?rank.heroReduction:rank.unitReduction,until=match.frame+ticks(spell.debuffMs);
 if(alive(target)){
  const old=current.reductions.find(record=>record.target===target.id&&record.id===id);
  if(old){clearReduction(match,hero,old);current.reductions=current.reductions.filter(record=>record!==old);}
  grant(target,id);
  target.skillState.attackBonuses??=[];
  target.skillState.attackBonuses.push({source:hero.id,ability:id,stackGroup:id,until,damageHundredths:-amount});
  current.reductions.push({target:target.id,id,until});
 }
 sound(match,hero,1,spell.soundKey,target);
 match.emit("rubickBoltDebuff",{source:hero.id,target:target.id,skill:1,rank:rank.rank,id,amount,until});
 const next=entry.hit.length<spell.scriptLimit&&nextBolt(match,hero,entry,target,true);
 if(!next){entry.complete=true;return;}
 entry.target=next.id;
 entry.next+=ticks(spell.scriptPeriodMs);
}

function clearField(match,hero,target){
 if(!target)return;
 const definition=ability(match,2);
 for(const rank of definition.levels){remove(target,rank.book);remove(target,rank.resistance);}
 remove(target,definition.buff);
 if(target.skillState?.spellResistances)target.skillState.spellResistances=target.skillState.spellResistances.filter(entry=>entry.source!==hero.id||entry.spell!==definition.id);
}
function fieldPulse(match,hero,current){
 const spell=ability(match,2),rank=spell.levels[hero.skills[2]-1];
 const group=alive(hero)?[...match.units.values()].filter(unit=>unit.team===hero.team&&within(hero,unit,spell.radius)&&classified(match,unit,"hero")&&
  allowed(match,unit,spell)&&!spell.excludedTypes.includes(match.blueprint(unit).id)).sort((a,b)=>a.id-b.id):[];
 for(const id of current.targets){
  const target=match.units.get(id);
  if(!group.includes(target))clearField(match,hero,target);
 }
 for(const unit of group){
  if(!hasUnitAbility(match,unit,rank.book)||!hasUnitAbility(match,unit,rank.resistance)){
   clearField(match,hero,unit);
   grant(unit,rank.book);
   grant(unit,rank.resistance);
   unit.skillState.spellResistances??=[];
   unit.skillState.spellResistances.push({source:hero.id,ability:rank.resistance,spell:spell.id,until:Number.MAX_SAFE_INTEGER,damageTakenBasisPoints:rank.damageTakenBasisPoints});
  }
  if(within(hero,unit,spell.visualRadius))buff(unit,spell.buff);
  else remove(unit,spell.buff);
 }
 current.targets=group.map(unit=>unit.id);
 if(alive(hero)&&!current.effect)current.effect=effect(match,hero,2,"effect",hero,false,true);
 if(!alive(hero)&&current.effect){release(match,hero,current.effect);current.effect=0;}
 current.next+=ticks(spell.periodMs);
}

function infestRelease(hero){
 return hero?.skillState?.lifestealer?.infest?hero.skillState.rubick?.infestExit:null;
}
function infestOrder(order,release){
 return order.type==="abilityOrder"?{...order,arg:order.arg===release.command?release.slot:-1}:order;
}
function commandSource(match,hero,slot){
 const release=infestRelease(hero);
 if(slot===7&&release)return release;
 const stolen=hero?.skillState?.rubick?.stolen;
 if(!stolen)return null;
 return slot===6?stolen:slot===7?stolen.auxiliary:slot===8?stolen.secondary:null;
}
function nativeCommand(match,key,slot,rank){
 const spec=match.data.heroes[key],aux=spec?.auxiliaryAbilities?.find(entry=>entry.command===slot);
 if(!spec||!Number.isSafeInteger(slot))return null;
 const baseId=spec.abilities[slot]??aux?.abilityId,base=match.data.abilities[baseId];
 if(!base||!rank||!match.kit(key))return null;
 return {key,slot,baseId,id:baseId,rank:Math.min(base.levels.length,rank),nativeRank:rank,rankSlot:aux?.rankSlot??slot,immediateOrder:Boolean(aux?.immediateOrder)};
}
function auxiliaryCommands(match,hero,declared){
 const stolen=hero.skillState?.rubick?.stolen;
 if(!stolen&&!infestRelease(hero))return declared;
 const commands=stolen?.secondary?[...declared,{...declared.find(value=>value.command===7),command:8}]:declared;
 return commands.map(original=>{
  const selected=commandSource(match,hero,original.command);
  if(!selected)return original;
  const abilityId=match.data.abilities[selected.id]?.levels?.length>=selected.rank?selected.id:selected.baseId;
  return {...original,abilityId,fixedRank:selected.rank,...(selected.immediateOrder?{immediateOrder:true}:{})};
 });
}
function capture(match,caster,event){
 if(caster.kind!=="hero"||caster.key==="rubick"||event.kind!=="hero")return;
 const definition=ability(match,3);
 if(!event.ability||definition.excluded.includes(event.ability))return;
 const rank=event.nativeRank??match.rank(caster,event.slot)?.rank??caster.skills[event.slot];
 const selection=nativeCommand(match,caster.key,event.slot,rank);
 if(!selection)return;
 selection.id=event.ability;
 const pair=definition.pairs.find(row=>row.includes(event.ability));
 if(pair&&event.ability===pair[0]&&match.rank(caster,event.slot)?.scepter)selection.id=pair[1];
 caster.skillState.rubickTrace=selection;
 setInteger(caster,definition.spellKey,raw(selection.id));
 setInteger(caster,definition.rankKey,selection.nativeRank);
}
function selectSpell(match,hero,target){
 const spell=ability(match,3),trace=target.skillState?.rubickTrace;
 if(!trace||!integer(target,spell.spellKey)||spell.excluded.includes(trace.id))return null;
 const source=match.kit(trace.key);
 if(!source?.onCast||trace.immediateOrder)return null;
 const pair=spell.pairs.find(row=>row.includes(trace.id)),scepter=Boolean(pair&&withScepter(match,hero));
 const selected={...trace,id:pair?pair[Number(scepter)]:trace.id,scepter,auxiliary:null,command:6};
 const spec=match.data.heroes[selected.key];
 for(const aux of spec.auxiliaryAbilities??[]){
  const consume=selected.id==="A0SW"&&aux.abilityId==="A0SX";
  if(aux.rankSlot!==selected.rankSlot||aux.command===selected.slot||!consume&&!spell.cleanup.includes(aux.abilityId))continue;
  const command=nativeCommand(match,selected.key,aux.command,aux.fixedRank??selected.rank);
  if(!command)continue;
  if(!selected.auxiliary)selected.auxiliary={...command,command:7};
  else if(command.immediateOrder&&command.baseId==="A205")selected.secondary={...command,command:8};
 }
 return selected;
}
function label(match,hero,point,selected,receiving){
 const definition=ability(match,3),native=match.data.abilities[selected.id]??match.data.abilities[selected.baseId];
 sound(match,hero,3,receiving?definition.arrivalSound:definition.launchSound,point);
 match.emit("rubickSpellName",{source:hero.id,target:point.id,textTarget:point.id,skill:3,ability:selected.id,text:native.name,
  floatingText:receiving?definition.arrivalText:definition.launchText});
}
function startSteal(match,hero,target){
 if(captureSpellBlock(match,hero,target,3))return;
 const selected=selectSpell(match,hero,target);
 if(!selected)return;
 const spell=ability(match,3),current=state(hero),unit=spawn(match,target,target,spell.projectile,spell.id);
 unit.skillState??={};
 unit.skillState.rubickFlightSpeed=spell.speed;
 unit.facing=target.facing;
 effect(match,hero,3,"effect",target);
 label(match,hero,target,selected,false);
 current.flights.push({serial:++current.serial,unit:unit.id,target:target.id,selected,nextUs:match.frame*50000+spell.periodUs,complete:false});
}
function forget(match,hero,reason){
 const current=state(hero),entry=current.stolen;
 if(!entry)return;
 const definition=ability(match,3);
 if(entry.key==="phoenix"&&hero.skillState.phoenix?.ray&&entry.auxiliary?.id==="A1Z3"){
  delegate(match,hero,entry,"onSpellEffect",{kind:"hero",slot:entry.auxiliary.slot,ability:entry.auxiliary.id});
 }
 for(const id of definition.cleanup)remove(hero,id);
 setInteger(hero,definition.activeKey,-1);
 const delay=Math.max(1,definition.cleanupSeconds+1-Math.floor((match.frame-entry.lastCast)/20));
 current.removals.push({id:entry.id,at:match.frame+20*delay,cooldown:hero.cooldowns[6],window:hero.skillState.cooldowns?.[6]??null});
 current.stolen=null;
 clearAbilityCooldown(hero,6,0);
 clearAbilityCooldown(hero,7,0);
 match.emit("rubickForget",{source:hero.id,skill:3,ability:entry.id,reason});
}
function receive(match,hero,flight){
 const current=state(hero),spell=ability(match,3),target=match.units.get(flight.target),selected=flight.selected;
 if(current.stolen)forget(match,hero,"replaced");
 if(target)for(const key of spell.transferKeys)if(integer(target,key)>0)setInteger(hero,key,integer(target,key));
 const rank=spell.levels[hero.skills[3]-1],until=match.frame+ticks(rank.durationMs);
 current.stolen={...selected,begin:match.frame,until,warning:until-ticks(spell.warningMs),warned:false,lastCast:0};
 setInteger(hero,spell.activeKey,raw(selected.id));
 grant(hero,selected.id,selected.nativeRank);
 const old=current.removals.find(entry=>entry.id===selected.id&&entry.cooldown>match.frame);
 if(old?.window)setAbilityCooldown(hero,6,old.window.beginFrame,old.cooldown);
 current.removals=current.removals.filter(entry=>entry.id!==selected.id);
 label(match,hero,hero,selected,true);
 match.emit("rubickSteal",{source:hero.id,target:flight.target,skill:3,ability:selected.id,rank:selected.nativeRank,until});
}
function flightStep(match,hero,entry){
 const spell=ability(match,3),unit=match.units.get(entry.unit);
 if(!alive(unit)){entry.complete=true;return;}
 const angle=Math.atan2(hero.y-unit.y,hero.x-unit.x);
 unit.facing=Math.round(angle*1000);
 unit.x+=Math.round(Math.cos(angle)*spell.stepFixed);
 unit.y+=Math.round(Math.sin(angle)*spell.stepFixed);
 entry.nextUs+=spell.periodUs;
 if(!alive(hero)||squared(hero,unit)<=spell.stepFixed**2){
  entry.complete=true;
  match.killNoReward(hero,unit,"rubick-return");
  if(alive(hero))receive(match,hero,entry);
 }
}
function maintainSteal(match,hero,current,now){
 for(const entry of current.flights)while(!entry.complete&&entry.nextUs<=now)flightStep(match,hero,entry);
 current.flights=current.flights.filter(entry=>!entry.complete);
 const active=current.stolen,spell=ability(match,3);
 if(active&&!active.warned&&active.warning<=match.frame){
  active.warned=true;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:3,text:spell.warningText,lifetimeMs:spell.warningDisplayMs,color:[255,255,3,3],audienceActor:hero.actor});
 }
 if(active&&active.until<=match.frame)forget(match,hero,"expired");
 current.removals=current.removals.filter(entry=>{
  if(current.stolen?.id===entry.id)return false;
  if(entry.at>match.frame)return true;
  if(!alive(hero)){entry.at+=20;return true;}
  remove(hero,entry.id);
  return false;
 });
}

function cooldownView(hero,selection,values,empty){
 const mapped=key=>typeof key==="string"&&/^\d+$/.test(key);
 const active=key=>Number(key)===selection.slot&&commandSource(null,hero,selection.command)?.id===selection.id;
 return new Proxy(values,{
  get(target,key){return !mapped(key)?target[key]:active(key)?target[selection.command]:empty;},
  set(target,key,value){
   if(!mapped(key))target[key]=value;
   else if(active(key))target[selection.command]=value;
   return true;
  },
  deleteProperty(target,key){
   if(!mapped(key))delete target[key];
   else if(active(key))delete target[selection.command];
   return true;
  },
 });
}
function donor(match,hero,selection,singleOwner=false){
 const levels=selection.ranks?.slice()??[0,0,0,0];
 levels[selection.rankSlot]=selection.rank;
 const cooldowns=cooldownView(hero,selection,hero.cooldowns,0);
 const skillState=new Proxy(hero.skillState,{get(current,key){
  if(key==="cooldowns"&&current.cooldowns)return cooldownView(hero,selection,current.cooldowns,undefined);
  return current[key];
 }});
 const actor=new Proxy(hero,{get(unit,key){
  if(key==="key")return selection.key;
  if(key==="skills")return levels;
  if(key==="cooldowns")return cooldowns;
  if(key==="skillState")return skillState;
  return unit[key];
 }});
 const command=selection.command??6;
 const original=value=>value===actor?hero:value;
 const projected=value=>value===hero?actor:value;
 const units=new Proxy(match.units,{get(collection,key){
  if(key==="get")return id=>projected(collection.get(id));
  if(key==="values")return function* values(){for(const unit of collection.values())yield projected(unit);};
  if(key==="entries"||key===Symbol.iterator)return function* entries(){for(const [id,unit] of collection)yield [id,projected(unit)];};
  if(key==="set")return (id,unit)=>collection.set(id,original(unit));
  const value=collection[key];
  return typeof value==="function"?value.bind(collection):value;
 }});
 function tag(hit){
  if(hit.kind==="spell"&&hit.source===hero.id&&!hit.rubickSource){
   hit.rubickSource={...selection,slot:hit.skill};
   hit.skill=command;
   hit.rankData??={...match.rank(actor,hit.rubickSource.slot,hit.rank)};
  }
  return hit;
 }
 const view=new Proxy(match,{get(game,key){
  if(key==="units")return units;
  if(key==="players")return game.players.map(unit=>singleOwner&&unit?.key===selection.key?null:projected(unit));
  if(key==="hero")return seat=>seat===hero.actor?actor:game.hero(seat);
  if(key==="spawnSummoned")return (owner,...args)=>{
   const summoned=game.spawnSummoned(original(owner),...args);
   if(summoned?.ownerHeroId===hero.id){
    summoned.skillState??={};
    summoned.skillState.rubickDonor=selection.key;
   }
   return summoned;
  };
  if(key==="rank")return (unit,slot,rank)=>game.rank(unit,slot,rank);
  if(key==="beginChannel"||key==="notifySpellEffect")return (unit,fields)=>game[key](original(unit),unit===actor?{...fields,slot:command}:fields);
  if(key==="impact")return hit=>game.impact(tag(hit));
  if(key==="emit")return (kind,data)=>game.emit(kind,data?.source===hero.id&&data.skill===selection.slot?{...data,skill:command}:data);
  const value=game[key];
  if(typeof value!=="function")return value;
  return (...args)=>value.apply(game,args.map(original));
 }});
 return {actor,view,kit:match.kit(selection.key),tag};
}
function delegate(match,hero,selection,hook,...args){
 const kit=match.kit(selection.key);
 if(!kit?.[hook])return;
 const {actor,view,tag}=donor(match,hero,selection),before=match.effects.length;
 const result=kit[hook](view,actor,...args);
 for(let i=before;i<match.effects.length;i++)tag(match.effects[i]);
 return result===actor?hero:result;
}
function summonSource(hero,unit){
 if(!alive(unit)||unit.ownerHeroId!==hero.id||unit.ownerActor!==hero.actor||unit.team!==hero.team)return null;
 return hero.skillState?.rubick?.delegates.find(entry=>entry.key===unit.skillState?.rubickDonor);
}
function borrowedRank(match,hero,slot,base){
 const selected=commandSource(match,hero,slot);
 if(!selected)return base;
 const {actor}=donor(match,hero,selected),definition=match.data.abilities[selected.baseId];
 let rank=match.rank(actor,selected.slot,selected.rank);
 if(selected.scepter&&definition.scepter?.levels?.[selected.rank-1])rank={...rank,...definition.scepter.levels[selected.rank-1],scepter:true};
 const variant=definition.variants?.find(value=>value.id===selected.id&&value.id!==definition.id);
 if(variant?.levels[selected.nativeRank-1])return {...rank,...variant.levels[selected.nativeRank-1],nativeAbility:variant.id,nativeRank:selected.nativeRank};
 const native=match.data.abilities[selected.id]?selected.id:selected.baseId;
 return {...rank,nativeAbility:native,nativeRank:selected.nativeRank};
}
function borrowedAvailable(match,hero,command){
 const selection=commandSource(match,hero,command);
 if(!selection)return false;
 if(selection.key==="phoenix"&&selection.rankSlot===3)return !hero.skillState.phoenix?.egg;
 const {actor,view,kit}=donor(match,hero,selection);
 return kit.abilityAvailable?Boolean(kit.abilityAvailable(view,actor,selection.slot)):command===6||hasUnitAbility(match,hero,selection.id);
}
function borrowedCast(match,hero,order,rank,starting){
 const selected=commandSource(match,hero,order.arg);
 if(!selected)return false;
 const current=state(hero),previous=current.delegates.find(entry=>entry.key===selected.key);
 const ranks=previous?.ranks?.slice()??[0,0,0,0];
 if(order.arg===6)ranks[selected.rankSlot]=selected.rank;
 const selection={key:selected.key,slot:selected.slot,rankSlot:selected.rankSlot,rank:selected.rank,baseId:selected.baseId,id:selected.id,command:order.arg,ranks};
 if(!previous)current.delegates.push(selection);
 else if(order.arg===6)current.delegates=current.delegates.map(entry=>entry.key===selection.key?selection:entry);
 const original={...order,arg:selected.slot};
 if(starting)return delegate(match,hero,selection,"onCastStart",original,rank);
 current.stolen.lastCast=match.frame;
 delegate(match,hero,selection,"onCast",original,rank);
 if(selected.id==="A0SW"&&hero.skillState.lifestealer?.infest)current.infestExit=selected.auxiliary;
 match.emit("rubickBorrowedCast",{source:hero.id,skill:order.arg,ability:selected.id,rank:selected.rank,target:order.target??0});
}
function onTick(match,hero){
 const current=hero.skillState?.rubick;
 if(!current)return;
 const now=match.frame*50000;
 for(const entry of current.lifts)while(!entry.complete&&entry.nextUs<=now)liftStep(match,hero,entry);
 current.lifts=current.lifts.filter(entry=>!entry.complete);
 for(const bolt of current.bolts){
  if(!bolt.damage.complete&&bolt.damage.next<=match.frame)boltDamage(match,hero,bolt);
  if(!bolt.script.complete&&bolt.script.next<=match.frame)boltReduction(match,hero,bolt.script);
 }
 current.bolts=current.bolts.filter(entry=>!entry.damage.complete||!entry.script.complete);
 current.reductions=current.reductions.filter(entry=>{
  if(entry.until>match.frame&&alive(match.units.get(entry.target)))return true;
  clearReduction(match,hero,entry);
  return false;
 });
 if(current.field&&current.field.next<=match.frame)fieldPulse(match,hero,current.field);
 maintainSteal(match,hero,current,now);
 for(const entry of current.effects){
  const target=match.units.get(entry.target);
  if(target){entry.x=target.x;entry.y=target.y;}
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
 current.lightning=current.lightning.filter(entry=>entry.until>match.frame);
 for(const selection of current.delegates)delegate(match,hero,selection,"onTick");
 if(current.infestExit&&!hero.skillState.lifestealer?.infest)delete current.infestExit;
}
function onUnitDeath(match,killer,unit){
 for(const hero of match.players){
  const current=hero?.skillState?.rubick;
  if(!current)continue;
  const phoenix=hero.skillState.phoenix,infest=hero.skillState.lifestealer?.infest;
  const key=infest&&(unit===hero||infest.host===unit.id)?"lifestealer":phoenix&&(unit===hero||phoenix.egg?.unit===unit.id)?"phoenix":null;
  if(key){
   const selected=current.delegates.find(entry=>entry.key===key);
   if(selected){
    const {actor,view,kit}=donor(match,hero,selected,true);
    kit.onUnitDeath(view,killer===hero?actor:killer,unit===hero?actor:unit);
   }
  }
  if(unit===hero&&current.stolen)forget(match,hero,"death");
  for(const entry of current.lifts)if(entry.target===unit.id&&!entry.fall)beginFall(match,unit,entry);
 }
}
function canCast(match,hero,slot,target){
 if(slot===5)return Boolean(activeLift(hero));
 if(slot===6||slot===7||slot===8){
  const selected=commandSource(match,hero,slot);
  if(!selected)return false;
  const {actor,view,kit}=donor(match,hero,selected);
  return kit.canCast?Boolean(kit.canCast(view,actor,selected.slot,target===hero?actor:target)):true;
 }
 if(slot===2||!alive(target)||target.team===hero.team||target.invulnerable||classified(match,target,"structure")||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
 if(slot===0)return !classified(match,target,"ancient")&&!isMagicImmune(match,target);
 if(slot===1)return isOrganicUnit(match,target)&&!isMagicImmune(match,target);
 return slot===3&&classified(match,target,"hero");
}
function aiOrder(match,hero,target){
 if(!alive(target)||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
 const actor=hero.actor;
 if(match.canCast(hero,5)){
  const entry=activeLift(hero);
  if(entry&&!entry.aimed)return {actor,type:"groundCast",arg:5,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)};
 }
 const selected=commandSource(match,hero,6);
 if(selected){
  const kind=match.kit(selected.key).target(selected.slot);
  if(kind==="none"&&match.canCast(hero,6))return {actor,type:"cast",arg:6,target:0};
  if(kind==="point"&&match.canCast(hero,6)&&within(hero,target,match.rank(hero,6).castRange))return {actor,type:"groundCast",arg:6,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(["unit","unit-or-point"].includes(kind)&&match.canCast(hero,6,target)&&within(hero,target,match.rank(hero,6).castRange))return {actor,type:"cast",arg:6,target:target.id};
 }
 for(const slot of [3,0,1]){
  if(slot===3&&(!target.skillState?.rubickTrace||selected?.baseId===target.skillState.rubickTrace.baseId))continue;
  if(match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor,type:"cast",arg:slot,target:target.id};
 }
 return null;
}

export const rubickKit={
 auxiliaryCommands,
 target(slot,match,hero){
  if(slot===6||slot===7||slot===8){
   const selected=commandSource(match,hero,slot);
   if(!selected)return null;
   return match.kit(selected.key)?.target(selected.slot)??match.data.abilities[selected.baseId].target;
  }
  return ["unit","unit","passive","unit",null,"point"][slot];
 },
 abilityAvailable(match,hero,slot){
  if(infestRelease(hero)&&slot!==7)return false;
  if(slot===0)return !activeLift(hero);
  if(slot===5)return Boolean(activeLift(hero));
  if(slot===6||slot===7||slot===8)return borrowedAvailable(match,hero,slot);
  return true;
 },
 abilityPresentation(match,hero,slot){
  if(slot!==6&&slot!==7&&slot!==8)return null;
  const selected=commandSource(match,hero,slot);
  if(!selected)return null;
  const base=match.data.abilities[selected.baseId],spell=match.data.abilities[selected.id]??base.variants?.find(value=>value.id===selected.id)??base,layout=ability(match,3).simulationProfile;
  const presentation=delegate(match,hero,selected,"abilityPresentation",selected.slot);
  return {icon:spell.icon,name:spell.name,description:spell.description,...presentation,button:slot===7?layout.secondaryButton:layout.borrowedButton};
 },
 modifyRank(match,hero,slot,rank){
  if(slot===6||slot===7||slot===8)return borrowedRank(match,hero,slot,rank);
  if(slot===3&&rank.rank&&withScepter(match,hero)){
   const native=ability(match,3).scepter;
   return {...native.levels[rank.rank-1],nativeAbility:native.ability,nativeRank:rank.rank,scepter:true};
  }
  return rank;
 },
 orderWhilePaused(match,hero,command){
  const release=infestRelease(hero);
  return Boolean(release&&command===release.command&&delegate(match,hero,release,"orderWhilePaused",release.slot));
 },
 orderQueueUnit(match,hero,order){
  const release=infestRelease(hero);
  if(release)return delegate(match,hero,release,"orderQueueUnit",infestOrder(order,release));
 },
 pausedAiOrder(match,hero){
  const release=infestRelease(hero);
  if(!release)return null;
  const order=delegate(match,hero,release,"pausedAiOrder");
  return order?.arg===release.slot?{...order,arg:release.command}:null;
 },
 controlOrder(match,hero,order){
  const release=infestRelease(hero);
  if(release)return delegate(match,hero,release,"controlOrder",infestOrder(order,release));
  const selected=commandSource(match,hero,6);
  if(selected?.key==="phoenix"&&hero.skillState.phoenix?.ray)return delegate(match,hero,selected,"controlOrder",order);
 },
 modifySummonDamage(match,hero,source,target,amount,type,options){
  const selected=summonSource(hero,target);
  return selected?delegate(match,hero,selected,"modifySummonDamage",source,target,amount,type,options)??amount:amount;
 },
 modifyUnitStats(match,owner,unit,stats){
  const speed=unit.skillState?.rubickFlightSpeed;
  return speed?{...stats,speed}:stats;
 },
 canCast,
 onLearn(match,hero,slot){
  if(slot>=3||hero.illusion||hero.isIllusion||hero.skills[slot]!==1)return;
  const spell=ability(match,slot);
  hero.removedNativeAbilities??=[];
  hero.removedNativeAbilities.push(spell.placeholder);
  if(slot===2)state(hero).field={next:match.frame+ticks(spell.periodMs),targets:[],effect:0};
 },
 onSpellEffect(match,hero,event){
  if(hero.key==="rubick"&&event.kind==="hero"&&event.slot===3)forget(match,hero,"new-cast");
  else if(hero.key==="rubick"&&event.kind==="hero"&&event.slot>=6){
   const selected=commandSource(match,hero,event.slot);
   if(selected)delegate(match,hero,selected,"onSpellEffect",{...event,slot:selected.slot});
  }
  else capture(match,hero,event);
 },
 onSpellEndCast(match,hero,event){
  if(hero.key!=="rubick"||event.kind!=="hero"||event.slot<6)return;
  const selected=commandSource(match,hero,event.slot);
  if(selected)delegate(match,hero,selected,"onSpellEndCast",{...event,slot:selected.slot});
 },
 onAbilityOrder(match,hero,command){
  const selected=commandSource(match,hero,command);
  return Boolean(selected?.immediateOrder&&delegate(match,hero,selected,"onAbilityOrder",selected.slot));
 },
 ownedAbilities(match,hero,unit){
  const selected=summonSource(hero,unit);
  if(!selected)return [];
  return delegate(match,hero,selected,"ownedAbilities",unit)??[delegate(match,hero,selected,"ownedAbility",unit)].filter(Boolean);
 },
 onOwnedAbilityOrder(match,hero,unit,command,order){
  const selected=summonSource(hero,unit);
  return Boolean(selected&&delegate(match,hero,selected,"onOwnedAbilityOrder",unit,command,order));
 },
 onCastStart(match,hero,order,rank){if(order.arg>=6)return borrowedCast(match,hero,order,rank,true);},
 onCast(match,hero,order,rank){
  if(order.arg===0)lift(match,hero,match.units.get(order.target),rank);
  else if(order.arg===1)fadeBolt(match,hero,match.units.get(order.target),rank);
  else if(order.arg===3)startSteal(match,hero,match.units.get(order.target));
  else if(order.arg===5){
   const active=activeLift(hero);
   if(active)active.aimed=true;
   chooseLanding(match,hero,order);
  }else if(order.arg>=6)borrowedCast(match,hero,order,rank,false);
 },
 onImpact(match,hero,target,hit,rank){
  if(hit.rubickSource)delegate(match,hero,hit.rubickSource,"onImpact",target,{...hit,skill:hit.rubickSource.slot},rank);
 },
 onTick,
 onUnitDeath,
 aiOrder,
 audioLoops(match,hero){return (hero.skillState?.rubick?.delegates??[]).flatMap(entry=>delegate(match,hero,entry,"audioLoops")??[]);},
 visuals(match,hero){
  const current=hero.skillState?.rubick;
  if(!current)return [];
  const values=nativeVisuals(match,hero,current);
  for(const selection of current.delegates)for(const value of delegate(match,hero,selection,"visuals")??[])values.push({...value,key:"rubick:"+selection.key+":"+value.key,skill:selection.command});
  return values;
 },
};
