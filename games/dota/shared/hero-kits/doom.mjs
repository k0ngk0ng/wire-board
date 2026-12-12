import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {abilityCommand}from "../ability-commands.mjs";
import {applyStun,applyRoot,isPaused,isHexed,setFlyHeight,defaultFlyHeight}from "../status.mjs";
import {applySilence,isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {executeUnit}from "../control-effects.mjs";

const key="doom";
const ability=(match,slot)=>match.data.abilities[match.data.heroes[key].abilities[slot]];
const auxiliary=(match,hero,slot)=>match.data.abilities[abilityCommand(match,hero,slot)?.abilityId];
const owner=match=>match.players.find(unit=>unit?.key===key);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const alive=target=>Boolean(target&&target.hp>0&&!target.hidden);
const enemy=(match,hero,target)=>alive(target)&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isLocustUnit(match,target);
const magicTarget=(match,hero,target)=>enemy(match,hero,target)&&!isMagicImmune(match,target);
const organic=(match,hero,target)=>magicTarget(match,hero,target)&&isOrganicUnit(match,target);
const teamUnit=(match,hero,target)=>alive(target)&&target.team===hero.team&&target.kind!=="structure"&&!isLocustUnit(match,target);
const active=(hero,id)=>Boolean(hero.skillState?.doom?.granted.includes(id));
const upgraded=(match,hero)=>hero.inventory.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id));

function state(hero){
 hero.skillState??={};
 return hero.skillState.doom??={serial:0,digest:null,earth:null,granted:[],autocast:[],auras:[],curses:[],leases:[],arcs:[],waves:[],tornado:null,effects:[],lines:[]};
}
function addBuff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function clearBuff(unit,id){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function native(unit,id,enabled){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.nativeAbilities??=[];
 if(enabled){
  unit.skillState.nativeAbilityLevels[id]=1;
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 }else{
  delete unit.skillState.nativeAbilityLevels[id];unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 }
}
function effect(match,hero,slot,art,target,ground=false){
 if(!art?.model)return;
 const current=state(hero),sequence=art.nativeSequences.death?"death":art.sequence;
 current.effects.push({serial:++current.serial,slot,model:art.model,attachment:art.attachment,sequence,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs),x:target.x,y:target.y,target:ground?0:target.id});
}
function lightning(match,hero,slot,settings,source,target){
 const current=state(hero);
 current.lines.push({serial:++current.serial,slot,settings,x:source.x,y:source.y,tx:target.x,ty:target.y,target:target.id,begin:match.frame,until:match.frame+ticks(settings.durationMs)});
}
function purge(match,target,positive){
 const removed=new Set();
 for(const group of ["speedBonuses","attackPercentBonuses","armorBonuses","attackBonuses","slows","silences","hexes","roots","disarms","blinds","sleeps","invisibility"]){
  if(!target.skillState?.[group])continue;
  target.skillState[group]=target.skillState[group].filter(value=>{
   if(!value.buff||value.dispellable===false||value.hiddenFromTrueSight||value.buff==="BNdo"||value.buff==="B0HM")return true;
   const helpful=Boolean(value.positive||group==="speedBonuses"||group==="invisibility"||value.damageBasisPoints>0||value.damageHundredths>0||value.armorHundredths>0);
   if(helpful!==positive)return true;
   removed.add(value.buff);return false;
  });
 }
 for(const id of removed)clearBuff(target,id);
 if(!positive&&target.stunUntil>match.frame){
  target.stunUntil=0;target.stunBuffUntil=0;delete target.stunBuff;
 }
}

function grant(match,hero,type){
 const current=state(hero),definition=ability(match,0),next=definition.grants[type];
 if(!next)return;
 for(const id of definition.removeIds)native(hero,id,false);
 current.granted=[...next];current.autocast=[];current.grantedAt=match.frame;
 for(const id of next)native(hero,id,true);
 updateAuras(match,hero,current);
 match.emit("doomLearn",{source:hero.id,skill:0,type,abilities:[...next]});
}
function progress(match,hero,entry){
 const definition=ability(match,0),remaining=Math.max(0,entry.life-(match.frame-entry.begin)*100);
 const count=definition.progressThresholds.filter(threshold=>100*remaining>entry.life*threshold).length;
 if(!count)return;
 if(entry.segments===count&&match.frame-entry.last<2)return;
 entry.segments=count;entry.last=match.frame;
 const style={fontSizeMillionths:definition.fontSizeMillionths,lifetimeMs:100,fadeMs:100,height:0,velocityMillionths:[0,0],visibility:"source-visible-to-local-or-observer"};
 const text="| | | | | | |";
 match.emit("doomDigest",{source:hero.id,target:hero.id,skill:0,remaining,count,text,floatingText:{...style,colorRgba:[255,255,255,255]}});
 match.emit("floatingText",{source:hero.id,target:hero.id,skill:0,text:text.slice(0,2*count-1)+"\u00a0\u00a0".repeat(7-count),floatingText:{...style,colorRgba:[255,3,3,255]}});
}
function finishDigest(match,hero,award){
 const definition=ability(match,0),current=state(hero),entry=current.digest;
 if(!entry)return;
 native(hero,definition.progressAbility,false);current.digest=null;
 if(award){
  const gold=definition.levels[entry.rank-1].gold;
  hero.gold+=gold;
  match.emit("doomDevourGold",{source:hero.id,target:hero.id,skill:0,gold,text:"+"+gold,audienceActor:hero.actor,floatingText:definition.goldText});
 }
}
function devour(match,hero,target,rank){
 const definition=ability(match,0),current=state(hero),type=match.blueprint(target).id;
 const proxy=match.spawnSummoned(hero,definition.proxy,[0,0],{ability:definition.id});
 proxy.idleAggro=false;
 lightning(match,hero,0,definition.lightning,hero,target);
 effect(match,hero,0,definition.effect,target,true);
 grant(match,hero,type);
 native(hero,definition.progressAbility,true);
 const until=match.frame+Math.ceil(target.hp/100)*ticks(definition.periodMs);
 current.digest={rank:rank.rank,begin:match.frame,until,life:target.hp,segments:0,last:match.frame};
 progress(match,hero,current.digest);
 target.hidden=true;
 executeUnit(match,proxy,target,{purge:true,removeAbilities:[definition.removeAbility],nativeDamageProfile:definition.execution});
 match.emit("doomDevour",{source:hero.id,skill:0,target:target.id,proxy:proxy.id,until,type});
}

function addAura(hero,target,entry){
 target.skillState??={};
 const metadata={source:hero.id,ability:entry.id,buff:entry.buff,until:Number.MAX_SAFE_INTEGER,positive:true};
 addBuff(target,entry.buff);
 if(entry.moveBasisPoints||entry.attackBasisPoints){
  target.skillState.speedBonuses??=[];
  target.skillState.speedBonuses.push({...metadata,moveBasisPoints:entry.moveBasisPoints??0,attackBasisPoints:entry.attackBasisPoints??0});
 }
 if(entry.armorHundredths){
  target.skillState.armorBonuses??=[];
  target.skillState.armorBonuses.push({...metadata,armorHundredths:entry.armorHundredths});
 }
 if(entry.damageBasisPoints){
  target.skillState.attackPercentBonuses??=[];
  target.skillState.attackPercentBonuses.push({...metadata,damageBasisPoints:entry.damageBasisPoints});
 }
}
function removeAura(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!target)return;
 for(const name of ["speedBonuses","armorBonuses","attackPercentBonuses"])if(target.skillState?.[name])target.skillState[name]=target.skillState[name].filter(value=>value.source!==hero.id||value.ability!==entry.id);
 clearBuff(target,entry.buff);
}
function updateAuras(match,hero,current){
 const entries=[];
 const include=(unit,info)=>{
  const prior=current.auras.find(row=>row.target===unit.id&&row.id===info.id);
  if(prior&&hasUnitAbility(match,unit,prior.buff)){entries.push(prior);return;}
  if(prior)removeAura(match,hero,prior);
  const entry={...info,target:unit.id,begin:match.frame};
  addAura(hero,unit,entry);entries.push(entry);
 };
 if(alive(hero)){
  for(const id of current.granted){
   const definition=match.data.abilities[id],aura=definition.aura;
   if(!aura)continue;
   for(const unit of match.units.values()){
    if(!teamUnit(match,hero,unit)||!within(hero,unit,aura.radius))continue;
    include(unit,{id,buff:definition.buffs[0].id,...aura});
   }
  }
  if(current.earth){
   const definition=ability(match,1),rank=definition.levels[current.earth.rank-1];
   for(const target of match.units.values()){
    if((target!==hero&&target.ownerActor!==hero.actor)||!teamUnit(match,hero,target)||!within(hero,target,rank.ownerRadius))continue;
    include(target,{id:definition.id,buff:definition.buff.id,moveBasisPoints:rank.moveBasisPoints,hpRegen:rank.regenHundredths});
   }
  }
 }
 for(const row of current.auras)if(!entries.some(entry=>entry.target===row.target&&entry.id===row.id))removeAura(match,hero,row);
 current.auras=entries;
}
function setEarth(match,hero,rank=null){
 const current=state(hero),definition=ability(match,1),selected=rank??definition.levels[current.earth.rank-1];
 for(const id of [selected.book,selected.damageAbility,selected.boostAbility])native(hero,id,Boolean(rank));
 current.earth=rank?{rank:rank.rank,begin:match.frame,next:match.frame+ticks(definition.periodMs),until:match.frame+ticks(rank.durationMs)}:null;
 updateAuras(match,hero,current);
}
function scorch(match,hero,entry){
 const definition=ability(match,1),rank=definition.levels[entry.rank-1],targets=[];
 if(entry.next<=match.frame){
  for(const target of match.units.values()){
   if(!within(hero,target,rank.radius)||!organic(match,hero,target))continue;
   match.damage(hero,target,rank.damageHundredths,"magic");
   effect(match,hero,1,definition.damageArt,target);
   targets.push(target.id);
  }
  entry.next+=ticks(definition.periodMs);
  match.emit("doomScorchPulse",{source:hero.id,skill:1,rank:entry.rank,targets});
 }
 if(match.frame>=entry.until)setEarth(match,hero);
}

function levelDeath(match,hero,order,target,rank){
 const definition=ability(match,2),blocked=captureSpellBlock(match,hero,target,2);
 if(target.level===definition.exceptionLevel||target.level%rank.divisor===0){
  const extra=Math.floor(target.maxHp*definition.bonusBasisPoints/10000);
  const amount=match.damage(hero,target,extra,"magic",definition.damageProfile);
  effect(match,hero,2,definition.bonusEffect,target);
  match.emit("doomLevelBonus",{source:hero.id,target:target.id,skill:2,amount,level:target.level});
 }
 if(target.hp>0)launchSpellProjectile(match,hero,order,rank,{blocked,disjointable:true});
}
function uncurse(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!target)return;
 const record=target.skillState;
 if(record?.silences)record.silences=record.silences.filter(value=>value.source!==hero.id||value.ability!==entry.ability);
 if(record?.itemMuteUntil===entry.until+1){
  if(entry.previousMute>match.frame)record.itemMuteUntil=entry.previousMute;
  else delete record.itemMuteUntil;
 }
 clearBuff(target,entry.buff);
}
function doom(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,3))return;
 const current=state(hero),definition=ability(match,3);
 const spell=rank.upgraded?match.data.abilities[definition.scepter.ability]:definition;
 current.curses=current.curses.filter(previous=>{
  if(previous.target!==target.id)return true;
  uncurse(match,hero,previous);return false;
 });
 if(rank.upgraded)purge(match,target,true);
 if(!applySilence(match,target,rank.durationMs+50,spell.buff.id,{source:hero.id,ability:spell.id,interruptSpells:true,allowMagicImmune:true}))return;
 const until=match.frame+ticks(rank.durationMs),previousMute=target.skillState.itemMuteUntil??0;
 target.skillState.itemMuteUntil=Math.max(until+1,previousMute);
 delete target.teleport;
 current.curses.push({target:target.id,ability:spell.id,buff:spell.buff.id,begin:match.frame,until,previousMute,next:match.frame+ticks(definition.periodMs),check:match.frame+ticks(definition.checkPeriodMs),outside:0,upgraded:rank.upgraded});
}
function curseTick(match,hero,entry){
 const definition=ability(match,3),target=match.units.get(entry.target);
 if(!target||target.hp<=0||!hasUnitAbility(match,target,entry.buff)){uncurse(match,hero,entry);return false;}
 if(entry.upgraded&&entry.check<=match.frame){
  entry.check+=ticks(definition.checkPeriodMs);
  if(hero.hp<=0||!within(hero,target,definition.rangeLimit))entry.outside++;
  if(entry.outside>definition.outsideLimit){uncurse(match,hero,entry);return false;}
 }
 if(entry.next<=match.frame){
  entry.next+=ticks(definition.periodMs);
  const rank=match.rank(hero,3);
  const profile=definition.alternateMarkers.some(id=>hasUnitAbility(match,target,id))?definition.alternateDamage:definition.damageProfile;
  const amount=match.damage(hero,target,rank.damageHundredths,"pure",profile);
  match.emit("doomPulse",{source:hero.id,target:target.id,skill:3,rank:rank.rank,amount,outside:entry.outside,upgraded:rank.upgraded});
 }
 if(target.hp<=0||entry.until<=match.frame){uncurse(match,hero,entry);return false;}
 return true;
}

function endLease(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!target)return;
 for(const group of ["slows","armorBonuses","roots"]){
  const list=target.skillState?.[group];
  if(list)target.skillState[group]=list.filter(row=>row.source!==hero.id||row.ability!==entry.id||row.buff!==entry.buff);
 }
 if(entry.flying)setFlyHeight(match,target,defaultFlyHeight(match,target));
 clearBuff(target,entry.buff);
}
function lease(match,hero,target,spell,buff,durationMs,options={}){
 const current=state(hero);
 current.leases=current.leases.filter(entry=>{
  if(entry.target!==target.id||entry.id!==spell.id||entry.buff!==buff.id)return true;
  endLease(match,hero,entry);return false;
 });
 const entry={id:spell.id,serial:++current.serial,target:target.id,buff:buff.id,begin:match.frame,until:match.frame+ticks(durationMs),...options};
 addBuff(target,buff.id);
 if(options.moveSlow||options.attackSlow){
  target.skillState.slows??=[];
  target.skillState.slows.push({source:hero.id,ability:entry.id,buff:entry.buff,until:entry.until,moveBasisPoints:options.moveSlow??0,attackBasisPoints:options.attackSlow??0});
 }
 if(options.armor){
  target.skillState.armorBonuses??=[];
  target.skillState.armorBonuses.push({source:hero.id,ability:entry.id,buff:entry.buff,until:entry.until,armorHundredths:options.armor,positive:true});
 }
 if(options.root){
  applyRoot(match,target,durationMs,buff.id,{source:hero.id,ability:entry.id,disableAttack:false});
  if(options.flying)setFlyHeight(match,target,0);
 }
 current.leases.push(entry);
 return entry;
}
function leaseTick(match,hero,entry){
 const target=match.units.get(entry.target);
 if(!target||target.hp<=0||!hasUnitAbility(match,target,entry.buff)){endLease(match,hero,entry);return false;}
 if(entry.poison&&entry.next<=match.frame){
  entry.next+=ticks(1000);
  const amount=match.damage(hero,target,entry.poison,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_POISON",attack:false,ranged:false});
  match.emit("doomPoison",{source:hero.id,target:entry.target,skill:0,amount});
 }
 if(entry.purge){
  const prior=target.skillState.slows.find(value=>value.source===hero.id&&value.ability===entry.id);
  if(prior)prior.moveBasisPoints=Math.round(entry.moveSlow*(entry.until-match.frame)/(entry.until-entry.begin));
 }
 if(match.frame>=entry.until){endLease(match,hero,entry);return false;}
 return true;
}
function frost(match,hero,target,spell,buff,durationMs){
 const definition=ability(match,0);
 lease(match,hero,target,spell,buff,durationMs,{moveSlow:definition.frostMoveBasisPoints,attackSlow:definition.frostAttackBasisPoints});
}
function attackHit(match,hero,target,hit){
 if(!alive(target)||hit.secondary||hit.miss||target.team===hero.team||target.kind==="structure"||isMagicImmune(match,target))return;
 if(active(hero,"A1P7")){
  const spell=match.data.abilities.A1P7;
  frost(match,hero,target,spell,spell.buffs[0],spell.levels[0].durationMs);
 }
 if(active(hero,"A1P1")&&isOrganicUnit(match,target)){
  const spell=match.data.abilities.A1P1;
  lease(match,hero,target,spell,spell.buffs[0],target.kind==="hero"?spell.levels[0].durationMs:spell.poisonMs,{poison:spell.poisonHundredths,next:match.frame+ticks(1000)});
 }
}
function reflectFrost(match,hero,attacker,target,hit){
 if(!alive(attacker)||attacker.team===target.team||hit.secondary||hit.miss||match.blueprint(attacker).weaponType!=="normal"||isMagicImmune(match,attacker))return;
 if(!hero.skillState?.doom?.leases.some(entry=>entry.id==="A1OR"&&entry.target===target.id&&entry.armor&&entry.until>match.frame))return;
 const spell=match.data.abilities.A1OR;
 frost(match,hero,attacker,spell,spell.buffs[1],spell.frostMs);
}

function arcTick(match,hero,entry){
 if(match.frame<entry.next)return true;
 const spell=match.data.abilities.A1OQ,target=match.units.get(entry.target);
 if(!organic(match,hero,target))return false;
 lightning(match,hero,entry.slot,spell.lightning[entry.visited.length?1:0],entry,target);
 effect(match,hero,entry.slot,spell.targetArt,target);
 const amount=captureSpellBlock(match,hero,target,entry.slot)?0:match.damage(hero,target,entry.raw,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_LIGHTNING",attack:false,ranged:true});
 match.emit("doomArc",{source:hero.id,skill:entry.slot,target:target.id,amount,raw:entry.raw});
 entry.visited.push(target.id);
 if(entry.visited.length>=spell.hits)return false;
 const candidates=[...match.units.values()].filter(unit=>within(target,unit,spell.levels[0].aoe)&&!entry.visited.includes(unit.id)&&organic(match,hero,unit)&&match.visibleTo(hero.team,unit));
 candidates.sort((a,b)=>squared(a,target)-squared(b,target)||a.id-b.id);
 if(!candidates.length)return false;
 entry.x=target.x;entry.y=target.y;entry.target=candidates[0].id;
 entry.raw=Math.floor(entry.raw*(10000-spell.reductionBasisPoints)/10000);
 entry.next+=ticks(spell.jumpMs);
 return true;
}
function startWave(match,hero,slot,order,spell){
 const current=state(hero),angle=Math.atan2(order.y*fixed-hero.y,order.x*fixed-hero.x);
 current.waves.push({serial:++current.serial,slot,originX:hero.x,originY:hero.y,x:hero.x,y:hero.y,dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000),facing:Math.round(angle*1000),begin:match.frame,hit:[]});
}
function waveTick(match,hero,entry){
 const spell=match.data.abilities.A1OV;
 const total=spell.distance*fixed,travel=Math.min(total,Math.round(spell.projectile.speed*fixed*(match.frame-entry.begin)/20));
 entry.x=entry.originX+Math.round(travel*entry.dx/1000000);
 entry.y=entry.originY+Math.round(travel*entry.dy/1000000);
 const radius=Math.round(((total-travel)*spell.levels[0].aoe+travel*spell.finalRadius)/total);
 for(const unit of match.units.values()){
  if(!within(entry,unit,radius)||entry.hit.includes(unit.id)||!magicTarget(match,hero,unit)||match.blueprint(unit).movementType==="fly")continue;
  entry.hit.push(unit.id);
  const amount=match.damage(hero,unit,spell.damageHundredths,"magic");
  match.emit("doomShock",{source:hero.id,target:unit.id,skill:entry.slot,amount});
 }
 return travel<total;
}
function corpse(match,hero,rank){
 const possible=match.corpses.filter(value=>!value.hidden&&value.source>=1000&&value.phases?.some(phase=>phase.phase.startsWith("decay"))&&within(hero,value,rank.castRange));
 return possible.sort((a,b)=>squared(hero,a)-squared(hero,b)||a.source-b.source)[0];
}
function raise(match,hero,slot,spell,rank){
 const remains=corpse(match,hero,rank);
 if(!remains)return;
 match.corpses=match.corpses.filter(value=>value.deathId!==remains.deathId);
 effect(match,hero,slot,spell.effect,remains,true);
 const definition=match.data.summonedUnits[spell.summon];
 for(let i=0;i<spell.count;i++){
  const x=remains.x/fixed+(2*i-spell.count+1)*definition.collision;
  const unit=match.spawnSummoned(hero,definition,[x,remains.y/fixed],{ability:spell.id,durationMs:rank.durationMs,controllable:true});
  unit.order=null;
 }
 match.vision.update(match,true);
}
function startTornado(match,hero,slot,order,spell,rank){
 const current=state(hero),token="doom:tornado:"+hero.id+":"+(++current.serial);
 if(!match.beginChannel(hero,{token,ability:spell.id,slot,durationMs:rank.durationMs,target:0,animation:spell.animation}))return;
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[spell.summon],[order.x,order.y],{ability:spell.id,durationMs:rank.durationMs,controllable:true});
 unit.idleAggro=false;
 current.tornado={id:unit.id,token,begin:match.frame,targets:[],next:match.frame+ticks(1000),until:unit.expires};
 match.vision.update(match,true);
}
function updateTornado(match,hero,entry,forceEnd=false){
 const unit=match.units.get(entry.id),current=state(hero),spell=match.data.abilities.A1P4;
 const done=forceEnd||!unit||unit.hp<=0||hero.skillState.channel?.token!==entry.token||entry.until<=match.frame;
 const affected=[];
 if(!done){
  for(const target of match.units.values()){
   if(!within(unit,target,spell.radius)||!enemy(match,hero,target)||isMagicImmune(match,target))continue;
   affected.push(target.id);
   if(!entry.targets.includes(target.id)){
    addBuff(target,spell.slowBuff.id);
    target.skillState.slows??=[];
    target.skillState.slows.push({source:entry.id,ability:spell.id,buff:spell.slowBuff.id,until:entry.until,moveBasisPoints:spell.moveSlow,attackBasisPoints:spell.attackSlow});
   }
   if(entry.next<=match.frame&&isOrganicUnit(match,target)){
    const raw=within(unit,target,spell.innerRadius)?spell.innerDamageHundredths:spell.damageHundredths;
    match.damage(unit,target,raw,"magic",{creditHero:hero.id});
   }
  }
  if(entry.next<=match.frame)entry.next+=ticks(1000);
 }
 for(const id of entry.targets)if(!affected.includes(id)){
  const target=match.units.get(id);
  if(target?.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.source!==entry.id);
  clearBuff(target,spell.slowBuff.id);
 }
 entry.targets=affected;
 if(done){
  current.tornado=null;
  if(unit?.hp>0)match.killNoReward(hero,unit,"tornado-end");
  if(hero.skillState.channel?.token===entry.token)match.endChannel(hero,"completed");
 }
}
function castBorrowed(match,hero,order,rank){
 const slot=order.arg,spell=auxiliary(match,hero,slot),target=match.units.get(order.target),current=state(hero);
 if(spell.id==="A1OQ"){
  current.arcs.push({slot,target:target.id,x:hero.x,y:hero.y,next:match.frame+ticks(spell.jumpMs),visited:[],raw:spell.damageHundredths});
 }else if(spell.id==="A1OR"){
  lease(match,hero,target,spell,spell.buffs[0],rank.durationMs,{armor:spell.armorHundredths});
 }else if(spell.id==="A1OS"||spell.id==="A1P0"){
  effect(match,hero,slot,spell.casterArt,hero);
  for(const victim of match.units.values()){
   if(!within(hero,victim,rank.aoe)||!organic(match,hero,victim)||match.blueprint(victim).movementType==="fly")continue;
   match.damage(hero,victim,spell.damageHundredths,"magic");
   if(!alive(victim))continue;
   if(spell.id==="A1OS")lease(match,hero,victim,spell,spell.buffs[0],rank.durationMs,{moveSlow:spell.moveSlow,attackSlow:spell.attackSlow});
   else applyStun(match,victim,victim.kind==="hero"?rank.durationMs:spell.unitDurationMs,spell.buffs[0].id);
  }
 }else if(spell.id==="A1OT"){
  lightning(match,hero,slot,spell.lightning[0],hero,target);
  if(captureSpellBlock(match,hero,target,slot))return;
  const burned=Math.min(target.mana,spell.burnHundredths);
  target.mana-=burned;match.damage(hero,target,burned,"magic");
  effect(match,hero,slot,spell.targetArt,target);
 }else if(spell.id==="A1OU"){
  if(captureSpellBlock(match,hero,target,slot))return;
  purge(match,target,target.team!==hero.team);
  effect(match,hero,slot,spell.special,target);
  if(target.kind==="summoned")match.damage(hero,target,spell.summonDamageHundredths,"magic");
  if(target.team!==hero.team&&target.hp>0)lease(match,hero,target,spell,spell.buffs[0],rank.durationMs,{purge:true,moveSlow:10000-Math.round(10000/spell.slowDivisor)});
 }else if(spell.id==="A1OV")startWave(match,hero,slot,order,spell);
 else if(spell.id==="A1OZ"){
  target.hp=Math.min(target.maxHp,target.hp+spell.healHundredths);
  effect(match,hero,slot,spell.targetArt,target);
 }else if(spell.id==="A1P4")startTornado(match,hero,slot,order,spell,rank);
 else if(spell.id==="A1P5")raise(match,hero,slot,spell,rank);
 else if(spell.id==="A1P6")launchSpellProjectile(match,hero,order,{...rank,nativeRank:rank.rank},{blocked:captureSpellBlock(match,hero,target,slot),disjointable:true});
}

function impact(match,hero,target,hit,rank){
 if(hit.blocked||!magicTarget(match,hero,target))return;
 const spell=match.data.abilities[hit.ability];
 if(spell.id==="A094"){
  const amount=match.damage(hero,target,rank.damageHundredths,"magic");
  if(alive(target))applyStun(match,target,rank.durationMs);
  effect(match,hero,2,spell.effect,target);
  match.emit("doomLevelDeath",{source:hero.id,target:target.id,skill:2,amount});
 }
 if(spell.id==="A1P6"){
  const flying=match.blueprint(target).movementType==="fly";
  lease(match,hero,target,spell,spell.buffs[flying?0:1],rank.durationMs,{root:true,flying});
 }
}

function canEat(match,hero,target){
 if(!organic(match,hero,target)||target.kind==="hero"||target.kind==="roshan"||target.ancient)return false;
 const def=match.blueprint(target);
 return def.movementType!=="fly"&&!def.unitTypes?.some(name=>["ancient","hero"].includes(name));
}
function canCast(match,hero,slot,target){
 if(slot===1)return !target;
 if(slot===0)return Boolean(!hero.skillState?.doom?.digest&&canEat(match,hero,target)&&match.visibleTo(hero.team,target));
 if(slot===2)return Boolean(target?.kind==="hero"&&magicTarget(match,hero,target)&&match.visibleTo(hero.team,target));
 if(slot===3)return Boolean(enemy(match,hero,target)&&isOrganicUnit(match,target)&&match.visibleTo(hero.team,target));
 const spell=auxiliary(match,hero,slot);
 if(!spell||!active(hero,spell.id)||spell.kind==="passive")return false;
 if(spell.id==="A1P5")return Boolean(!target&&corpse(match,hero,spell.levels[0]));
 if(spell.target==="none"||spell.target==="point")return !target;
 if(!alive(target)||!match.visibleTo(hero.team,target)||isLocustUnit(match,target))return false;
 if(spell.id==="A1OR")return teamUnit(match,hero,target)&&!target.invulnerable;
 if(spell.id==="A1OZ")return teamUnit(match,hero,target)&&isOrganicUnit(match,target)&&target.hp<target.maxHp;
 if(spell.id==="A1OU")return !isMagicImmune(match,target)&&target.kind!=="structure";
 if(spell.id==="A1OQ")return organic(match,hero,target);
 return magicTarget(match,hero,target);
}

function autocastOrder(match,hero){
 for(const id of hero.skillState?.doom?.autocast??[]){
  const slot=ability(match,0).commandById[id];
  if(id==="A1P5"&&match.canCast(hero,slot))return {actor:hero.actor,type:"cast",arg:slot};
  if(id!=="A1OZ"&&id!=="A1OR")continue;
  const definition=match.data.abilities[id],range=definition.levels[0].castRange;
  const candidates=[...match.units.values()].filter(target=>within(hero,target,range)&&match.canCast(hero,slot,target)&&(id!=="A1OR"||!hasUnitAbility(match,target,definition.buffs[0].id)));
  candidates.sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id);
  if(candidates.length)return {actor:hero.actor,type:"cast",arg:slot,target:candidates[0].id};
 }
 return null;
}
function restoreScepter(match,hero){
 if(hero.key!==key)return;
 const definition=ability(match,3).scepter;
 let changed=false;
 for(const [index,entry]of hero.inventory.entries()){
  if(!entry||entry.id===definition.holderItem||!definition.itemIds.includes(entry.id))continue;
  hero.inventory[index]=null;
  hero.inventory[hero.inventory.indexOf(null)]=match.itemRules.newEntry(definition.holderItem,(match.frame-match.started)*50);
  changed=true;
 }
 if(changed)hero.bag=hero.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
}
function death(match,killer,victim){
 const hero=owner(match),current=hero?.skillState?.doom;
 if(!current)return;
 if(victim===hero){
  finishDigest(match,hero,false);
  if(current.earth)setEarth(match,hero);
  updateAuras(match,hero,current);
 }
 if(current.tornado?.id===victim.id)updateTornado(match,hero,current.tornado,true);
 for(const entry of current.curses)if(entry.target===victim.id)uncurse(match,hero,entry);
 current.curses=current.curses.filter(entry=>entry.target!==victim.id);
}
function tick(match,hero){
 const current=hero.skillState?.doom;
 if(!current)return;
 if(current.digest){
  if(current.digest.until<=match.frame)finishDigest(match,hero,true);
  else progress(match,hero,current.digest);
 }
 if(current.earth)scorch(match,hero,current.earth);
 if(current.earth||current.auras.length||current.granted.length)updateAuras(match,hero,current);
 if(current.tornado)updateTornado(match,hero,current.tornado);
 if(current.curses.length)current.curses=current.curses.filter(entry=>curseTick(match,hero,entry));
 if(current.leases.length)current.leases=current.leases.filter(entry=>leaseTick(match,hero,entry));
 if(current.arcs.length)current.arcs=current.arcs.filter(entry=>arcTick(match,hero,entry));
 if(current.waves.length)current.waves=current.waves.filter(entry=>waveTick(match,hero,entry));
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(current.lines.length)current.lines=current.lines.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.doom,rows=[];
 if(!current)return rows;
 const prefix="doom:"+hero.id+":";
 const attach=(slot,entry,art,target,label)=>{
  if(!art?.model)return;
  const standAt=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
  const stand=Boolean(art.nativeSequences.stand)&&match.frame>=standAt;
  const sequence=stand?"stand":art.sequence;
  rows.push({kind:"attachment",key:prefix+label+":"+target+":"+entry.begin+":"+sequence,source:hero.id,target,skill:slot,model:art.model,attachment:art.attachment,begin:stand?standAt:entry.begin,until:entry.until??null,sequence,loop:stand,deathOnRemove:stand&&Boolean(art.nativeSequences.death)});
 };
 const slotFor=id=>ability(match,0).commandById[id];
 for(const row of current.effects)rows.push({...row,key:prefix+"fx:"+row.serial,kind:row.target?"attachment":"ground",source:hero.id,skill:row.slot,loop:false});
 for(const line of current.lines)rows.push({...line,key:prefix+"lightning:"+line.serial,kind:"lightning",skill:line.slot,type:line.settings.type,texture:line.settings.texture,source:hero.id,sourceHeight:60,targetHeight:60});
 for(const row of current.auras){
  const def=match.data.abilities[row.id],earth=row.id===ability(match,1).id;
  attach(earth?1:slotFor(row.id),row,earth?def.aura:def.buffs[0],row.target,"aura:"+row.id);
 }
 for(const id of current.granted){
  const spell=match.data.abilities[id];
  if((spell.aura||id==="A1P7")&&alive(hero))attach(slotFor(id),{begin:current.grantedAt},spell.targetArt,hero.id,"owner:"+id);
 }
 for(const entry of current.leases){
  const spell=match.data.abilities[entry.id];
  attach(slotFor(entry.id),entry,spell.buffs?.find(value=>value.id===entry.buff),entry.target,"effect:"+entry.serial);
 }
 for(const curse of current.curses)attach(3,curse,match.data.abilities[curse.ability].buff,curse.target,"curse");
 for(const entry of current.waves){
  const art=match.data.abilities.A1OV.projectile,standAt=entry.begin+ticks(art.nativeSequences.birth.durationMs),stand=match.frame>=standAt,sequence=stand?"stand":"birth";
  rows.push({kind:"projectile",key:prefix+"wave:"+entry.serial+":"+sequence,source:hero.id,target:0,skill:entry.slot,model:art.model,x:entry.x,y:entry.y,height:0,facingMilliRadians:entry.facing,begin:stand?standAt:entry.begin,loop:stand,sequence,deathOnRemove:stand});
 }
 if(current.tornado)for(const id of current.tornado.targets)attach(slotFor("A1P4"),current.tornado,match.data.abilities.A1P4.slowBuff,id,"tornado");
 return rows;
}
export const doomKit={
 target(slot){return slot===1?"none":slot<4?"unit":null;},
 canCast,
 auxiliaryCommands(match,hero,declared){
  if(hero.id===undefined)return declared;
  const current=hero.skillState?.doom;
  if(!current)return [];
  const progress=ability(match,0).progressAbility;
  return declared.filter(row=>row.abilityId===progress?Boolean(current.digest):row.abilityId!=="A1P7"&&current.granted.includes(row.abilityId));
 },
 abilityAvailable(match,hero,slot){
  const current=hero.skillState?.doom;
  if(slot===0)return !current?.digest;
  if(slot<4)return true;
  const id=auxiliary(match,hero,slot)?.id;
  if(id===ability(match,0).progressAbility)return Boolean(current?.digest);
  return id!=="A1P7"&&active(hero,id);
 },
 abilityPresentation(match,hero,slot){
  if(slot===3&&upgraded(match,hero)){
   const def=match.data.abilities[ability(match,3).scepter.ability];
   return {description:def.description,icon:def.icon,name:def.name};
  }
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const nativeAbility=ability(match,3).scepter.ability;
  return {...match.data.abilities[nativeAbility].levels[rank.rank-1],nativeAbility,nativeRank:rank.rank};
 },
 modifyUnitStats(match,hero,unit,stats){
  for(const entry of hero.skillState?.doom?.auras??[]){
   if(entry.target!==unit.id)continue;
   stats.hpRegen+=entry.hpRegen??0;
   stats.manaRegen+=entry.manaRegen??0;
  }
  return stats;
 },
 onInventorySync:restoreScepter,
 autocastState(match,hero,slot){
  if(slot<5)return null;
  const spell=auxiliary(match,hero,slot);
  return spell?.orderOn&&active(hero,spell.id)?{enabled:hero.skillState.doom.autocast.includes(spell.id)}:null;
 },
 onAutocastOrder(match,hero,slot,enabled){
  const spell=auxiliary(match,hero,slot);
  if(!spell?.orderOn||!active(hero,spell.id))return false;
  const current=state(hero);
  current.autocast=current.autocast.filter(id=>id!==spell.id);
  if(enabled)current.autocast.push(spell.id);
  return true;
 },
 autocastOrder,
 onAttackRoll(match,hero,target,hit){
  if(hit.secondary||!active(hero,"A1OY")||target.team===hero.team||target.kind==="structure")return;
  const spell=match.data.abilities.A1OY;
  if(match.random(1,10000)>spell.chanceBasisPoints)return;
  hit.critical=spell.multiplierBasisPoints;
  hit.amount=Math.floor(hit.amount*spell.multiplierBasisPoints/10000);
  match.emit("critical",{source:hero.id,target:target.id,skill:ability(match,0).commandById.A1OY,amount:hit.amount,multiplierBasisPoints:spell.multiplierBasisPoints});
 },
 onAttackHit:attackHit,
 onAllyAttackHit:reflectFrost,
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target);
  if(order.arg===0)devour(match,hero,target,rank);
  else if(order.arg===1)setEarth(match,hero,rank);
  else if(order.arg===2)levelDeath(match,hero,order,target,rank);
  else if(order.arg===3)doom(match,hero,target,rank);
  else castBorrowed(match,hero,order,rank);
 },
 onSpellEndCast(match,caster,event){
  const entry=caster.skillState?.doom?.tornado;
  if(caster.key===key&&entry?.token&&event.token===entry.token)updateTornado(match,caster,entry,true);
 },
 onImpact:impact,
 onUnitDeath:death,
 onTick:tick,
 visuals,
 audioLoops(match,hero){
  const current=hero.skillState?.doom?.tornado,unit=match.units.get(current?.id);
  if(!unit||unit.hp<=0)return [];
  return [{source:unit.id,key:match.data.abilities.A1P4.soundKey,token:current.token,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed),global:false}];
 },
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isPaused(match,hero)||isHexed(match,hero)||isSilenced(match,hero)||hero.skillState?.channel||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor;
  if(target.kind==="hero"&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor,type:"cast",arg:3,target:target.id};
  if(match.canCast(hero,2,target)&&within(hero,target,match.rank(hero,2).castRange))return {actor,type:"cast",arg:2,target:target.id};
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor,type:"cast",arg:0,target:target.id};
  if(match.canCast(hero,1)&&within(hero,target,match.rank(hero,1).radius))return {actor,type:"cast",arg:1};
  for(const id of hero.skillState?.doom?.granted??[]){
   const slot=ability(match,0).commandById[id],spell=match.data.abilities[id];
   if(spell.target==="unit"&&match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor,type:"cast",arg:slot,target:target.id};
   if(spell.target==="point"&&match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return {actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   if(spell.target==="none"&&match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).aoe))return {actor,type:"cast",arg:slot};
  }
  return null;
 },
};
