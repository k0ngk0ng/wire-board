import {appendEvent} from "./history.mjs";
import {catalog,fixedScale} from "./catalog.mjs";

function transformedHealth(hp,from,to){return Math.max(1,Math.floor(Math.floor(hp/fixedScale)*catalog[to].hp/catalog[from].hp)*fixedScale);}
export function startUnitMorph(game,units,kind){
 const spec=catalog[kind];if(!spec?.unitMorphFrom||!game.hasRequirements(units[0].actor,kind)||units.some(unit=>unit.kind!==spec.unitMorphFrom||unit.burrowed||unit.queue.length))return false;
 let started=false;
 for(const unit of units){
  const actor=unit.actor,source=catalog[unit.kind],extra=Math.max(0,spec.supplyHalf-source.supplyHalf),supply=game.supply(actor,spec.race),player=game.players[actor];
  if(player.minerals<spec.minerals||player.gas<spec.gas||supply.usedHalf+supply.reservedHalf+extra>supply.capacityHalf)continue;
  player.minerals-=spec.minerals;player.gas-=spec.gas;game.setOrder(unit,{type:"stop"});
  Object.assign(unit,{unitMorph:{from:unit.kind,to:kind,supplyHalf:source.supplyHalf,reservedHalf:extra},morphKind:kind,kind:spec.morphContainer,remaining:spec.time,hp:transformedHealth(unit.hp,unit.kind,spec.morphContainer),shields:0,energy:0,cloaked:false,burrowed:false,cooldown:0});game.generation++;started=true;
  appendEvent(game,{type:"morph-start",frame:game.frame,id:unit.id,actor,kind});
 }
 return started;
}
export function advanceUnitMorph(game,unit){
 unit.remaining--;if(unit.remaining>0)return;
 const kind=unit.unitMorph.to,spec=catalog[kind];Object.assign(unit,{kind,hp:spec.hp*fixedScale,shields:spec.shields*fixedScale,remaining:0,unitMorph:null,morphKind:null});game.setOrder(unit,{type:"stop"});game.generation++;appendEvent(game,{type:"morphed",frame:game.frame,id:unit.id,actor:unit.actor,kind});
}
export function cancelUnitMorph(game,unit){
 const morph=unit.unitMorph,spec=catalog[morph.to],hp=transformedHealth(unit.hp,unit.kind,morph.from);game.players[unit.actor].minerals+=spec.minerals;game.players[unit.actor].gas+=spec.gas;
 Object.assign(unit,{kind:morph.from,hp,remaining:0,unitMorph:null,morphKind:null});game.setOrder(unit,{type:"stop"});game.generation++;
}
