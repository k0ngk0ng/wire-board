import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {changeNativeAttributes,changeNativeIntelligence,nativeAttributeAdjustments} from "../native-attributes.mjs";
import {isMagicImmune,isLocustUnit,isWardUnit,hasUnitAbility} from "../spell-protection.mjs";
import {applyDisarm} from "../disarm.mjs";
import {canIssueAbilityOrder} from "../ability-orders.mjs";

const now=match=>match.frame*50000;
const spell=(match,slot)=>match.data.abilities[match.data.heroes.timbersaw.abilities[slot]];
const blade=(match,slot)=>slot===3?spell(match,3):match.data.abilities[spell(match,3).scepter.ability];
const equipped=(match,hero)=>hero.inventory.some(item=>item&&spell(match,3).scepter.itemIds.includes(item.id));
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const distanceSquared=(first,second)=>(first.x-second.x)**2+(first.y-second.y)**2;
const within=(first,second,radius)=>distanceSquared(first,second)<=(radius*fixed)**2;
const readInt=(unit,key)=>unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key]??0;
const forests=new WeakMap();
const tile=256*fixed;

function state(hero){
 hero.skillState??={};
 return hero.skillState.timbersaw??={serial:0,losses:[],chains:[],armor:null,blades:[],slows:[],marks:[],effects:[]};
}

function integer(unit,key,value){
 unit.skillState??={};
 unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function ability(unit,id,rank){
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.nativeAbilities??=[];
 if(rank>0){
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
 }else unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function eligible(match,hero,target,definition){
 if(!alive(target)||target.team===hero.team||target.kind==="structure"||isLocustUnit(match,target)||hasUnitAbility(match,target,definition.excludedMarker))return false;
 const model=match.blueprint(target);
 return !model.unitTypes?.includes("structure")&&!model.targetTypes?.includes("structure")&&
  (!(target.ancient||model.unitTypes?.includes("ancient"))||definition.allowedAncientTypes.includes(model.type??model.id));
}

function treeIndex(data){
 if(forests.has(data))return forests.get(data);
 const index=new Map();
 for(const entry of data.entries)if(data.killTreeTypes.includes(entry.type)){
  const key=Math.floor(entry.x/tile)*128+Math.floor(entry.y/tile);
  if(!index.has(key))index.set(key,[]);
  index.get(key).push(entry);
 }
 forests.set(data,index);
 return index;
}

function squareTrees(match,point,radius){
 const world=match.destructibles;
 if(!world?.data)return [];
 const index=treeIndex(world.data),limit=radius*fixed,result=[];
 const add=tree=>{
  if(Math.abs(tree.x-point.x)<=limit&&Math.abs(tree.y-point.y)<=limit&&world.alive(tree.id))result.push(tree);
 };
 for(let x=Math.floor((point.x-limit)/tile);x<=Math.floor((point.x+limit)/tile);x++){
  for(let y=Math.floor((point.y-limit)/tile);y<=Math.floor((point.y+limit)/tile);y++){
   for(const tree of index.get(x*128+y)??[])add(tree);
  }
 }
 for(const tree of world.temporary.values())if(tree.tree&&world.data.killTreeTypes.includes(tree.type))add(tree);
 return result.sort((a,b)=>a.id-b.id);
}

function cut(match,hero,point,radius){
 const trees=squareTrees(match,point,radius);
 for(const tree of trees)match.destructibles.killTree(tree.id,{source:hero.id});
 return trees.length;
}

function effect(match,hero,target,slot,art,persistent=false){
 const current=state(hero),id=++current.serial;
 const stand=Object.keys(art.nativeSequences).find(key=>key.startsWith("stand"));
 const until=persistent?null:match.frame+ticks(art.modelDurationMs);
 current.effects.push({id,target:target.id,slot,begin:match.frame,until,model:art.model,attachment:art.attachment,sequence:art.sequence,
  stand:persistent?stand??"":"",standAt:match.frame+ticks(art.nativeSequences.birth?.durationMs??0),deathFrames:ticks(art.nativeSequences.death?.durationMs??0),
  x:target.x,y:target.y});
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
 const target=match.units.get(entry.target),hold=entry.stand&&match.frame>=entry.standAt;
 const sequence=hold?entry.stand:entry.sequence;
 return {kind:target?"attachment":"ground",key:"timbersaw:"+hero.id+":"+entry.id+":"+sequence,source:hero.id,target:target?.id??0,
  x:entry.x,y:entry.y,skill:entry.slot,model:entry.model,attachment:entry.attachment,sequence,loop:Boolean(hold),begin:hold?entry.standAt:entry.begin,
  until:entry.until,allowDead:true};
}

function spawn(match,owner,key,position,id){
 const definition=match.data.summonedUnits[key];
 const unit=match.spawnSummoned(owner,definition,[position.x/fixed,position.y/fixed],{ability:id,controllable:false});
 delete unit.definition;
 unit.idleAggro=false;
 unit.pathingDisabled=true;
 unit.skillState??={};
 return unit;
}

function adjust(match,unit,attribute,delta){
 if(attribute==="INT")return changeNativeIntelligence(match,unit,delta);
 if(!changeNativeAttributes(unit,{[attribute]:delta}))return false;
 if(attribute==="STR"){
  const life=delta*match.blueprint(unit).hpPerStrength*100;
  unit.maxHp=Math.max(100,unit.maxHp+life);
  if(unit.hp>0)unit.hp=Math.min(unit.maxHp,Math.max(Math.min(unit.hp,100),unit.hp+life));
 }
 return true;
}

function takeAttribute(match,hero,target){
 const definition=spell(match,0),base=match.blueprint(target),attribute=definition.primary[base.id];
 if(!attribute)return;
 const value=base.attributesLevel1[attribute]+Math.floor((target.level-1)*base.attributeGainHundredths[attribute]/100)+nativeAttributeAdjustments(target)[attribute];
 const amount=Math.trunc(definition.reductionBasisPoints*value/10000)-definition.subtract;
 if(adjust(match,target,attribute,-amount))state(hero).losses.push({target:target.id,attribute,amount,untilUs:now(match)+definition.attributeUs,done:false});
}

function restoreAttribute(match,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target);
 if(target)adjust(match,target,entry.attribute,entry.amount);
}

function whirlingDeath(match,hero,rank){
 const definition=spell(match,0),felled=cut(match,hero,hero,definition.treeHalfWidth);
 const profile=felled?definition.treeProfile:definition.normalProfile;
 for(const target of match.units.values()){
  if(!within(hero,target,definition.radius)||!eligible(match,hero,target,definition))continue;
  if(target.kind==="hero")takeAttribute(match,hero,target);
  effect(match,hero,target,0,definition.impact);
  const amount=match.damage(hero,target,rank.damageHundredths,felled?"pure":"magic",profile);
  match.emit("timberSpin",{source:hero.id,target:target.id,skill:0,felled,amount,rank:rank.rank});
 }
 effect(match,hero,hero,0,definition.effect);
}

function startChain(match,hero,order,rank){
 const point=worldPoint(order.x,order.y),angle=Math.atan2(point.y-hero.y,point.x-hero.x);
 state(hero).chains.push({x:hero.x,y:hero.y,cos:Math.round(Math.cos(angle)*1000000),sin:Math.round(Math.sin(angle)*1000000),facing:Math.round(angle*1000),
  beginUs:now(match),step:0,maximum:rank.maximum,returning:false,attached:false,interrupted:false,segments:[],targets:[]});
}

function interrupted(match,hero,definition){
 return definition.interruptBuffs.some(id=>hasUnitAbility(match,hero,id)||hero.stunBuff===id&&hero.stunUntil>match.frame)||
  definition.interruptIntegers.some(key=>readInt(hero,key)===1);
}

function extendChain(match,hero,entry,definition,due){
 const distance=entry.step*definition.step*fixed;
 const point={x:entry.x+Math.round(distance*entry.cos/1000000),y:entry.y+Math.round(distance*entry.sin/1000000)};
 const tree=squareTrees(match,point,definition.treeHalfWidth)[0];
 const head=tree||entry.step<=entry.maximum&&entry.step>=entry.maximum-2;
 const unit=spawn(match,hero,head?definition.head:definition.link,point,definition.id);
 unit.facing=entry.facing;
 entry.segments.push({...point,id:unit.id});
 if(!tree&&entry.step<=entry.maximum)return;
 entry.returning=true;
 entry.attached=Boolean(tree);
 match.emit("timberLatch",{source:hero.id,skill:1,step:entry.step,attached:entry.attached,tree:tree?.id??0,sourceAtUs:due});
}

function retrieveChain(match,hero,entry,definition,due){
 if(interrupted(match,hero,definition))entry.interrupted=true;
 const point=entry.attached?entry.segments.shift():entry.segments.pop();
 match.units.delete(point.id);
 if(entry.attached){
  if(!entry.interrupted){hero.x=point.x;hero.y=point.y;}
  for(const target of match.units.values()){
   if(!within(hero,target,definition.radius)||entry.targets.includes(target.id)||!eligible(match,hero,target,definition)||
    hasUnitAbility(match,target,definition.excludedHook))continue;
   entry.targets.push(target.id);
   const rank=definition.levels[hero.skills[1]-1];
   const amount=match.damage(hero,target,rank.damageHundredths,"pure",definition.damageProfile);
   effect(match,hero,target,1,definition.impact);
   match.emit("timberChainHit",{source:hero.id,target:target.id,skill:1,raw:rank.damageHundredths,amount,rank:rank.rank,sourceAtUs:due});
  }
 }
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 if(entry.segments.length)return true;
 cut(match,hero,hero,definition.cutHalfWidth);
 return false;
}

function updateChain(match,hero,entry){
 const definition=spell(match,1);
 while((entry.step+1)*definition.strokeUs<=(now(match)-entry.beginUs)*entry.maximum){
  const due=entry.beginUs+Math.ceil(++entry.step*definition.strokeUs/entry.maximum);
  if(!entry.returning)extendChain(match,hero,entry,definition,due);
  else if(!retrieveChain(match,hero,entry,definition,due))return false;
 }
 return true;
}

function syncArmor(match,hero,entry){
 const definition=spell(match,2),next=Math.min(entry.expiries.length,definition.levels[hero.skills[2]-1].cap);
 integer(hero,definition.counterKey,entry.expiries.length);
 if(next===entry.stacks)return;
 const previous=definition.books[entry.stacks-1],current=definition.books[next-1];
 if(previous)for(const id of [previous.book,previous.armor,previous.regen])ability(hero,id,0);
 if(current)for(const id of [current.book,current.armor,current.regen])ability(hero,id,1);
 ability(hero,definition.art,current?1:0);
 const count=current?.effectCount??0;
 while(entry.effects.length>count)release(match,hero,entry.effects.pop());
 while(entry.effects.length<count)entry.effects.push(effect(match,hero,hero,2,definition.effect,true));
 entry.stacks=next;
}

function attacked(match,source,target){
 const entry=target.skillState?.timbersaw?.armor;
 if(!entry||source.team===target.team)return;
 entry.expiries.push(now(match)+spell(match,2).durationUs);
 syncArmor(match,target,entry);
}

function updateArmor(match,hero,entry){
 if(!entry?.expiries.length||entry.expiries[0]>now(match))return;
 while(entry.expiries.length&&entry.expiries[0]<=now(match))entry.expiries.shift();
 syncArmor(match,hero,entry);
}

function syncExtra(match,hero){
 const profile=spell(match,3).scepter;
 const rank=equipped(match,hero)?hero.skills[3]:0;
 ability(hero,profile.ability,rank);
 ability(hero,profile.book,rank?1:0);
}

function disarm(match,hero,change){
 const definition=spell(match,3),id=definition.disarm;
 const count=Math.max(0,readInt(hero,definition.disarmKey)+change);
 integer(hero,definition.disarmKey,count);
 if(change>0&&count===1){
  ability(hero,id,1);
  applyDisarm(match,hero,(4294967295-match.frame)*50,"",{source:hero.id,ability:id,attackPreventionFlags:3,allowInvulnerable:true,allowMagicImmune:true});
 }else if(count===0){
  ability(hero,id,0);
  hero.skillState.disarms=(hero.skillState.disarms??[]).filter(value=>value.source!==hero.id||value.ability!==id);
 }
}

function releaseSlow(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),id=spell(match,3).slow.buff.id;
 if(target){
  buff(target,id,false);
  target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==id);
 }
 release(match,hero,entry.effect);
}

function slowTarget(match,hero,target,slot){
 if(!alive(target)||target.invulnerable||isMagicImmune(match,target)||isWardUnit(match,target))return;
 const definition=spell(match,3).slow,current=state(hero),id=definition.buff.id;
 const percent=Math.trunc(100*target.hp/target.maxHp);
 const rank=Math.max(definition.min,Math.min(definition.max,Math.trunc((100-percent)/definition.step)));
 const proxy=spawn(match,target,definition.proxy,target,definition.ability);
 ability(proxy,definition.ability,rank);
 const until=match.frame+ticks(definition.durationMs);
 const prior=current.slows.find(value=>value.target===target.id&&!value.done);
 if(prior)prior.until=until;
 else current.slows.push({target:target.id,until,effect:effect(match,hero,target,slot,definition.buff,true),done:false});
 buff(target,id,true);
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==id);
 target.skillState.slows.push({source:hero.id,ability:definition.ability,buff:id,stackGroup:id,moveBasisPoints:definition.values[rank-1],until});
}

function startBlade(match,hero,order){
 const definition=blade(match,order.arg),point=worldPoint(order.x,order.y);
 const unit=spawn(match,hero,definition.unit,hero,definition.id);
 unit.facing=Math.round(Math.atan2(point.y-hero.y,point.x-hero.x)*1000);
 const entry={slot:order.arg,unit:unit.id,point,phase:"out",hit:[],nextUs:now(match)+definition.periodUs,steps:0,done:false};
 state(hero).blades.push(entry);
 disarm(match,hero,1);
 ability(hero,definition.returnId,1);
}

function removeRecall(match,hero,entry){
 const definition=blade(match,entry.slot),recall=match.data.abilities[definition.returnId];
 ability(hero,recall.id,0);
 for(const id of recall.cleanupBuffs)buff(hero,id,false);
}

function recall(match,hero,entry){
 if(!entry||entry.done||entry.phase==="back")return false;
 entry.phase="back";
 entry.hit=[];
 removeRecall(match,hero,entry);
 return true;
}

function finishBlade(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 removeRecall(match,hero,entry);
 disarm(match,hero,-1);
 const unit=match.units.get(entry.unit);
 if(alive(unit))match.killNoReward(null,unit,"chakram");
}

function bladeDamage(match,hero,entry,unit,definition,due,rank,parked){
 const radius=parked?definition.stayRadius:definition.travelRadius;
 for(const target of match.units.values()){
  if(!within(target,unit,radius)||!eligible(match,hero,target,definition))continue;
  if(parked){
   if(readInt(target,definition.blockedKey)===1)continue;
   integer(target,definition.markerKey,1);
   state(hero).marks.push({target:target.id,key:definition.markerKey,untilUs:due+definition.markerUs});
  }else{
   if(entry.hit.includes(target.id))continue;
   entry.hit.push(target.id);
  }
  const raw=parked?rank.pulseHundredths:rank.travelHundredths;
  const amount=match.damage(hero,target,raw,"pure",definition.damageProfile);
  effect(match,hero,target,entry.slot,definition.impact);
  slowTarget(match,hero,target,entry.slot);
  match.emit(parked?"timberPulse":"timberTravel",{source:hero.id,target:target.id,skill:entry.slot,rank:rank.rank,phase:entry.phase,sourceAtUs:due,raw,amount});
 }
}

function tickBlade(match,hero,entry){
 const due=entry.nextUs,definition=blade(match,entry.slot),unit=match.units.get(entry.unit);
 entry.nextUs+=definition.periodUs;
 if(!alive(unit)||!alive(hero)||readInt(hero,definition.lockKey)===-1){finishBlade(match,hero,entry);return;}
 const rank=definition.levels[hero.skills[3]-1];
 if(entry.phase==="spin"){
  if(++entry.steps<definition.pulseSteps)return;
  entry.steps=0;
  cut(match,hero,unit,definition.cutHalfWidth);
  bladeDamage(match,hero,entry,unit,definition,due,rank,true);
  if(hero.mana<rank.drainHundredths||!within(hero,unit,definition.withdrawDistance))recall(match,hero,entry);
  else{
   hero.mana-=rank.drainHundredths;
   match.emit("timberMana",{source:hero.id,skill:entry.slot,sourceAtUs:due,drain:rank.drainHundredths});
  }
  return;
 }
 const outgoing=entry.phase==="out",point=outgoing?entry.point:hero;
 const angle=Math.atan2(point.y-unit.y,point.x-unit.x),step=(outgoing?definition.outStep:definition.backStep)*fixed;
 unit.x+=Math.round(step*Math.cos(angle));
 unit.y+=Math.round(step*Math.sin(angle));
 cut(match,hero,unit,definition.cutHalfWidth);
 const arrived=distanceSquared(unit,point)<(definition.arrival*fixed)**2;
 if(arrived&&outgoing){unit.x=point.x;unit.y=point.y;}
 match.vision.updated=-1;
 bladeDamage(match,hero,entry,unit,definition,due,rank,false);
 if(!arrived)return;
 if(!outgoing){finishBlade(match,hero,entry);return;}
 entry.phase="spin";
 entry.hit=[];
 entry.parkedFrame=match.frame;
 match.emit("timberPark",{source:hero.id,skill:entry.slot,sourceAtUs:due,x:unit.x,y:unit.y});
}

function updateMarks(match,current,time){
 if(!current.marks.length)return;
 current.marks=current.marks.filter(entry=>{
  if(entry.untilUs>time)return true;
  const target=match.units.get(entry.target);
  if(target)integer(target,entry.key,2);
  return false;
 });
}

function updateBlades(match,hero,current){
 const time=now(match);
 while(true){
  let next=null;
  for(const entry of current.blades)if(!entry.done&&entry.nextUs<=time&&(!next||entry.nextUs<next.nextUs))next=entry;
  if(!next)break;
  updateMarks(match,current,next.nextUs);
  tickBlade(match,hero,next);
 }
 updateMarks(match,current,time);
 current.blades=current.blades.filter(entry=>!entry.done);
}

function displayedBlade(match,hero,command){
 const slot=command===5||command===3?3:6,definition=blade(match,slot);
 const active=hero.skillState?.timbersaw?.blades.find(entry=>entry.slot===slot&&!entry.done);
 if(command!==slot)return Boolean(active&&active.phase!=="back");
 const lock=readInt(hero,definition.lockKey);
 return !active&&(!lock||lock===definition.id||lock===definition.nativeCode)&&(slot===3||equipped(match,hero));
}

function pointOrder(slot,target){
 return {type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
}

function chainDestination(match,hero,target){
 const rank=match.rank(hero,1),definition=spell(match,1);
 if(!rank.rank||!within(hero,target,rank.castRange))return null;
 const angle=Math.atan2(target.y-hero.y,target.x-hero.x),cos=Math.cos(angle),sin=Math.sin(angle);
 for(let i=1;i<=rank.maximum;i++){
  const step=i*definition.step*fixed;
  const point={x:hero.x+Math.round(cos*step),y:hero.y+Math.round(sin*step)};
  if(!squareTrees(match,point,definition.treeHalfWidth).length)continue;
  if(!within(hero,point,rank.castRange)||!within(target,point,rank.castRange)||!within(hero,target,step/fixed+definition.radius))return null;
  if(match.vision.stateAt(hero.team,point.x,point.y)!==2)return null;
  return point;
 }
 return null;
}

export const timbersawKit={
 target(slot){return slot===2?"passive":[1,3,6].includes(slot)?"point":"none";},
 abilityAvailable(match,hero,slot){return [3,5,6,7].includes(slot)?displayedBlade(match,hero,slot):true;},
 canCast(match,hero,slot,target){return !target&&[0,1,3,6,7].includes(slot);},
 onLearn(match,hero,slot){
  if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion)state(hero).armor={stacks:0,expiries:[],effects:[]};
  if(slot===3)syncExtra(match,hero);
 },
 onInventorySync(match,hero){if(hero.key==="timbersaw")syncExtra(match,hero);},
 onCast(match,hero,order,rank){
  if(order.arg===0)whirlingDeath(match,hero,rank);
  if(order.arg===1)startChain(match,hero,order,rank);
  if(order.arg===3||order.arg===6)startBlade(match,hero,order);
  if(order.arg===7)recall(match,hero,state(hero).blades.find(entry=>entry.slot===6));
 },
 onAbilityOrder(match,hero,command){return command===5&&recall(match,hero,state(hero).blades.find(entry=>entry.slot===3));},
 onAttackStart:attacked,
 modifyStats(match,hero,stats){
  const count=hero.skillState?.timbersaw?.armor?.stacks;
  if(!count)return stats;
  const book=spell(match,2).books[count-1];
  return {...stats,armor100:stats.armor100+book.armorHundredths,hpRegen:stats.hpRegen+book.regenHundredths};
 },
 modifyUnitStats(match,hero,unit,stats){
  const current=hero.skillState?.timbersaw;
  if(!current)return stats;
  if(hero===unit){
   const moving=current.chains.find(entry=>entry.attached&&!entry.interrupted);
   if(moving)return {...stats,speed:Math.round(moving.maximum*spell(match,1).step*1000000/spell(match,1).strokeUs)};
  }else if(unit.ownerHeroId===hero.id){
   const entry=current.blades.find(active=>active.unit===unit.id);
   if(entry){
    const definition=blade(match,entry.slot);
    const step=entry.phase==="back"?definition.backStep:entry.phase==="spin"&&match.frame>=entry.parkedFrame+3?0:definition.outStep;
    return {...stats,speed:Math.round(step*1000000/definition.periodUs)};
   }
  }
  return stats;
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.timbersaw;
   if(!current)continue;
   for(const entry of current.losses)if(entry.target===victim.id)restoreAttribute(match,entry);
   for(const entry of current.slows)if(entry.target===victim.id)releaseSlow(match,hero,entry);
   if(victim!==hero)continue;
   if(current.armor){current.armor.expiries=[];syncArmor(match,hero,current.armor);}
   for(const entry of current.blades)finishBlade(match,hero,entry);
   current.blades=[];
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.timbersaw;
  if(!current)return;
  if(current.losses.length)current.losses=current.losses.filter(entry=>{
   if(!entry.done&&entry.untilUs>now(match))return true;
   restoreAttribute(match,entry);
   return false;
  });
  if(current.chains.length)current.chains=current.chains.filter(entry=>updateChain(match,hero,entry));
  updateArmor(match,hero,current.armor);
  if(current.blades.length||current.marks.length)updateBlades(match,hero,current);
  if(current.slows.length)current.slows=current.slows.filter(entry=>{
   const target=match.units.get(entry.target);
   if(!entry.done&&alive(target)&&entry.until>match.frame&&hasUnitAbility(match,target,spell(match,3).slow.buff.id))return true;
   releaseSlow(match,hero,entry);
   return false;
  });
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until===null||entry.until>match.frame;
  });
 },
 visuals(match,hero){return (hero.skillState?.timbersaw?.effects??[]).filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));},
 aiOrder(match,hero,target){
  const visible=alive(target)&&target.kind!=="structure"&&match.visibleTo(hero.team,target);
  for(const entry of hero.skillState?.timbersaw?.blades??[]){
   const saw=match.units.get(entry.unit);
   if(entry.phase!=="spin"||!saw||visible&&within(saw,target,blade(match,entry.slot).stayRadius))continue;
   if(entry.slot===3&&canIssueAbilityOrder(match,hero,5))return {type:"abilityOrder",arg:5};
   if(entry.slot===6&&match.canCast(hero,7))return {type:"cast",arg:7};
  }
  if(!visible)return null;
  if(target.kind==="hero")for(const slot of [3,6])if(match.canCast(hero,slot)&&within(hero,target,match.rank(hero,slot).castRange))return pointOrder(slot,target);
  if(match.canCast(hero,0)&&within(hero,target,spell(match,0).radius))return {type:"cast",arg:0};
  if(match.canCast(hero,1)){
   const point=chainDestination(match,hero,target);
   if(point)return pointOrder(1,point);
  }
  return null;
 },
};
