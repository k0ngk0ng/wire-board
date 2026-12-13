import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,spawn}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/fountain-placement/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const script=await readFile(new URL("cache/war3map.j",base));
assert.equal(digest(script),"0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347");
const text=script.toString("latin1").replaceAll("\r","\n");
const rectangles=["O4","S3"].map(id=>{
 const pattern=new RegExp("set "+id+"=Rect\\((.*?)\\)");
 const rect=pattern.exec(text)[1].split(",").map(Number);
 assert(rect.every(Number.isSafeInteger));
 assert(text.includes("GetRectCenterX("+id+"),GetRectCenterY("+id+")"));
 return rect;
});
const centers=rectangles.map(([x,y,r,t])=>[(x+r)/2,(t+y)/2]);
assert.deepEqual(centers,spawn);
assert.deepEqual(centers,data.rules.buyback.respawnCenters);
const report={passed:false,ruleVersion,combat:digest(raw),script:digest(script),rectangles,operations:0,maxBytes:0,checks:0,cases:[],failures:[],nativeRuntimeObserved:false};
const teams=[0,0,1,0,1,1,0,1,0,1],keys=["sven","sniper","skeletonKing","lich","luna","warlock","zeus","axe","vengefulSpirit","lina"];
const xy=u=>[u.x,u.y];
const position=u=>xy(u).map(q=>q/fixed);
const match=(layout=teams,mode="duel")=>DotaMatch.open(grid,data,mode,{playerTeams:layout,selection:"ap",preparationSeconds:30});
function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(e){report.failures.push({name,error:e.stack.slice(0,620)});}
}
function send(m,actor,type,fields={},delay=1){
 const bytes=encodeOperation({...fields,type,actor,frame:m.frame+delay,sequence:m.sequences[actor]+1});
 assert(m.apply(decodeOperation(bytes)));
 report.operations++;report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);
}
function layout(m){
 const result=[];
 for(const hero of m.players){
  if(!hero||hero.hp<=0)continue;
  const [x,y]=position(hero),[left,base,right,top]=rectangles[hero.team];
  assert(left<=x&&x<=right&&base<=y&&y<=top,"outside "+hero.key);
  assert(m.nav.walkable(x,y));
  assert(!hero.pathingDisabled&&!m.unitBodies.phased(hero));
  for(const other of m.players)if(other&&other!==hero&&other.hp>0&&other.team===hero.team){
   const gap=(hero.radius+other.radius)*fixed;
   assert((hero.x-other.x)**2+(hero.y-other.y)**2>=gap*gap,"overlap "+hero.actor+" and "+other.actor);
  }
  result.push([hero.actor,hero.team,x,y]);
 }
 return result;
}
function replay(m,n){
 const peer=match(m.playerTeams,m.mode);
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(peer.checksum(),m.checksum());
 for(let i=0;i<n;i++){
  m.advance();peer.advance();report.checks++;
  assert.equal(m.checksum(),peer.checksum());
  assert.deepEqual(m.players.map(u=>u&&xy(u)),peer.players.map(u=>u&&xy(u)));
 }
}
function pick(layout,stagger=false){
 const m=match(layout);m.advance(300);
 for(const a of layout.keys()){
  const before=m.players.map(v=>v&&xy(v));
  send(m,a,"pick",{arg:heroes.indexOf(keys[a])});
  if(stagger){
   m.advance();
   for(const [i,point]of before.entries())if(point)assert.deepEqual(xy(m.hero(i)),point);
  }
 }
 if(!stagger)replay(m,1);
 return m;
}
for(const size of [2,3,4,5,6,7,8,9,10])for(const swap of [false,true])test("faction layout "+size+" "+swap,()=>{
 const sides=Array.from({length:size},(_,i)=>(i+Number(swap))%2);
 const m=pick(sides,swap);
 assert.equal(m.phase,"playing");
 for(const side of [0,1])assert.deepEqual(position(m.hero(sides.indexOf(side))),centers[side]);
 const points=layout(m);
 replay(m,4);
 return {sides,points};
});
test("solo original positions and restart",()=>{
 const m=match([0,1],"solo");
 m.advance(300);send(m,0,"pick",{arg:0});m.advance();
 assert.deepEqual(m.players.map(position),centers);
 m.phase="ended";m.winner=1;send(m,0,"restart",{},2);replay(m,2);
 assert.equal(m.round,2);
 assert.equal(m.draft.opening.waveAt,m.frame+600);
 m.advance(300);send(m,0,"pick",{arg:0});m.advance();
 assert.deepEqual(m.players.map(position),centers);
});
for(const gap of [0,1,2,3,4,5,6,7,8,9,10,12,15])test("authenticated timing, bots ahead "+gap,()=>{
 const m=pick(teams);
 const previous=m.players.map(xy);
 for(const actor of teams.keys())send(m,actor,"learn",{arg:0});
 m.advance();
 for(const actor of teams.keys())if(actor!==0&&actor!==5){
  const order=computerOrder(m,actor);
  assert.equal(order.type,"move");
  send(m,actor,order.type,order);
 }
 m.advance(gap);
 send(m,0,"move",{x:-6200,y:-6400});
 send(m,5,"move",{x:5990,y:6006},2);
 replay(m,7);
 for(const i of [0,5]){
  assert.equal(m.hero(i).skills[0],1);
  assert.notDeepEqual(xy(m.hero(i)),previous[i]);
 }
 return {positions:[position(m.hero(0)),position(m.hero(5))]};
});
test("five same-frame revivals and buyback share free space",()=>{
 const m=pick(teams);
 for(const u of m.players.filter(u=>u.team===0)){
  m.damage(m.hero(5),u,u.hp*3,"pure");
  assert.equal(u.hp,0);
  u.respawn=m.frame+22;
 }
 m.hero(0).gold=50000;
 send(m,0,"buyback");m.advance();
 assert(m.hero(0).hp>0);
 replay(m,36);
 assert(m.players.every(u=>u.hp>0));
 return {points:layout(m)};
});
test("four allies fixed, Aegis revives at the death location",()=>{
 const m=pick(teams),h=m.hero(0);
 assert(m.forcePosition(h,-960*fixed,832*fixed));
 h.inventory[0]=m.itemRules.newEntry("I0AW",0);
 m.syncInventory(h);
 const point=xy(h);
 m.damage(m.hero(5),h,h.hp*3,"pure");
 assert.deepEqual(h.aegisPosition,point);
 m.advance(h.respawn-m.frame);
 replay(m,12);
 assert(h.hp>0);
 assert.deepEqual(xy(h),point);
});
test("only live ground occupants displace a later pick",()=>{
 for(const kind of ["dead","flying","ground"]){
  const m=match([0,1,0]);m.advance(300);send(m,0,"pick",{arg:0});m.advance();
  const owner=m.hero(0);
  assert(m.forcePosition(owner,-960*fixed,832*fixed));
  const u=m.spawnSummoned(owner,{...data.creeps.sentinel.melee,movementType:kind==="flying"?"fly":"foot"},centers[0]);
  if(kind==="dead")u.hp=0;
  send(m,2,"pick",{arg:1});
  replay(m,1);
  assert.equal(xy(m.hero(2)).join()===xy(u).join(),kind!=="ground");
 }
});
report.passed=!report.failures.length&&report.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,checks:report.checks,failures:report.failures.map(r=>r.name)}));
assert(report.passed);
