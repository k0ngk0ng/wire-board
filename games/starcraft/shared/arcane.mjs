import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,squareDistance,isHidden,isFlying} from "./catalog.mjs";
import data from "./spell-data.json" with {type:"json"};
import {energyMaximum,rectangleDistance} from "./abilities.mjs";
import {weaponDamage} from "./combat.mjs";
import {inArea} from "./areas.mjs";
import {fighters} from "./arsenal.mjs";

const specialUpgrades={marine:["u-238-shells"],ghost:["ocular-implants"],vulture:["ion-thrusters"],goliath:["charon-boosters"],zergling:["metabolic-boost","adrenal-glands"],hydralisk:["muscular-augments","grooved-spines"],ultralisk:["chitinous-plating","anabolic-synthesis"],overlord:["ventral-sacs","antennae","overlord-speed"],zealot:["leg-enhancements"],dragoon:["singularity-charge"],observer:["sensor-array","gravitic-boosters"],carrier:["carrier-capacity"],reaver:["scarab-damage","reaver-capacity"],shuttle:["gravitic-drive"],scout:["apial-sensors","gravitic-thrusters"]};
export function giveUnit(game,unit,actor,spells){
 const previous=unit.actor,passengers=[...game.passengers(unit),...fighters(game,unit)];unit.actor=actor;unit.fighterTarget=null;if(unit.kind==="interceptor"&&!unit.docked)unit.fighterPhase="return";
 for(const [key,spec]of Object.entries(spells))if(spec.users.includes(unit.kind)&&!spec.inherent)game.players[actor].upgrades[key]=1;
 const spec=catalog[unit.kind];if(spec.cloakTech)game.players[actor].upgrades[spec.cloakTech]=1;
 if(unit.kind==="vulture")game.players[actor].upgrades["spider-mines"]=1;
 if(spec.burrow)game.players[actor].upgrades.burrowing=1;
 if(["hydralisk","lurker"].includes(unit.kind))game.players[actor].upgrades["lurker-aspect"]=1;
 if(["siege-tank","siege-tank-deployed"].includes(unit.kind))game.players[actor].upgrades["siege-mode"]=1;
 for(const key of [...specialUpgrades[unit.kind]??[],...spec.energyUpgrade?[spec.energyUpgrade]:[]])game.players[actor].upgrades[key]=Math.max(game.players[actor].upgrades[key]??0,game.players[previous].upgrades[key]??0);
 if(unit.kind==="dark-archon")unit.energy=0;
 game.setOrder(unit,{type:"stop"});for(const passenger of passengers)giveUnit(game,passenger,actor,spells);
 game.generation++;appendEvent(game,{type:"controlled",frame:game.frame,actor,previous,target:unit.id});game.updateVisibility();
}
export function issueMerge(game,units,kind){
 const spec=catalog[kind];if(!spec?.mergeFrom||units.length<2||units.some(unit=>unit.kind!==spec.mergeFrom||unit.hallucination||unit.summon||unit.burrowed))return false;
 const pending=units.slice().sort((a,b)=>a.id-b.id);
 while(pending.length>=2){const first=pending.shift();pending.sort((a,b)=>squareDistance(first,a)-squareDistance(first,b)||a.id-b.id);const second=pending.shift();game.setOrder(first,{type:"merge",kind,target:second.id});game.setOrder(second,{type:"merge",kind,target:first.id});}
 return true;
}
export function advanceMerge(game,unit){
 if(unit.summon){if(game.frame>=unit.summon.until){unit.summon=null;unit.mergedAt=game.frame;game.setOrder(unit,{type:"stop"});appendEvent(game,{type:"merged",frame:game.frame,actor:unit.actor,id:unit.id,kind:unit.kind});}return true;}
 if(unit.order?.type!=="merge")return false;
 const partner=game.get(unit.order.target),kind=unit.order.kind;
 if(!partner||partner.actor!==unit.actor||partner.order?.type!=="merge"||partner.order.target!==unit.id||partner.order.kind!==kind){game.setOrder(unit,{type:"stop"});return true;}
 if(squareDistance(unit,partner)>(kind==="dark-archon"?20:2)**2*fixedScale**2){game.move(unit,{x:partner.x,y:partner.y,precise:true});return true;}
 if(unit.id>partner.id)return true;
 const from=unit.kind,spec=catalog[kind],hp=Math.max(1,Math.floor(Math.floor(unit.hp/fixedScale)*spec.hp/catalog[from].hp)*fixedScale);
 if(partner.irradiateTicks>unit.irradiateTicks){unit.irradiatedBy=partner.irradiatedBy;unit.irradiateActor=partner.irradiateActor;unit.irradiatedAt=partner.irradiatedAt??game.frame;}
 for(const key of ["matrixHp","matrixTicks","stimTicks","lockdownTicks","irradiateTicks","stasisTicks","ensnareTicks","plagueTicks","maelstromTicks"])if((partner[key]??0)>(unit[key]??0))unit[key]=partner[key];
 unit.blind=unit.blind||partner.blind;unit.parasiteMask|=partner.parasiteMask;
 if(partner.acidSpores.length>unit.acidSpores.length)unit.acidSpores=partner.acidSpores.slice();
 game.setOrder(unit,{type:"stop"});Object.assign(unit,{kind,hp,shields:spec.shields*fixedScale,energy:kind==="dark-archon"?50*fixedScale:0,cloaked:false,passiveCloak:false,summon:{start:game.frame,warpUntil:game.frame+spec.time,until:game.frame+spec.time+data.merges[kind].birth.delay}});game.destroy(partner);game.generation++;
 appendEvent(game,{type:"merge-start",frame:game.frame,actor:unit.actor,id:unit.id,consumed:partner.id,kind});return true;
}
export function updateAuras(game){
 const arbiters=game.objects.filter(unit=>unit.hp>0&&unit.kind==="arbiter"&&!unit.hallucination&&!isHidden(unit)&&!unit.summon&&!unit.stasisTicks&&!unit.lockdownTicks&&!unit.maelstromTicks);
 for(const unit of game.objects)unit.passiveCloak=Boolean(unit.hp>0&&unit.actor>=0&&!unit.hallucination&&!isHidden(unit)&&!catalog[unit.kind].building&&unit.kind!=="arbiter"&&arbiters.some(arbiter=>arbiter.actor===unit.actor&&rectangleDistance(arbiter,unit)<=catalog.arbiter.airWeapon.range**2));
}
export function executeArcane(game,unit,spec,order,target,spells){
 if(order.kind==="mind-control"){
  if(target.hallucination)game.destroy(target);else giveUnit(game,target,unit.actor,spells);unit.shields=0;target.controlledAt=game.frame;return true;
 }
 if(order.kind==="feedback"){
  const amount=target.energy;if(!amount){unit.energy+=spec.energy*fixedScale;return true;}
  weaponDamage(game,{weapon:106,actor:unit.actor,source:unit.id},target,1,amount);target.energy=0;target.feedbackAt=game.frame;appendEvent(game,{type:"feedback",frame:game.frame,actor:unit.actor,source:unit.id,target:target.id,amount});return true;
 }
 if(order.kind==="hallucination"){
  for(let index=0;index<2;index++){
   let point={x:target.x,y:target.y};if(!isFlying(target)){try{point=game.findFree(target.x,target.y);}catch{break;}}
   const fake=game.add(target.kind,unit.actor,point.x,point.y,{hallucination:true,expires:game.frame+1350,energy:0});
   if(target.kind==="reaver")for(const child of fighters(game,target))game.add(child.kind,unit.actor,fake.x,fake.y,{hallucination:true,expires:fake.expires,fighterParent:fake.id,docked:true,fighterPhase:"docked"});
  }
  target.hallucinatedAt=game.frame;return true;
 }
 if(order.kind==="recall"){
  const candidates=game.owned(unit.actor).filter(target=>target.id!==unit.id&&!isHidden(target)&&!target.hallucination&&!target.burrowed&&!target.stasisTicks&&!target.summon&&!catalog[target.kind].building&&!["larva","egg","lurker-egg","cocoon"].includes(target.kind)&&inArea(order,64*fixedScale,target));
  for(const target of candidates){let point={x:unit.x,y:unit.y};if(!isFlying(target)){try{point=game.findFree(unit.x,unit.y);}catch{continue;}}target.x=point.x;target.y=point.y;target.recalledAt=game.frame;game.setOrder(target,{type:"stop"});appendEvent(game,{type:"recalled",frame:game.frame,actor:unit.actor,source:unit.id,target:target.id});}
  game.generation++;game.updateVisibility();return true;
 }
 return false;
}
