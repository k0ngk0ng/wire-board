import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {itemCooldownWindow}from "../shared/cooldowns.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {queuedOrders}from "../shared/order-queue.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/inventory-orders/match/",root);
await mkdir(out,{recursive:true});
const raw=await readFile(process.argv[2]??new URL("assets/combat.json",root));
const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,combat:createHash("sha256").update(raw).digest("hex"),cases:[],frames:0,checkpoints:0,maxBytes:0,wire:[]};
function fixture(){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
 for(const [actor,name]of ["sniper","sven","axe"].entries())assert(m.pick(actor,heroes.indexOf(name)));
 for(const unit of m.units.values())if(unit.kind!=="hero")unit.hp=0;
 for(const [index,h]of m.players.entries())Object.assign(h,worldPoint([-1600,-960,4500][index],832),{idleAggro:false,order:{type:"hold"},nextAttack:99999});
 m.unitBodies.invalidate();m.vision.update(m,true);
 return {m,h:m.hero(1),ally:m.hero(0),enemy:m.hero(2)};
}
function stock(m,h,slot,id){
 h.inventory[slot]=m.itemRules.newEntry(id,(m.frame-m.started)*50);
 m.syncInventory(h);
 if(h.kind==="hero")m.updateVitals(h);
 return h.inventory[slot];
}
function fields(m,unit,slot,dest=0){
 return {unit:unit.id,arg:(m.itemIds.indexOf(unit.inventory[slot].id)+1)*64+slot*8+dest};
}
function send(m,type,values={},actor=1){
 const packet=encodeOperation({type,actor,sequence:m.sequences[actor]+1,frame:m.frame+1,...values});
 const op=decodeOperation(packet);
 assert(m.apply(op),JSON.stringify(op));
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 report.wire.push({type,bytes:packet.byteLength,actor,frame:op.frame});
 m.advance();
}
function reject(m,type,values,actor=1){
 const checkpoint=m.checkpoint(),op={type,actor,sequence:m.sequences[actor]+1,frame:m.frame+1,...values};
 assert.equal(m.apply(op),false,JSON.stringify(op));
 assert.deepEqual(m.checkpoint(),checkpoint);
}
function restore(m){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(m.checksum(),peer.checksum());
 report.checkpoints++;
 return peer;
}
function finish(m,predicate,limit=220){
 const peer=restore(m);
 for(let i=0;!predicate()&&i<limit;i++){
  m.advance();peer.advance();
  assert.equal(peer.checksum(),m.checksum());
  report.frames++;
 }
 assert(predicate(),JSON.stringify(m.hero(1).order));
 assert.deepEqual(peer.drops,m.drops);
 return peer;
}
function test(name,fn){
 const row={name,passed:false};
 try{fn();row.passed=true;}
 catch(error){row.error=error.stack.slice(0,1300);console.error(name,row.error.slice(0,220));}
 report.cases.push(row);
}
test("occupied-and-empty-swap-retain-command",()=>{
 const {m,h}=fixture();
 const dust=stock(m,h,0,"I0GH"),boots=stock(m,h,3,"I02O");
 send(m,"move",{x:-1530,y:832});
 send(m,"unitSwapItem",fields(m,h,3,0));
 assert.deepEqual(h.inventory,[boots,null,null,dust,null,null]);
 assert.equal(h.order.type,"move");
 send(m,"unitSwapItem",fields(m,h,3,5));
 assert.deepEqual(h.inventory,[boots,null,null,null,null,dust]);
 assert.equal(h.order.type,"move");
 assert.equal(m.events.filter(e=>e.kind==="inventorySwap").length,2);
 restore(m);
});
test("unowned-invalid-dead-and-protected",()=>{
 const {m,h,ally,enemy}=fixture();
 stock(m,h,0,"I0AW");
 const base=fields(m,h,0,1);
 stock(m,h,2,"I045");
 reject(m,"unitSwapItem",fields(m,h,2,0));
 send(m,"unitSwapItem",fields(m,h,0,4));
 assert.equal(h.inventory[4]?.id,"I0AW");
 send(m,"unitSwapItem",fields(m,h,4,0));
 for(const actor of [0,2])reject(m,"unitSwapItem",base,actor);
 reject(m,"unitSwapItem",{...base,arg:base.arg+64});
 reject(m,"unitSwapItem",fields(m,h,0,0));
 reject(m,"unitSwapItem",{...base,queue:true});
 reject(m,"unitDropItem",{...fields(m,h,0),x:-930,y:832});
 reject(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
 reject(m,"unitSellItem",{...fields(m,h,0),target:m.shops[0].orderId});
 stock(m,h,1,"I02O");
 for(const target of [h,enemy])reject(m,"unitGiveItem",{...fields(m,h,1),target:target.id});
 reject(m,"unitSellItem",{...fields(m,h,1),target:777777});
 reject(m,"unitDropItem",{...fields(m,h,1),x:8192,y:0});
 h.hp=0;
 reject(m,"unitSwapItem",fields(m,h,1,3));
});
test("dust-charges-group-cooldown-stable-on-ground-and-after-transfer",()=>{
 const {m,h,ally}=fixture();
 stock(m,h,1,"I0GH");
 send(m,"use",{arg:1});
 const entry=structuredClone(h.inventory[1]),group=data.itemCatalog[entry.id].cooldownGroup;
 const deadline=itemCooldownWindow(h,group);
 assert.equal(entry.charges,1);assert(deadline.untilMs>0);
 send(m,"unitSwapItem",fields(m,h,1,4));
 assert.deepEqual(itemCooldownWindow(h,group),deadline);
 reject(m,"unitDropItem",{...fields(m,h,4),x:-860,y:832});
 reject(m,"unitGiveItem",{...fields(m,h,4),target:ally.id});
 m.advance(1197);
 reject(m,"unitDropItem",{...fields(m,h,4),x:-860,y:832});
 m.advance();
 send(m,"unitDropItem",{...fields(m,h,4),x:-860,y:832});
 assert.equal(h.inventory[4],null);
 const drop=m.drops.find(v=>v.itemId===entry.id);
 assert(drop&&drop.x===-860*256&&drop.y===832*256&&drop.charges===1);
 const changed=restore(m);changed.drops.find(v=>v.id===drop.id).charges++;
 assert.notEqual(changed.checksum(),m.checksum());
 send(m,"pickup",{target:drop.id});
 assert.equal(h.inventory[0].id,entry.id);
 assert.equal(h.inventory[0].charges,entry.charges);
 assert.equal(h.inventory[0].acquiredAtMs,entry.acquiredAtMs);
 assert.deepEqual(itemCooldownWindow(h,group),deadline);
 send(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
 assert(h.inventory[0]);assert(!ally.inventory[0]);
 const peer=finish(m,()=>Boolean(ally.inventory[0]));
 assert(!h.inventory[0]);
 for(const receiver of [ally,peer.hero(0)]){
  assert.equal(receiver.inventory[0].id,entry.id);
  assert.equal(receiver.inventory[0].charges,entry.charges);
  assert.equal(receiver.inventory[0].acquiredAtMs,entry.acquiredAtMs);
 }
 assert.equal(m.events.filter(e=>e.kind==="inventoryGive").length,1);
});
test("walk-to-drop-stop-shift-and-checkpoint",()=>{
 const {m,h}=fixture();
 stock(m,h,0,"I045");
 const drop={...fields(m,h,0),x:-1600,y:832};
 send(m,"unitDropItem",drop);
 assert(h.inventory[0]&&h.route.length);
 const peer=restore(m);
 peer.hero(1).order.x++;
 assert.notEqual(m.checksum(),peer.checksum());
 send(m,"stop");m.advance(4);assert(h.inventory[0]);
 send(m,"move",{x:-1100,y:832});
 send(m,"unitDropItem",{...drop,queue:true});
 assert.equal(queuedOrders(h).length,1);
 finish(m,()=>!h.inventory[0]);
 const items=m.drops.filter(d=>d.itemId==="I045");
 assert.equal(items.length,1);
 assert(Math.hypot(items[0].x-h.x,items[0].y-h.y)<=100*256);
});
test("full-death-cancel-and-never-give-replacement",()=>{
 for(const change of ["full","dead","replace"]){
  const {m,h,ally}=fixture();
  stock(m,h,0,"I045");
  send(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
  if(change==="dead")ally.hp=0;
  if(change==="full")for(let i=0;i<6;i++)stock(m,ally,i,"I02O");
  if(change==="replace")stock(m,h,0,"I02O");
  finish(m,()=>!h.order);
  assert.equal(h.inventory[0].id,change==="replace"?"I02O":"I045");
  assert(!ally.inventory.some(e=>e?.id==="I045"));
 }
});
test("capture-and-release-from-new-slot",()=>{
 const {m,h}=fixture();
 const def=data.runeRules.bottle;
 stock(m,h,0,def.empty);
 const drop={id:m.nextId++,itemId:"I0RC",charges:1,x:h.x,y:h.y};
 m.drops.push(drop);
 send(m,"usePoint",{arg:0,x:-960,y:832});
 assert.equal(h.inventory[0]?.storedRune?.id,drop.itemId);
 send(m,"unitSwapItem",fields(m,h,0,5));
 assert.equal(h.inventory[5].storedRune.slot,5);
 assert.equal(h.inventory[5].storedRune.owner,h.id);
 reject(m,"unitDropItem",{...fields(m,h,5),x:-960,y:832});
 reject(m,"unitSellItem",{...fields(m,h,5),target:m.shops[5].orderId});
 send(m,"use",{arg:5});
 assert.equal(h.inventory[5].storedRune.slot,5);
 m.advance(8);
 const peer=restore(m);
 send(m,"use",{arg:5});send(peer,"use",{arg:5});
 assert.equal(m.checksum(),peer.checksum());
 assert.equal(h.inventory[5].id,def.full);
});
test("queued-use-follows-item-without-consuming-replacement",()=>{
 const {m,h}=fixture();
 stock(m,h,0,"I0GH");stock(m,h,2,"I08O");
 send(m,"move",{x:-1400,y:832});
 send(m,"use",{arg:0,queue:true});
 send(m,"unitSwapItem",fields(m,h,0,2));
 finish(m,()=>m.events.some(e=>e.kind==="item"));
 assert.equal(h.inventory[2].charges,1);
 assert.equal(m.events.filter(e=>e.kind==="item"&&e.itemId==="I08O").length,0);
});
test("low-life-item-drop-reacquire",()=>{
 const {m,h}=fixture();
 stock(m,h,0,"I053");h.hp=125;
 const before=h.maxHp;
 send(m,"unitDropItem",{...fields(m,h,0),x:-950,y:832});
 assert(h.hp>0&&h.maxHp<before);
 const drop=m.drops.find(v=>v.itemId==="I053");
 const peer=restore(m);
 send(m,"pickup",{target:drop.id});
 assert.equal(h.maxHp,before);
 assert(h.hp>0&&h.hp<175);
 assert.equal(peer.hero(1).hp>0,true);
});
test("targeted-sale-at-original-shop",()=>{
 const {m,h}=fixture(),shop=m.shops[5];
 stock(m,h,0,"I02O");h.gold=500;
 Object.assign(h,{x:shop.x+420*256,y:shop.y});
 m.unitBodies.invalidate();
 send(m,"unitSellItem",{...fields(m,h,0),target:shop.orderId});
 assert(h.inventory[0]);
 finish(m,()=>!h.inventory[0]);
 const sales=m.events.filter(e=>e.kind==="sell");
 assert.equal(sales.length,1);
 assert.equal(sales[0].gold,Math.floor(data.itemCatalog.I02O.nativeCost*data.economyRules.pawnBasisPoints/10000));
 assert(Math.hypot(shop.x-h.x,shop.y-h.y)<=data.economyRules.pawnRange*256);
});
test("one-ground-item-one-winner",()=>{
 const {m,h,ally}=fixture();
 stock(m,h,0,"I02O");
 send(m,"unitDropItem",{...fields(m,h,0),x:-960,y:832});
 const drop=m.drops.find(v=>v.itemId==="I02O");
 Object.assign(ally,worldPoint(-1030,832));m.unitBodies.invalidate();
 for(const actor of [0,1])assert(m.apply({type:"pickup",actor,target:drop.id,sequence:m.sequences[actor]+1,frame:m.frame+1}));
 m.advance(2);
 const copies=m.players.flatMap(p=>p.inventory.filter(v=>(v?.originalId??v?.id)==="I02O"));
 assert.equal(copies.length,1);
 assert.equal(copies[0].id,"I00A");
 assert.equal(copies[0].owner,h.id);
 assert(!m.drops.some(v=>v.id===drop.id));
});
test("loaned-permanent-loses-bonus-until-return",()=>{
 const {m,h,ally}=fixture();
 const speed=m.stats(h).speed,other=m.stats(ally).speed;
 stock(m,h,1,"I02O");
 assert(m.stats(h).speed>speed);
 send(m,"unitGiveItem",{...fields(m,h,1),target:ally.id});
 finish(m,()=>Boolean(ally.inventory[0]));
 assert.equal(ally.inventory[0].id,"I00A");
 assert.equal(m.stats(ally).speed,other);
 assert.equal(m.stats(h).speed,speed);
 const arg=(m.itemIds.indexOf("I02O")+1)*64;
 reject(m,"unitSellItem",{unit:ally.id,arg,target:m.shops[5].orderId},0);
 send(m,"unitGiveItem",{unit:ally.id,arg,target:h.id},0);
 finish(m,()=>Boolean(h.inventory[0]));
 assert.equal(h.inventory[0].id,"I02O");
 assert(m.stats(h).speed>speed);
});
test("pickup-merges-wards-and-recipes-when-at-capacity",()=>{
 for(const ward of [true,false]){
  const {m,h}=fixture();
  const recipe=data.recipes.find(value=>value.result==="I062");
  stock(m,h,0,ward?"I05G":recipe.effectiveComponents[0]);
  for(let i=1;i<6;i++)stock(m,h,i,"I02O");
  const drop={id:m.nextId++,owner:1,itemId:ward?"I05G":recipe.effectiveComponents[1],charges:ward?2:0,x:h.x,y:h.y};
  if(!ward)drop.owner=h.id;
  m.drops.push(drop);
  send(m,"pickup",{target:drop.id});
  assert(!m.drops.includes(drop));
  if(ward)assert.equal(h.inventory[0].charges,4);
  else assert.equal(h.inventory[0].id,recipe.result);
  restore(m);
 }
});
test("borrowed-bottle-preserves-origin-and-cooldown",()=>{
 const {m,h,ally}=fixture();
 Object.assign(ally,worldPoint(-1050,832));m.unitBodies.invalidate();
 stock(m,h,0,"I0AP");
 send(m,"use",{arg:0});
 const group=data.itemCatalog.I0AP.cooldownGroup,deadline=itemCooldownWindow(h,group);
 assert.equal(h.inventory[0].id,"I0AO");
 send(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
 assert.equal(ally.inventory[0].id,"I0DP");
 assert.deepEqual(itemCooldownWindow(ally,group),deadline);
 send(m,"use",{arg:0},0);
 assert.equal(ally.inventory[0].id,"I0DP");
 m.advance(10);
 send(m,"use",{arg:0},0);
 assert.equal(ally.inventory[0].id,"I0DO");
 assert.equal(ally.inventory[0].owner,h.id);
 send(m,"unitGiveItem",{unit:ally.id,target:h.id,arg:(m.itemIds.indexOf("I0AN")+1)*64},0);
 assert.equal(h.inventory[0].id,"I0AN");
 assert.deepEqual(itemCooldownWindow(h,group),itemCooldownWindow(ally,group));
 restore(m);
});
test("courier-manual-order-cannot-erase-another-owner",()=>{
 const {m,h,ally}=fixture();
 stock(m,h,0,"I05J");
 send(m,"use",{arg:0});
 const courier=[...m.units.values()].find(u=>u.skillState?.itemCourier);
 assert(courier);
 stock(m,h,0,"I02O");
 send(m,"unitGiveItem",{...fields(m,h,0),target:courier.id});
 finish(m,()=>Boolean(courier.inventory[0]));
 send(m,"unitAbilityTarget",{arg:8,unit:courier.id,target:ally.id});
 finish(m,()=>Boolean(ally.inventory[0]));
 assert.equal(ally.inventory[0].id,"I00A");
 assert.equal(ally.inventory[0].owner,h.id);
});
test("full-receiver-cannot-accept-held-item",()=>{
 const {m,h,ally}=fixture();
 stock(m,h,0,"I05G");
 stock(m,ally,0,"I05G");
 for(let i=1;i<6;i++)stock(m,ally,i,"I02O");
 reject(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
});
test("borrowed-gem-detects-and-drops-on-death",()=>{
 const {m,h,ally,enemy}=fixture();
 const gem=data.itemCatalog.I0GH.active.gem;
 stock(m,h,0,gem.id);
 send(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
 finish(m,()=>Boolean(ally.inventory[0]));
 assert.equal(ally.inventory[0].id,data.inventoryOrders.profiles[gem.id].sharedId);
 assert.equal(ally.trueSightRadius,gem.radius);
 assert.notEqual(h.trueSightRadius,gem.radius);
 m.damage(enemy,ally,ally.hp+10000,"pure");
 const drops=m.drops.filter(item=>item.itemId===gem.id);
 assert.equal(drops.length,1);
 assert.equal(drops[0].owner,h.id);
});
test("fixed-range-equality-and-neighbors",()=>{
 for(const delta of [-1,0,1])for(const action of ["drop","give","pickup","sell"]){
  const {m,h,ally}=fixture();
  const reach=data.inventoryOrders[action==="sell"?"pawnRange":action+"Range"]*256;
  const target=action==="sell"?m.shops[5]:worldPoint(-960,832);
  Object.assign(h,{x:target.x+reach+delta,y:target.y});
  Object.assign(ally,{x:target.x,y:target.y});
  m.unitBodies.invalidate();
  if(action!=="pickup")stock(m,h,0,"I02O");
  if(action==="drop")send(m,"unitDropItem",{...fields(m,h,0),x:-960,y:832});
  if(action==="sell")send(m,"unitSellItem",{...fields(m,h,0),target:target.orderId});
  if(action==="give")send(m,"unitGiveItem",{...fields(m,h,0),target:ally.id});
  if(action==="pickup"){
   const drop={id:m.nextId++,itemId:"I02O",charges:0,...target};
   m.drops.push(drop);
   send(m,"pickup",{target:drop.id});
  }
  const complete=action==="pickup"?Boolean(h.inventory[0]):!h.inventory[0];
  assert.equal(complete,delta<=0,action+" "+delta);
 }
});
report.passed=report.cases.every(entry=>entry.passed)&&report.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,checks:report.cases.length,maxBytes:report.maxBytes,checkpoints:report.checkpoints,frames:report.frames}));
assert(report.passed);
