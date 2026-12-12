import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {applyPause,removePause,applyStun,defaultFlyHeight,setFlyHeight} from "../status.mjs";
import {isMagicImmune,isLocustUnit,isWardUnit,isOrganicUnit,captureSpellBlock,hasUnitAbility} from "../spell-protection.mjs";
import {setAbilityCooldown,clearAbilityCooldown} from "../cooldowns.mjs";

const now=match=>match.frame*50000;
const atFrame=time=>Math.ceil(time/50000);
const skill=(match,slot)=>match.data.abilities[match.data.heroes.kunkka.abilities[slot]];
const within=(unit,point,radius)=>(unit.x-point.x)**2+(unit.y-point.y)**2<=(radius*fixed)**2;
const living=unit=>unit&&unit.hp>0&&!unit.removed;
const classified=(match,unit,type)=>unit.kind===type||unit[type]||match.blueprint(unit).unitTypes?.includes(type);
const crew=match=>match.players.filter(hero=>hero?.key==="kunkka");
const typeId=(match,unit)=>match.blueprint(unit).type??match.blueprint(unit).id??unit.key;

function state(hero){
 hero.skillState??={};
 return hero.skillState.kunkka??={serial:0,waters:[],lifts:[],slows:[],tide:null,mark:null,markers:[],ships:[],rums:[],effects:[],splats:[]};
}

function native(unit,id,active,rank=1){
 unit.nativeAbilities??=[];
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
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
 if(!active)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
 else if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function summon(match,owner,key,point,ability,options={}){
 const unit=match.spawnSummoned(owner,match.data.summonedUnits[key],[point.x/fixed,point.y/fixed],{ability,controllable:false,...options});
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 unit.skillState??={};
 return unit;
}

function proxy(match,owner,target,definition,spell,rank){
 const carrier=summon(match,owner,definition.proxy,target,spell.ability);
 native(carrier,spell.ability,true,rank);
 return carrier;
}

function permitted(match,unit,definition){
 return living(unit)&&!classified(match,unit,"structure")&&!isLocustUnit(match,unit)&&!hasUnitAbility(match,unit,definition.excludedMarker)&&
  (!classified(match,unit,"ancient")||definition.allowedAncientTypes.includes(typeId(match,unit)));
}

function effect(match,hero,slot,point,art,options={}){
 const current=state(hero),id=++current.serial;
 const oneShot=options.single===true,begin=match.frame;
 const sequence=oneShot&&art.sequence==="stand"&&art.nativeSequences.death?"death":art.sequence;
 const until=oneShot?begin+ticks(art.nativeSequences[sequence].durationMs):null;
 const duration=art.nativeSequences.death?.durationMs??0;
 const stand=Object.keys(art.nativeSequences).find(name=>name.startsWith("stand"));
 current.effects.push({id,slot,begin,until,x:point.x,y:point.y,target:point.id??0,model:art.model,attachment:art.attachment,
  sequence,stand:oneShot?"":stand??"",standAt:begin+ticks(art.nativeSequences.birth?.durationMs??0),deathFrames:ticks(duration),private:Boolean(options.private)});
 return id;
}

function release(match,hero,id){
 const active=state(hero).effects.find(item=>item.id===id);
 if(!active||active.until!==null)return;
 active.until=match.frame+active.deathFrames;
 active.begin=match.frame;
 active.sequence="death";
 active.stand="";
}

function visual(match,hero,item){
 const target=match.units.get(item.target),stand=item.stand&&match.frame>=item.standAt;
 const sequence=stand?item.stand:item.sequence;
 return {kind:target?"attachment":"ground",key:"kunkka:"+hero.id+":"+item.id+":"+sequence,source:hero.id,
  target:target?.id??0,skill:item.slot,x:item.x,y:item.y,model:item.model,attachment:item.attachment,sequence,loop:Boolean(stand),
  begin:stand?item.standAt:item.begin,until:item.until,allowDead:true,...(item.private?{audienceTeams:[hero.team],observers:true}:{})};
}

function splat(match,hero,slot,point,privateView=false){
 const current=state(hero),raw=skill(match,slot).ubersplat,id=++current.serial;
 const createdAtUs=now(match),finishUs=createdAtUs+raw.birthUs+raw.pauseUs;
 current.splats.push({id,slot,x:point.x,y:point.y,createdAtUs,finishUs,untilUs:finishUs+raw.decayUs,privateView});
 return id;
}

function splatVisual(match,hero,entry){
 const raw=skill(match,entry.slot).ubersplat,color=[...raw.createColor],age=now(match)-entry.createdAtUs;
 if(!raw.noBirthTime&&age<raw.birthUs)color[3]=Math.round(color[3]*age/raw.birthUs);
 if(raw.decayUs&&now(match)>entry.finishUs)color[3]=Math.round(color[3]*(entry.untilUs-now(match))/raw.decayUs);
 return {kind:"ubersplat",key:"kunkka:"+hero.id+":splat:"+entry.id,source:hero.id,skill:entry.slot,x:entry.x,y:entry.y,
  ubersplat:raw.id,createdAtUs:entry.createdAtUs,createColor:color,forcePaused:raw.forcePaused,noBirthTime:raw.noBirthTime,
  renderAlways:raw.renderAlways,finishedAtUs:null,...(entry.privateView?{audienceTeams:[hero.team],observers:true}:{})};
}

function startTorrent(match,hero,order,rank){
 const definition=skill(match,0),point=worldPoint(order.x,order.y),effects=[];
 for(let i=0;i<definition.warningCount;i++){
  const angle=i*2*Math.PI/definition.warningCount,radius=definition.warningRadius*fixed;
  const offset={x:point.x+Math.round(radius*Math.cos(angle)),y:point.y+Math.round(radius*Math.sin(angle))};
  effects.push(effect(match,hero,0,offset,definition.warning,{private:true}));
 }
 state(hero).waters.push({...point,rank:rank.rank,atUs:now(match)+definition.delayUs,effects});
}

function torrentDamage(match,hero,target,lift,when,raw){
 const dealt=match.damage(hero,target,raw,"magic",skill(match,0).damageProfile);
 match.emit("kunkkaTorrentDamage",{source:hero.id,target:target.id,skill:0,rank:lift.rank,evaluation:lift.evaluation,sourceAtUs:when,raw,dealt});
}

function erupt(match,hero,entry){
 const current=state(hero),definition=skill(match,0);
 for(const id of entry.effects)release(match,hero,id);
 splat(match,hero,0,entry);
 match.reveal(hero,entry,definition.visionRadius,definition.visionMs,{ability:definition.id});
 for(const art of definition.impacts)effect(match,hero,0,entry,art,{single:true});
 for(const victim of match.units.values()){
  if(victim.team===hero.team||!within(victim,entry,definition.radius)||!permitted(match,victim,definition)||isMagicImmune(match,victim))continue;
  const token="kunkka:"+hero.id+":"+ ++current.serial;
  const lift={target:victim.id,token,rank:entry.rank,evaluation:0,nextUs:entry.atUs+definition.periodUs,
   fixedHeight:definition.fixedHeightTypes.includes(typeId(match,victim)),pathingDisabled:Boolean(victim.pathingDisabled),done:false};
  current.lifts.push(lift);
  applyPause(match,victim,{source:hero.id,ability:definition.id,token});
  victim.pathingDisabled=true;
  match.unitBodies.invalidate();
  torrentDamage(match,hero,victim,lift,entry.atUs,definition.levels[entry.rank-1].initialHundredths);
 }
}

function removeSlow(match,hero,entry){
 const target=match.units.get(entry.target),id=skill(match,0).slow.buff.id;
 if(target){
  buff(target,id,false);
  target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==id);
 }
 release(match,hero,entry.effect);
}

function land(match,hero,lift){
 if(lift.done)return;
 lift.done=true;
 const unit=match.units.get(lift.target),definition=skill(match,0);
 if(!unit)return;
 const level=definition.levels[lift.rank-1],slow=definition.slow;
 proxy(match,hero,unit,definition,slow,level.rank);
 if(!lift.fixedHeight)setFlyHeight(match,unit,defaultFlyHeight(match,unit));
 removePause(match,unit,lift.token);
 unit.pathingDisabled=lift.pathingDisabled;
 match.unitBodies.invalidate();
 if(!living(unit)||unit.invulnerable||isMagicImmune(match,unit))return;
 const current=state(hero),until=match.frame+ticks(level.slowMs);
 current.slows=current.slows.filter(entry=>{
  if(entry.target!==unit.id)return true;
  removeSlow(match,hero,entry);
  return false;
 });
 buff(unit,slow.buff.id,true);
 unit.skillState.slows??=[];
 unit.skillState.slows.push({source:hero.id,ability:slow.ability,buff:slow.buff.id,stackGroup:slow.buff.id,moveBasisPoints:level.slowBasisPoints,until});
 current.slows.push({target:unit.id,effect:effect(match,hero,0,unit,slow.buff),until});
}

function updateLift(match,hero,lift){
 const unit=match.units.get(lift.target),definition=skill(match,0);
 if(!living(unit))land(match,hero,lift);
 while(!lift.done&&lift.nextUs<=now(match)){
  const due=lift.nextUs;
  lift.nextUs+=definition.periodUs;
  lift.evaluation++;
  if(lift.evaluation>=definition.cleanupEvaluation){land(match,hero,lift);break;}
  if(lift.evaluation%definition.pulseEvery===0) torrentDamage(match,hero,unit,lift,due,definition.levels[lift.rank-1].pulseHundredths);
  if(!lift.fixedHeight&&!lift.done)setFlyHeight(match,unit,definition.apex-definition.curveMilli*(lift.evaluation-definition.apexEvaluation)**2/1000);
 }
 return !lift.done;
}

function chargeTide(match,hero,current,rank){
 const definition=skill(match,1);
 current.armed=rank.rank;
 native(hero,definition.bonusAbility,true,rank.rank);
 for(const id of [definition.artAbility,rank.book,rank.cleave])native(hero,id,true);
 hero.skillState.attackBonuses??=[];
 hero.skillState.attackBonuses.push({source:hero.id,ability:definition.bonusAbility,damageHundredths:rank.bonusHundredths,until:Number.MAX_SAFE_INTEGER});
 current.effects=definition.weaponEffects.map(art=>effect(match,hero,1,hero,art));
 clearAbilityCooldown(hero,1,match.frame);
}

function dischargeTide(match,hero,current){
 const definition=skill(match,1),captured=definition.levels[current.armed-1];
 for(const id of [definition.bonusAbility,definition.artAbility,captured.book,captured.cleave])native(hero,id,false);
 hero.skillState.attackBonuses=hero.skillState.attackBonuses.filter(value=>value.ability!==definition.bonusAbility);
 for(const id of current.effects)release(match,hero,id);
 current.effects=[];
 current.armed=0;
 current.lastUs=now(match);
 current.watches=[];
 setAbilityCooldown(hero,1,match.frame,match.frame+ticks(definition.levels[hero.skills[1]-1].cooldownMs));
}

function updateTide(match,hero,current){
 if(!current)return;
 const definition=skill(match,1),clock=now(match);
 if(current.watches.length)current.watches=current.watches.filter(watch=>watch.untilUs>clock);
 if(current.nextUs>clock)return;
 current.nextUs+=definition.periodUs;
 if(current.armed||!living(hero)||typeId(match,hero)!==match.data.heroes.kunkka.id)return;
 const rank=definition.levels[hero.skills[1]-1];
 if(rank&&clock-current.lastUs>rank.cooldownMs*1000)chargeTide(match,hero,current,rank);
}

function cleave(match,hero,target,rank,amount){
 const definition=skill(match,1),level=definition.levels[rank-1];
 if(hero.team===target.team||classified(match,target,"structure"))return;
 const raw=Math.round(amount*level.damageBasisPoints/10000);
 for(const other of match.units.values()){
  if(!living(other)||other===target||other.team===hero.team||other.invulnerable||!within(other,target,level.aoe)||
   classified(match,other,"structure")||isLocustUnit(match,other)||isWardUnit(match,other)||match.blueprint(other).targetTypes?.includes("air"))continue;
  match.damage(hero,other,raw,"cleave");
  effect(match,hero,1,other,definition.impact,{single:true});
  match.emit("kunkkaCleave",{source:hero.id,target:other.id,primary:target.id,skill:1,rank,raw});
 }
}

function startMark(match,hero,victim){
 if(captureSpellBlock(match,hero,victim,2))return;
 const definition=skill(match,2),current=state(hero),allied=victim.team===hero.team;
 const point={x:victim.x,y:victim.y},untilUs=now(match)+(allied?definition.allyUs:definition.enemyUs);
 victim.skillState.nativeIntegers??={};
 victim.skillState.nativeIntegers[definition.markerKey]=1;
 current.markers.push({target:victim.id,until:match.frame+ticks(definition.markerMs)});
 current.mark={...point,target:victim.id,allied,untilUs,effect:effect(match,hero,2,victim,definition.effect,{private:allied}),
  image:splat(match,hero,2,point,allied)};
 summon(match,hero,definition.visionUnit,point,definition.id,{durationMs:definition.visionMs,timedLifeBuff:definition.visionBuff});
}

function returnMark(match,hero){
 const current=state(hero),entry=current.mark;
 if(!entry)return;
 const victim=match.units.get(entry.target);
 current.mark=null;
 current.splats=current.splats.filter(value=>value.id!==entry.image);
 release(match,hero,entry.effect);
 if(!living(victim)||isMagicImmune(match,victim))return;
 if(victim.hidden)match.forcePosition(victim,entry.x,entry.y);
 else match.transport(victim,entry.x,entry.y);
}

function markEnabled(match,hero){
 const definition=skill(match,2),key=definition.returnLockKey;
 const value=hero.skillState?.nativeIntegers?.[key]??hero.nativeIntegers?.[key]??0;
 return !value||value===definition.id||value===1093742926;
}

function disableHelp(match,hero,target){
 const actor=target.ownerActor??target.actor,key=skill(match,2).disableHelpKey;
 return target.team===hero.team&&Boolean(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[key]||
  match.playerNativeBooleans?.[actor]?.[key]||match.isHelpDisabled?.(actor));
}

function seaPoint(match,definition,entry,distanceHundredths){
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
 const margin=definition.boundsMargin*fixed;
 const x=entry.x+Math.round(distanceHundredths*fixed*entry.cos/1000000000);
 const y=entry.y+Math.round(distanceHundredths*fixed*entry.sin/1000000000);
 return {x:Math.max(left+margin,Math.min(right-margin,x)),y:Math.max(bottom+margin,Math.min(top-margin,y))};
}

function startShip(match,hero,order,rank){
 const definition=skill(match,3),point=worldPoint(order.x,order.y),roll=definition.roll;
 const type=definition.models[match.random(roll[0],roll[1])===roll[2]?1:0];
 const angle=point.x===hero.x&&point.y===hero.y?hero.facing/1000:Math.atan2(point.y-hero.y,point.x-hero.x);
 const cos=Math.round(Math.cos(angle)*10000000),sin=Math.round(Math.sin(angle)*10000000);
 const entry={x:hero.x-Math.round(definition.offset*fixed*cos/10000000),y:hero.y-Math.round(definition.offset*fixed*sin/10000000),
  cos,sin,rank:rank.rank,evaluation:0,nextUs:now(match)+definition.periodUs,served:[]};
 const ship=summon(match,hero,type,entry,definition.id);
 const wake=summon(match,hero,definition.wake,entry,definition.id);
 ship.facing=wake.facing=Math.round(angle*1000);
 ship.skillState.nativeOpacityByte=0;
 entry.ship=ship.id;
 entry.wake=wake.id;
 state(hero).ships.push(entry);
 effect(match,hero,3,seaPoint(match,definition,entry,definition.offset*200),definition.effect,{private:true,single:true});
}

function startRum(match,hero,target,when){
 const rum=skill(match,3).rum,current=state(hero);
 for(const id of [rum.book,...rum.children])native(target,id,true);
 buff(target,rum.buff.id,true);
 target.skillState.speedBonuses??=[];
 const until=atFrame(when+rum.durationUs);
 target.skillState.speedBonuses.push({source:hero.id,ability:rum.book,buff:rum.buff.id,stackGroup:rum.buff.id,moveBasisPoints:rum.speedBasisPoints,until});
 const effects=rum.effects.map(art=>effect(match,hero,3,target,art));
 current.rums.push({target:target.id,until,recordUs:when+rum.recordUs,nextUs:when+rum.recordUs+rum.periodUs,effects,active:true,numerator:0,paid:0,installment:0});
 match.emit("kunkkaRum",{source:hero.id,target:target.id,skill:3,sourceAtUs:when,until});
}

function clearRum(match,hero,entry){
 if(!entry.active)return;
 const rum=skill(match,3).rum,target=match.units.get(entry.target);
 entry.active=false;
 if(target){
  for(const id of [rum.book,...rum.children])native(target,id,false);
  buff(target,rum.buff.id,false);
  target.skillState.speedBonuses=target.skillState.speedBonuses.filter(value=>value.ability!==rum.book||value.until!==entry.until);
 }
 for(const id of entry.effects)release(match,hero,id);
}

function updateRum(match,hero,entry){
 const rum=skill(match,3).rum,target=match.units.get(entry.target);
 if(!living(target)||entry.until<=match.frame)clearRum(match,hero,entry);
 if(!target||now(match)>=entry.recordUs&&!entry.numerator)return false;
 while(entry.nextUs<=now(match)&&entry.installment<rum.installments){
  entry.installment++;
  const accrued=Math.floor(entry.numerator*entry.installment/(rum.installments*10000));
  const before=target.hp;
  if(living(target))target.hp=Math.max(rum.minimumHundredths,target.hp-(accrued-entry.paid));
  entry.paid=accrued;
  match.emit("kunkkaDebt",{source:hero.id,target:target.id,skill:3,sourceAtUs:entry.nextUs,installment:entry.installment,amount:before-target.hp});
  entry.nextUs+=rum.periodUs;
 }
 return entry.installment<rum.installments;
}

function crash(match,hero,ship,entry,when){
 const definition=skill(match,3),stun=definition.stun,raw=definition.levels[entry.rank-1].damageHundredths;
 for(const victim of match.units.values()){
  if(victim.team===ship.team||!within(victim,ship,definition.radius)||!permitted(match,victim,definition))continue;
  proxy(match,victim,victim,definition,stun,stun.rank);
  if(!isMagicImmune(match,victim)&&isOrganicUnit(match,victim))applyStun(match,victim,victim.kind==="hero"?stun.heroMs:stun.unitMs,stun.buff.id);
  const amount=match.damage(ship,victim,raw,"magic",definition.damageProfile);
  match.emit("kunkkaCrash",{source:ship.id,owner:hero.id,target:victim.id,skill:3,sourceAtUs:when,raw,amount});
 }
 match.killNoReward(null,ship,"ghost-ship");
}

function updateShip(match,hero,entry){
 const definition=skill(match,3),opacity=definition.opacity;
 const ship=match.units.get(entry.ship),wake=match.units.get(entry.wake);
 if(!living(ship)){
  if(living(wake))match.killNoReward(null,wake,"ghost-ship-wake");
  return false;
 }
 while(entry.nextUs<=now(match)){
  const when=entry.nextUs,n=++entry.evaluation;
  entry.nextUs+=definition.periodUs;
  if(n<opacity.end){
   ship.skillState.nativeOpacityByte=opacity.base+n*opacity.step;
   if(living(wake))wake.skillState.nativeOpacityByte=ship.skillState.nativeOpacityByte;
  }else ship.skillState.nativeOpacityByte=opacity.steady;
  for(const ally of match.players){
   if(!ally||ally.team!==ship.team||entry.served.includes(ally.id)||!within(ally,ship,definition.rumRadius)||!permitted(match,ally,definition))continue;
   entry.served.push(ally.id);
   startRum(match,hero,ally,when);
  }
  const point=seaPoint(match,definition,entry,definition.stepHundredths*n);
  Object.assign(ship,point);
  if(n===definition.wakeEnd&&living(wake))match.killNoReward(null,wake,"ghost-ship-wake");
  else if(n<definition.wakeEnd&&living(wake))Object.assign(wake,point);
  if(n===definition.crash){
   crash(match,hero,ship,entry,when);
   return false;
  }
 }
 match.vision.updated=-1;
 return true;
}

function pointOrder(slot,point){
 return {type:"groundCast",arg:slot,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)};
}

export const kunkkaKit={
 target(slot){return ["point","passive","unit","point",null,"none"][slot];},
 modifyUnitStats(match,hero,unit,stats){
  if(unit.ownerHeroId!==hero.id)return stats;
  const definition=skill(match,3);
  if(unit.ability!==definition.id)return stats;
  return {...stats,speed:Math.round(definition.stepHundredths*10000/definition.periodUs)};
 },
 abilityAvailable(match,hero,command){
  const active=Boolean(hero.skillState?.kunkka?.mark);
  if(command===5)return active;
  if(command===2)return !active&&markEnabled(match,hero);
  return true;
 },
 canCast(match,hero,slot,target){
  if(slot===2)return Boolean(living(target)&&target.kind==="hero"&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target)&&match.visibleTo(hero.team,target));
  return !target&&(slot===0||slot===3||slot===5&&hero.skillState?.kunkka?.mark);
 },
 onCastStart(match,hero,order){
  if(order.arg!==2)return true;
  const target=match.units.get(order.target);
  if(!disableHelp(match,hero,target))return true;
  const {text,lifetimeMs,color,nativePositionHundredths,sound}=skill(match,2).disableHelpError;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:2,text,lifetimeMs,color,nativePositionHundredths,audienceActor:hero.actor});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:2,key:sound,global:true,audienceActor:hero.actor});
  return false;
 },
 onLearn(match,hero,slot){
  if(slot===2)native(hero,match.data.heroes.kunkka.auxiliaryAbilities[0].abilityId,true);
  if(slot!==1||hero.illusion||hero.isIllusion)return;
  const current=state(hero),definition=skill(match,1);
  current.tide??={armed:0,lastUs:0,effects:[],watches:[],nextUs:now(match)+definition.periodUs};
  if(!current.tide.armed){
   const begin=atFrame(current.tide.lastUs),end=begin+ticks(definition.levels[hero.skills[1]-1].cooldownMs);
   setAbilityCooldown(hero,1,begin,end);
  }
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)startTorrent(match,hero,order,rank);
  if(order.arg===2)startMark(match,hero,match.units.get(order.target));
  if(order.arg===3)startShip(match,hero,order,rank);
  if(order.arg===5)returnMark(match,hero);
 },
 onAttackStart(match,hero,target){
  const current=hero.skillState?.kunkka?.tide;
  if(!current?.armed||hero.team===target.team)return;
  current.watches.push({target:target.id,untilUs:now(match)+skill(match,1).watchUs});
 },
 onAttackRoll(match,hero,target,hit){
  const rank=hero.skillState?.kunkka?.tide?.armed;
  if(rank&&!hit.secondary&&target.team!==hero.team)hit.kunkkaTideRank=rank;
 },
 onAttackHit(match,hero,target,hit){
  if(hit.kunkkaTideRank&&!hit.miss)cleave(match,hero,target,hit.kunkkaTideRank,hit.amount);
 },
 onBeforeLifeDamage(match,source,target,amount){
  if(target.kind!=="hero"||amount===0)return;
  for(const hero of crew(match)){
   for(const record of hero.skillState?.kunkka?.rums??[]){
    if(record.target!==target.id||record.recordUs<=now(match))continue;
    const deferred=amount*skill(match,3).rum.deferBasisPoints;
    record.numerator+=deferred;
    target.hp=Math.min(target.maxHp,target.hp+Math.floor(deferred/10000));
   }
  }
 },
 onDamage(match,hero,target,amount){
  const current=hero?.skillState?.kunkka?.tide;
  if(!current?.armed||!current.watches.some(watch=>watch.target===target.id&&watch.untilUs>now(match)))return;
  const definition=skill(match,1);
  if(amount>definition.thresholdHundredths||classified(match,target,"structure")||definition.specialTypes.includes(typeId(match,target)))dischargeTide(match,hero,current);
 },
 onUnitDeath(match,killer,victim){
  for(const hero of crew(match)){
   const current=hero.skillState?.kunkka;
   if(!current)continue;
   if(victim===hero&&current.tide?.armed)dischargeTide(match,hero,current.tide);
   if(current.mark?.target===victim.id)returnMark(match,hero);
   for(const lift of current.lifts)if(lift.target===victim.id)land(match,hero,lift);
   for(const rum of current.rums)if(rum.target===victim.id)clearRum(match,hero,rum);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.kunkka;
  if(!current)return;
  const clock=now(match);
  if(current.waters.length)current.waters=current.waters.filter(entry=>{
   if(entry.atUs>clock)return true;
   erupt(match,hero,entry);
   return false;
  });
  if(current.lifts.length)current.lifts=current.lifts.filter(lift=>updateLift(match,hero,lift));
  if(current.slows.length)current.slows=current.slows.filter(entry=>{
   const target=match.units.get(entry.target);
   if(living(target)&&entry.until>match.frame&&hasUnitAbility(match,target,skill(match,0).slow.buff.id))return true;
   removeSlow(match,hero,entry);
   return false;
  });
  updateTide(match,hero,current.tide);
  if(current.mark&&(current.mark.untilUs<=clock||!living(match.units.get(current.mark.target))))returnMark(match,hero);
  if(current.markers.length)current.markers=current.markers.filter(entry=>{
   if(entry.until>match.frame)return true;
   const target=match.units.get(entry.target);
   if(target)target.skillState.nativeIntegers[skill(match,2).markerKey]=2;
   return false;
  });
  if(current.ships.length)current.ships=current.ships.filter(entry=>updateShip(match,hero,entry));
  if(current.rums.length)current.rums=current.rums.filter(entry=>updateRum(match,hero,entry));
  if(current.splats.length)current.splats=current.splats.filter(entry=>entry.untilUs>clock);
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const unit=match.units.get(entry.target);
   if(unit){entry.x=unit.x;entry.y=unit.y;}
   return entry.until===null||entry.until>match.frame;
  });
 },
 visuals(match,hero){
  const current=hero.skillState?.kunkka;
  if(!current)return [];
  const active=current.effects.filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));
  return active.concat(current.splats.map(entry=>splatVisual(match,hero,entry)));
 },
 aiOrder(match,hero,target){
  const current=hero.skillState?.kunkka,mark=current?.mark;
  if(mark&&!mark.allied){
   const water=current.waters.find(entry=>within(entry,mark,skill(match,0).radius));
   if(water&&water.atUs-now(match)<=1000000&&match.canCast(hero,5))return {type:"cast",arg:5};
   if(!water&&match.canCast(hero,0)&&within(hero,mark,match.rank(hero,0).castRange))return pointOrder(0,mark);
   if(water)return null;
  }
  if(!living(target)||target.kind==="structure"||!match.visibleTo(hero.team,target)||isMagicImmune(match,target))return null;
  if(target.kind==="hero"){
   if(match.canCast(hero,2,target)&&within(hero,target,match.rank(hero,2).castRange))return {type:"cast",arg:2,target:target.id};
   if(match.canCast(hero,3)&&within(hero,target,match.rank(hero,3).castRange)&&!within(hero,target,550))return pointOrder(3,target);
  }
  return match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange)?pointOrder(0,target):null;
 },
};
