import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,shopInReach,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {inventoryArgument}from "../shared/inventory-orders.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/shops-61/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failed:[],operations:0,restored:0,maxBytes:0};
const initial=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,0,1]});
for(const [actor,key]of ["sven","sniper","axe","lina"].entries())assert(initial.pick(actor,heroes.indexOf(key)));
initial.advance();
assert.equal(initial.drops.filter(row=>row.itemId==="I0RC").length,2);
const checkpoint=initial.checkpoint();
function test(label,check){
 initial.restore(checkpoint);
 try{check(initial);report.cases.push(label);}
 catch(error){report.failed.push({label,error:error.stack.slice(0,420)});}
}
function send(m,actor,type,fields,accepted,admitted=true){
 const packet=encodeOperation({type,actor,sequence:m.sequences[actor]+1,frame:m.frame+1,...fields});
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);report.operations++;
 const op=decodeOperation(packet);
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(m.apply(op),admitted);assert.equal(peer.apply(decodeOperation(packet)),admitted);
 m.advance();peer.advance();
 assert.equal(m.checksum(),peer.checksum());report.restored++;
 assert.equal(!m.events.some(e=>e.frame===m.frame&&e.kind==="rejected"&&e.actor===actor),!admitted||accepted);
}
const bases=["QQ UQ I00 II0 I10 IO0 I20 I30 I40 I50".split(" "),"BY0 BJ0 BK0 BL0 BM0 BN0 BS0 BT0 BR0 BP0".split(" ")];
const balance=(m,h)=>JSON.stringify({gold:h.gold,inventory:h.inventory,stock:m.itemRules.stocks,drops:m.drops});
for(const [team,group]of bases.entries())for(const id of group){
 for(const scenario of ["hostile-near","hostile-far","hostile-implicit","own-near","own-far"]){
  test(id+"-"+scenario,m=>{
   const shop=m.shops.find(v=>v.id===id),own=scenario.startsWith("own"),near=!scenario.endsWith("far");
   const h=m.hero(own?1-team:team);
   assert.equal(h.team===team,own);
   Object.assign(h,near?worldPoint(...shop.xy):worldPoint(-960,832),{gold:10000});
   const offer=shop.offers[0],arg=m.itemIds.indexOf(offer.itemId),before=balance(m,h);
   assert.equal(shopInReach(m,h,arg),own&&near);
   send(m,h.actor,"buy",{arg,target:scenario.endsWith("implicit")?0:shop.orderId},own);
   if(!own){
    assert.equal(balance(m,h),before);
    assert.equal(m.itemRules.buy(h,offer.itemId,{shopId:id,nowMs:100,inRange:true}).reason,"unauthorized");
    assert.equal(balance(m,h),before);
   }else{
    assert.equal(h.gold,10000-offer.cost);
    const destination=data.economyRules.remotePurchase.initialDestinations.find(row=>row.sourcePlayerId===h.playerColor);
    if(near)assert(h.inventory.some(Boolean));
    else assert(m.drops.some(v=>v.owner===h.id&&v.x===destination.xy[0]*256&&v.y===destination.xy[1]*256));
   }
  });
 }
 test(id+"-sell",m=>{
  const shop=m.shops.find(v=>v.id===id),h=m.hero(team);
  Object.assign(h,worldPoint(...shop.xy));
  h.inventory[0]=m.itemRules.newEntry("I02O",0);m.syncInventory(h);
  const before=balance(m,h);
  send(m,h.actor,"sell",{arg:0},false);
  assert.equal(balance(m,h),before);
  send(m,h.actor,"unitSellItem",{arg:inventoryArgument(m,h,0,0),unit:h.id,target:shop.orderId},false,false);
  assert.equal(balance(m,h),before);assert.notEqual(h.order?.type,"unitSellItem");
 });
}
for(const id of ["WY","VY","u","KZ","XY","u-1"])for(const actor of [2,3]){
 test("neutral-"+id+"-"+actor,m=>{
  const shop=m.shops.find(v=>v.id===id),h=m.hero(actor),offer=shop.offers[0],arg=m.itemIds.indexOf(offer.itemId);
  Object.assign(h,worldPoint(...shop.xy),{gold:10000});
  assert(shopInReach(m,h,arg));
  send(m,actor,"buy",{arg,target:shop.orderId},true);assert.equal(h.gold,10000-offer.cost);assert(h.inventory[0]);
  send(m,actor,"sell",{arg:0},true);assert(!h.inventory[0]);
 });
}
for(const actor of [2,3])test("second-player-remote-"+actor,m=>{
 const h=m.hero(actor),shop=m.shops.find(v=>v.id===bases[h.team][2]);
 Object.assign(h,worldPoint(-960,832));
 send(m,actor,"buy",{arg:m.itemIds.indexOf("I04G"),target:shop.orderId},true);
 const location=data.economyRules.remotePurchase.initialDestinations.find(row=>row.sourcePlayerId===h.playerColor);
 assert(m.drops.some(v=>v.owner===h.id&&v.x===location.xy[0]*256&&v.y===location.xy[1]*256));
});
test("forged-shop",m=>{
 const h=m.hero(1),before=balance(m,h);
 send(m,h.actor,"buy",{arg:m.itemIds.indexOf("I04G"),target:999999},false);assert.equal(balance(m,h),before);
});
report.passed=!report.failed.length;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failed.length,first:report.failed[0],operations:report.operations,restored:report.restored}));
assert(report.passed);
