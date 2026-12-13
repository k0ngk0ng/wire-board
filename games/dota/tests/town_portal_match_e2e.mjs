import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {applyStun}from "../shared/status.mjs";
import {itemCooldownWindow}from "../shared/cooldowns.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/inventory/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failed:[],operations:0,restored:0,frames:0,maxBytes:0};
const initial=new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,0]});
for(const [actor,key]of ["sven","sniper","axe","lina"].entries())assert(initial.pick(actor,heroes.indexOf(key)));
for(const u of initial.units.values()){
 if(u.kind!=="hero"&&u.key!=="I80")u.hp=0;
 u.idleAggro=false;u.order={type:"hold"};u.nextAttack=9999;
}
for(const [actor,h]of initial.players.entries()){
 Object.assign(h,worldPoint(-1400+actor*180,actor===2?-1300:1680),{gold:7000});
 h.inventory[0]=initial.itemRules.newEntry("I05I",0);initial.syncInventory(h);
 h.mana=h.maxMana;
}
initial.unitBodies.invalidate();initial.vision.update(initial,true);initial.advance(5);
const checkpoint=initial.checkpoint();
const visuals=m=>heroVisuals(m).filter(row=>row.itemId==="I05I");
function test(label,check){
 initial.restore(checkpoint);
 const [hero,enemy,ally,other]=initial.players,tower=initial.structures.find(value=>value.key==="I80");
 try{report.cases.push({label,...check(initial,hero,tower,enemy,ally,other)});}
 catch(error){report.failed.push({label,error:error.stack.slice(0,550)});}
}
function send(m,h,type,fields={},accepted=true){
 const packet=encodeOperation({type,actor:h.actor,sequence:m.sequences[h.actor]+1,frame:m.frame+1,arg:0,...fields});
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);report.operations++;
 assert(m.apply(decodeOperation(packet)));m.advance();
 assert.equal(!m.events.some(e=>e.frame===m.frame&&e.kind==="rejected"&&e.actor===h.actor),accepted,type);
}
function replay(m,count){
 const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(m.checksum(),peer.checksum());report.restored++;
 const cursor=m.eventId;
 for(let i=0;i<count;i++){m.advance();peer.advance();assert.equal(m.checksum(),peer.checksum(),"at frame "+m.frame);report.frames++;}
 assert.deepEqual(peer.events,m.events.filter(e=>e.n>cursor));assert.deepEqual(visuals(peer),visuals(m));
}
function point(u,dx=0,dy=0){return {x:u.x/256+dx,y:u.y/256+dy};}
function arrival(m,h,expected){
 const state=h.skillState.townPortal.ending;
 assert.deepEqual(point(state.end),expected);
 assert.deepEqual(state.landing,{x:h.x,y:h.y});
 assert(m.unitBodies.standable(h,h.x,h.y));
}
function portal(m,h,t,delta=120){send(m,h,"usePoint",point(t,delta));}
test("normal-damage-does-not-interrupt",(m,h,t,e)=>{
 portal(m,h,t);assert(h.teleport);const at=h.teleport.at;
 assert.equal(m.damage(e,h,150,"pure"),150);
 assert.equal(h.teleport?.at,at);
 replay(m,at-m.frame);assert.equal(h.x,t.x+120*256);assert.equal(h.y,t.y);
});
test("channel-vision-and-both-effects",(m,h,t)=>{
 const mana=h.mana,from=point(h);portal(m,h,t);
 const begin=m.frame,at=begin+60;
 assert.equal(h.mana,mana-7500);assert.equal(h.inventory[0],null);assert.equal(h.teleport.at,at);
 assert(!Object.hasOwn(h.skillState.townPortal,"spentSlot"));
 assert.equal(h.skillState.channel?.ability,"A1R5");assert.equal(h.skillState.nativeIntegers[4256],1);
 assert.deepEqual(itemCooldownWindow(h,"A0CX"),{beginMs:begin*50,untilMs:begin*50+65000});
 assert(m.reveals.some(r=>r.ability==="A1R5"&&r.team===0&&r.x===t.x+120*256&&r.radius===200&&r.until===at));
 assert.deepEqual(m.events.filter(v=>v.kind==="minimapPing").map(v=>v.audienceActor),[2,3]);
 assert.deepEqual(m.events.filter(v=>v.kind==="skillSound"&&v.key==="itemTravelHint").map(v=>v.audienceActor),[2]);
 const rows=visuals(m);assert.equal(rows.filter(v=>v.ubersplat==="SCTP").length,1);
 assert(rows.some(v=>v.model?.endsWith("teleportfromfaded.mdx")&&v.x===h.x));
 assert(rows.some(v=>v.model?.endsWith("teleportto_delayedversion_blue.mdx")&&v.x===t.x+120*256));
 replay(m,59);assert.deepEqual(point(h),from);
 replay(m,1);assert.deepEqual(point(h),point(t,120));
 assert(!h.teleport&&!h.skillState.channel);assert.equal(h.skillState.nativeIntegers[4256],2);
 assert(!visuals(m).some(v=>v.ubersplat));
 assert(visuals(m).some(v=>v.model?.endsWith("teleporttarget_blue.mdx")&&v.x===h.x));
 assert(visuals(m).some(v=>v.model?.endsWith("massteleportcaster.mdx")&&v.x===from.x*256));
 replay(m,44);assert.equal(visuals(m).length,0);
 return {begin,at};
});
for(const dx of [0,49,50,51,574,575,576]){
 test("ground-radius-"+dx,(m,h,t)=>{
  portal(m,h,t,dx);t.hp=0;
  replay(m,60);arrival(m,h,point(t,dx<50?120:Math.min(dx,575)));
 });
}
test("obstructed-landing-and-map-limits",(m,h,t)=>{
 Object.assign(t,worldPoint(-3200,3800));
 portal(m,h,t,350);
 replay(m,60);arrival(m,h,point(t,200));
});
for(const [key,x,y,dx,dy,expected]of [["west",-7420,-500,-500,0,[-7502,-500]],["east",7420,-500,500,0,[7502,-500]],["north",500,7260,0,550,[500,7374]],["south",500,-7780,0,-300,[500,-7886]]]){
 test("map-margin-"+key,(m,h,t)=>{
  Object.assign(t,worldPoint(x,y));send(m,h,"usePoint",point(t,dx,dy));replay(m,60);
  arrival(m,h,{x:expected[0],y:expected[1]});
 });
}
test("direct-target-and-group",(m,h,t)=>{
 h.inventory[0].charges=2;h.inventory[1]=m.itemRules.newEntry("I06B",0);m.syncInventory(h);
 send(m,h,"useTarget",{target:t.id});assert.equal(h.inventory[0].charges,1);const now=m.frame*50;
 send(m,h,"usePoint",{arg:1,...point(t,200)},false);assert(h.teleport);
 send(m,h,"usePoint",point(t,180),false);assert(h.teleport);
 replay(m,58);assert.deepEqual(point(h),point(t,120));assert.equal(h.itemCooldowns.A0CX,now+65000);
});
for(const kind of ["stop","move","stun","death","cast"]){
 test("cancel-"+kind,(m,h,t,e)=>{
  if(kind==="cast")send(m,h,"learn",{arg:2});
  portal(m,h,t);const at=h.teleport.at,cost=h.mana,until=h.itemCooldowns.A0CX;
  if(kind==="stun")assert(applyStun(m,h,1000));
  else if(kind==="death")m.damage(e,h,h.hp+1,"pure");
  else if(kind==="cast")send(m,h,"cast",{arg:2});
  else send(m,h,kind,kind==="move"?point(h,200):{});
  assert(!h.skillState.channel&&!h.teleport);assert(h.mana<=cost);assert.equal(h.skillState.townPortal?.spentSlot,undefined);
  assert.equal(h.itemCooldowns.A0CX,until);assert.equal(h.inventory[0],null);
  assert.equal(h.skillState.nativeIntegers[4256],2);assert(!visuals(m).some(v=>v.ubersplat));
  replay(m,at-m.frame+1);assert.notDeepEqual(point(h),point(t,120));assert(!visuals(m).some(v=>v.model?.includes("teleporttarget_")));
 });
}
test("invalid-no-spend",(m,h,t,e)=>{
 const mana=h.mana;send(m,h,"useTarget",{target:e.id},false);
 t.hp=0;send(m,h,"usePoint",point(t),false);
 t.hp=t.maxHp;t.nativeAbilities=["Asud"];send(m,h,"usePoint",point(t),false);
 t.nativeAbilities=[];t.ancient=true;send(m,h,"usePoint",point(t),false);
 t.ancient=false;assert.equal(mana,h.mana);
 h.mana=7499;send(m,h,"usePoint",point(t),false);
 assert(h.inventory[0]?.charges===1&&!h.itemCooldowns.A0CX&&!h.teleport);
 h.mana=7500;portal(m,h,t);assert.equal(h.mana,0);assert(h.teleport);
});
test("concurrent-and-cancel-memory",(m,h,t,e,a,b)=>{
 portal(m,h,t);send(m,h,"stop");
 portal(m,a,t);assert.equal(a.teleport.at-m.frame,100);const start=m.frame;
 portal(m,b,t);assert.equal(b.teleport.at-m.frame,110);
 const rows=()=>visuals(m).filter(v=>v.source===a.id&&v.model);
 assert(rows().every(v=>v.sequence.toLowerCase()==="standwhite"));
 replay(m,start+39-m.frame);assert(rows().every(v=>v.sequence.toLowerCase()==="standwhite"));
 replay(m,1);assert(rows().every(v=>v.sequence.toLowerCase()==="stand"));
 replay(m,60);assert.deepEqual(point(a),point(t,120));
});
test("home-exemption",(m,h,t,e,a)=>{
 Object.assign(t,worldPoint(-6800,-6800));
 portal(m,h,t);portal(m,a,t);assert.equal(a.teleport.at-m.frame,60);
});
for(const delay of [499,500,501])test("history-frame-"+delay,(m,h,t,e,a)=>{
 portal(m,h,t);send(m,h,"stop");m.advance(delay-2);
 portal(m,a,t);assert.equal(a.teleport.at-m.frame,delay<500?100:60);
});
for(const distance of [1199,1200,1201])test("history-distance-"+distance,(m,h,t,e,a)=>{
 portal(m,h,t);send(m,h,"stop");t.x+=distance*256;
 portal(m,a,t);assert.equal(a.teleport.at-m.frame,distance<1200?100:60);
});
test("hostile-teleport-does-not-delay",(m,h,t,e)=>{
 portal(m,h,t);t.team=1;portal(m,e,t);assert.equal(e.teleport.at-m.frame,60);
 assert(visuals(m).some(v=>v.source===e.id&&v.model?.endsWith("teleportto_delayedversion_pink.mdx")));
});
test("reacquire-and-cooldown-edges",(m,h,t)=>{
 const shop=m.shops.find(s=>s.id==="II0");
 Object.assign(h,worldPoint(...shop.xy));portal(m,h,t);const start=m.frame;
 send(m,h,"stop");send(m,h,"buy",{arg:m.itemIds.indexOf("I05I"),target:shop.orderId});
 assert.equal(h.inventory[0]?.id,"I05I");assert.equal(h.itemCooldowns.A0CX,(start+1300)*50);
 m.advance(start+1298-m.frame);send(m,h,"usePoint",point(t),false);assert(!h.teleport);
 portal(m,h,t);assert.equal(m.frame,start+1300);assert(h.teleport);
 assert.equal(h.itemCooldowns.A0CX,(start+2600)*50);replay(m,1);
});
report.passed=!report.failed.length;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failed.map(e=>e.label),operations:report.operations,restored:report.restored,frames:report.frames}));
assert(report.passed);
