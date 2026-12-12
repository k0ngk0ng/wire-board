import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit,isMagicImmune}from "../spell-protection.mjs";
import {changeNativeAttributes,nativeAttributeAdjustments}from "../native-attributes.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.undying.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.undying??={serial:0,drains:[],effects:[],lines:[],tombs:[],zombies:[],strikes:[],souls:[],caster:0,golem:null,spawnRank:0};
}
function owners(match){return match.players.filter(unit=>unit?.key==="undying");}
function rawId(match,unit){return match.blueprint(unit).id??unit.key;}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.deathNotified);}
function structure(match,unit){return unit.kind==="structure"||match.blueprint(unit).targetTypes?.includes("structure");}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function distanceSquared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,range){return distanceSquared(a,b)<=(range*fixed)**2;}
function addBuff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeBuff(unit,id){
 const current=unit.skillState;
 if(current?.buffs)current.buffs=current.buffs.filter(value=>value!==id);
 for(const key of ["slows","speedBonuses"])if(current?.[key])current[key]=current[key].filter(entry=>entry.buff!==id);
}
function gain(unit,amount){
 if(!alive(unit))return 0;
 const before=unit.hp;
 unit.hp=Math.min(unit.maxHp,unit.hp+amount);
 return unit.hp-before;
}
function baseFilter(match,unit){
 return alive(unit)&&!structure(match,unit)&&!hasUnitAbility(match,unit,ability(match,0).marker)&&!isLocustUnit(match,unit);
}
function donor(match,unit){
 if(!baseFilter(match,unit)||isMagicImmune(match,unit)&&!hasUnitAbility(match,unit,"Amim"))return false;
 const definition=match.blueprint(unit);
 return !(unit.ancient||definition.unitTypes?.includes("ancient"))||ability(match,0).ancientExceptions.includes(definition.id);
}
function visual(match,hero,name,point,target=0){
 const entry=state(hero),art=ability(match,0)[name];
 entry.effects.push({serial:++entry.serial,name,target,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
 match.emit("skillEffect",{source:hero.id,target,skill:0,model:art.model,sequence:art.sequence,attachment:art.attachment,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),durationMs:art.modelDurationMs,persistent:true});
}
function summon(match,hero,id,point,slot,durationMs=0,timedLifeBuff=""){
 const definition=match.data.summonedUnits[id];
 const unit=match.spawnSummoned(hero,definition,[point.x/fixed,point.y/fixed],{ability:ability(match,slot).id,durationMs,timedLifeBuff,controllable:false});
 unit.idleAggro=false;
 if(hasUnitAbility(match,unit,"Amim"))unit.magicImmune=true;
 if(isLocustUnit(match,unit)){unit.invulnerable=true;unit.pathingDisabled=true;}
 return unit;
}
function baseStrength(match,unit){
 const data=match.data.heroes[unit.key];
 return data.attributesLevel1.STR+Math.floor(data.attributeGainHundredths.STR*(unit.level-1)/100)+nativeAttributeAdjustments(unit).STR;
}
function strength(match,unit,delta){
 if(!unit||!delta)return;
 const life=match.data.heroes[unit.key].hpPerStrength*100*delta;
 if(!changeNativeAttributes(unit,{STR:delta}))throw Error("Undying permanent STR change unavailable");
 unit.maxHp=Math.max(100,unit.maxHp+life);
 if(unit.hp>0)unit.hp=Math.min(unit.maxHp,Math.max(100,unit.hp+life));
}
function settleDrains(match,hero,victim=null){
 const current=state(hero);
 for(const entry of current.drains){
  if(!victim&&entry.until>match.frame)continue;
  if(!entry.sourceRestored&&(!victim||victim.id===hero.id)){
   entry.sourceRestored=true;strength(match,hero,-entry.amount);
  }
  if(!entry.targetRestored&&(!victim||victim.id===entry.target)){
   entry.targetRestored=true;strength(match,match.units.get(entry.target),entry.amount);
  }
 }
 current.drains=current.drains.filter(entry=>!entry.sourceRestored||!entry.targetRestored);
}
function decay(match,hero,point,rank){
 const definition=ability(match,0),current=state(hero);
 const marker=summon(match,hero,definition.visualUnit,point,0);
 visual(match,hero,"effect",point);
 const units=[...match.units.values()].filter(unit=>unit.team!==hero.team&&within(point,unit,definition.radius)&&donor(match,unit));
 const hits=[];
 for(const target of units){
  let amount=0;
  if(target.kind==="hero"&&!definition.excludedHeroes.includes(rawId(match,target))){
   amount=Math.max(0,Math.min(definition.maxSteal,baseStrength(match,target)-definition.minStrength));
   strength(match,hero,amount);strength(match,target,-amount);
   current.drains.push({target:target.id,amount,sourceRestored:false,targetRestored:false,until:match.frame+ticks(definition.durationMs)});
   visual(match,hero,"caster",hero,hero.id);
  }
  const damage=match.damage(hero,target,rank.damage*100,"magic",definition.damageProfile);
  hits.push({target:target.id,amount,damage});
 }
 match.killNoReward(null,marker,"undying-decay-visual");
 match.emit("undyingDecay",{source:hero.id,skill:0,rank:rank.rank,hits});
}
function soulRip(match,hero,target,rank){
 const definition=ability(match,1),current=state(hero),friendly=target.team===hero.team;
 const donors=[...match.units.values()].filter(unit=>unit!==hero&&unit!==target&&within(hero,unit,definition.radius)&&donor(match,unit)&&match.visibleTo(hero.team,unit)).sort((a,b)=>a.id-b.id).slice(0,rank.count);
 const raw=rank.perUnit*100;
 let total=0;
 for(const unit of donors){
  total+=friendly?gain(target,raw):match.damage(hero,target,raw,"magic",definition.damageProfile);
  if(rawId(match,unit)!==definition.exempt&&unit.hp>0)unit.hp=Math.max(definition.floorHp*100,unit.hp-raw);
  current.lines.push({serial:++current.serial,source:unit.id,target:target.id,x:unit.x,y:unit.y,tx:target.x,ty:target.y,begin:match.frame,until:match.frame+ticks(definition.lightning.durationMs)});
 }
 match.emit("undyingRip",{source:hero.id,target:target.id,skill:1,rank:rank.rank,donors:donors.map(unit=>unit.id),friendly,amount:total});
}
function tombPulse(match,hero,record){
 const definition=ability(match,2),current=state(hero),tomb=match.units.get(record.unit);
 if(!alive(tomb)||tomb.expires<=match.frame)return;
 record.seen||=match.visibleTo(1-tomb.team,tomb);
 const rank=definition.levels[record.rank-1];
 current.spawnRank=record.rank;
 const targets=[...match.units.values()].filter(unit=>unit.team!==hero.team&&within(tomb,unit,rank.radius)&&baseFilter(match,unit)&&match.visibleTo(hero.team,unit));
 for(const target of targets){
  const unit=summon(match,hero,definition.zombie,target,2);
  match.forceAttack(unit,target);
  current.zombies.push({unit:unit.id,target:target.id,rank:rank.rank,tomb:tomb.id,next:match.frame+ticks(definition.pollMs),hidden:0,lustUntil:0});
  match.emit("undyingZombie",{source:hero.id,target:target.id,skill:2,tomb:tomb.id,unit:unit.id});
 }
}
function tombstone(match,hero,point,rank){
 const current=state(hero),definition=ability(match,2);
 const unit=summon(match,hero,rank.unitId,point,2,rank.durationMs,definition.lifeBuff);
 match.emit("skillSound",{source:hero.id,target:unit.id,skill:2,key:definition.soundKey,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),global:false,volume:match.data.explicitSounds[definition.soundKey].source.volume});
 if(!alive(match.units.get(current.caster))){
  const caster=summon(match,hero,definition.caster,point,2);
  caster.nativeAbilities=[definition.lust.ability];caster.hidden=true;current.caster=caster.id;
 }
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256,margin=definition.margin*fixed;
 match.transport(unit,Math.max(left+margin,Math.min(point.x,right-margin)),Math.max(bottom+margin,Math.min(point.y,top-margin)));
 const trees=match.destructibles.killSquare(point.x,point.y,definition.clearRange);
 const record={unit:unit.id,rank:rank.rank,next:match.frame+ticks(definition.spawnMs),seen:false,workers:[]};
 for(const degrees of definition.acolyteAngles){
  const angle=degrees*Math.PI/180;
  const location={x:point.x+Math.round(definition.acolyteRadius*fixed*Math.cos(angle)),y:point.y+Math.round(definition.acolyteRadius*fixed*Math.sin(angle))};
  const worker=summon(match,hero,definition.acolyte,location,2);
  worker.facing=Math.round(Math.atan2(point.y-worker.y,point.x-worker.x)*1000);
  worker.animationOverride={sequence:definition.acolyteSequence,begin:match.frame,until:unit.expires,loop:true};
  record.workers.push(worker.id);
 }
 unit.animationOverride={sequence:definition.sequence,begin:match.frame,until:unit.expires,loop:true};
 current.tombs.push(record);
 match.vision.updated=-1;match.vision.update(match,true);
 if(definition.immediate)tombPulse(match,hero,record);
 match.emit("undyingTombstone",{source:hero.id,skill:2,target:unit.id,rank:rank.rank,workers:record.workers,trees,until:unit.expires});
}
function destroyTomb(match,hero,record,target){
 const current=state(hero),definition=ability(match,2);
 current.tombs=current.tombs.filter(entry=>entry.unit!==target.id);
 target.hidden=true;
 if(record.seen)match.reveal({id:target.id,team:1-target.team},target,definition.fogRadius,definition.fogMs,{ability:definition.id});
 for(const id of record.workers)match.units.delete(id);
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 for(const unit of match.units.values())if(unit.key===definition.zombie&&unit.ownerActor===hero.actor&&unit.hp>definition.cleanupAboveHp*100)match.killNoReward(null,unit,"undying-tombstone-ended");
}
function trackZombie(match,hero,record){
 const zombie=match.units.get(record.unit),target=match.units.get(record.target);
 if(!alive(zombie))return;
 if(!alive(target)){match.killNoReward(null,zombie,"undying-zombie-target");return;}
 if(zombie.order?.type!=="attack"||zombie.order.target!==target.id)match.forceAttack(zombie,target);
 if(match.frame<record.next)return;
 const current=state(hero),definition=ability(match,2),rank=definition.levels[current.spawnRank-1],lust=definition.lust;
 record.next+=ticks(definition.pollMs);
 if(record.lustUntil&&record.lustUntil<=match.frame){removeBuff(zombie,lust.buff);record.lustUntil=0;}
 if((target.hp<rank.lowHp*100||target.hp*10000<target.maxHp*rank.lowBasisPoints)&&!hasUnitAbility(match,zombie,lust.buff)){
  addBuff(zombie,lust.buff);
  record.lustUntil=match.frame+ticks(lust.durationMs);
  zombie.skillState.speedBonuses??=[];
  zombie.skillState.speedBonuses.push({source:current.caster,ability:lust.ability,buff:lust.buff,until:record.lustUntil,moveBasisPoints:lust.moveBasisPoints,attackBasisPoints:lust.attackBasisPoints});
  match.emit("undyingDeathlust",{source:hero.id,target:zombie.id,proxy:current.caster,skill:2,ability:lust.ability,order:lust.order});
 }else if(!match.visibleTo(hero.team,target)){
  if(++record.hidden>=definition.hiddenPolls)match.killNoReward(null,zombie,"undying-zombie-lost-vision");
 }else record.hidden=0;
}
function syncStrike(match,hero,target){
 if(!target)return;
 const current=state(hero),strike=ability(match,2).strike;
 const entries=current.strikes.filter(entry=>entry.target===target.id&&entry.until>match.frame);
 removeBuff(target,strike.buff);
 if(!entries.length||!alive(target))return;
 addBuff(target,strike.buff);target.skillState.slows??=[];
 const until=Math.max(...entries.map(entry=>entry.until));
 target.skillState.slows.push({source:hero.id,ability:strike.ability,buff:strike.buff,moveBasisPoints:strike.slowBasisPoints*entries.length,until});
}
function deathstrike(match,hero,source,target,hit){
 const definition=ability(match,2),strike=definition.strike;
 if(source.ownerHeroId!==hero.id||source.key!==definition.zombie||hit.secondary||hit.miss||!alive(target)||target.team===hero.team||!isOrganicUnit(match,target)||isMagicImmune(match,target)||structure(match,target))return;
 const current=state(hero);
 current.strikes=current.strikes.filter(entry=>entry.source!==source.id||entry.target!==target.id);
 current.strikes.push({source:source.id,target:target.id,begin:match.frame,until:match.frame+ticks(strike.durationMs)});
 syncStrike(match,hero,target);
 match.emit("undyingStrike",{source:hero.id,zombie:source.id,target:target.id,skill:2});
}
function updateStrikes(match,hero){
 const current=state(hero),buff=ability(match,2).strike.buff;
 const targets=new Set();
 current.strikes=current.strikes.filter(entry=>{
  const target=match.units.get(entry.target);
  if(entry.until>match.frame&&alive(target)&&hasUnitAbility(match,target,buff))return true;
  targets.add(entry.target);return false;
 });
 for(const id of targets)syncStrike(match,hero,match.units.get(id));
}
function upgraded(match,hero){
 const ids=ability(match,3).scepterItems;
 return hero.inventory.some(item=>item&&ids.includes(item.id));
}
function endGolem(match,hero){
 const current=state(hero),golem=current.golem;
 if(!golem)return;
 const definition=ability(match,3);
 for(const entry of golem.auras){
  const target=match.units.get(entry.target);if(target)removeBuff(target,entry.buff);
 }
 removeBuff(hero,definition.buff);
 current.golem=null;
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
}
function trackPlague(match,hero){
 const current=state(hero),golem=current.golem,definition=ability(match,3);
 if(!golem)return;
 if(golem.until<=match.frame||!alive(hero)){endGolem(match,hero);return;}
 if(match.frame>=golem.hideAt)golem.bookHidden=true;
 const previous=golem.auras,active=[];
 for(const unit of match.units.values()){
  if(unit.team===hero.team||!within(hero,unit,definition.registerRadius)||!baseFilter(match,unit))continue;
  if(!golem.targets.includes(unit.id))golem.targets.push(unit.id);
  for(const aura of definition.auras){
   if(!within(hero,unit,aura.radius)||aura.targetTypes.includes("hero")&&unit.kind!=="hero"&&!illusion(unit))continue;
   const buff=aura.buff.id,old=previous.find(entry=>entry.target===unit.id&&entry.buff===buff);
   if(!old||!hasUnitAbility(match,unit,buff)){
    addBuff(unit,buff);unit.skillState.slows??=[];
    unit.skillState.slows.push({source:hero.id,ability:aura.id,buff,until:golem.until,moveBasisPoints:aura.slowBasisPoints});
   }
   active.push(old??{target:unit.id,buff,begin:match.frame});
  }
 }
 for(const entry of previous)if(!active.includes(entry)){
  const target=match.units.get(entry.target);if(target)removeBuff(target,entry.buff);
 }
 golem.auras=active;
}
function transform(match,hero,rank){
 const current=state(hero),definition=ability(match,3);
 if(current.golem)endGolem(match,hero);
 current.golem={rank:rank.rank,begin:match.frame,until:match.frame+ticks(definition.listenerMs),bookHidden:false,hideAt:match.frame+ticks(definition.bookHideMs),processing:false,targets:[],auras:[]};
 addBuff(hero,definition.buff);match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 trackPlague(match,hero);
 match.emit("undyingGolem",{source:hero.id,skill:3,rank:rank.rank,until:current.golem.until,model:definition.form.model});
}
function amplify(match,hero,source,target,amount){
 const current=hero.skillState?.undying,golem=current?.golem;
 if(!golem||golem.processing||golem.until<=match.frame||!alive(hero)||!golem.targets.includes(target.id))return;
 const definition=ability(match,3),gap=distanceSquared(hero,target);
 if(gap>=(definition.damageRadius*fixed)**2||amount<=definition.minimumDamage*100)return;
 const rank=definition.levels[golem.rank-1],bonus=upgraded(match,hero)?rank.scepterBasisPoints:rank.amplificationBasisPoints;
 const scale=(definition.damageRadius-definition.falloffStart)*fixed;
 const loss=gap>(definition.fullRadius*fixed)**2?definition.falloffBasisPoints*(Math.round(Math.sqrt(gap))-definition.falloffStart*fixed):0;
 const raw=Math.floor(amount*(bonus*scale-loss)/(scale*10000));
 const ethereal=definition.etherealMarkers.some(id=>hasUnitAbility(match,target,id));
 golem.processing=true;
 try{
  const additional=match.damage(source,target,raw,ethereal?"magic":"pure",ethereal?definition.ethereal:definition.universal);
  match.emit("undyingPlague",{source:hero.id,target:target.id,attacker:source.id,skill:3,amount:additional,raw});
 }finally{golem.processing=false;}
}
function launchSoul(match,hero,victim){
 const current=state(hero),golem=current.golem;
 if(!golem||!golem.targets.includes(victim.id)||golem.until<=match.frame||illusion(victim))return;
 const definition=ability(match,3),unit=summon(match,victim,definition.soul,victim,3);
 unit.facing=victim.facing;
 current.souls.push({unit:unit.id,victim:victim.id,hero:victim.kind==="hero",nextMs:match.frame*50+definition.soulPeriodMs,complete:false});
 match.emit("undyingSoul",{source:hero.id,target:victim.id,unit:unit.id,skill:3});
}
function advanceSoul(match,hero,entry){
 const unit=match.units.get(entry.unit),definition=ability(match,3);
 if(!alive(unit)){entry.complete=true;return;}
 const step=definition.soulSpeed*fixed*definition.soulPeriodMs/1000;
 const dx=hero.x-unit.x,dy=hero.y-unit.y,angle=Math.atan2(dy,dx);
 unit.x+=Math.round(step*Math.cos(angle));unit.y+=Math.round(step*Math.sin(angle));unit.facing=Math.round(angle*1000);
 entry.nextMs+=definition.soulPeriodMs;
 if(alive(hero)&&distanceSquared(unit,hero)>step*step)return;
 entry.complete=true;match.killNoReward(null,unit,"undying-soul-ended");
 if(!alive(hero))return;
 const values=upgraded(match,hero)?definition.scepterHealBasisPoints:definition.healBasisPoints;
 const amount=gain(hero,Math.floor(hero.maxHp*values[entry.hero?0:1]/10000));
 match.emit("undyingHeal",{source:hero.id,target:hero.id,victim:entry.victim,skill:3,amount});
}
function death(match,hero,victim){
 const current=hero.skillState?.undying;
 if(!current)return;
 if(current.drains.length)settleDrains(match,hero,victim);
 if(victim===hero)endGolem(match,hero);
 else if(current.golem)launchSoul(match,hero,victim);
 const record=current.tombs.find(entry=>entry.unit===victim.id);
 if(record)destroyTomb(match,hero,record,victim);
 const ended=current.zombies.filter(entry=>entry.target===victim.id);
 current.zombies=current.zombies.filter(entry=>entry.unit!==victim.id&&entry.target!==victim.id);
 for(const entry of ended)match.killNoReward(null,match.units.get(entry.unit),"undying-zombie-target");
 if(current.strikes.some(entry=>entry.target===victim.id)){
  current.strikes=current.strikes.filter(entry=>entry.target!==victim.id);
  removeBuff(victim,ability(match,2).strike.buff);
 }
}
function tick(match,hero){
 const current=hero.skillState?.undying;
 if(!current)return;
 if(current.drains.length)settleDrains(match,hero);
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(current.lines.length)current.lines=current.lines.filter(entry=>entry.until>match.frame);
 for(const tomb of current.tombs)if(tomb.next<=match.frame){
  tomb.next+=ticks(ability(match,2).spawnMs);
  tombPulse(match,hero,tomb);
 }
 for(const record of current.zombies)trackZombie(match,hero,record);
 if(current.strikes.length)updateStrikes(match,hero);
 if(current.golem)trackPlague(match,hero);
 for(const entry of current.souls)while(!entry.complete&&entry.nextMs<=match.frame*50)advanceSoul(match,hero,entry);
 if(current.souls.length)current.souls=current.souls.filter(entry=>!entry.complete);
}
function visuals(match,hero){
 const current=hero.skillState?.undying,result=[];
 if(!current)return result;
 const tomb=ability(match,2),form=ability(match,3);
 function attachment(slot,target,art,begin,until,buff=null){
  if(!art?.model||until<=match.frame)return;
  const sequences=art.nativeSequences,birth=ticks(sequences.birth?.durationMs??0),loop=Boolean(sequences.stand&&match.frame>=begin+birth);
  const sequence=loop?"stand":art.sequence;
  result.push({kind:"attachment",key:["undying",hero.id,target,art.model,begin,sequence].join(":"),source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,sequence,begin:loop?begin+birth:begin,until,loop,buff,deathOnRemove:loop&&Boolean(sequences.death)});
 }
 for(const entry of current.effects){
  const art=ability(match,0)[entry.name];
  result.push({kind:entry.target?"attachment":"ground",key:"undying:"+hero.id+":effect:"+entry.serial,source:hero.id,target:entry.target,skill:0,model:art.model,attachment:art.attachment,sequence:art.sequence,begin:entry.begin,until:entry.until,loop:false,x:entry.x,y:entry.y});
 }
 for(const entry of current.lines){
  const settings=ability(match,1).lightning;
  result.push({kind:"lightning",key:"undying:"+hero.id+":line:"+entry.serial,skill:1,...entry,type:settings.type,texture:settings.texture,settings,sourceHeight:0,targetHeight:0});
 }
 for(const entry of current.zombies)if(entry.lustUntil>match.frame&&hasUnitAbility(match,match.units.get(entry.unit),tomb.lust.buff)){
  for(const art of tomb.lust.art)attachment(2,entry.unit,art,entry.lustUntil-ticks(tomb.lust.durationMs),entry.lustUntil,tomb.lust.buff);
 }
 const latest=new Map();
 for(const entry of current.strikes)latest.set(entry.target,entry);
 for(const entry of latest.values())attachment(2,entry.target,tomb.strike.art,entry.begin,Math.min(entry.until,entry.begin+ticks(tomb.strike.art.modelDurationMs)),tomb.strike.buff);
 if(current.golem){
  for(const aura of form.auras){
   attachment(3,hero.id,aura.sourceArt,current.golem.begin,current.golem.until);
   for(const entry of current.golem.auras)if(entry.buff===aura.buff.id)attachment(3,entry.target,aura.buff,entry.begin,current.golem.until,entry.buff);
  }
 }
 return result;
}
function aiOrder(match,hero,target){
 if(!target||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
 const cast=(arg,victim)=>({actor:hero.actor,type:"cast",arg,target:victim?.id??0});
 const ground=arg=>({actor:hero.actor,type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 if(hero.hp*2<hero.maxHp&&match.canCast(hero,1,hero))return cast(1,hero);
 if(target.kind==="hero"&&match.canCast(hero,3)&&within(hero,target,ability(match,3).registerRadius))return cast(3);
 if(target.kind!=="structure"){
  for(const slot of [2,0])if(match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return ground(slot);
  if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return cast(1,target);
 }
 return null;
}
export const undyingKit={
 target(slot){return ["point","unit","point","none"][slot];},
 canCast(match,hero,slot,target){
  if(slot!==1)return slot===0||slot===2||slot===3&&!hero.skillState?.undying?.golem;
  if(!alive(target)||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(structure(match,target))return target.ownerActor===hero.actor;
  return target.team===hero.team||!isMagicImmune(match,target);
 },
 unitDefinition(match,hero,base){return hero.skillState?.undying?.golem?.until>match.frame?ability(match,3).form:base;},
 onCast(match,hero,order,rank){
  if(order.arg===0)decay(match,hero,worldPoint(order.x,order.y),rank);
  if(order.arg===1)soulRip(match,hero,match.units.get(order.target),rank);
  if(order.arg===2)tombstone(match,hero,worldPoint(order.x,order.y),rank);
  if(order.arg===3)transform(match,hero,rank);
 },
 onUnitDeath(match,killer,victim){for(const hero of owners(match))death(match,hero,victim);},
 onBeforeLifeDamage(match,source,target,amount){for(const hero of owners(match))amplify(match,hero,source,target,amount);},
 onAllyAttackHit:deathstrike,
 onTick:tick,
 visuals,
 aiOrder
};
