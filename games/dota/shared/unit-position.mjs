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

export function transportPoint(match,unit,x,y,options={}){
 if(!unit||!Number.isSafeInteger(x)||!Number.isSafeInteger(y))return null;
 x=Math.max(minimum,Math.min(maximum,x));y=Math.max(minimum,Math.min(maximum,y));
 if(options.pathing!==false&&!unit.pathingDisabled&&!match.nav.walkableFor(unit,x/fixed,y/fixed,match.blueprint(unit))){
  const column=Math.floor((x/fixed+8192)/32),row=Math.floor((y/fixed+8192)/32),definition=match.blueprint(unit);
  let best=null;
  for(let radius=0;radius<=12;radius++){
   if(best&&((radius*32-16)*fixed)**2>best.distance)break;
   for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
    if(Math.max(Math.abs(dx),Math.abs(dy))!==radius)continue;
    const px=(column+dx)*32-8176,py=(row+dy)*32-8176;
    if(options.maxDistanceFixed!==undefined&&(px*fixed-unit.x)**2+(py*fixed-unit.y)**2>options.maxDistanceFixed**2)continue;
    const distance=(px*fixed-x)**2+(py*fixed-y)**2;
    if(best&&distance>=best.distance)continue;
    if(match.nav.walkableFor(unit,px,py,definition))best={x:px*fixed,y:py*fixed,distance};
   }
  }
  if(!best)return null;
  x=best.x;y=best.y;
 }
 return {x,y};
}

export function transport(match,unit,x,y,options={}){
 const point=transportPoint(match,unit,x,y,options);
 if(!point)return false;
 x=point.x;y=point.y;
 match.clearOrder(unit);unit.x=x;unit.y=y;unit.nextPath=match.frame;
 match.emit("transport",{source:unit.id,x,y,profile:"nearest-original-grid-cell",pathing:options.pathing!==false&&!unit.pathingDisabled});return true;
}

export function reveal(match,source,point,radius,durationMs,options={}){
 if(!source||![0,1].includes(source.team)||![point?.x,point?.y,radius,durationMs].every(Number.isSafeInteger)||radius<0||durationMs<0)return null;
 const record={source:source.id,team:source.team,x:point.x,y:point.y,radius,from:match.frame,until:match.frame+ticks(durationMs),trueSightRadius:options.trueSightRadius??0,fly:options.fly??true,ability:options.ability??""};
 if(options.precise)record.precise=true;
 match.reveals.push(record);
 match.vision.updated=-1;
 if(record.precise)match.vision.update(match,true);
 return record;
}

export function disjoint(match,unit){
 if(!unit||unit.hp<=0)return 0;
 unit.disjointGeneration=(unit.disjointGeneration??0)+1;
 const before=match.effects.length;
 match.effects=match.effects.filter(hit=>!(hit.target===unit.id&&hit.disjointable&&hit.targetGeneration!==unit.disjointGeneration));
 broadcastHeroKits(match,"onDisjoint",unit);
 const removed=before-match.effects.length;match.emit("disjoint",{source:unit.id,target:unit.id,generation:unit.disjointGeneration,removed});return removed;
}
