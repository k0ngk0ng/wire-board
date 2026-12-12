import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,isLocustUnit,isOrganicUnit}from "./spell-protection.mjs";
import {heroIllusionDefinition}from "./hero-illusions.mjs";
import {retainScriptUnit,releaseScriptUnit}from "./script-unit-references.mjs";

const types=new Set(["bladeMail","bloodstone","urnOfShadows","bladeOfTheReaper","corruptor"]);
const stoneId="I0BK",urnId="I0KY",mailId="I08O",reaperId="I0OE";
const definition=(match,id)=>match.data.itemCatalog[id]?.active;
const equipped=(unit,id)=>unit?.inventory?.find(entry=>entry?.id===id);
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.deathNotified);
const raw=(match,unit)=>match.blueprint(unit)?.id??unit.key;
const within=(a,b,radius)=>(a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
const building=(match,unit)=>unit.kind==="structure"||match.blueprint(unit).targetTypes?.includes("structure");
const current=unit=>unit?.skillState?.reactionItems;
function state(unit){
 unit.skillState??={};
 return unit.skillState.reactionItems??={serial:0,mail:null,reflecting:false,blood:false,sacrifice:0,ghost:null,urns:[],copies:[],treants:[],poisons:[],effects:[]};
}
function heal(unit,amount){
 const before=unit.hp;
 if(alive(unit))unit.hp=Math.min(unit.maxHp,unit.hp+amount);
 return unit.hp-before;
}
function buff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeBuff(unit,id){
 if(!unit?.skillState)return;
 if(unit.skillState.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
 if(unit.skillState.slows)unit.skillState.slows=unit.skillState.slows.filter(entry=>entry.buff!==id);
}
function grant(unit,id){
 unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
}
function effect(match,source,target,id,name,ground=false){
 const owner=state(source),art=definition(match,id)[name];
 owner.effects.push({serial:++owner.serial,item:id,name,target:ground?0:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
 match.emit("skillEffect",{source:source.id,target:ground?0:target.id,itemId:id,model:art.model,sequence:art.sequence,attachment:art.attachment,persistent:true,durationMs:art.modelDurationMs,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}
function temporarySpell(match,source,target,active,issue=true){
 const carrier=match.spawnSummoned(source,match.data.summonedUnits[active.proxy],[target.x/fixed,target.y/fixed],{ability:active.abilityId});
 carrier.idleAggro=false;carrier.pathingDisabled=true;carrier.invulnerable=true;
 if(!issue)return;
 grant(carrier,active.helper);
 carrier.skillState??={};carrier.skillState.reactionOrder={order:active.orderId,target:target.id};
}
function treeAt(match,point){
 const forest=match.destructibles;
 if(!forest?.catalog||!Number.isSafeInteger(point?.x)||!Number.isSafeInteger(point.y)||point.x< -8192||point.x>8191||point.y< -8192||point.y>8191)return null;
 const x=point.x*fixed,y=point.y*fixed,cell=Math.floor((point.y+8192)/32)*512+Math.floor((point.x+8192)/32);
 let result=null,best=Number.MAX_SAFE_INTEGER;
 function consider(tree){
  if(!tree||!forest.data.killTreeTypes.includes(tree.type)||!forest.alive(tree.id))return;
  const distance=(tree.x-x)**2+(tree.y-y)**2;
  if(distance<best||distance===best&&tree.id<result.id){result=tree;best=distance;}
 }
 for(const [id]of forest.catalog.cells.get(cell)??[])consider(forest.catalog.entries.get(id));
 for(const id of forest.temporaryCells.get(cell)?.keys()??[]){
  const tree=forest.temporary.get(id);
  if(tree?.tree)consider(tree);
 }
 return result;
}
function canUse(match,source,target,active,order){
 if(!types.has(active?.type))return true;
 if(!alive(source))return false;
 if(active.type==="bladeMail")return order.type==="use";
 if(active.type==="bloodstone")return source.kind==="hero"&&order.type==="usePoint"&&!current(source)?.sacrifice;
 if(active.type==="corruptor")return order.type==="usePoint"&&Boolean(treeAt(match,order));
 if(order.type!=="useTarget"||!alive(target)||target.hidden||building(match,target)||isLocustUnit(match,target)||!match.visibleTo(source.team,target))return false;
 const item=source.inventory?.[order.arg];
 if(!item||item.charges<=0||target.invulnerable)return false;
 if(target.team!==source.team&&isMagicImmune(match,target))return false;
 if(active.type==="urnOfShadows")return target.kind==="hero"&&isOrganicUnit(match,target);
 return target.kind==="hero"||hasUnitAbility(match,target,active.redirect)&&Number.isSafeInteger(target.ownerActor)&&Boolean(match.hero(target.ownerActor));
}
function reflect(match,source,target,amount){
 const owner=current(target);
 if(!owner?.mail||owner.mail.until<=match.frame||owner.reflecting||!alive(source)||source.team===target.team||building(match,source))return;
 const active=definition(match,mailId);
 if(amount<=active.lower||amount>=active.upper||isMagicImmune(match,source)||hasUnitAbility(match,source,active.marker)||current(source)?.reflecting)return;
 if(match.players.some(unit=>current(unit)?.reflecting))return;
 owner.reflecting=true;
 try{
  const returned=match.damage(target,source,amount,"pure",active.profile);
  match.emit("bladeMailReturn",{source:target.id,target:source.id,amount:returned,raw:amount});
 }finally{owner.reflecting=false;}
}
function inventorySync(match,unit){
 if(!unit.inventory)return;
 const stone=definition(match,stoneId);
 if(stone){
  const hasStone=Boolean(equipped(unit,stoneId));
  if(hasStone&&!current(unit)?.blood){
   const owner=state(unit);
   owner.blood=true;
   owner.granted=stone.grants.filter(id=>!hasUnitAbility(match,unit,id));
   for(const id of owner.granted)grant(unit,id);
  }else if(!hasStone&&current(unit)?.blood){
   const owner=current(unit);
   owner.blood=false;
   unit.nativeAbilities=(unit.nativeAbilities??[]).filter(id=>!(owner.granted??stone.grants).includes(id));
   delete owner.granted;
  }
 }
 if(!corruptor(unit))return;
 const mode=unit.kind==="hero"&&match.data.attackRules.rangedWeaponTypes.includes(match.blueprint(unit).weaponType)?"I0N6":"I0N3";
 for(const entry of unit.inventory){
  if(!entry||entry.id===mode||!["I0N3","I0N6"].includes(entry.id)||!definition(match,entry.id))continue;
  const before=match.data.itemCatalog[entry.id].cooldownGroup,after=match.data.itemCatalog[mode].cooldownGroup;
  if((unit.itemCooldowns?.[before]??0)>(unit.itemCooldowns?.[after]??0)){
   unit.itemCooldowns[after]=unit.itemCooldowns[before];
   if(unit.skillState?.itemCooldowns?.[before])unit.skillState.itemCooldowns[after]={...unit.skillState.itemCooldowns[before]};
  }
  entry.id=mode;
 }
}
function modifyStats(match,unit,stats){
 if(!equipped(unit,stoneId))return stats;
 const active=definition(match,stoneId);
 if(!active)return stats;
 const bonus=active.passives,base=match.blueprint(unit),manaBonus=(base.manaRegenHundredths??0)+(stats.INT??0)*4;
 return {...stats,hp:(stats.hp??0)+bonus.hp*100,mana:(stats.mana??0)+bonus.mana*100,
  manaUnclamped:(stats.manaUnclamped??stats.mana??0)+bonus.mana*100,hpRegen:(stats.hpRegen??0)+bonus.hpRegenHundredths,
  manaRegen:(stats.manaRegen??0)+Math.floor(manaBonus*bonus.manaRegenBasisPoints/10000)};
}
function deathTerms(match,killer,unit){
 const entry=equipped(unit,stoneId),active=definition(match,stoneId);
 if(!active||!entry||unit.kind!=="hero")return null;
 return {respawnReductionMs:entry.charges*active.respawnSavedMs,goldLossReduction:entry.charges*active.goldSaved};
}
function deathMarker(match,hero,entry,active){
 const owner=state(hero);
 if(owner.ghost)match.units.delete(owner.ghost.id);
 const marker=match.spawnSummoned(hero,active.markerUnit,[hero.x/fixed,hero.y/fixed],{ability:active.abilityId});
 Object.assign(marker,{idleAggro:false,pathingDisabled:true,invulnerable:true,facing:hero.facing});
 owner.ghost={id:marker.id,xp:0};
 const raw=(active.baseHeal+active.extraHeal*entry.charges)*100;
 for(const ally of match.units.values()){
  if(ally.team!==hero.team||ally.hp<=active.minimumHp||!within(ally,hero,active.healRadius)||building(match,ally)||isLocustUnit(match,ally)||hasUnitAbility(match,ally,active.marker))continue;
  const amount=heal(ally,raw);effect(match,hero,ally,stoneId,"healArt");
  match.emit("bloodstoneHeal",{source:hero.id,target:ally.id,amount,raw});
 }
 match.vision.updated=-1;match.vision.cached=null;
}
function restoreBloodstone(match,unit,owner,active){
 const entry=equipped(unit,stoneId);
 if(entry&&raw(match,unit)!==active.excludeRevive){
  entry.charges=Math.floor(entry.charges*active.retainBasisPoints/10000);
  if(owner.ghost.xp)match.giveExperience(unit,owner.ghost.xp);
 }
 match.units.delete(owner.ghost.id);match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 owner.ghost=null;
}
function bloodTick(match,unit,owner){
 const active=definition(match,stoneId);
 if(!active)return;
 const entry=equipped(unit,stoneId);
 if(owner.sacrifice&&owner.sacrifice<=match.frame){
  owner.sacrifice=0;
  if(entry)entry.charges++;
  if(alive(unit)){unit.hp=0;match.death(unit,unit);}
 }
 if(owner.ghost&&alive(unit))restoreBloodstone(match,unit,owner,active);
 if(entry&&entry.charges&&alive(unit)&&(match.frame-match.started)%ticks(active.periodMs)===0)unit.mana=Math.min(unit.maxMana,unit.mana+entry.charges*100);
}
function grantsOnDeath(match,killer,unit){
 const stone=definition(match,stoneId),urn=definition(match,urnId);
 const heroKill=unit.kind==="hero"&&!unit.illusion&&!unit.isIllusion;
 const credited=match.units.get(killer?.ownerHeroId??killer?.owner)??killer;
 let urnGiven=false;
 for(const hero of match.players){
  if(!hero||hero.team===unit.team)continue;
  const ghost=current(hero)?.ghost;
  if(ghost&&killer&&credited.team!==unit.team&&!alive(hero)){
   const marker=match.units.get(ghost.id);
   if(marker&&within(marker,unit,1300))ghost.xp+=heroKill?100+50*unit.level:match.blueprint(unit).experience??(unit.role==="ranged"?41:62);
  }
  if(!heroKill||!alive(hero)||hero.illusion||hero.isIllusion)continue;
  const heldStone=equipped(hero,stoneId),heldUrn=equipped(hero,urnId);
  if(stone&&heldStone&&!hasUnitAbility(match,hero,stone.marker)&&(hero===credited||within(hero,unit,stone.gainRadius)))heldStone.charges++;
  if(urn&&!urnGiven&&heldUrn&&!hasUnitAbility(match,hero,urn.marker)&&within(hero,unit,urn.gainRadius)){
   heldUrn.charges=heldUrn.charges?heldUrn.charges+urn.perDeath:urn.first;
   urnGiven=true;
  }
 }
 if(!heroKill||!stone)return;
 const entry=equipped(unit,stoneId);
 if(entry&&!current(unit)?.ghost)deathMarker(match,unit,entry,stone);
}
function endHeal(match,target,active){
 const source=match.units.get(target.skillState?.urnSource);
 if(!source)return;
 const owner=current(source);
 if(owner)owner.urns=owner.urns.filter(row=>!row.friendly||row.target!==target.id);
 delete target.skillState.urnSource;
 removeBuff(target,active.buff);
}
function applyUrn(match,source,target,active){
 const friendly=target.team===source.team;
 temporarySpell(match,source,target,active,friendly);
 if(friendly){
  endHeal(match,target,active);
  buff(target,active.buff);target.skillState.urnSource=source.id;
 }
 const owner=state(source);
 owner.urns.push({serial:++owner.serial,target:target.id,friendly,begin:match.frame,next:match.frame+ticks(active.tickMs),count:0,until:match.frame+ticks(active.durationMs)});
}
function urnTick(match,source,owner){
 if(!owner.urns.length)return;
 const active=definition(match,urnId);
 for(const row of [...owner.urns]){
  const target=match.units.get(row.target);
  if(!alive(target)||row.friendly&&!hasUnitAbility(match,target,active.buff)){
   if(row.friendly&&target)endHeal(match,target,active);
   row.done=true;continue;
  }
  if(match.frame<row.next)continue;
  row.count++;row.next+=ticks(active.tickMs);
  if(row.friendly){
   const amount=heal(target,Math.floor(active.heal*100*row.count/active.ticks)-Math.floor(active.heal*100*(row.count-1)/active.ticks));
   match.emit("urnHeal",{source:source.id,target:target.id,amount});
  }else{
   const amount=isMagicImmune(match,target)?0:match.damage(source,target,active.damageHundredths,"pure",active.profile);
   match.emit("urnDamage",{source:source.id,target:target.id,amount});
  }
  if(row.count>=active.ticks){
   if(row.friendly)endHeal(match,target,active);
   row.done=true;
  }
 }
 owner.urns=owner.urns.filter(row=>!row.done);
}
function onDamage(match,source,target,amount){
 reflect(match,source,target,amount);
 if(amount<=0||!target.skillState?.urnSource)return;
 const active=definition(match,urnId),id=raw(match,source);
 if(active.ignored.includes(id)||(source.team<0||source.kind==="neutral")&&id!==active.neutralException)return;
 endHeal(match,target,active);
}
function onSpellEffect(match,unit,event){
 const active=definition(match,urnId);
 if(active&&event.ability===active.breakAbility){
  const target=match.units.get(event.target);
  if(target?.skillState?.urnSource)endHeal(match,target,active);
 }
}
function reaper(match,source,target,active){
 if(hasUnitAbility(match,target,active.redirect)&&Number.isSafeInteger(target.ownerActor))target=match.hero(target.ownerActor)??target;
 temporarySpell(match,source,target,active);
 const stats=heroIllusionDefinition(match,target,{outgoingBasisPoints:active.outgoingBasisPoints});
 const body={...stats,moveSpeed:active.speed,deathVisual:{deathType:0,animations:[]}};
 const image=match.spawnSummoned(source,body,[target.x/fixed+active.firstOffset,target.y/fixed+active.firstOffset],{ability:active.helper,durationMs:active.durationMs,timedLifeBuff:active.buff});
 Object.assign(image,{illusion:true,pathingDisabled:true,idleAggro:false});
 grant(image,active.locust);
 match.forceAttack(image,target);
 effect(match,source,target,reaperId,"targetArt");
 state(source).copies.push({id:image.id,target:target.id,next:match.frame+ticks(active.periodMs)});
}
function endCopy(match,source,owner,row){
 owner.copies=owner.copies.filter(value=>value!==row);
 const image=match.units.get(row.id);
 if(!image)return;
 if(alive(image))match.killNoReward(null,image,"reaper");
 effect(match,source,image,reaperId,"deathArt",true);
}
function copiesTick(match,source,owner){
 if(!owner.copies.length)return;
 const active=definition(match,reaperId);
 for(const row of [...owner.copies]){
  const image=match.units.get(row.id),target=match.units.get(row.target);
  if(!alive(image)||!alive(target)||image.expires<=match.frame){endCopy(match,source,owner,row);continue;}
  if(match.frame<row.next)continue;
  image.x=target.x+active.followOffset*fixed;image.y=target.y+active.followOffset*fixed;
  row.next+=ticks(active.periodMs);match.forceAttack(image,target);
 }
}
function summonTreant(match,source,item,point,active){
 const tree=treeAt(match,point);
 if(!tree||!match.destructibles.killTree(tree.id,{source:source.id}))return false;
 const unit=match.spawnSummoned(source,active.treant,[tree.x/fixed,tree.y/fixed],{ability:active.abilityId,durationMs:active.durationMs,timedLifeBuff:active.lifeBuff,controllable:true});
 unit.order=null;
 state(source).treants.push({id:unit.id,item,fadeAt:match.frame+ticks(active.fadeMs)});
 effect(match,source,source,item,"castArt");
 return true;
}
function treantRow(match,source){
 if(source.kind!=="summoned")return null;
 const owner=match.units.get(source.ownerHeroId);
 return current(owner)?.treants.find(value=>value.id===source.id);
}
function onAttackStart(match,source){
 const row=treantRow(match,source);
 if(!row)return;
 const active=definition(match,row.item);
 row.fadeAt=match.frame+ticks(active.fadeMs);
 if(source.skillState?.invisibility)source.skillState.invisibility=source.skillState.invisibility.filter(entry=>entry.ability!==active.fadeAbility);
}
function treantsTick(match,owner){
 if(!owner.treants.length)return;
 owner.treants=owner.treants.filter(row=>{
  const unit=match.units.get(row.id);
  if(!alive(unit)||unit.expires<=match.frame)return false;
  if(!row.fadeAt||row.fadeAt>match.frame)return true;
  const active=definition(match,row.item);
  if(hasUnitAbility(match,unit,active.fadeAbility)){
   unit.skillState.invisibility??=[];
   unit.skillState.invisibility.push({source:unit.id,ability:active.fadeAbility,until:unit.expires,enabled:true});
   row.fadeAt=0;
  }
  return true;
 });
}
const corruptor=unit=>unit.inventory?.find(value=>value?.id==="I0N3"||value?.id==="I0N6")?.id;
function onAttackRoll(match,source,target,hit){
 const item=corruptor(source);
 if(!item||hit.miss||hit.secondary||source.team===target.team||!isOrganicUnit(match,target)||building(match,target)||target.kind==="hero")return;
 const body=match.blueprint(target),active=definition(match,item);
 if(!active||body.unitTypes?.includes("hero")||body.targetTypes?.includes("air")||body.movementType==="fly")return;
 hit.amount=Math.floor(hit.amount*active.nonHeroBasisPoints/10000);
}
function endPoison(match,target,row){
 const owner=current(match.units.get(row.holder));
 if(owner)owner.poisons=owner.poisons.filter(value=>value.token!==row.token);
 releaseScriptUnit(match,row.source,row.token);
 if(target?.skillState?.corruptor?.token!==row.token)return;
 delete target.skillState.corruptor;
 removeBuff(target,definition(match,row.item).poisonBuff);
}
function onAttackHit(match,source,target,hit,damage){
 const tree=treantRow(match,source),item=tree?.item??corruptor(source);
 if(!item||hit.secondary||hit.miss||damage<=0||!alive(target)||source.team===target.team||building(match,target)||!isOrganicUnit(match,target)||isMagicImmune(match,target))return;
 const active=definition(match,item);
 if(!active||tree&&!hasUnitAbility(match,source,active.poisonId))return;
 const hero=tree?match.units.get(source.ownerHeroId):source;
 const owner=state(hero),previous=target.skillState?.corruptor;
 let next=match.frame+ticks(active.firstTickMs);
 if(previous){
  const old=current(match.units.get(previous.holder))?.poisons.find(row=>row.token===previous.token);
  if(old){
   if(old.until>match.frame&&hasUnitAbility(match,target,active.poisonBuff))next=old.next;
   endPoison(match,target,old);
  }
 }
 const token="corruptor:"+hero.id+":"+ ++owner.serial,until=match.frame+ticks(active.poisonMs);
 const row={source:source.id,target:target.id,item,holder:hero.id,token,begin:match.frame,until,next};
 if(!retainScriptUnit(match,source.id,token,until))return;
 owner.poisons.push(row);buff(target,active.poisonBuff);
 target.skillState.corruptor={holder:hero.id,token};
 target.skillState.slows??=[];
 target.skillState.slows.push({source:source.id,ability:active.poisonId,buff:active.poisonBuff,stackGroup:active.poisonBuff,moveBasisPoints:active.slowBasisPoints,until});
}
function poisonTick(match,owner){
 if(!owner.poisons.length)return;
 for(const row of [...owner.poisons]){
  const source=match.units.get(row.source),target=match.units.get(row.target),active=definition(match,row.item);
  if(!source||!alive(target)||row.until<=match.frame||!hasUnitAbility(match,target,active.poisonBuff)){
   endPoison(match,target,row);continue;
  }
  if(match.frame>=row.next){
   row.next+=ticks(active.tickMs);
   const amount=match.damage(source,target,active.damage*100,"magic",active.poisonProfile);
   match.emit("corruptorPoison",{source:source.id,target:target.id,amount});
  }
 }
}
function use(match,source,target,event){
 const active=event.effect,entry=source.inventory[event.slot];
 if(!types.has(active?.type)||entry?.id!==event.itemId)return false;
 if(active.type==="bladeMail")state(source).mail={begin:match.frame,until:match.frame+ticks(active.durationMs)};
 else if(active.type==="bloodstone"){
  if(entry.charges>0)entry.charges--;
  state(source).sacrifice=match.frame+ticks(active.delayMs);
 }else if(active.type==="corruptor")return summonTreant(match,source,event.itemId,event.point,active);
 else{
  if(!entry.charges)return false;
  entry.charges--;
  if(active.type==="urnOfShadows")applyUrn(match,source,target,active);
  else reaper(match,source,target,active);
 }
 return true;
}
function onDeath(match,killer,unit){
 if(unit.skillState?.urnSource)endHeal(match,unit,definition(match,urnId));
 if(unit.skillState?.corruptor){
  const marker=unit.skillState.corruptor;
  const row=current(match.units.get(marker.holder))?.poisons.find(entry=>entry.token===marker.token);
  if(row)endPoison(match,unit,row);
 }
 for(const source of match.players){
  const owner=current(source);
  if(!owner)continue;
  if(owner.urns.length)owner.urns=owner.urns.filter(row=>row.target!==unit.id);
  if(owner.copies.length)for(const row of [...owner.copies])if(row.id===unit.id||row.target===unit.id)endCopy(match,source,owner,row);
 }
 grantsOnDeath(match,killer,unit);
}
function onTick(match,unit){
 const owner=current(unit);
 if(!owner)return;
 if(owner.mail?.until<=match.frame)owner.mail=null;
 if(owner.blood||owner.sacrifice||owner.ghost)bloodTick(match,unit,owner);
 if(owner.effects.length)owner.effects=owner.effects.filter(entry=>entry.until>match.frame);
 urnTick(match,unit,owner);
 copiesTick(match,unit,owner);
 treantsTick(match,owner);poisonTick(match,owner);
}
function visuals(match){
 const rows=[];
 for(const source of match.units.values()){
  const owner=current(source);
  if(!owner)continue;
  function attached(row,itemId,name,target){
   if(row.until<=match.frame||!alive(match.units.get(target)))return;
   const art=definition(match,itemId)[name],birth=art.nativeSequences.birth;
   const stand=row.begin+ticks(birth?.durationMs??0),loop=Boolean(art.nativeSequences.stand)&&match.frame>=stand;
   rows.push({kind:"attachment",source:source.id,target,itemId,skill:0,key:"reaction:"+source.id+":"+itemId+":"+row.begin+":"+(row.serial??row.token??target),
    model:art.model,attachment:art.attachment,sequence:loop?"stand":art.sequence,loop,begin:loop?stand:row.begin,until:row.until,deathOnRemove:Boolean(art.nativeSequences.death),allowDead:true});
  }
  if(owner.mail)attached(owner.mail,mailId,"art",source.id);
  for(const row of owner.urns)attached(row,urnId,row.friendly?"friendlyArt":"hostileArt",row.target);
  for(const row of owner.poisons)attached(row,row.item,"poisonArt",row.target);
  for(const entry of owner.effects){
   if(entry.until<=match.frame)continue;
   const art=definition(match,entry.item)[entry.name];
   rows.push({kind:entry.target?"attachment":"ground",key:"reaction:"+source.id+":effect:"+entry.serial,source:source.id,target:entry.target,itemId:entry.item,skill:0,
    model:art.model,attachment:art.attachment,sequence:art.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,allowDead:true});
  }
 }
 return rows;
}
export const reactionItems={canUse,use,onTick,onDeath,onDamage,onSpellEffect,deathTerms,onInventorySync:inventorySync,modifyStats,onAttackStart,onAttackRoll,onAttackHit,visuals};
