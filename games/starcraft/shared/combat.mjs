import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,squareDistance,clampInteger,isHidden,isFlying} from "./catalog.mjs";
import {combatUpgradeLevel,upgradeLevel} from "./research.mjs";
import {tileIndex} from "./pathing.mjs";
import {unitVisible,energyMaximum} from "./abilities.mjs";
import {randomInteger} from "./random.mjs";
import {segmentHitsUnit} from "./geometry.mjs";
import spellData from "./spell-data.json" with {type:"json"};
import {inArea,underField,createField} from "./areas.mjs";
import {hostile} from "./diplomacy.mjs";

const weapons=new Map(Object.values(catalog).flatMap(spec=>[spec.groundWeapon,spec.airWeapon]).filter(Boolean).map(weapon=>[weapon.id,weapon]));
const spellWeapons=[30,31,32,33,34,56,57,58,59,60,61,83,84,101,102,106,107,108];
for(const id of spellWeapons)weapons.set(id,spellData.weapons[id]);
const rocketOffsets=[[-1,-1],[-51,-31],[-7,-12],[36,52],[49,-25],[-40,46],[4,19],[-28,-50],[-50,15],[54,13],[-11,53],[-15,9],[19,-50],[17,-8]];
function validTarget(target,weapon){return Boolean(target&&target.hp>0&&(target.actor>=0||target.neutralStructure||target.neutralUnit)&&!isHidden(target)&&!target.stasisTicks&&!catalog[target.kind].invincible&&(spellWeapons.includes(weapon.id)||weapon.targets&(isFlying(target)?1:2))&&(weapon.id!==84||!catalog[target.kind].building));}
function distanceToBounds(point,unit){
 const bounds=catalog[unit.kind].bounds,x=clampInteger(point.x,unit.x-bounds.left,unit.x+bounds.right),y=clampInteger(point.y,unit.y-bounds.top,unit.y+bounds.bottom);
 return (point.x-x)**2+(point.y-y)**2;
}
export function weaponDamage(game,projectile,target,divisor=1,rawAmount){
 const weapon=weapons.get(projectile.weapon);if(!validTarget(target,weapon))return;
 if(projectile.hallucination){appendEvent(game,{type:"hit",frame:game.frame,actor:projectile.actor,source:projectile.source,target:target.id,weapon:weapon.id,hpDamage:0,shieldDamage:0,hallucination:true});return;}
 let amount=Math.max(128,Math.floor((rawAmount??(weapon.damage+weapon.bonus*combatUpgradeLevel(game,projectile.actor,weapon.upgrade))*fixedScale)*(target.hallucination?2:1)/divisor)+target.acidSpores.length*fixedScale),shieldDamage=0,matrixDamage=0;
 if(target.matrixHp){matrixDamage=Math.min(target.matrixHp,amount);target.matrixHp-=matrixDamage;amount-=matrixDamage;if(!target.matrixHp)target.matrixTicks=0;}
 if(catalog[target.kind].shields&&target.shields>=fixedScale){
  if(weapon.damageType!==4)amount=Math.max(128,amount-upgradeLevel(game,target.actor,"plasma-shields")*fixedScale);
  shieldDamage=Math.min(target.shields,amount);target.shields-=shieldDamage;amount-=shieldDamage;
 }
 if(weapon.damageType!==4){
  const armor=(catalog[target.kind].armor??0)+combatUpgradeLevel(game,target.actor,catalog[target.kind].armorUpgrade)+(target.kind==="ultralisk"&&upgradeLevel(game,target.actor,"chitinous-plating")?2:0);
  amount=Math.max(0,amount-armor*fixedScale);
 }
 const size=catalog[target.kind].size,multiplier=weapon.damageType===1?[0,2,3,4][size]:weapon.damageType===2?[0,4,2,1][size]:weapon.damageType===0?0:4;
 amount=Math.floor(amount*multiplier/4);if(!shieldDamage)amount=Math.max(128,amount);
 const hpDamage=Math.min(target.hp,amount);target.hp-=hpDamage;
 appendEvent(game,{type:"hit",frame:game.frame,actor:projectile.actor,source:projectile.source,target:target.id,projectile:projectile.id,weapon:weapon.id,x:target.x,y:target.y,hpDamage,shieldDamage,...matrixDamage?{matrixDamage}:{}});
 const source=game.get(projectile.source);if(target.hp>0&&(hpDamage||shieldDamage||matrixDamage)&&source&&hostile(game,target.actor,source.actor)&&unitVisible(game,target.actor,source))target.retaliationTarget=source.id;
 if(!target.hp)game.destroy(target);
}
function impact(game,projectile){
 const weapon=weapons.get(projectile.weapon),target=game.get(projectile.target);
 appendEvent(game,{type:"impact",frame:game.frame,actor:projectile.actor,source:projectile.source,projectile:projectile.id,weapon:weapon.id,x:projectile.x,y:projectile.y,originX:projectile.originX,originY:projectile.originY,heading:projectile.heading});
 if(weapon.explosion===6){if(validTarget(target,weapon))target.parasiteMask|=1<<projectile.actor;game.updateVisibility();return false;}
 if(weapon.explosion===7){
  if(validTarget(target,weapon)&&game.get(projectile.source)){const fake=target.hallucination,x=target.x,y=target.y;game.destroy(target);if(!fake)for(let index=0;index<2;index++){let point;try{point=game.findFree(x,y);}catch{break;}game.add("broodling",projectile.actor,point.x,point.y,{expires:game.frame+1800});}}
  return false;
 }
 if([10,11,12,22].includes(weapon.explosion)){
  for(const unit of game.objects){
   if(unit.hp<=0||isHidden(unit)||unit.id===projectile.source||unit.stasisTicks||catalog[unit.kind].invincible||unit.burrowed||!inArea(projectile,([12,22].includes(weapon.explosion)?48:64)*fixedScale,unit))continue;
   if(weapon.explosion!==11&&catalog[unit.kind].building||weapon.explosion===22&&!catalog[unit.kind].organic)continue;
   const kind=weapon.explosion===10?"ensnare":weapon.explosion===11?"plague":weapon.explosion===12?"stasis":"maelstrom";unit[kind+"Ticks"]=Math.max(unit[kind+"Ticks"]??0,kind==="stasis"?131:kind==="maelstrom"?22:75);unit[kind+"At"]=game.frame;if(["stasis","maelstrom"].includes(kind))game.setOrder(unit,{type:"stop"});
  }
  return false;
 }
 if(weapon.explosion===13||weapon.explosion===17){createField(game,weapon.explosion===13?"dark-swarm":"disruption-web",projectile,projectile.actor,weapon.explosion===13?900:360);return false;}
 if(weapon.explosion===14){const source=game.get(projectile.source);if(validTarget(target,weapon)&&source){const fake=target.hallucination;game.destroy(target);if(!fake)source.energy=Math.min(energyMaximum(game,source),source.energy+50*fixedScale);}return false;}
 if(weapon.explosion===4){if(validTarget(target,weapon)){target.lockdownTicks=Math.max(target.lockdownTicks,131);target.lockedAt=game.frame;game.setOrder(target,{type:"stop"});}return false;}
 if(weapon.explosion===8){
  for(const unit of game.objects){
   if(unit.hp<=0||isHidden(unit)||unit.id===projectile.source)continue;
   const box=catalog[unit.kind].bounds,range=weapon.innerSplash;
   if(unit.x-box.left>=projectile.x+range||unit.x+box.right<projectile.x-range||unit.y-box.top>=projectile.y+range||unit.y+box.bottom<projectile.y-range)continue;
   if(unit.hallucination)game.destroy(unit);else{unit.energy=0;unit.shields=0;}
  }
  return false;
 }
 if(weapon.explosion===9){if(validTarget(target,weapon)){target.irradiateTicks=weapon.cooldown;target.irradiatedBy=projectile.source;target.irradiateActor=projectile.actor;target.irradiatedAt=game.frame;}return false;}
 if(weapon.explosion===16){if(validTarget(target,weapon)){if(target.hallucination){game.destroy(target);return false;}target.blind=false;target.lockdownTicks=0;target.irradiateTicks=0;target.irradiatedBy=null;target.acidSpores=[];for(const key of ["ensnareTicks","plagueTicks","maelstromTicks","parasiteMask"])if(target[key])target[key]=0;target.restoredAt=game.frame;}return false;}
 if(weapon.explosion===21){if(validTarget(target,weapon)){if(target.hallucination)game.destroy(target);else{target.blind=true;target.flaredAt=game.frame;}}return false;}
 if([2,3,5].includes(weapon.explosion)){
  for(const victim of game.objects){
   if(victim.id===projectile.source&&weapon.id!==84||!validTarget(victim,weapon)||weapon.explosion===3&&!hostile(game,projectile.actor,victim.actor)&&victim.id!==projectile.target)continue;
   const distance=distanceToBounds(projectile,victim);if(distance>weapon.outerSplash**2||victim.burrowed&&distance>weapon.innerSplash**2)continue;
   if(weapon.id===84){if(victim.stormTicks)continue;victim.stormTicks=1;}
   weaponDamage(game,projectile,victim,distance<=weapon.innerSplash**2?1:distance<=weapon.middleSplash**2?2:4,weapon.id===31?Math.max(500,Math.floor((catalog[victim.kind].hp+catalog[victim.kind].shields)*2/3))*fixedScale:undefined);
  }
 }else if(weapon.explosion===24){
  const candidates=game.objects.filter(victim=>victim.id!==projectile.source&&validTarget(victim,weapon)&&(hostile(game,projectile.actor,victim.actor)||victim.id===projectile.target)&&distanceToBounds(projectile,victim)<=weapon.outerSplash**2).sort((a,b)=>a.id-b.id);
  const full=candidates.find(victim=>victim.id===projectile.target&&distanceToBounds(projectile,victim)<=weapon.innerSplash**2)??(candidates.length?candidates[candidates.length===1?0:randomInteger(game,candidates.length)]:null);
  if(full)weaponDamage(game,projectile,full,1);
  for(const victim of candidates)if(victim.id!==projectile.target&&victim.kind!=="interceptor")weaponDamage(game,projectile,victim,distanceToBounds(projectile,victim)<=weapon.middleSplash**2?2:4);
 }else if(validTarget(target,weapon)){
  if(!projectile.miss)weaponDamage(game,projectile,target,3**projectile.hop);
  if(weapon.explosion===18&&!projectile.hallucination)for(const victim of game.objects)if(victim.hp>0&&hostile(game,projectile.actor,victim.actor)&&!isHidden(victim)&&isFlying(victim)&&!catalog[victim.kind].building&&Math.abs(victim.x-projectile.x)<=64*fixedScale&&Math.abs(victim.y-projectile.y)<=64*fixedScale&&unitVisible(game,projectile.actor,victim)){
   if(victim.acidSpores.length>=9)victim.acidSpores.splice(victim.acidSpores.indexOf(Math.min(...victim.acidSpores)),1);victim.acidSpores.push(game.frame+1200);
  }
 }
 if(weapon.behavior!==7)return false;
 projectile.visited.push(projectile.target);if(projectile.hop>=2||!game.get(projectile.source))return false;
 const candidates=game.objects.filter(unit=>validTarget(unit,weapon)&&hostile(game,projectile.actor,unit.actor)&&!projectile.visited.includes(unit.id)&&Math.abs(unit.x-projectile.x)<=96*fixedScale&&Math.abs(unit.y-projectile.y)<=96*fixedScale&&unitVisible(game,projectile.actor,unit));
 candidates.sort((a,b)=>squareDistance(projectile,a)-squareDistance(projectile,b)||a.id-b.id);const next=candidates[0];if(!next)return false;
 projectile.target=next.id;projectile.goalX=next.x;projectile.goalY=next.y;projectile.hop++;return true;
}
export function launchAttack(game,unit,target,weapon,context={}){
 const dx=target.x-unit.x,dy=target.y-unit.y,length=Math.max(1,Math.floor(Math.sqrt(dx*dx+dy*dy))),heading=(Math.round(Math.atan2(dx,-dy)*16/Math.PI)+32)%32;
 if(!unit.turret)unit.heading=heading;
 const pattern=catalog[unit.kind].groundPattern??Array.from({length:weapon.hits},()=>({delay:0,forward:weapon.forward*fixedScale}));
 for(const shot of pattern)for(let index=0;index<weapon.factor;index++){
  const immediate=[2,3,4].includes(weapon.behavior)||spellWeapons.includes(weapon.id)&&weapon.behavior===5,miss=target.id&&weapon.technology===44&&weapon.projectile&&[0,1,2,4,7].includes(weapon.behavior)&&!isFlying(target)&&!catalog[target.kind].building&&underField(game,target,"dark-swarm"),offset=miss?[-Math.trunc(dx*30*fixedScale/length),-Math.trunc(dy*30*fixedScale/length)]:[0,0],projectile={id:game.nextProjectileId++,source:unit.id,actor:unit.actor,kind:unit.kind,weapon:weapon.id,x:immediate?target.x+offset[0]:unit.x+Math.trunc(dx*shot.forward/length),y:immediate?target.y+offset[1]:unit.y+Math.trunc(dy*shot.forward/length)-weapon.upward*fixedScale,originX:unit.x,originY:unit.y,target:target.id,goalX:target.x+offset[0],goalY:target.y+offset[1],heading,launched:game.frame,activates:game.frame+shot.delay,remaining:weapon.lifetime,speed:0,hop:0,visited:[],...miss?{miss:true,nearOffset:offset}:{},...unit.hallucination?{hallucination:true}:{},...context};
  if(weapon.behavior===8){const offset=rocketOffsets[unit.rocketOffset??0];unit.rocketOffset=((unit.rocketOffset??0)+1)%rocketOffsets.length;projectile.nearOffset=offset.map(value=>value*fixedScale);projectile.goalX=clampInteger(target.x+projectile.nearOffset[0],0,game.map.width*8192-1);projectile.goalY=clampInteger(target.y+projectile.nearOffset[1],0,game.map.height*8192-1);}
  if(weapon.behavior===9){projectile.goalX=clampInteger(unit.x+Math.trunc(dx*(weapon.range+20*fixedScale)/length),0,game.map.width*8192-1);projectile.goalY=clampInteger(unit.y+Math.trunc(dy*(weapon.range+20*fixedScale)/length),0,game.map.height*8192-1);}
  game.projectiles.push(projectile);appendEvent(game,{type:"shot",frame:game.frame,actor:unit.actor,source:projectile.source,target:target.id,projectile:projectile.id,weapon:weapon.id,x:projectile.x,y:projectile.y});
 }
 if(catalog[unit.kind].suicide)game.destroy(unit);
}
export function advanceProjectiles(game){
 const alive=[];
 for(const projectile of game.projectiles){
  const weapon=weapons.get(projectile.weapon);
  if(game.frame<projectile.activates){alive.push(projectile);continue;}
  if(weapon.behavior===3){if(game.frame>projectile.launched){projectile.remaining--;if(projectile.remaining%7===0)impact(game,projectile);}if(projectile.remaining>0)alive.push(projectile);continue;}
  if(![0,1,7,8,9].includes(weapon.behavior)){impact(game,projectile);continue;}
  if(game.frame===projectile.launched){alive.push(projectile);continue;}
  const target=game.get(projectile.target);
  if([1,7,8].includes(weapon.behavior)&&validTarget(target,weapon)){projectile.goalX=clampInteger(target.x+(projectile.nearOffset?.[0]??0),0,game.map.width*8192-1);projectile.goalY=clampInteger(target.y+(projectile.nearOffset?.[1]??0),0,game.map.height*8192-1);}
  const dx=projectile.goalX-projectile.x,dy=projectile.goalY-projectile.y,distance=Math.max(1,Math.floor(Math.sqrt(dx*dx+dy*dy)));
  projectile.speed=Math.min(weapon.projectile.speed,projectile.speed+Math.max(1,weapon.projectile.acceleration));
  projectile.heading=(Math.round(Math.atan2(dx,-dy)*16/Math.PI)+32)%32;projectile.remaining--;
  const previous={x:projectile.x,y:projectile.y},reached=distance<=projectile.speed;
  if(reached){projectile.x=projectile.goalX;projectile.y=projectile.goalY;}
  else if(projectile.remaining>0){projectile.x+=Math.trunc(dx*projectile.speed/distance);projectile.y+=Math.trunc(dy*projectile.speed/distance);}
  if(weapon.behavior===9){
   for(const victim of game.objects)if(validTarget(victim,weapon)&&hostile(game,projectile.actor,victim.actor)&&!projectile.visited.includes(victim.id)&&segmentHitsUnit(previous,projectile,victim,weapon.innerSplash)){weaponDamage(game,projectile,victim,1);projectile.visited.push(victim.id);}
   if((game.frame-projectile.launched)%2===0)appendEvent(game,{type:"impact",frame:game.frame,actor:projectile.actor,source:projectile.source,projectile:projectile.id,weapon:weapon.id,x:projectile.x,y:projectile.y,originX:projectile.originX,originY:projectile.originY,heading:projectile.heading});
   if(!reached&&projectile.remaining>0)alive.push(projectile);
  }else if(reached){if(impact(game,projectile)&&projectile.remaining>0)alive.push(projectile);}
  else if(projectile.remaining>0)alive.push(projectile);
 }
 game.projectiles=alive;
}
