import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {UnitBodies}from "../shared/unit-bodies.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/body-motion-scale/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const raw=await readFile(new URL("assets/combat.json",base));
const data=JSON.parse(raw);
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const sha=body=>createHash("sha256").update(body).digest("hex");
const teams=[0,1,0,1,0,1,0,1,0,1];
const report={passed:false,ruleVersion,combat:sha(raw),frames:0,comparisons:0,orders:0,checks:0,routes:0,allocations:0};
function hit(unit,ax,ay,bx,by,allowExit){
 if(this.phased(unit))return false;
 const r=Math.round(unit.radius*fixed),dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy;
 for(const other of this.match.units.values()){
  if(other===unit||other.kind==="structure"||other.kind==="proxy"||other.hp<=0||other.pathingDisabled||other.radius<=0||
     this.phased(other)||this.match.blueprint(other).movementType==="fly")continue;
  const distanceSquared=(r+Math.round(other.radius*fixed))**2;
  const x=other.x-ax,y=other.y-ay,dot=x*dx+y*dy;
  if(allowExit&&x*x+y*y<distanceSquared&&dot<=0)continue;
  const along=Math.min(length,Math.max(0,dot));
  const cx=length?Math.round(ax+dx*along/length):ax;
  const cy=length?Math.round(ay+dy*along/length):ay;
  if((cx-other.x)**2+(cy-other.y)**2<distanceSquared)return true;
 }
 return false;
}
class Reference extends UnitBodies{
 blocked(unit,x,y,nx,ny){report.checks++;return hit.call(this,unit,x,y,nx,ny,true);}
 standable(unit,x,y){return this.match.nav.walkable(x/fixed,y/fixed)&&!hit.call(this,unit,x,y,x,y,false);}
}
const match=DotaMatch.open(grid,data,"duel",{playerTeams:teams});
const other=DotaMatch.open(grid,data,"duel",{playerTeams:teams});
other.unitBodies=new Reference(other);
function command(actor,type,arg,fields={}){
 const b=encodeOperation({actor,type,arg,frame:match.frame+2,sequence:match.sequences[actor]+1,...fields});
 for(const m of [match,other])assert(m.apply(decodeOperation(b)));
 report.orders++;
}
function compare(){
 assert.equal(match.checksum(),other.checksum(),"frame "+match.frame);
 const positions=m=>[...m.units.values()].map(u=>[u.id,u.x,u.y,u.cursor,u.route]);
 assert.deepEqual(positions(match),positions(other));
 report.frames++;
}
function advance(frames){
 for(let i=0;i<frames;i++){
  match.advance();other.advance();compare();
 }
}
try{
 for(const m of [match,other])m.advance(1196);
 for(const actor of teams.keys())command(actor,"pick",actor);
 advance(5);
 const a=match.hero(0),b=match.hero(1),bodies=match.unitBodies;
 const restore=match.checkpoint();
 const r=(a.radius+b.radius)*fixed;
 for(const origin of [-256,-128,-1,0,1,128,256]){
  for(const sign of [-1,1])for(const delta of [-1,0,1]){
   a.x=origin*fixed;a.y=-origin*fixed;
   b.x=a.x+r+delta;b.y=a.y;
   bodies.invalidate();
   for(const [dx,dy]of [[0,0],[-fixed,0],[fixed,0],[sign*8*fixed,16*fixed],[sign*178*fixed,0],[0,sign*fixed]]){
    const args=[a,a.x,a.y,a.x+dx,a.y+dy];
    assert.equal(bodies.blocked(...args),hit.call(bodies,...args,true));report.comparisons++;
   }
   assert.equal(bodies.standable(a,a.x,a.y),match.nav.walkable(a.x/fixed,a.y/fixed)&&!hit.call(bodies,a,a.x,a.y,a.x,a.y,false));
   report.comparisons++;
  }
 }
 a.x=0;a.y=0;b.x=r;b.y=0;
 bodies.invalidate();bodies.refresh();
 const probe=()=>bodies.blocked(a,0,0,fixed,0);
 assert(probe());
 b.skillState.unitCollisionPhasingUntil=match.frame+1;assert(!probe());
 delete b.skillState.unitCollisionPhasingUntil;assert(probe());
 b.hp=0;assert(!probe());b.hp=b.maxHp;
 b.x=500*fixed;bodies.update(b);assert(!probe());
 match.restore(restore);
 for(const m of [match,other]){
  const origin=[-4800,-5400];
  for(const [index,hero]of m.players.entries()){
   assert(m.forcePosition(hero,(origin[0]+index%5*52)*fixed,(origin[1]+Math.floor(index/5)*52)*fixed));
   hero.idleAggro=false;
  }
  m.unitBodies.invalidate();
  m.vision.update(m,true);
 }
 const route=bodies.routeAround;
 bodies.routeAround=function(...args){report.routes++;return route.apply(this,args);};
 for(const actor of teams.keys())command(actor,"move",0,{x:-4250,y:-5200});
 advance(64);
 for(const m of [match,other])m.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 advance(40);
 assert(report.checks>100&&report.routes>0);
 const original=globalThis.Set;
 bodies.refresh();
 const unit=match.hero(0);
 try{
  globalThis.Set=class ProbeSet extends original{constructor(...args){super(...args);report.allocations++;}};
  for(let i=0;i<100;i++)bodies.blocked(unit,unit.x,unit.y,unit.x+fixed,unit.y);
 }finally{globalThis.Set=original;}
 report.checksum=match.checksum();
 assert.equal(report.allocations,0);
 report.passed=true;
}catch(error){report.error=error.stack;}
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));assert(report.passed);
