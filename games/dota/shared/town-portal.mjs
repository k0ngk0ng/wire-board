import {fixed}from "./navigation.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";

const distanceSquared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const inside=(regions,point)=>regions.some(([left,bottom,right,top])=>point.x>=left&&point.x<=right&&point.y>=bottom&&point.y<=top);
const profile=match=>match.data.itemCatalog.I05I.active;

export function townPortalTarget(match,hero,def,order){
 if(order.type==="useTarget"){
  const target=match.units.get(order.target);
  return target?.kind==="structure"&&target.hp>0&&target.team===hero.team?target:null;
 }
 if(order.type!=="usePoint"||!Number.isSafeInteger(order.x)||!Number.isSafeInteger(order.y))return null;
 const point=worldPoint(order.x,order.y);
 let best=null,limit=(def.searchRadius*fixed)**2;
 for(const building of match.structures){
  if(building.hp<=0||building.team!==hero.team||building.removed||building.ancient)continue;
  const native=match.blueprint(building);
  if(def.exclusions.includes(native.type)||native.unitTypes?.includes("ancient")||hasUnitAbility(match,building,def.excludedAbility))continue;
  const gap=distanceSquared(point,building);
  if(gap<limit){best=building;limit=gap;}
 }
 return best;
}

function landing(match,building,point,def){
 const goal=worldPoint(point.x,point.y),dx=goal.x-building.x,dy=goal.y-building.y;
 const squared=dx*dx+dy*dy,length=Math.sqrt(squared);
 const offset=amount=>({
  x:building.x+Math.round((length?dx/length:1)*amount*fixed),
  y:building.y+Math.round((length?dy/length:0)*amount*fixed),
 });
 let destination=goal;
 if(squared>(def.maximumOffset*fixed)**2)destination=offset(def.maximumOffset);
 else if(squared<(def.minimumOffset*fixed)**2)destination=offset(def.centerOffset);
 const {regions,bounds}=match.data.itemCatalog.I0HI.active;
 if(inside(regions,destination))destination=offset(def.regionOffset);
 const [left,bottom,right,top]=bounds;
 return {x:Math.min(right,Math.max(left,destination.x)),y:Math.min(top,Math.max(bottom,destination.y))};
}

const exits=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]];

function openGround(nav,x,y,goal,radius,known){
 const cell=32*fixed;
 const startX=Math.floor(x/cell)+256,startY=Math.floor(y/cell)+256;
 const start=startY*512+startX;
 if(known.has(start))return known.get(start);
 if(!nav.freeCell(startX,startY))return false;
 const visited=new Set([start]),queue=[start];
 let open=false;
 for(let index=0;index<queue.length;index++){
  const current=queue[index],column=current%512,row=Math.floor(current/512);
  const dx=(column-256)*cell+cell/2-goal.x,dy=(row-256)*cell+cell/2-goal.y;
  if(dx*dx+dy*dy>=radius*radius){open=true;break;}
  for(const step of [1,-1,512,-512]){
   const next=current+step,c=next%512,r=Math.floor(next/512);
   if(visited.has(next)||Math.abs(c-column)>1||!nav.freeCell(c,r))continue;
   visited.add(next);queue.push(next);
  }
 }
 for(const value of visited)known.set(value,open);
 return open;
}

function arrivalPoint(match,hero,center,end,def){
 const {nav,unitBodies}=match;
 const [left,bottom,right,top]=match.data.itemCatalog.I0HI.active.bounds;
 const radius=def.maximumOffset*fixed,step=8*fixed;
 const known=new Map();
 let best=null,bestGap=Infinity,nearest=null,nearGap=Infinity;
 unitBodies.invalidate();
 function consider(x,y,exact=false){
  const gap=(x-end.x)**2+(y-end.y)**2;
  if(gap>=bestGap||x<left||x>right||y<bottom||y>top)return;
  if(!exact&&(x-center.x)**2+(y-center.y)**2>radius*radius)return;
  if(!unitBodies.standable(hero,x,y))return;
  for(const [dx,dy]of exits){
   const tx=(Math.round(x/fixed)+dx*64)*fixed,ty=(Math.round(y/fixed)+dy*64)*fixed;
   if(tx<left||tx>right||ty<bottom||ty>top||unitBodies.blocked(hero,x,y,tx,ty))continue;
   let clear=true;
   for(let n=1;n<=8;n++){
    if(!nav.walkable((x+Math.round((tx-x)*n/8))/fixed,(y+Math.round((ty-y)*n/8))/fixed)){clear=false;break;}
   }
   if(!clear)continue;
   if(gap<nearGap){nearest={x,y};nearGap=gap;}
   if(!openGround(nav,tx,ty,end,radius,known))continue;
   best={x,y};bestGap=gap;return;
  }
 }
 consider(end.x,end.y,true);
 if(best)return best;
 const cx=Math.round(end.x/step)*step,cy=Math.round(end.y/step)*step;
 for(let r=0;r<=radius*2+step;r+=step){
  if(best&&(r-step/2)**2>bestGap)break;
  for(let delta=-r;delta<=r;delta+=step){
   consider(cx+r,cy+delta);consider(cx-r,cy+delta);
   if(Math.abs(delta)!==r){consider(cx+delta,cy+r);consider(cx+delta,cy-r);}
  }
 }
 return best??nearest;
}

function localDelay(match,hero,point,def,state){
 if(inside(def.noDelay,point))return def.channelMs;
 let nearby=0;
 for(const player of match.players){
  if(player?.team!==hero.team)continue;
  for(const history of player.skillState?.townPortal?.history??[]){
   if(match.frame<history.until&&distanceSquared(history,point)<(def.historyRadius*fixed)**2)nearby++;
  }
 }
 state.history??=[];
 state.history.push({...point,until:match.frame+ticks(def.historyMs)});
 return nearby?def.concurrentFirstMs+(nearby-1)*def.concurrentStepMs:def.channelMs;
}

function canUse(match,hero,target,def){
 const unit=match.blueprint(hero);
 return Boolean(target&&target.team===hero.team&&target.kind==="structure"&&target.hp>0&&!def.excludedCasters.includes(unit.type??unit.id??hero.key));
}

function use(match,hero,target,event){
 const {itemId,slot,effect:def}=event;
 const point=landing(match,target,event.point,def);
 const state=hero.skillState.townPortal??={};
 const durationMs=localDelay(match,hero,point,def,state);
 const spec={kind:"item",itemId,slot,ability:def.abilityId,target:target.id,durationMs,animation:"spell,channel"};
 if(!match.beginChannel(hero,spec))return;
 const begin=match.frame,until=begin+ticks(durationMs);
 state.active={begin,until,start:{x:hero.x,y:hero.y},center:{x:target.x,y:target.y},end:point,visible:match.visibleTo(1-hero.team,hero)};
 hero.teleport={at:until};
 hero.skillState.nativeIntegers??={};
 hero.skillState.nativeIntegers[def.markerKey]=1;
 match.reveal(hero,point,def.visionRadius,durationMs,{ability:def.abilityId,precise:true});
 for(const ally of match.players){
  if(!ally||ally===hero||ally.team!==hero.team)continue;
  const audience={source:hero.id,itemId,target:target.id,audienceActor:ally.actor};
  match.emit("minimapPing",{...audience,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),durationMs:def.pingMs,color:[255,255,255],extraEffects:false});
  if(ally.hp>0&&distanceSquared(ally,point)<=(def.hintRadius*fixed)**2)match.emit("skillSound",{...audience,key:def.soundKey,global:true,loop:false});
 }
}

function onSpellEndCast(match,hero,event){
 const state=hero.skillState?.townPortal;
 if(!state?.active||event.itemId!=="I05I")return;
 const {start,center,end}=state.active,def=profile(match);
 delete state.active;
 delete hero.teleport;
 hero.skillState.nativeIntegers[def.markerKey]=2;
 const completed=event.completed&&hero.hp>0;
 state.ending={start,end,begin:match.frame,until:match.frame+ticks(def.deathMs),completed};
 if(!completed)return;
 state.ending.departure={x:hero.x,y:hero.y};
 match.killTreesInSquare(end.x,end.y,def.treeRadius);
 const position=arrivalPoint(match,hero,center??end,end,def);
 if(!position){state.ending.completed=false;return;}
 state.ending.landing=position;
 match.forcePosition(hero,position.x,position.y);
}

function onTick(match,hero){
 const state=hero.skillState?.townPortal;
 if(!state)return;
 if(state.ending?.until<=match.frame)delete state.ending;
 if(state.history?.[0]?.until<=match.frame)state.history=state.history.filter(row=>row.until>match.frame);
 if(!state.active&&!state.ending&&!state.history?.length)delete hero.skillState.townPortal;
}

function visuals(match){
 const rows=[];
 for(const hero of match.units.values()){
  const state=hero.skillState?.townPortal;
  if(!state?.active&&!state?.ending)continue;
  const def=profile(match),color=def.colors[hero.playerColor??match.hero(hero.ownerActor)?.playerColor];
  if(!color)continue;
  const prefix="town-portal:"+hero.id+":";
  function effect(name,point,model,sequence,begin,until,loop=false){
   if(match.frame>=until)return;
   rows.push({kind:"ground",source:hero.id,key:prefix+name+":"+begin,itemId:"I05I",...point,model,sequence,begin,until,loop,height:0});
  }
  const travel=state.active;
  if(travel){
   const {start,end,begin,until}=travel,transition=until-ticks(def.channelMs);
   const delayed=match.frame<transition,sequence=delayed?"standwhite":"stand",at=delayed?begin:transition;
   const splat=match.data.itemCatalog.I06B.active.ubersplat,createColor=[...splat.createColor];
   createColor[3]=Math.min(255,Math.round(createColor[3]*(match.frame-begin)*50000/Math.max(1,splat.birthUs)));
   rows.push({kind:"ubersplat",source:hero.id,key:prefix+"splat:"+begin,itemId:"I05I",...start,ubersplat:splat.id,createdAtUs:begin*50000,createColor,forcePaused:splat.forcePaused,noBirthTime:splat.noBirthTime,renderAlways:splat.renderAlways&&travel.visible,finishedAtUs:null});
   effect("origin",start,def.origin,sequence,at,until,true);
   effect("portal",end,color.portal,sequence,at,until,true);
  }
  if(state.ending){
   const {begin,until,start,end,completed,departure}=state.ending;
   effect("origin-end",start,def.origin,"death",begin,until);
   effect("portal-end",end,color.portal,"death",begin,until);
   if(completed){
    effect("departure",departure,def.departure,"stand",begin,begin+ticks(def.departureMs));
    effect("arrival",state.ending.landing??end,color.arrival,"birth",begin,begin+ticks(def.arrivalMs));
   }
  }
 }
 return rows;
}

export const townPortal={canUse,use,onSpellEndCast,onTick,visuals};
