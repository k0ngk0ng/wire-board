import {distance,fixed}from "./navigation.mjs";
import {UnitBodies}from "./unit-bodies.mjs";

export class PlatformBodies extends UnitBodies{
 constructor(match){
  super(match);
  this.occupants=key=>{
   this.refresh();
   const group=this.cells.get(key);
   return group?Array.from(group):null;
  };
  this.solid=other=>!this.phased(other)&&this.active(other);
 }

 move(unit,x,y){
  if(!this.active(unit))return super.move(unit,x,y);
  this.refresh();
  const result=globalThis.dotaStepUnit(this.match.nav.cells,unit.x,unit.y,x,y,Math.round(unit.radius*fixed),unit,this.phased(unit),this.occupants,this.solid);
  unit.x=result[0];
  unit.y=result[1];
  if(result[2]){
   unit.skillState??={};
   unit.skillState.bodyMotion??={blockedFrames:0,nextPath:0};
   unit.skillState.bodyMotion.blockedFrames++;
  }else if(unit.skillState?.bodyMotion)unit.skillState.bodyMotion.blockedFrames=0;
  this.update(unit);
 }

 routeAround(unit,point){
  const phased=this.phased(unit);
  return globalThis.dotaRouteAround(this.match.nav.cells,unit.x,unit.y,point[0],point[1],Math.round(unit.radius*fixed),unit,phased,this.occupants,this.solid);
 }
}

export function withPlatformBodies(match){
 if(globalThis.dotaStepUnit&&globalThis.dotaRouteAround)match.unitBodies=new PlatformBodies(match);
 if(globalThis.dotaNearbyUnits){
  const enemies=match.enemies;
  match.enemies=function(unit,radius,includeStructures=true){
   const nearby=globalThis.dotaNearbyUnits(this.units.values(),unit.x,unit.y,radius*fixed);
   if(!nearby)return enemies.call(this,unit,radius,includeStructures);
   return nearby.filter(u=>u.team!==unit.team&&u.hp>0&&(includeStructures||u.kind!=="structure")&&distance(unit,u)<=radius);
  };
 }
 return match;
}
