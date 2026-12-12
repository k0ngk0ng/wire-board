import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {worldPoint,heroes}from "../shared/combat-rules.mjs";
import {inventoryArgument}from "../shared/inventory-orders.mjs";

const root=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/rapier-research/",root);
await mkdir(out,{recursive:true});
const body=await readFile(process.argv[2]??new URL("assets/combat.json",root));
const data=JSON.parse(body),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,combat:createHash("sha256").update(body).digest("hex"),cases:[],frames:0,wire:[],maxBytes:0};
const m=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
for(const [index,key]of ["sven","sniper","axe"].entries())assert(m.pick(index,heroes.indexOf(key)));
const [owner,ally,enemy]=m.players;
const shop=m.shops.find(value=>value.id==="u");
function move(unit,x,y){
 Object.assign(unit,worldPoint(x,y),{order:{type:"hold"},idleAggro:false,nextAttack:m.frame+100000});
 unit.route=[];unit.cursor=0;
 m.unitBodies.invalidate();m.vision.update(m,true);
}
for(const unit of m.units.values())if(unit.kind!=="hero")unit.hp=0;
for(const h of m.players)move(h,shop.xy[0]+h.actor*90,shop.xy[1]+80);
const bases=m.players.map(h=>m.stats(h));
function order(hero,type,fields={},expected=true){
 const packet=encodeOperation({actor:hero.actor,type,frame:m.frame+1,sequence:m.sequences[hero.actor]+1,...fields});
 assert.equal(m.apply(decodeOperation(packet)),expected,type);
 report.wire.push({actor:hero.actor,type,accepted:expected,bytes:packet.byteLength,frame:m.frame+1});
 report.maxBytes=Math.max(packet.byteLength,report.maxBytes);
 if(expected)m.advance();
}
function check(unit,item,damage){
 assert.equal(unit.inventory[0]?.id??null,item);
 const stats=m.stats(unit);
 for(const field of ["min","max"])assert.equal(stats[field]-bases[unit.actor][field],damage,field+" "+item);
 report.cases.push({actor:unit.actor,item,damage});
}
function replay(count){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(peer.checksum(),m.checksum());
 for(let i=0;i<count;i++){
  m.advance();peer.advance();assert.equal(m.checksum(),peer.checksum());
  report.frames++;
 }
 assert.deepEqual(m.drops,peer.drops);
}
function collect(hero,drop){
 order(hero,"pickup",{target:drop.id});
 for(let i=0;i<15&&m.drops.some(d=>d.id===drop.id);i++)replay(8);
 assert(!m.drops.some(d=>d.id===drop.id));
}
function deathDrop(hero,killer,expected){
 m.damage(killer,hero,hero.hp+10000,"pure");
 assert.equal(hero.hp,0);
 const dropped=m.drops.filter(d=>d.itemId===expected);
 assert.equal(dropped.length,1);
 assert.equal(dropped[0].owner,owner.id);
 assert(!hero.inventory.some(entry=>entry?.id===expected||entry?.originalId===expected));
 replay(2);
 return dropped[0];
}
try{
 owner.gold=6200;
 for(const id of ["I049","I04X"])order(owner,"buy",{target:shop.orderId,arg:m.itemIds.indexOf(id)});
 assert.equal(owner.gold,0);
 assert.equal(m.events.filter(event=>event.kind==="combine"&&event.result==="I0A1").length,1);
 const notice=m.events.filter(e=>e.kind==="itemAnnouncement");
 assert.equal(notice.length,1);
 assert.equal(notice[0].team,owner.team);
 assert.equal(notice[0].message,data.rapier.message);
 const effects=m.events.filter(e=>e.kind==="skillEffect"&&e.model===data.rapier.combineArt.model);
 assert.equal(effects.length,1);
 assert.equal(effects[0].attachment,"origin");
 assert.equal(effects[0].target,owner.id);
 check(owner,"I0A1",300);
 for(const [id,key,bonus]of [["I04M","damage",24],["I04X","damage",60],["I052","strength",10],["I052","intelligence",10],["I052","agility",10]]){
  const holder={...owner,inventory:[m.itemRules.newEntry(id,0),null,null,null,null,null]};
  assert.equal(m.itemRules.effects(holder)[key],bonus);
 }
 move(owner,-900,832);move(ally,-990,832);move(enemy,-1490,832);
 order(owner,"unitGiveItem",{unit:owner.id,arg:inventoryArgument(m,owner,0),target:ally.id});
 check(ally,"I0BP",0);check(owner,null,0);
 order(ally,"unitSellItem",{unit:ally.id,arg:inventoryArgument(m,ally,0),target:shop.orderId},false);
 order(ally,"unitGiveItem",{unit:ally.id,arg:inventoryArgument(m,ally,0),target:owner.id});
 check(ally,null,0);check(owner,"I0A1",300);
 owner.inventory[3]=m.itemRules.newEntry("I0AW",m.frame*50);m.syncInventory(owner);
 const original=deathDrop(owner,enemy,"I0A1");
 collect(enemy,original);check(enemy,"I0LJ",300);
 order(enemy,"unitDropItem",{unit:enemy.id,arg:inventoryArgument(m,enemy,0),x:-960,y:832},false);
 order(enemy,"unitSellItem",{unit:enemy.id,arg:inventoryArgument(m,enemy,0),target:shop.orderId},false);
 replay(102);
 assert(owner.hp>0);
 check(owner,null,0);
 const captured=deathDrop(enemy,owner,"I0LJ");
 collect(ally,captured);check(ally,"I0LK",300);
 order(ally,"unitDropItem",{unit:ally.id,arg:inventoryArgument(m,ally,0),x:-960,y:832},false);
 const taken=deathDrop(ally,owner,"I0LJ");
 collect(owner,taken);check(owner,"I0LJ",300);
 order(owner,"unitDropItem",{unit:owner.id,arg:inventoryArgument(m,owner,0),x:-960,y:832},false);
 replay(12);
 assert(!m.drops.some(drop=>["I0A1","I0LJ"].includes(drop.itemId)));
 assert(report.maxBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,frames:report.frames,maxBytes:report.maxBytes}));
}
