import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";

const distanceSquared=(unit,x,y)=>(unit.x-x)**2+(unit.y-y)**2;
const fromHome=(unit,x=unit.x,y=unit.y)=>(x-unit.originX)**2+(y-unit.originY)**2;
const profile=(match,unit)=>unit.kind==="roshan"?match.data.roshan:match.data.neutralCamps.guard??match.data.roshan;
const native=unit=>unit.team===-1&&(unit.kind==="roshan"||unit.kind==="neutral"&&unit.neutralKind==="camp");
const guardKey=unit=>unit.kind==="roshan"?"roshanGuard":"neutralGuard";
const state=unit=>unit.skillState?.[guardKey(unit)];

function guard(unit){
 unit.skillState??={};
 return unit.skillState[guardKey(unit)]??={returning:false,guardAt:null};
}

function vacantHome(match,unit){
 const {originX:x,originY:y}=unit;
 if(match.unitBodies.standable(unit,x,y))return {x,y};
 let best=null,score=Infinity,walk=Infinity;
 const step=16*fixed;
 for(let r=step;r<=192*fixed&&r*r<=score;r+=step){
  for(let dy=-r;dy<=r;dy+=step)for(let dx=-r;dx<=r;dx+=step){
   if(Math.max(Math.abs(dx),Math.abs(dy))!==r)continue;
   const px=x+dx,py=y+dy,gap=dx*dx+dy*dy,approach=distanceSquared(unit,px,py);
   if(gap>score||gap===score&&approach>=walk||!match.unitBodies.standable(unit,px,py))continue;
   best={x:px,y:py};score=gap;walk=approach;
  }
 }
 return best;
}

export function placeCampUnit(match,unit){
 if(!native(unit)||unit.kind!=="neutral")return;
 const point=vacantHome(match,unit);
 if(point){
  unit.x=unit.originX=point.x;
  unit.y=unit.originY=point.y;
 }
 match.unitBodies.update(unit);
}

function attackable(match,unit,target){
 return target&&target.hp>0&&!target.hidden&&!target.removed&&target.team>=0&&match.units.get(target.id)===target&&
  match.canAttack(unit,target)&&(!match.isInvisible(target)||match.detectedTo(unit.team,target));
}

function visible(match,unit,target){
 return match.vision.canSee(unit,target,match.sight(unit));
}

export function neutralAcquisition(match,unit,target){
 if(!native(unit))return true;
 const reach=unit.kind==="roshan"?match.data.roshan.acquireRange:match.blueprint(unit).acquireRange??300;
 return !state(unit)?.returning&&distanceSquared(unit,target.x,target.y)<=(reach*fixed)**2&&attackable(match,unit,target)&&visible(match,unit,target);
}

function remember(unit,target){
 const current=guard(unit);
 current.seen=target.id;
 current.x=Math.round(target.x/fixed);
 current.y=Math.round(target.y/fixed);
 if(unit.route.length&&unit.cursor>=unit.route.length)unit.nextPath=0;
}

function retaliate(match,unit,attacker,direct){
 if(unit.hp<=0||state(unit)?.returning||!attackable(match,unit,attacker)||!visible(match,unit,attacker))return;
 const current=guard(unit);
 if(direct&&current.guardAt!==null)current.guardAt=match.frame;
 const target=match.units.get(unit.target);
 const reach=(match.blueprint(unit).range??0);
 const threatened=direct&&unit.kind==="neutral"&&!unit.windup&&unit.order?.type!=="attack"&&
  target&&target!==attacker&&distanceSquared(unit,target.x,target.y)>((reach+target.radius)*fixed)**2&&
  distanceSquared(unit,attacker.x,attacker.y)<=((reach+attacker.radius)*fixed)**2;
 if(threatened||!target||!attackable(match,unit,target)||!visible(match,unit,target)){
  if(current.searching){match.clearOrder(unit);delete current.searching;}
  unit.nextPath=0;
  unit.target=attacker.id;
  remember(unit,attacker);
 }
}

export function provokeNeutral(match,unit,attacker){
 if(!native(unit)||unit.hp<=0||attacker.team<0)return;
 retaliate(match,unit,attacker,true);
 if(unit.kind==="roshan")return;
 const span=((match.data.neutralCamps.guard?.helpRadius??600)*fixed)**2;
 for(const ally of match.units.values()){
  if(ally===unit||ally.kind!=="neutral"||!native(ally)||ally.hp<=0||distanceSquared(unit,ally.x,ally.y)>span)continue;
  retaliate(match,ally,attacker,false);
 }
}

function walkHome(match,unit){
 const current=guard(unit);
 if(fromHome(unit)===0){
  match.clearOrder(unit);
  delete unit.skillState[guardKey(unit)];
  return;
 }
 if(current.pathingEpoch===match.nav.epoch&&unit.order?.type==="move"&&(unit.cursor<unit.route.length||unit.nextPath>match.frame))return;
 let point={x:unit.originX,y:unit.originY};
 if(unit.kind==="neutral"&&match.nav.walkable(point.x/fixed,point.y/fixed)){
  point=vacantHome(match,unit)??point;
  if(unit.x===point.x&&unit.y===point.y){
   match.clearOrder(unit);
   current.returning=false;
   current.restX=unit.x;current.restY=unit.y;
   return;
  }
 }
 const x=point.x/fixed,y=point.y/fixed;
 unit.order={type:"move",x,y};
 match.go(unit,x,y);
 unit.nextPath=match.frame+15;
 current.pathingEpoch=match.nav.epoch;
}

function disengage(match,unit){
 match.clearOrder(unit);
 const current=guard(unit);
 current.returning=true;
 current.guardAt=null;
 delete current.seen;
 delete current.searching;
 walkHome(match,unit);
}

export function updateNeutralGuard(match,unit){
 if(!native(unit))return;
 const current=state(unit),away=fromHome(unit);
 if(current?.returning){walkHome(match,unit);return;}
 const rule=profile(match,unit);
 if(away>(rule.maxGuardDistance*fixed)**2){disengage(match,unit);return;}
 const id=unit.windup?.target??(unit.order?.type==="attack"?unit.order.target:unit.target||current?.searching);
 if(!id){
  if(current?.restX===unit.x&&current.restY===unit.y)return;
  if(away&&!unit.order||current)disengage(match,unit);
  return;
 }
 if(away>=(rule.guardDistance*fixed)**2)guard(unit).guardAt??=match.frame;
 const guardAt=state(unit)?.guardAt;
 if(Number.isSafeInteger(guardAt)&&match.frame-guardAt>=ticks(rule.guardReturnMs)){disengage(match,unit);return;}
 const target=match.units.get(id);
 if(!attackable(match,unit,target)){disengage(match,unit);return;}
 if(visible(match,unit,target)){
  if(current?.searching){
   match.clearOrder(unit);delete current.searching;unit.target=id;
  }
  remember(unit,target);
  return;
 }
 if(current?.seen!==id||current.searching&&unit.cursor>=unit.route.length){disengage(match,unit);return;}
 if(!current.searching){
  match.clearOrder(unit);
  current.searching=id;
  unit.order={type:"move",x:current.x,y:current.y};
  match.go(unit,current.x,current.y);
 }
}

export function allowNeutralStep(match,unit,x,y){
 if(!native(unit)||state(unit)?.returning||fromHome(unit,x,y)<=(profile(match,unit).maxGuardDistance*fixed)**2)return true;
 disengage(match,unit);
 return false;
}
