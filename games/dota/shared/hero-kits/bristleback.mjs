import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";

const word=new DataView(new ArrayBuffer(4));
const real=Math.fround;

function bits(value){word.setFloat32(0,value);return word.getUint32(0);}
function valueOfBits(value){word.setUint32(0,value);return word.getFloat32(0);}
function ability(match,slot){return match.data.abilities[match.data.heroes.bristleback.abilities[slot]];}
function state(hero){
 hero.skillState??={};
 return hero.skillState.bristleback??={backLearned:false,rearAccumulationBits:0,warProxy:0,warCount:0,warTimers:[],quills:[],quillShots:[],gooShots:[],gooTargets:[],effects:[],serial:0};
}

function within(a,b,radius){
 const dx=b.x-a.x,dy=b.y-a.y,limit=radius*fixed;
 return dx*dx+dy*dy<=limit*limit;
}

export function bristlebackSector(facing,sourceBearing,angles){
 const full=360000000,delta=((facing-sourceBearing)%full+full)%full;
 const difference=Math.min(delta,full-delta);
 if(difference<=angles[0]*1000000)return "rear";
 if(difference<=angles[1]*1000000)return "side";
 return "front";
}

function structure(match,unit){
 if(unit.kind==="structure")return true;
 const def=match.blueprint(unit);
 return Boolean(def?.unitTypes?.includes("structure")||def?.targetTypes?.includes("structure"));
}

function nativeLevel(match,unit,id){
 const override=unit.skillState?.nativeAbilityLevels?.[id]??unit.nativeAbilityLevels?.[id];
 if(Number.isSafeInteger(override))return override;
 return hasUnitAbility(match,unit,id)?1:0;
}

function mark(unit,id,present){
 unit.skillState??={};
 const buffs=unit.skillState.buffs??=[];
 if(present){if(!buffs.includes(id))buffs.push(id);}
 else unit.skillState.buffs=buffs.filter(value=>value!==id);
}

function modifier(unit,collection,buff,entry){
 unit.skillState??={};
 const entries=(unit.skillState[collection]??[]).filter(value=>value.stackGroup!==buff);
 if(entry)entries.push({...entry,stackGroup:buff});
 unit.skillState[collection]=entries;
}

function proxy(match,owner,definition,position){
 const unit=match.spawnSummoned(owner,definition,[position.x/fixed,position.y/fixed],{controllable:false});
 unit.idleAggro=false;unit.skillState??={};unit.skillState.nativeAbilityLevels??={};
 return unit;
}

function nativePlayer(unit){
 if(Number.isSafeInteger(unit.skillState?.bristlebackPlayer))return unit.skillState.bristlebackPlayer;
 if(Number.isSafeInteger(unit.ownerActor)&&unit.ownerActor>=0)return unit.ownerActor;
 if(Number.isSafeInteger(unit.actor))return unit.actor;
 return unit.team<0?-3:-1-unit.team;
}

function addArt(match,hero,slot,target,art){
 const current=state(hero);
 current.effects.push({serial:++current.serial,slot,target:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+Math.max(1,ticks(art.modelDurationMs))});
}

function fanMissiles(match,hero,caster,definition,current){
 const level=definition.levels[Math.max(0,hero.skills[1]-1)],geometry=match.blueprint(caster).weaponVisual;
 for(const target of match.units.values()){
  if(target.team===hero.team||structure(match,target)||target.hp<=0||target.invulnerable||isLocustUnit(match,target)||isMagicImmune(match,target)||!isOrganicUnit(match,target)||!within(caster,target,level.aoe))continue;
  const dx=target.x-caster.x,dy=target.y-caster.y;
  const distanceFixed=Math.round(Math.hypot(dx,dy));
  const duration=Math.max(1,Math.ceil(distanceFixed*20/(definition.missile.speed*fixed)));
  current.quillShots.push({serial:++current.serial,source:caster.id,target:target.id,begin:match.frame,until:match.frame+duration,x:caster.x,y:caster.y,endX:target.x,endY:target.y,launchZ:geometry.launchZ,impactZ:match.blueprint(target).weaponVisual?.impactZ??0,distanceFixed,facing:Math.round(Math.atan2(dy,dx)*1000)});
 }
}

function spray(match,hero,caster){
 const definition=ability(match,1),current=state(hero);
 const victims=[...match.units.values()].filter(unit=>unit.team!==hero.team&&!structure(match,unit)&&!isLocustUnit(match,unit)&&nativeLevel(match,unit,definition.excludedMarker)!==1&&within(hero,unit,definition.radius));
 fanMissiles(match,hero,caster,definition,current);
 const source=proxy(match,hero,definition.proxy,hero);
 const proxyRank=nativeLevel(match,source,definition.id);
 const base=hero.skills[1]?definition.levels[hero.skills[1]-1].baseDamage:0;
 const until=match.frame+ticks(definition.durationMs);
 addArt(match,hero,1,hero,definition.effect);
 for(const target of victims){
  const count=current.quills.reduce((sum,group)=>sum+Number(group.targets.includes(target.id)),0);
  const rawHundredths=Math.min(definition.cap,base+count*(definition.stackBase+definition.stackPerProxyRank*proxyRank))*100;
  const actual=match.damage(source,target,rawHundredths,"physical",{origin:"script",attackType:"ATTACK_TYPE_HERO",damageType:"DAMAGE_TYPE_NORMAL",attack:false,ranged:true});
  match.emit("bristlebackQuill",{source:source.id,owner:hero.id,target:target.id,skill:1,automatic:caster.id!==hero.id,previousStacks:count,rawHundredths,actual});
 }
 current.quills.push({targets:victims.map(unit=>unit.id),until});
}

function autoSpray(match,hero){
 const definition=ability(match,1),source=proxy(match,hero,definition.proxy,hero);
 const rank=hero.skills[1];
 const nativeRank=Math.max(ability(match,2).automaticMinimumRank,rank);
 source.skillState.nativeAbilityLevels[definition.id]=nativeRank;
 source.mana-=definition.levels[nativeRank-1].mana*100;
 match.emit("bristlebackAutoQuill",{source:source.id,owner:hero.id,requestedRank:rank,nativeRank});
 match.notifySpellEffect(source,{ability:definition.id,slot:1,target:0,kind:"summoned",nativeRank});
 spray(match,hero,source);
}

function reduceDamage(match,source,hero,amount,context){
 if(hero.key!=="bristleback"||!hero.skillState?.bristleback?.backLearned||!source||structure(match,source))return;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 if(!rank||hero.hp<=definition.minimumLife*100||hasUnitAbility(match,hero,definition.doom))return;
 const nativeDamageBits=context?.nativeEventDamageBits??bits(amount/100);
 if(nativeDamageBits<=bits(definition.minimumDamage)||nativeDamageBits>=0x7f800000)return;
 const bearing=Math.round(Math.atan2(hero.y-source.y,hero.x-source.x)*180000000/Math.PI);
 const facing=Math.round(hero.facing*180000/Math.PI);
 const side=bristlebackSector(facing,bearing,definition.angles);
 if(side==="front")return;
 const eventDamage=valueOfBits(nativeDamageBits);
 const factor=real(real(hero.skills[2]*real(rank[side+"PerRankBasisPoints"]/10000))+real(rank[side+"BaseBasisPoints"]/10000));
 const saved=real(factor*eventDamage);
 if(side==="rear"){
  const current=state(hero),total=real(valueOfBits(current.rearAccumulationBits)+real(eventDamage-saved));
  current.rearAccumulationBits=bits(total);
  if(current.rearAccumulationBits>bits(definition.triggerDamage)){
   current.rearAccumulationBits=0;autoSpray(match,hero);
  }
 }
 hero.hp=Math.min(hero.maxHp,Math.round(real(real(hero.hp/100)+saved)*100));
}

function warpath(match,hero,rawCount){
 const current=state(hero),definition=ability(match,3),rank=definition.levels[hero.skills[3]-1];
 if(!rank)return;
 const count=Math.max(0,Math.min(rank.cap,rawCount??current.warCount));
 const rawDamage=count*rank.damagePerStack;
 const group=definition.damageGroup;
 for(const bit of group.bits)mark(hero,bit.id,Boolean(rawDamage&bit.damage));
 modifier(hero,"attackBonuses",group.helper,rawDamage?{source:hero.id,ability:group.helper,damageHundredths:(rawDamage&group.mask)*100,until:Number.MAX_SAFE_INTEGER}:null);
 const carrier=match.units.get(current.warProxy);
 if(carrier?.key!==definition.proxyId)return;
 const aura=definition.aura,auraRank=count?rank.auraOffset+count:1;
 carrier.skillState.nativeAbilityLevels[aura.id]=auraRank;
 const move=aura.levels[auraRank-1].moveBasisPoints;
 for(const target of match.players){
  if(!target||nativePlayer(target)!==nativePlayer(hero))continue;
  mark(target,aura.buff.id,count>0&&target.hp>0);
  modifier(target,"speedBonuses",aura.buff.id,count&&target.hp>0?{source:carrier.id,ability:aura.id,buff:aura.buff.id,moveBasisPoints:move,until:Number.MAX_SAFE_INTEGER}:null);
 }
 if(count&&!current.auraBegin)current.auraBegin=match.frame;
 if(!count)delete current.auraBegin;
}

function castGoo(match,hero,target,rank){
 const definition=ability(match,0);
 if(!target||captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),player=nativePlayer(target);
 const existing=[...match.units.values()].filter(unit=>unit.key===definition.proxyId&&unit.hp>0&&nativePlayer(unit)===player);
 let carriers=existing;
 if(!hasUnitAbility(match,target,definition.acid.buff.id)){
  for(const other of existing)match.killNoReward(null,other,"bristleback-replace-goo-proxy");
  const carrier=proxy(match,target,definition.proxy,hero);
  carrier.skillState.bristlebackPlayer=player;
  carrier.skillState.gooCount=1;carrier.skillState.nativeAbilityLevels[definition.acid.id]=(rank.rank-1)*definition.stackCap+1;
  carriers=[carrier];
 }else{
  for(const carrier of carriers){
   match.transport(carrier,hero.x,hero.y,{pathing:true});
   if(carrier.skillState.gooCount===definition.stackCap)continue;
   carrier.skillState.gooCount++;
   carrier.skillState.nativeAbilityLevels[definition.acid.id]++;
  }
 }
 for(const carrier of carriers){
  match.notifySpellEffect(carrier,{ability:definition.acid.id,slot:0,target:target.id,kind:"summoned",nativeRank:carrier.skillState.nativeAbilityLevels[definition.acid.id]});
  current.gooShots.push({serial:++current.serial,source:carrier.id,target:target.id,sourcePlayer:player,rank:carrier.skillState.nativeAbilityLevels[definition.acid.id],x:carrier.x,y:carrier.y,begin:match.frame,facing:0});
 }
}

function clearGoo(match,target){
 const entry=target.skillState?.bristlebackGoo;
 if(!entry)return;
 const buff=ability(match,0).acid.buff.id;
 for(const collection of ["slows","armorBonuses"])modifier(target,collection,buff,null);
 mark(target,buff,false);delete target.skillState.bristlebackGoo;
}

function impactGoo(match,hero,target,shot){
 const acid=ability(match,0).acid,rank=acid.levels[shot.rank-1];
 const until=match.frame+ticks(target.kind==="hero"?rank.durationMs:rank.unitDurationMs);
 clearGoo(match,target);mark(target,acid.buff.id,true);
 const common={source:shot.source,ability:acid.id,buff:acid.buff.id,until};
 modifier(target,"slows",acid.buff.id,{...common,moveBasisPoints:rank.moveSlowBasisPoints});
 modifier(target,"armorBonuses",acid.buff.id,{...common,armorHundredths:rank.armorHundredths});
 target.skillState.bristlebackGoo={sourcePlayer:shot.sourcePlayer,owner:hero.id,rank:shot.rank,serial:shot.serial,begin:match.frame,until};
 if(!state(hero).gooTargets.includes(target.id))state(hero).gooTargets.push(target.id);
}

function updateGoo(match,hero){
 const current=state(hero),acid=ability(match,0).acid,step=Math.round(acid.projectile.speed*fixed/20);
 current.gooShots=current.gooShots.filter(shot=>{
  if(match.frame<=shot.begin)return true;
  const target=match.units.get(shot.target);
  if(!target||target.hp<=0||target.invulnerable||isMagicImmune(match,target))return false;
  const dx=target.x-shot.x,dy=target.y-shot.y,gap=Math.round(Math.hypot(dx,dy));
  shot.facing=Math.round(Math.atan2(dy,dx)*1000);
  if(gap<=step){impactGoo(match,hero,target,shot);return false;}
  shot.x+=Math.round(dx*step/gap);shot.y+=Math.round(dy*step/gap);return true;
 });
 current.gooTargets=current.gooTargets.filter(id=>{
  const target=match.units.get(id),entry=target?.skillState?.bristlebackGoo;
  if(!entry||entry.owner!==hero.id)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,acid.buff.id))return true;
  clearGoo(match,target);return false;
 });
}

export const bristlebackKit={
 target(slot){return ["unit","none","passive","passive"][slot];},
 canCast(match,hero,slot,target){return slot===1||slot===0&&match.spellTarget(hero,target)&&isOrganicUnit(match,target);},
 onLearn(match,hero,slot){
  if(hero.illusion||hero.isIllusion||hero.skills[slot]!==1)return;
  const current=state(hero);
  if(slot===2)current.backLearned=true;
  if(slot===3&&!current.warProxy){
   const definition=ability(match,3),unit=proxy(match,hero,definition.proxy,{x:0,y:0});
   unit.invulnerable=true;mark(unit,"Aloc",true);unit.skillState.nativeAbilityLevels[definition.aura.id]=1;
   current.warProxy=unit.id;
  }
 },
 onBeforeLifeDamage(match,source,target,amount,type,context){reduceDamage(match,source,target,amount,context);},
 onSpellEffect(match,caster,event){
  if(caster.key!=="bristleback"||!caster.skillState?.bristleback?.warProxy||![ability(match,0).id,ability(match,1).id].includes(event.ability))return;
  const current=state(caster);current.warCount++;current.warTimers.push(match.frame+ticks(ability(match,3).durationMs));warpath(match,caster);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)castGoo(match,hero,match.units.get(order.target),rank);
  if(order.arg===1)spray(match,hero,hero);
 },
 onTick(match,hero){
  const current=state(hero);updateGoo(match,hero);
  current.quillShots=current.quillShots.filter(entry=>entry.until>match.frame);
  current.quills=current.quills.filter(entry=>entry.until>match.frame);
  while(current.warTimers.length&&current.warTimers[0]<=match.frame){
   current.warTimers.shift();
   const count=current.warCount-1,definition=ability(match,3);
   warpath(match,hero,count);
   if(match.units.get(current.warProxy)?.key===definition.proxyId)current.warCount=count;
   else{
    for(const unit of match.units.values())if(unit.key===definition.proxyId&&nativePlayer(unit)===nativePlayer(hero)){
     match.clearOrder(unit,"removed");match.units.delete(unit.id);
    }
    match.unitBodies?.invalidate();match.vision.updated=-1;match.vision.update(match,true);
    mark(hero,definition.aura.buff.id,false);modifier(hero,"speedBonuses",definition.aura.buff.id,null);delete current.auraBegin;
   }
  }
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 onUnitDeath(match,killer,target){if(target.skillState?.bristlebackGoo)clearGoo(match,target);},
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(match.canCast(hero,1)&&within(hero,target,ability(match,1).radius))return {actor:hero.actor,type:"cast",arg:1,target:0};
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.bristleback;
  if(!current)return [];
  const result=[],acid=ability(match,0).acid,sprayArt=ability(match,1).effect;
  for(const shot of current.quillShots){
   const art=ability(match,1).missile,length=shot.until-shot.begin,age=match.frame-shot.begin,remaining=length-age;
   const x=shot.x+Math.round((shot.endX-shot.x)*age/length),y=shot.y+Math.round((shot.endY-shot.y)*age/length);
   const height=(shot.launchZ*remaining+shot.impactZ*age)/length+4*art.arcBasisPoints*shot.distanceFixed/fixed*age*remaining/(10000*length*length);
   result.push({kind:"projectile",key:`bristleback:${hero.id}:fan:${shot.serial}`,source:shot.source,ownerHeroId:hero.id,skill:1,model:art.model,sequence:art.sequence,loop:false,x,y,height,begin:shot.begin,until:shot.until,facingMilliRadians:shot.facing});
  }
  for(const shot of current.gooShots){
   const art=acid.projectile.visual;
   result.push({kind:"projectile",key:`bristleback:${hero.id}:goo:${shot.serial}`,source:shot.source,ownerHeroId:hero.id,skill:0,model:art.model,sequence:"stand",loop:true,x:shot.x,y:shot.y,height:60,begin:shot.begin,facingMilliRadians:shot.facing});
  }
  for(const id of current.gooTargets){
   const entry=match.units.get(id)?.skillState?.bristlebackGoo;
   if(entry?.owner===hero.id)result.push({kind:"attachment",key:`bristleback:${hero.id}:acid:${entry.serial}`,source:hero.id,target:id,skill:0,model:acid.buff.model,attachment:acid.buff.attachment,sequence:"stand",loop:true,begin:entry.begin,until:entry.until});
  }
  if(current.auraBegin&&hero.hp>0){
   const art=ability(match,3).aura.buff;
   result.push({kind:"attachment",key:`bristleback:${hero.id}:warpath`,source:hero.id,target:hero.id,skill:3,model:art.model,attachment:art.attachment,sequence:"stand",loop:true,begin:current.auraBegin});
  }
  for(const entry of current.effects)result.push({kind:"ground",key:`bristleback:${hero.id}:spray:${entry.serial}`,source:hero.id,skill:1,x:entry.x,y:entry.y,height:0,model:sprayArt.model,sequence:sprayArt.sequence,begin:entry.begin,until:entry.until});
  return result;
 },
};
