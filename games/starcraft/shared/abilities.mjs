import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,isHidden} from "./catalog.mjs";
import {researchCatalog,upgradeLevel} from "./research.mjs";
import {tileIndex} from "./pathing.mjs";
import {randomInteger} from "./random.mjs";
import {allied,visionMask} from "./diplomacy.mjs";

export function sightRange(game,unit){
 if(unit.blind)return 2;
 const project=unit.kind==="ghost"?"ocular-implants":unit.kind==="observer"?"sensor-array":unit.kind==="overlord"?"antennae":unit.kind==="scout"?"apial-sensors":null;
 return catalog[unit.kind].sight+(project&&upgradeLevel(game,unit.actor,project)?2:0);
}
export function energyMaximum(game,unit){const spec=catalog[unit.kind];return spec.hasEnergy?(200+(spec.energyUpgrade&&upgradeLevel(game,unit.actor,spec.energyUpgrade)?50:0))*fixedScale:0;}
export function concealed(unit){return Boolean(unit.burrowed||unit.cloaked||unit.passiveCloak||catalog[unit.kind].permanentCloak);}
export function rectangleDistance(a,b){
 const first=catalog[a.kind].bounds,second=catalog[b.kind].bounds,dx=Math.max(0,a.x-first.left-b.x-second.right,b.x-second.left-a.x-first.right),dy=Math.max(0,a.y-first.top-b.y-second.bottom,b.y-second.top-a.y-first.bottom);
 return dx*dx+dy*dy;
}
export function unitVisible(game,actor,unit){
 if(isHidden(unit))return false;
 if(allied(game,actor,unit.actor)||unit.parasiteMask&&unit.parasiteMask&visionMask(game,actor))return true;
 if(!game.visibility[actor].has(tileIndex(game.map,unit.x,unit.y)))return false;
 if(!concealed(unit)||unit.acidSpores.length>0||unit.matrixHp>0||unit.lockdownTicks>0||unit.irradiateTicks>0||unit.ensnareTicks>0||unit.plagueTicks>0||unit.stasisTicks>0||unit.maelstromTicks>0)return true;
 const mask=visionMask(game,actor);
 if(game.scans.some(scan=>Boolean(mask&(1<<scan.actor))&&(scan.x-unit.x)**2+(scan.y-unit.y)**2<=(scan.sight*tileSize)**2))return true;
 return game.objects.some(detector=>detector.hp>0&&allied(game,actor,detector.actor)&&catalog[detector.kind].detector&&!detector.hallucination&&!detector.blind&&!detector.stasisTicks&&!detector.maelstromTicks&&!detector.lockdownTicks&&!detector.remaining&&!isHidden(detector)&&(!catalog[detector.kind].requiresPower||game.powered(detector.actor,detector))&&rectangleDistance(detector,unit)<=((catalog[detector.kind].building?7:sightRange(game,detector))*tileSize)**2);
}
export function toggleCloak(game,units,enabled){
 if(enabled!==undefined&&typeof enabled!=="boolean"||units.some(unit=>!catalog[unit.kind].cloakTech||!upgradeLevel(game,unit.actor,catalog[unit.kind].cloakTech)))return false;
 const wanted=enabled??!units.some(unit=>unit.cloaked),eligible=units.filter(unit=>Boolean(unit.cloaked)!==wanted&&(!wanted||unit.energy>=researchCatalog[catalog[unit.kind].cloakTech].energy*fixedScale));if(!eligible.length)return false;
 for(const unit of eligible){if(wanted)unit.energy-=researchCatalog[catalog[unit.kind].cloakTech].energy*fixedScale;unit.cloaked=wanted;appendEvent(game,{type:"cloaked",frame:game.frame,id:unit.id,actor:unit.actor,enabled:wanted});}
 return true;
}
export function toggleBurrow(game,units,enabled){
 if(enabled!==undefined&&typeof enabled!=="boolean"||units.some(unit=>!catalog[unit.kind].burrow||!catalog[unit.kind].requiresBurrow&&!upgradeLevel(game,unit.actor,"burrowing")))return false;
 const wanted=enabled??!units.every(unit=>unit.burrowed),eligible=units.filter(unit=>Boolean(unit.burrowed)!==wanted);if(!eligible.length)return false;
 for(const unit of eligible){
  const pose=wanted?catalog[unit.kind].burrow:catalog[unit.kind].unburrow,waits=pose.randomWaits.map(wait=>({...wait,extra:randomInteger(game,wait.upper-wait.lower)})),extra=waits.reduce((sum,wait)=>sum+wait.extra,0),frames=pose.frames.map(frame=>({...frame,at:frame.at+waits.filter(wait=>frame.at>=wait.at+wait.lower).reduce((sum,wait)=>sum+wait.extra,0)}));
  game.setOrder(unit,{type:"stop"});unit.stance={enabled:wanted,start:game.frame,until:game.frame+pose.delay+extra,frames};
 }
 return true;
}
export function advanceAbilities(game,unit){
 unit.acidSpores=unit.acidSpores.filter(until=>until>game.frame);
 if(catalog[unit.kind].hasEnergy&&!unit.remaining&&!unit.hallucination&&!unit.summon){
  if(unit.cloaked){const cost=catalog[unit.kind].cloakDrain;if(unit.energy<cost)unit.cloaked=false;else unit.energy-=cost;}
  else unit.energy=Math.min(energyMaximum(game,unit),unit.energy+8);
 }
 if(!unit.stance)return false;
 if(game.frame<unit.stance.until)return true;
 unit.burrowed=unit.stance.enabled;unit.stance=null;unit.path=[];game.generation++;appendEvent(game,{type:"burrowed",frame:game.frame,id:unit.id,actor:unit.actor,enabled:unit.burrowed});return false;
}
