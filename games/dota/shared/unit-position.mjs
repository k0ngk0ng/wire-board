import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {broadcastHeroKits}from "./hero-kits/registry.mjs";
import {updateUnitEntry}from "./unit-entry.mjs";

const minimum=-8192*fixed,maximum=8192*fixed-1;

export function forcePosition(match,unit,x,y){
 if(!unit||!Number.isSafeInteger(unit.id)||match.units.get(unit.id)!==unit||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return false;
 unit.x=x;unit.y=y;
 if(unit.hp<=0&&unit.diedAt!==undefined){const deathId=`${match.round}:${unit.id}:${unit.diedAt}:${unit.deathSerial}`;for(const record of match.corpses??[])if(record.source===unit.id&&record.diedAt===unit.diedAt&&record.deathId===deathId){record.x=x;record.y=y;}}
 updateUnitEntry(match,unit);match.unitBodies?.invalidate();if(match.vision){match.vision.updated=-1;match.vision.cached=null;match.vision.update(match,true);}return true;
}

export function transport(match,unit,x,y,options={}){
 if(!unit||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return false;
 x=Math.max(minimum,Math.min(maximum,x));y=Math.max(minimum,Math.min(maximum,y));
 if(options.pathing!==false&&!unit.pathingDisabled&&!match.nav.walkableFor(unit,x/fixed,y/fixed,match.blueprint(unit))){
  const column=Math.floor((x/fixed+8192)/32),row=Math.floor((y/fixed+8192)/32);let found=false;
  for(let radius=1;radius<=12&&!found;radius++)for(let dy=-radius;dy<=radius&&!found;dy++)for(let dx=-radius;dx<=radius;dx++){
   const px=(column+dx)*32-8176,py=(row+dy)*32-8176;
   if(match.nav.walkableFor(unit,px,py,match.blueprint(unit))){x=px*fixed;y=py*fixed;found=true;break;}
  }
  if(!found)return false;
 }
 match.clearOrder(unit);unit.x=x;unit.y=y;unit.nextPath=match.frame;
 match.emit("transport",{source:unit.id,x,y,profile:"nearest-original-grid-cell",pathing:options.pathing!==false&&!unit.pathingDisabled});return true;
}

export function reveal(match,source,point,radius,durationMs,options={}){
 if(!source||![0,1].includes(source.team)||![point?.x,point?.y,radius,durationMs].every(Number.isSafeInteger)||radius<0||durationMs<0)return null;
 const record={source:source.id,team:source.team,x:point.x,y:point.y,radius,from:match.frame,until:match.frame+ticks(durationMs),trueSightRadius:options.trueSightRadius??0,fly:options.fly??true,ability:options.ability};
 match.reveals.push(record);match.vision.updated=-1;return record;
}

export function disjoint(match,unit){
 if(!unit||unit.hp<=0)return 0;
 unit.disjointGeneration=(unit.disjointGeneration??0)+1;
 const before=match.effects.length;
 match.effects=match.effects.filter(hit=>!(hit.target===unit.id&&hit.disjointable&&hit.targetGeneration!==unit.disjointGeneration));
 broadcastHeroKits(match,"onDisjoint",unit);
 const removed=before-match.effects.length;match.emit("disjoint",{source:unit.id,target:unit.id,generation:unit.disjointGeneration,removed});return removed;
}
