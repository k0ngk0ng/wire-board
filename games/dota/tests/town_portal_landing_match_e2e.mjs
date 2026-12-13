import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/landing/",base);
await mkdir(out,{recursive:true});
const read=key=>readFile(new URL("assets/"+key,base));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file)),original=grid.slice();
const report={passed:false,nativeRuntimeObserved:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failures:[],operations:0,checkpoints:0,replayFrames:0,corrected:0,maxBytes:0};
const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,0,1]});
for(const [actor,key]of ["sven","sniper","axe","slark","lina"].entries())assert(match.pick(actor,heroes.indexOf(key)));
for(const u of match.units.values()){
 u.idleAggro=false;u.order={type:"hold"};u.nextAttack=99999;
}
for(const [i,hero]of match.players.entries()){
 Object.assign(hero,worldPoint(-700+160*i,720));
 hero.inventory[0]=match.itemRules.newEntry("I05I",0);match.syncInventory(hero);hero.mana=hero.maxMana;
}
match.unitBodies.invalidate();match.vision.update(match,true);match.advance(5);
const saved=match.checkpoint(),pos=u=>({x:u.x,y:u.y}),gap=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const directions=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]];
function send(m,hero,type,fields={}){
 const packet=encodeOperation({type,actor:hero.actor,sequence:m.sequences[hero.actor]+1,frame:m.frame+1,arg:0,...fields});
 assert(packet.byteLength<=20);
 report.operations++;report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 assert(m.apply(decodeOperation(packet)));m.advance();
 assert(!m.events.some(e=>e.kind==="rejected"&&e.actor===hero.actor&&e.frame===m.frame));
}
function peer(m){
 const other=new DotaMatch(grid,data,"duel");
 other.restore(JSON.parse(JSON.stringify(m.checkpoint())));report.checkpoints++;assert.equal(other.checksum(),m.checksum());
 return other;
}
function replay(m,count){
 const other=peer(m),cursor=m.eventId;
 for(let i=0;i<count;i++){other.advance();m.advance();assert.equal(other.checksum(),m.checksum());report.replayFrames++;}
 assert.deepEqual(other.events,m.events.filter(e=>e.n>cursor));
 assert.deepEqual(heroVisuals(other),heroVisuals(m));
}
function scenario(name,id,run){
 try{
  match.restore(saved);
  const target=match.structures.find(u=>u.key===id);
  assert(target);
  const result=run(match,match.hero(target.team),target);
  report.cases.push({name,id,...result});
 }catch(error){report.failures.push({name,id,error:error.stack.slice(0,630)});}
}
function issue(m,h,t,dx=null,dy=0){
 if(dx===null)send(m,h,"useTarget",{target:t.id});
 else send(m,h,"usePoint",{x:t.x/fixed+dx,y:t.y/fixed+dy});
 const state=h.skillState.townPortal.active;
 assert.equal(h.skillState.channel.target,t.id);assert.equal(state.until,h.teleport.at);
 assert.deepEqual(pos(h),state.start);
 const destination=state.end;
 assert(m.reveals.some(v=>v.ability==="A1R5"&&v.source===h.id&&v.x===destination.x&&v.y===destination.y));
 return structuredClone(state);
}
function exit(m,h){
 for(const [dx,dy]of directions){
  const at={x:Math.round(h.x/fixed)+dx*64,y:Math.round(h.y/fixed)+dy*64};
  if(!m.nav.walkable(at.x,at.y)||m.unitBodies.blocked(h,h.x,h.y,at.x*fixed,at.y*fixed))continue;
  const route=m.nav.routeFor(h,at.x,at.y,m.blueprint(h));
  if(route.length===1&&route[0][0]===at.x*fixed&&route[0][1]===at.y*fixed)return at;
 }
 return null;
}
function verify(m,h,t,state){
 const {end,start}=state;
 const ending=h.skillState.townPortal.ending;
 assert(ending.completed);assert.deepEqual(ending.end,end);
 assert(m.unitBodies.standable(h,h.x,h.y),"blocked at "+JSON.stringify(pos(h)));
 assert(gap(t,h)<=(575*fixed)**2+2*575*fixed,"outside spell radius");
 const [left,bottom,right,top]=data.itemCatalog.I0HI.active.bounds;
 assert(h.x>=left&&h.x<=right&&h.y>=bottom&&h.y<=top);
 const away=exit(m,h);assert(away,"no legal first movement");
 const visuals=heroVisuals(m).filter(v=>v.itemId==="I05I"&&v.source===h.id);
 assert(visuals.some(v=>v.model?.includes("teleportto_delayedversion")&&v.sequence==="death"&&gap(v,end)===0));
 assert(visuals.some(v=>v.model?.includes("teleporttarget_")&&gap(v,h)===0));
 assert(visuals.some(v=>v.model?.includes("massteleportcaster")&&gap(v,start)===0));
 const landing=pos(h);
 assert.deepEqual(ending.landing,landing);
 if(gap(end,h)>0)report.corrected++;
 send(m,h,"move",away);assert(gap(h,landing)>0,"first movement tick");
 m.advance(8);assert(gap(h,landing)>=(55*fixed)**2,"could not leave portal");
 return {end,landing,away,adjustmentFixed256:Math.round(Math.sqrt(gap(landing,end)))};
}
for(const s of match.structures)scenario("building-"+s.role,s.key,(m,h,t)=>{
 const state=issue(m,h,t);m.advance(59);assert.deepEqual(pos(h),state.start);m.advance();
 const result=verify(m,h,t,state);
 if(["I80","C00"].includes(t.key))assert.deepEqual(result.landing,result.end);
 if(["IZ0","C80"].includes(t.key))assert.equal(result.landing.x,t.x+152*fixed);
 return result;
});
for(const [i,[x,y]]of directions.entries())for(const offset of [50,119,120,121,240,575,576]){
 scenario("direction-"+i+"-"+offset,"I80",(m,h,t)=>{
  const state=issue(m,h,t,x*offset,y*offset);m.advance(59);replay(m,1);
  const result=verify(m,h,t,state);
  if(i<4&&offset<=240){
   const n=Math.max(120,offset);
   assert.deepEqual(result.landing,{x:t.x+x*n*fixed,y:t.y+y*n*fixed});
  }
  return result;
 });
}
for(const delta of [-1,0,1])for(const actor of [0,3]){
 scenario("body-edge-"+actor+"-"+delta,"I80",(m,owner,t)=>{
  const h=m.hero(actor),other=m.hero(2);
  const state=issue(m,h,t,240);
  m.advance(39);
  Object.assign(other,{x:state.end.x+(h.radius+other.radius)*fixed+delta,y:state.end.y});
  m.unitBodies.invalidate();assert.equal(m.unitBodies.standable(h,state.end.x,state.end.y),delta>=0);
  replay(m,20);assert.deepEqual(pos(h),state.start);replay(m,1);
  assert.equal(gap(h,state.end)>0,delta<0);assert(gap(h,other)>=((h.radius+other.radius)*fixed)**2);
  return verify(m,h,t,state);
 });
}
for(const mode of ["occupied","departed","phased","death","twin"]){
 scenario("arrival-"+mode,"I80",(m,h,t)=>{
  const a=m.hero(2),state=issue(m,h,t,240);
  Object.assign(a,state.end);m.unitBodies.invalidate();assert(!m.unitBodies.standable(h,a.x,a.y));
  replay(m,30);
  if(mode==="departed")a.y+=200*fixed;
  if(mode==="phased")a.skillState.unitCollisionPhasingUntil=m.frame+60;
  if(mode==="death")m.killNoReward(h,a,"fixture");
  if(mode==="twin"){Object.assign(m.hero(3),{x:a.x-48*fixed,y:a.y});Object.assign(m.hero(4),{x:a.x,y:a.y+48*fixed});}
  m.unitBodies.invalidate();replay(m,30);
  const blocked=mode==="occupied"||mode==="twin";
  assert.equal(gap(h,state.end)>0,blocked);
  if(blocked)assert(gap(h,state.end)<=(56*fixed)**2);
  return verify(m,h,t,state);
 });
}
scenario("simultaneous-home","PQ",(m,h,t)=>{
 const team=[h,m.hero(2),m.hero(3)];
 for(const u of team){
  const op=decodeOperation(encodeOperation({actor:u.actor,type:"useTarget",arg:0,target:t.id,frame:m.frame+1,sequence:m.sequences[u.actor]+1}));
  assert(m.apply(op));report.operations++;
 }
 m.advance();const states=team.map(u=>structuredClone(u.skillState.townPortal.active));
 assert(states.every(s=>s.until===m.frame+60&&gap(s.end,states[0].end)===0));
 replay(m,59);replay(m,1);const landed=peer(m);
 const points=team.map(pos);
 for(const [i,u]of team.entries()){
  for(const v of team)if(u!==v)assert(gap(u,v)>=((u.radius+v.radius)*fixed)**2);
  const copy=peer(landed);verify(copy,copy.hero(u.actor),t,states[i]);
 }
 return {points};
});
function block(m,at,shape){
 return m.destructibles.createTemporary(shape,{source:m.hero(2).id,...at,durationMs:12000,variation:0,scaleBasisPoints:shape.scaleBasisPoints,facingMilliDegrees:270000});
}
for(const kind of ["tree","fissure","sealed","interrupt"]){
 scenario(kind,"I80",(m,h,t)=>{
  const state=issue(m,h,t,288),{end}=state;
  m.advance(40);
  const tree=block(m,end,data.abilities.A21E.tree);
  const outside=block(m,{x:end.x,y:end.y+240*fixed+1},data.abilities.A21E.tree);
  const wall=kind==="fissure"?block(m,end,data.abilities.A0SK.wall):null;
  if(kind==="sealed"){
   for(let y=-2;y<=2;y++)for(let x=-2;x<=2;x++)if(Math.max(Math.abs(x),Math.abs(y))===2)block(m,{x:end.x+x*64*fixed,y:end.y+y*64*fixed},data.abilities.A0SK.wall);
  }
  if(kind==="interrupt"){
   for(const other of m.players)if(h.team!==other.team)Object.assign(other,worldPoint(4000,3000+200*other.actor));
   m.unitBodies.invalidate();send(m,h,"stop");replay(m,20);assert(m.destructibles.alive(tree));assert.deepEqual(pos(h),state.start);return;
  }
  replay(m,19);assert(m.destructibles.alive(tree));assert(!m.nav.walkable(end.x/fixed,end.y/fixed));replay(m,1);
  assert(!m.destructibles.alive(tree));assert(m.destructibles.alive(outside));
  if(wall)assert(m.destructibles.alive(wall));
  if(kind==="sealed")assert(gap(h,end)>=(160*fixed)**2,"enclosed gap");
  if(kind==="tree")assert.deepEqual(pos(h),end);
  return verify(m,h,t,state);
 });
}
assert.deepEqual(grid,original);
report.passed=!report.failures.length;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,passedCount:report.cases.length,failures:report.failures.length,examples:report.failures.slice(0,2),replay:report.replayFrames,operations:report.operations,corrected:report.corrected}));
assert(report.passed);
