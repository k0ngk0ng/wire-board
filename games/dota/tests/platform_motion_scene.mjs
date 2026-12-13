import {fixed}from "../shared/navigation.mjs";
import {UnitBodies}from "../shared/unit-bodies.mjs";
import {DotaMovement}from "../shared/movement.mjs";

export function rangeSamples(enemies){
 const origin={id:1,team:0,kind:"hero",x:-703*fixed+4,y:695*fixed-3,hp:900};
 const unit=(id,x,y,team=1,kind="creep")=>({id,x:x+origin.x,y:y+origin.y,team,kind,hp:100});
 const extras=[origin,unit(4,0,0,0),unit(3,0,0,-1,"structure"),unit(2,0,0),unit(7,fixed,0),unit(5,-fixed,0),unit(6,0,-fixed,1,"hero")];
 const match={units:new Map(extras.map(u=>[u.id,u]))};
 const rows=[];
 const inspect=(radius,buildings=true)=>{
  const result=enemies.call(match,origin,radius,buildings);
  if(result.some(u=>match.units.get(u.id)!==u))throw Error("lost target identity");
  rows.push(result.map(u=>u.id));
 };
 inspect(0);inspect(1);inspect(1,false);
 const changed=extras[3];
 for(const props of [{hp:0},{hp:1,team:0},{team:-1},{team:1,kind:"structure"},{kind:"summoned",x:origin.x-2*fixed},{x:origin.x}]){
  Object.assign(changed,props);
  inspect(1,false);
 }
 match.units.delete(changed.id);
 inspect(0);
 match.units.set(changed.id,changed);
 inspect(0);
 for(const radius of [1,5,125,650,1250,8192]){
  for(const sign of [-1,1])for(const offset of [-1,0,1]){
   changed.x=origin.x+sign*(radius*fixed+offset);changed.y=origin.y;
   inspect(radius);inspect(radius+0.5);
   changed.x=origin.x+sign*(radius*fixed-1);
   changed.y=origin.y+Math.floor(Math.sqrt((radius*fixed+128)**2-(radius*fixed-1)**2))+offset;
   inspect(radius);
  }
 }
 match.units.clear();
 let seed=552521;
 function random(bound){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%bound;}
 for(let id=100;id<400;id++)match.units.set(id,unit(id,random(3800*fixed)-1900*fixed,random(3800*fixed)-1900*fixed,random(3)-1,["hero","creep","structure","proxy","neutral","summoned"][random(6)]));
 for(let i=0;i<90;i++){
  const target=match.units.get(random(300)+100);
  target.x=origin.x+random(200*fixed);target.hp=i%3;
  inspect(random(2000),i%2===0);
 }
 changed.x=origin.x+0.5;changed.y=origin.y;
 match.units.set(changed.id,changed);
 inspect(1);
 match.units.delete(changed.id);
 inspect(1);
 return rows;
}

export function motionSamples(grid,BodyIndex=UnitBodies){
 const nav=new DotaMovement(grid);
 const original=nav.cells.slice();
 const results=[];
 let seed=314159;
 function random(bound){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%bound;}
 const body=(id,x,y,radius=24,flags={})=>({id,x,y,radius,hp:100,kind:"creep",...flags});
 function start(units){
  const match={frame:90,nav,units:new Map(units.map(u=>[u.id,u])),blueprint:u=>({movementType:u.movementType??"foot"})};
  const index=new BodyIndex(match);
  return {match,index};
 }
 function move(index,u,tx,ty){
  index.move(u,tx,ty);
  return [u.x,u.y,u.skillState?.bodyMotion?.blockedFrames??null];
 }
 function sample(name,...values){results.push([name,...values]);}
 nav.cells.fill(0);
 for(const direction of [-1,1])for(const id of [2,3])for(const x of [-128*fixed-1,-1,0,128*fixed])for(const gap of [-1,0,1]){
  const u=body(id,x,-fixed),v=body(10,x+direction*(56*fixed+gap),-fixed);
  const {index}=start([u,v]);
  const before=index.standable(u,x+direction*8*fixed,-fixed);
  const after=move(index,u,x+direction*8*fixed,-fixed);
  sample("tangent",direction,id,x,gap,before,after);
 }
 for(const radius of [1,8,16,24,48,137]){
  const u=body(1,0,0),v=body(2,0,0,radius);
  const {index,match}=start([u,v]);
  const steps=[move(index,u,1234,2048)];
  for(const flags of [{hp:0},{hp:1,pathingDisabled:true},{pathingDisabled:false,movementType:"fly"},{movementType:"foot",skillState:{unitCollisionPhasingUntil:91}},{kind:"structure"},{kind:"proxy"},{kind:"hero",radius:8}]){
   Object.assign(v,flags,{x:u.x+10*fixed,y:u.y});
   steps.push(move(index,u,u.x+12*fixed,u.y));
  }
  match.frame++;
  steps.push(move(index,u,u.x+12*fixed,u.y));
  v.x=600*fixed;v.y=0;index.update(v);
  steps.push(move(index,u,u.x+12*fixed,u.y));
  sample("changed",radius,steps,index.routeAround(u,[300*fixed,50*fixed]));
 }
 for(const dx of [-65536,-4097,-4096,-1025,-512,-1,0,1,512,1025,4096,4097,65536]){
  const u=body(1,0,0);
  const {index}=start([u,body(2,16*fixed,0)]);
  sample("rounding",dx,move(index,u,dx,-Math.round(dx/2)),move(index,u,u.x,u.y),index.routeAround(u,[u.x+dx,u.y+dx]));
 }
 for(const id of [1,2])for(const side of [-1,1])for(const mode of ["ring","wall","gate","heap","empty","enclosed"]){
  const u=body(id,-64*fixed,-128*fixed);
  const units=[u];
  if(mode==="ring")for(let i=0;i<16;i++)units.push(body(i+10,u.x+Math.round(76*fixed*Math.cos(i*Math.PI/8)),u.y+Math.round(76*fixed*Math.sin(i*Math.PI/8)),12));
  if(mode==="wall"||mode==="gate")for(let i=-11;i<=11;i++)if(i!==3||mode!=="gate")units.push(body(i+22,u.x+64*side*fixed,u.y+32*fixed*i,8));
  if(mode==="heap")for(let i=0;i<36;i++)units.push(body(i+10,u.x+(random(570)-246)*fixed,u.y+(random(500)-250)*fixed,6+random(9)));
  if(mode==="enclosed")for(const [dx,dy]of [[0,0],[2,0],[2,1],[2,-1],[0,1],[0,-1],[1,1],[1,-1]])units.push(body(units.length+20,u.x+side*(252+dx*32)*fixed,u.y+dy*32*fixed,8));
  const {index}=start(units);
  const end=[u.x+900*side*fixed,u.y+300];
  const path=index.routeAround(u,end);
  const keep=JSON.stringify(path);
  const moves=[];
  for(let n=0;n<6;n++)moves.push(move(index,u,u.x+12*side*fixed,u.y));
  const other=index.routeAround(u,[end[0],end[1]+fixed]);
  if(keep!==JSON.stringify(path))throw Error("route reused");
  sample("layout",mode,id,side,path,moves,other);
 }
 for(let i=0;i<280;i++){
  const x=random(15500)*fixed-7750*fixed+random(256),y=random(15500)*fixed-7750*fixed+random(256);
  const u=body(i+1,x,y,[8,12,16,24,36][random(5)],{skillState:i%17?{}:{unitCollisionPhasingUntil:91}});
  const units=[u];
  for(let j=0;j<18;j++){
   const extra=body(1000+j,x+random(280*fixed)-140*fixed,y+random(280*fixed)-140*fixed,4+random(36));
   if(j===0)extra.movementType="fly";
   if(j===1)extra.kind="structure";
   if(j===2)extra.kind="proxy";
   units.push(extra);
  }
  const {index,match}=start(units);
  if(i%40===0)nav.cells.set(i%80?original:new Uint8Array(original.length));
  const trials=[];
  for(let j=0;j<6;j++){
   trials.push(move(index,u,u.x+random(48*fixed)-24*fixed,u.y+random(48*fixed)-24*fixed));
   if(j===2)match.frame++;
   if(j===4)index.invalidate();
  }
  const target=[x+random(490*fixed)-245*fixed,y+random(490*fixed)-245*fixed];
  const path=index.routeAround(u,target);
  u.route=[target];u.cursor=0;u.skillState.bodyMotion={blockedFrames:6,nextPath:0};
  index.repath(u);
  sample("random",i,trials,path,u.route,u.cursor,u.skillState.bodyMotion);
 }
 nav.cells.set(original);
 for(const s of [-1,1])for(const d of [-1,0,1]){
  const x=s*(8168*fixed+d),u=body(5,x,0);
  const {index}=start([u]);
  sample("world",s,d,move(index,u,x+s*100,-1),index.routeAround(u,[0,0]));
 }
 nav.cells.fill(0);
 for(const mode of ["near","closed","phased","clear"]){
  nav.cells.fill(mode==="closed"?2:0);
  const u=body(3,0,0,24,mode==="phased"?{skillState:{unitCollisionPhasingUntil:91}}:{});
  const {index}=start([u,body(4,50*fixed,0,12.5)]);
  const path=index.routeAround(u,[mode==="near"?1:64*fixed,0]);
  sample("refresh",mode,index.frame,path);
 }
 nav.cells.fill(0);
 const u=body(5,0,0),v=body(6,100*fixed,0);
 const {index}=start([u,v]);
 const paths=[index.routeAround(u,[300*fixed,0])];
 for(const change of [2,0]){
  for(let n=-6;n<=6;n++)nav.cells[(256+n)*512+260]=change;
  paths.push(index.routeAround(u,[300*fixed,0]));
 }
 sample("topology",paths);
 return results;
}
