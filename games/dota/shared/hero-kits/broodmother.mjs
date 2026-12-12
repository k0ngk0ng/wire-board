import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {isHexed,isPaused}from "../status.mjs";
import {applyBlind}from "../blind.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {retainScriptUnit,releaseScriptUnit}from "../script-unit-references.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.broodmother??={serial:0,web:null,spiders:[],autocast:false,parasites:[],polls:[],poisons:[],bites:[],hunger:null};
}
function ability(match,slot){return match.data.abilities[match.data.heroes.broodmother.abilities[slot]];}
function owners(match){return match.players.filter(unit=>unit?.key==="broodmother");}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.deathNotified);}
function within(a,b,radius){return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;}
function victim(match,source,target){
 return Boolean(target&&source.team!==target.team&&target.kind!=="structure"&&!match.blueprint(target).targetTypes?.includes("structure")&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target));
}
function addBuff(target,id){
 target.skillState??={};target.skillState.buffs??=[];
 if(!target.skillState.buffs.includes(id))target.skillState.buffs.push(id);
}
function removeBuff(target,id){
 if(!target?.skillState)return;
 if(target.skillState.buffs)target.skillState.buffs=target.skillState.buffs.filter(value=>value!==id);
 for(const collection of ["slows","speedBonuses","blinds"])if(target.skillState[collection])target.skillState[collection]=target.skillState[collection].filter(entry=>entry.buff!==id);
}
function grant(unit,id,rank=1){
 unit.skillState??={};unit.nativeAbilities??=[];unit.skillState.nativeAbilityLevels??={};
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState.nativeAbilityLevels[id]=rank;
}
function revoke(unit,id){
 if(unit.nativeAbilities?.includes(id))unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 if(unit.skillState?.nativeAbilityLevels)delete unit.skillState.nativeAbilityLevels[id];
}
function nativeInteger(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;
}
function shoot(match,hero,order,rank){
 const definition=ability(match,0),target=match.units.get(order.target);
 const shot=launchSpellProjectile(match,hero,order,rank,{amount:0,homing:true,stepMs:50,impactSteps:1,disjointable:true,blocked:captureSpellBlock(match,hero,target,0)});
 state(hero).polls.push({target:target.id,startedMs:match.frame*50,deadlineMs:match.frame*50+definition.pollMs*definition.maxPolls});
 match.emit("broodmotherSpawn",{source:hero.id,target:target.id,skill:0,rank:rank.rank,arrival:shot.at});
}
function infect(match,hero,target,child,rank){
 const definition=ability(match,0),profile=child?definition.child:rank;
 const current=state(hero),buff=child?profile.buff.id:definition.buff.id;
 current.parasites=current.parasites.filter(entry=>entry.target!==target.id||entry.buff!==buff);
 current.parasites.push({target:target.id,child,buff,begin:match.frame,until:match.frame+ticks(profile.durationMs),count:profile.count,lifetimeMs:profile.lifetimeMs});
 addBuff(target,buff);
}
function impact(match,hero,target,shot,rank){
 if(!target||shot.skill!==0)return;
 match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 if(!shot.blocked&&alive(target)&&victim(match,hero,target))infect(match,hero,target,false,rank);
}
function hatch(match,hero,victim,entry){
 const definition=ability(match,0),profile=entry.child?definition.child:definition,unit=match.data.summonedUnits[profile.unitId];
 const current=state(hero),children=[];
 for(let i=0;i<entry.count;i++){
  const angle=i*Math.PI*2/entry.count,radius=entry.count===1?0:unit.collision*2;
  const point=[(victim.x+Math.round(Math.cos(angle)*radius*fixed))/fixed,(victim.y+Math.round(Math.sin(angle)*radius*fixed))/fixed];
  const spider=match.spawnSummoned(hero,unit,point,{ability:entry.child?profile.ability:definition.id,controllable:true,durationMs:entry.lifetimeMs,timedLifeBuff:profile.lifeBuff});
  spider.order=null;
  spider.skillState.broodmotherSpider={child:entry.child,autocast:!entry.child&&definition.child.auto,nextPoll:match.frame+ticks(ability(match,1).pollMs)};
  current.spiders.push(spider.id);children.push(spider.id);
 }
 if(entry.child){
  victim.skillState??={};
  victim.skillState.broodmotherHatchedAt=match.frame;
 }
 match.emit("broodmotherHatch",{source:hero.id,target:victim.id,skill:0,child:entry.child,children});
}
function updateEggs(match,hero){
 const current=state(hero),definition=ability(match,0);
 current.parasites=current.parasites.filter(entry=>{
  const target=match.units.get(entry.target);
  if(!target)return false;
  if(entry.until>match.frame&&hasUnitAbility(match,target,entry.buff))return true;
  removeBuff(target,entry.buff);
  return false;
 });
 current.polls=current.polls.filter(record=>{
  const target=match.units.get(record.target);
  if(!alive(target)||match.frame*50>record.deadlineMs)return false;
  if(!hasUnitAbility(match,target,definition.buff.id))return true;
  const raw=hero.skills[0]*definition.damagePerRank*100;
  const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
  match.emit("broodmotherDamage",{source:hero.id,target:target.id,skill:0,raw,amount,poll:Math.floor((match.frame*50-record.startedMs-50)/definition.pollMs)+1});
  return false;
 });
}
function removePoison(match,entry){
 const target=match.units.get(entry.target);
 if(target)for(const buff of ability(match,0).poison.buffs)removeBuff(target,buff.id);
 releaseScriptUnit(match,entry.source,entry.token);
}
function poison(match,hero,source,target){
 const current=state(hero),definition=ability(match,0).poison;
 const old=current.poisons.find(record=>record.target===target.id);
 if(old){removePoison(match,old);current.poisons=current.poisons.filter(record=>record!==old);}
 const until=match.frame+ticks(target.kind==="hero"?definition.heroMs:definition.durationMs);
 const token="broodmother:"+hero.id+":poison:"+ ++current.serial;
 retainScriptUnit(match,source.id,token,until);
 current.poisons.push({source:source.id,target:target.id,token,begin:match.frame,nextMs:old?.nextMs??match.frame*50+definition.firstPollMs,until});
 for(const buff of definition.buffs)addBuff(target,buff.id);
 const buff=definition.buffs[0].id;
 target.skillState.slows??=[];
 target.skillState.slows.push({source:source.id,ability:definition.ability,buff,moveBasisPoints:definition.slowBasisPoints,until});
}
function updatePoisons(match,hero){
 const current=state(hero),definition=ability(match,0).poison;
 for(const entry of [...current.poisons]){
  const source=match.units.get(entry.source),target=match.units.get(entry.target);
  if(entry.until<=match.frame||!source||!alive(target)||!definition.buffs.every(buff=>hasUnitAbility(match,target,buff.id))){
   removePoison(match,entry);current.poisons=current.poisons.filter(record=>record!==entry);continue;
  }
  if(entry.nextMs<=match.frame*50){
   entry.nextMs+=definition.periodMs;
   const amount=match.damage(source,target,definition.damage*100,"magic",definition.profile);
   match.emit("broodmotherPoison",{source:hero.id,spider:source.id,target:target.id,skill:0,amount});
  }
 }
}
function spiderHit(match,hero,source,target,hit){
 const spider=source.skillState?.broodmotherSpider;
 if(source.ownerHeroId!==hero.id||!spider||spider.child||hit.secondary||hit.miss||!victim(match,source,target))return;
 if(alive(target)){
  if(spider.autocast)infect(match,hero,target,true);
  poison(match,hero,source,target);
 }else if(spider.autocast&&target.skillState?.broodmotherHatchedAt!==match.frame){
  const child=ability(match,0).child;
  hatch(match,hero,target,{child:true,count:child.count,lifetimeMs:child.lifetimeMs});
 }
}
function charges(match,hero,count){
 const definition=ability(match,1),web=state(hero).web;
 if(web.charges>=0)revoke(hero,definition.charges[web.charges]);
 web.charges=count;nativeInteger(hero,definition.counter,count);grant(hero,definition.charges[count]);
}
function learnWeb(match,hero){
 const current=state(hero),definition=ability(match,1);
 if(!current.web){
  current.web={charges:-1,remaining:definition.rechargeCount,next:match.frame+ticks(definition.rechargeMs),nextPoll:match.frame+ticks(definition.pollMs),units:[]};
  charges(match,hero,definition.initial);nativeInteger(hero,definition.webCounter,0);
 }
 for(const id of current.web.units){
  const unit=match.units.get(id);
  if(alive(unit))grant(unit,definition.bonus,hero.skills[1]);
 }
}
function buildWeb(match,hero,order){
 const definition=ability(match,1),web=state(hero).web;
 if(!web.charges){
  const error=definition.noCharges;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:1,text:error.text,lifetimeMs:error.lifetimeMs,color:error.color,nativePositionHundredths:error.positionHundredths,audienceActor:hero.actor});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:1,key:error.sound,audienceActor:hero.actor,global:true});
  return;
 }
 const base=match.data.summonedUnits[definition.unitId],rank=hero.skills[1];
 const inert={...base,attackMin:0,attackMax:0,range:0};
 const unit=match.spawnSummoned(hero,inert,[order.x,order.y],{ability:definition.charges[web.charges]});
 Object.assign(unit,{pathingDisabled:true,invulnerable:true,idleAggro:false,facing:Math.round(match.random(0,360000)*Math.PI/180)});
 grant(unit,definition.bonus,rank);
 web.units.push(unit.id);
 if(web.units.length>rank*definition.webLimitPerRank){
  const oldest=web.units.shift();
  match.killNoReward(null,match.units.get(oldest),"broodmother-web-limit");
 }
 nativeInteger(hero,definition.webCounter,web.units.length);
 charges(match,hero,web.charges-1);
 match.emit("broodmotherWeb",{source:hero.id,target:unit.id,skill:1,rank,charges:web.charges,count:web.units.length});
}
function visibleAgain(match,unit){
 const mark=unit.skillState?.broodmotherWeb;
 if(!mark)return;
 unit.skillState.invisibility=(unit.skillState.invisibility??[]).filter(entry=>entry.ability!==mark.invisibility);
 mark.fadeAt=match.frame+ticks(unit.kind==="hero"?ability(match,1).heroFadeMs:ability(match,1).summonFadeMs);
 mark.invisible=false;
}
function freePath(match,unit,mark,rank,allowed){
 const definition=ability(match,1),current=mark.container;
 if(current&&(!allowed||current!==rank.container)){
  revoke(unit,current);
  revoke(unit,mark.extraAbility);removeBuff(unit,definition.doubleBuff);
  mark.container=null;
 }
 if(allowed&&!mark.container){
  grant(unit,definition.ghost);grant(unit,rank.container);grant(unit,rank.extraAbility);addBuff(unit,definition.doubleBuff);
  mark.container=rank.container;mark.extraAbility=rank.extraAbility;
  unit.skillState.speedBonuses.push({source:mark.source,ability:rank.extraAbility,buff:definition.doubleBuff,moveBasisPoints:rank.doubleBasisPoints,until:Number.MAX_SAFE_INTEGER});
 }
 if(allowed){
  const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
  if(unit.x<left||unit.x>right||unit.y<bottom||unit.y>top)match.forcePosition(unit,Math.max(left,Math.min(right,unit.x)),Math.max(bottom,Math.min(top,unit.y)));
 }
 if(mark.phased===allowed)return;
 mark.phased=allowed;
 if(!allowed)revoke(unit,definition.ghost);
 unit.pathingDisabled=allowed||mark.previousPathing;
 if(!allowed&&unit.kind==="hero")match.destructibles.killSquare(unit.x,unit.y,definition.clearRange);
 match.unitBodies.invalidate();
 if(unit.order?.type==="move")match.go(unit,unit.order.x,unit.order.y);
}
function leaveWeb(match,unit){
 const mark=unit.skillState?.broodmotherWeb;
 if(!mark)return;
 const definition=ability(match,1);
 freePath(match,unit,mark,null,false);
 visibleAgain(match,unit);
 revoke(unit,mark.invisibility);removeBuff(unit,definition.buff);
 delete unit.skillState.broodmotherWeb;
}
function checkWeb(match,hero,unit){
 const definition=ability(match,1),web=state(hero).web;
 const inside=alive(unit)&&web.units.some(id=>{const center=match.units.get(id);return alive(center)&&within(unit,center,definition.radius);});
 if(!inside){leaveWeb(match,unit);return;}
 unit.skillState??={};
 const level=hero.skills[1],rank=definition.levels[level-1];
 if(!unit.skillState.broodmotherWeb){
  const invisibility=unit.kind==="hero"?definition.heroInvis:definition.summonInvis;
  unit.skillState.broodmotherWeb={source:hero.id,level:0,invisibility,previousPathing:Boolean(unit.pathingDisabled),phased:false,container:null,extraAbility:null};
  grant(unit,invisibility);visibleAgain(match,unit);
 }
 const mark=unit.skillState.broodmotherWeb;
 if(mark.level!==level||!hasUnitAbility(match,unit,definition.buff)){
  removeBuff(unit,definition.buff);addBuff(unit,definition.buff);mark.level=level;
  unit.skillState.speedBonuses??=[];
  unit.skillState.speedBonuses.push({source:hero.id,ability:definition.bonus,buff:definition.buff,moveBasisPoints:rank.moveBasisPoints,until:Number.MAX_SAFE_INTEGER});
 }
 const last=unit.skillState.nativeIntegers?.[definition.damageKey]??0;
 freePath(match,unit,mark,rank,last+ticks(definition.damageLockMs)<=match.frame);
}
function refreshInvisibility(match,unit){
 const mark=unit.skillState?.broodmotherWeb;
 if(!mark||!alive(unit)||mark.invisible||mark.fadeAt>match.frame||!hasUnitAbility(match,unit,mark.invisibility))return;
 unit.skillState.invisibility??=[];
 unit.skillState.invisibility.push({source:mark.source,ability:mark.invisibility,enabled:true,until:Number.MAX_SAFE_INTEGER});
 mark.invisible=true;
}
function updateWeb(match,hero){
 const current=state(hero),definition=ability(match,1);
 if(hero.skills[1]&&!current.web)learnWeb(match,hero);
 const web=current.web;
 if(!web)return;
 while(web.next<=match.frame){
  web.next+=ticks(definition.rechargeMs);
  if(web.charges<hero.skills[1]&&--web.remaining===0){
   charges(match,hero,web.charges+1);
   web.remaining=definition.rechargeCount;
   match.emit("broodmotherRecharge",{source:hero.id,skill:1,charges:web.charges});
  }
 }
 if(web.nextPoll<=match.frame){web.nextPoll+=ticks(definition.pollMs);checkWeb(match,hero,hero);}
 refreshInvisibility(match,hero);
 for(const id of current.spiders){
  const spider=match.units.get(id);
  if(!alive(spider))continue;
  const clock=spider.skillState.broodmotherSpider;
  if(clock.nextPoll<=match.frame){
   clock.nextPoll+=Math.max(1,Math.floor((match.frame-clock.nextPoll)/ticks(definition.pollMs))+1)*ticks(definition.pollMs);
   checkWeb(match,hero,spider);
  }
  refreshInvisibility(match,spider);
 }
}
function damageClock(match,source,target,amount){
 if(target.key!=="broodmother"||target.kind!=="hero"||target.illusion)return;
 const definition=ability(match,1);
 if(amount<=definition.minimumDamage*100||hasUnitAbility(match,target,definition.damageException))return;
 const owned=source.kind==="hero"||Number.isSafeInteger(source.ownerActor)&&source.ownerActor>=0&&Boolean(match.hero(source.ownerActor));
 if(owned||match.blueprint(source).id===definition.neutralException)nativeInteger(target,definition.damageKey,match.frame);
}
function endHunger(match,hero){
 const current=state(hero),active=current.hunger;
 if(!active)return;
 const definition=ability(match,3),rank=definition.levels[active.rank-1];
 for(const id of [definition.book,rank.damageAbility,rank.lifeAbility])revoke(hero,id);
 removeBuff(hero,definition.buff);
 hero.skillState.attackBonuses=hero.skillState.attackBonuses.filter(entry=>entry.ability!==rank.damageAbility);
 current.hunger=null;
}
function hunger(match,hero,rank){
 const definition=ability(match,3),current=state(hero);
 endHunger(match,hero);
 const until=match.frame+ticks(definition.durationMs);
 current.hunger={rank:rank.rank,begin:match.frame,until};
 grant(hero,definition.book,rank.rank);grant(hero,rank.damageAbility);grant(hero,rank.lifeAbility);addBuff(hero,definition.buff);
 hero.skillState.attackBonuses??=[];
 hero.skillState.attackBonuses.push({source:hero.id,ability:rank.damageAbility,damageHundredths:rank.damage*100,until});
 match.emit("broodmotherHunger",{source:hero.id,skill:3,rank:rank.rank,until});
}
function attackHit(match,hero,target,hit,damage){
 if(hit.miss||hit.secondary||target.team===hero.team||target.kind==="structure"||match.blueprint(target).targetTypes?.includes("structure")||!isOrganicUnit(match,target)||!alive(hero))return;
 const current=state(hero),active=current.hunger;
 if(active&&active.until>match.frame&&damage>0){
  const rank=ability(match,3).levels[active.rank-1],before=hero.hp;
  hero.hp=Math.min(hero.maxHp,before+Math.floor(damage*rank.lifestealBasisPoints/10000));
  match.emit("broodmotherLifesteal",{source:hero.id,target:target.id,skill:3,damage,amount:hero.hp-before});
 }
 if(!hero.skills[2]||!alive(target)||!victim(match,hero,target)||isHexed(match,hero))return;
 const rank=ability(match,2).levels[hero.skills[2]-1];
 const ms=target.kind==="hero"||target.illusion?rank.heroMs:rank.durationMs;
 const until=match.frame+ticks(ms);
 if(!applyBlind(match,target,ms,rank.buff,{source:hero.id,ability:rank.ability,missBasisPoints:rank.missBasisPoints}))return;
 target.skillState.slows=(target.skillState.slows??[]).filter(entry=>entry.buff!==rank.buff);
 target.skillState.slows.push({source:hero.id,ability:rank.ability,buff:rank.buff,moveBasisPoints:rank.slowBasisPoints,until});
 current.bites=current.bites.filter(entry=>entry.target!==target.id);
 current.bites.push({target:target.id,begin:match.frame,until});
 match.emit("broodmotherBite",{source:hero.id,target:target.id,skill:2,rank:rank.rank,until});
}
function death(match,hero,target){
 const current=hero.skillState?.broodmother;
 if(!current)return;
 if(hero===target){endHunger(match,hero);nativeInteger(hero,ability(match,1).damageKey,0);}
 if(target===hero||target.ownerHeroId===hero.id)leaveWeb(match,target);
 if(target.skillState?.broodmotherSpider&&target.ownerHeroId===hero.id)current.spiders=current.spiders.filter(id=>id!==target.id);
 if(current.web?.units.includes(target.id)){
  current.web.units=current.web.units.filter(id=>id!==target.id);
  nativeInteger(hero,ability(match,1).webCounter,current.web.units.length);
 }
 for(const entry of current.parasites.filter(entry=>entry.target===target.id)){
  if(entry.until>match.frame&&hasUnitAbility(match,target,entry.buff))hatch(match,hero,target,entry);
  removeBuff(target,entry.buff);
 }
 current.parasites=current.parasites.filter(entry=>entry.target!==target.id);
 for(const entry of current.poisons)if(entry.target===target.id)removePoison(match,entry);
 current.poisons=current.poisons.filter(entry=>entry.target!==target.id);
 if(current.bites.some(entry=>entry.target===target.id)){
  removeBuff(target,ability(match,2).buff.id);
  current.bites=current.bites.filter(entry=>entry.target!==target.id);
 }
}
function tick(match,hero){
 const current=state(hero);
 updateWeb(match,hero);
 if(current.parasites.length||current.polls.length)updateEggs(match,hero);
 if(current.poisons.length)updatePoisons(match,hero);
 if(current.bites.length){
  const buff=ability(match,2).buff.id;
  current.bites=current.bites.filter(entry=>{
   const target=match.units.get(entry.target);
   if(alive(target)&&entry.until>match.frame&&hasUnitAbility(match,target,buff))return true;
   if(target)removeBuff(target,buff);
   return false;
  });
 }
 if(current.hunger&&(current.hunger.until<=match.frame||!hasUnitAbility(match,hero,ability(match,3).book)))endHunger(match,hero);
}
function visuals(match,hero){
 const current=hero.skillState?.broodmother,result=[];
 if(!current)return result;
 function attach(slot,target,art,begin,until,id){
  if(!art?.model||until<=match.frame)return;
  const birth=ticks(art.nativeSequences.birth?.durationMs??0),loop=Boolean(art.nativeSequences.stand&&match.frame>=begin+birth),sequence=loop?"stand":art.sequence;
  result.push({kind:"attachment",key:["broodmother",hero.id,target,id,begin,sequence].join(":"),source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,sequence,loop,begin:loop?begin+birth:begin,until,deathOnRemove:loop&&Boolean(art.nativeSequences.death)});
 }
 const spawn=ability(match,0);
 for(const id of current.spiders){
  const spider=match.units.get(id);
  if(alive(spider))attach(0,id,spawn.summonEffect,spider.bornAt,spider.bornAt+ticks(spawn.summonEffect.modelDurationMs),"birth");
 }
 for(const entry of current.parasites)attach(0,entry.target,entry.child?spawn.child.buff:spawn.buff,entry.begin,entry.until,entry.buff);
 for(const entry of current.poisons)attach(0,entry.target,spawn.poison.buffs[0],entry.begin,entry.until,"poison");
 for(const entry of current.bites)attach(2,entry.target,ability(match,2).buff,entry.begin,entry.until,"bite");
 if(current.hunger)attach(3,hero.id,ability(match,3).effect,current.hunger.begin,current.hunger.until,"hunger");
 return result;
}
function variant(match,hero){
 const definition=ability(match,1),count=hero.skillState?.broodmother?.web?.charges??definition.initial;
 return match.data.abilities[definition.charges[count]];
}
function ownedAbility(match,hero,unit){
 const child=ability(match,0).child,spider=unit?.skillState?.broodmotherSpider;
 return spider&&!spider.child&&unit.ownerHeroId===hero.id?{command:0,abilityId:child.ability,autocast:spider.autocast}:null;
}
function aiOrder(match,hero,target){
 if(!target||!match.visibleTo(hero.team,target))return null;
 if(hero.skills[1]&&hero.skillState?.broodmother?.web?.charges&&!hero.skillState.broodmotherWeb&&match.canCast(hero,1)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.actor,type:"groundCast",arg:1,x:Math.round((hero.x+target.x)/(2*fixed)),y:Math.round((hero.y+target.y)/(2*fixed))};
 if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
 if(match.canCast(hero,3)&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.actor,type:"cast",arg:3,target:0};
 return null;
}
export const broodmotherKit={
 target(slot){return ["unit","point","passive","none"][slot];},
 canCast(match,hero,slot,target){return slot===1||slot===3||slot===0&&alive(target)&&victim(match,hero,target)&&match.visibleTo(hero.team,target);},
 onLearn(match,hero,slot){if(slot===1&&!hero.illusion)learnWeb(match,hero);},
 modifyRank(match,hero,slot,rank){
  if(slot!==1||!hero.skills[1])return rank;
  const current=variant(match,hero);
  return {...rank,...current.levels[0],rank:rank.rank,nativeAbility:current.id,nativeRank:1};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==1||!hero.skills[1])return undefined;
  const current=variant(match,hero);
  return {icon:current.icon,name:current.name,description:current.description};
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)shoot(match,hero,order,rank);
  if(order.arg===1)buildWeb(match,hero,order);
  if(order.arg===3)hunger(match,hero,rank);
 },
 onImpact:impact,
 onSpellEffect(match,source,event){
  if(source.skillState?.broodmotherWeb)visibleAgain(match,source);
  for(const hero of owners(match))if(event.target===hero.id&&hero.skillState?.broodmother?.hunger&&ability(match,3).purges.includes(event.ability))endHunger(match,hero);
 },
 onAttackStart(match,unit){if(unit.skillState?.broodmotherWeb)visibleAgain(match,unit);},
 onAttackHit:attackHit,
 onAllyAttackHit:spiderHit,
 onDamage:damageClock,
 onUnitDeath(match,killer,target){for(const hero of owners(match))death(match,hero,target);},
 onTick:tick,
 modifyUnitStats(match,hero,unit,stats){
  const mark=unit.skillState?.broodmotherWeb;
  if(mark?.source!==hero.id||!mark.level)return stats;
  return {...stats,hpRegen:(stats.hpRegen??0)+ability(match,1).levels[mark.level-1].regenHundredths};
 },
 autocastState(match,hero,slot){return slot===0?{enabled:Boolean(hero.skillState?.broodmother?.autocast)}:null;},
 onAutocastOrder(match,hero,slot,enabled){if(slot!==0)return false;state(hero).autocast=enabled;return true;},
 autocastOrder(match,hero){
  if(!hero.skillState?.broodmother?.autocast||!hero.skills[0])return null;
  const rank=match.rank(hero,0),max=ability(match,0).damagePerRank*rank.rank*100;
  const targets=match.enemies(hero,rank.castRange,false).filter(target=>match.canCast(hero,0,target));
  const priority=unit=>unit.hp<=max?0:unit.kind==="hero"?1:2;
  targets.sort((a,b)=>priority(a)-priority(b)||a.hp-b.hp||a.id-b.id);
  return targets.length?{actor:hero.actor,type:"cast",arg:0,target:targets[0].id}:null;
 },
 ownedAbility,
 onOwnedAbilityOrder(match,hero,unit,command){
  if(command!==0||!ownedAbility(match,hero,unit)||isPaused(match,unit)||isHexed(match,unit)||unit.stunUntil>match.frame)return false;
  const spider=unit.skillState.broodmotherSpider;spider.autocast=!spider.autocast;
  return true;
 },
 aiOrder,
 visuals
};
