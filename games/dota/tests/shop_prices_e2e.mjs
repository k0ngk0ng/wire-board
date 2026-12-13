import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {heroes}from "../shared/combat-rules.mjs";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL(process.argv.includes("--tooltip-contract")?"validation/command-tips/contract/":"validation/utility-items/shop-prices/",base);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,browserObserved:false,scope:"HUD commands with memory elements and encoded purchases on original shops",cases:[],offers:[],failures:[]};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const packets=[];
function element(){
 return {dataset:{},style:{},children:[],attributes:{},setAttribute(key,value){this.attributes[key]=value;},replaceChildren(...nodes){this.children=nodes;},append(node){this.children.push(node);},click(){if(!this.disabled)this.onclick?.();}};
}
const previous=globalThis.document;
const web=new URL("../../../web/package.json",import.meta.url).href;
const hook=registerHooks({resolve(specifier,context,next){
 if(!specifier.startsWith(".")&&!specifier.includes(":"))return next(specifier,{...context,parentURL:web});
 return next(specifier,context);
}});
try{
 const {DotaHUD}=await import("../web/hud.mjs");
 globalThis.document={createElement:element};
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const scene=JSON.parse(await readFile(new URL("assets/scene.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const match=new DotaMatch(grid,data,"duel");
 Object.assign(report,{combatSha256:sha(raw),heroCount:heroes.length,hudSha256:sha(await readFile(new URL("../web/hud.mjs",import.meta.url)))});
 function send(actor,type,fields={}){
  const buf=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  const decoded=decodeOperation(buf);
  assert(match.apply(decoded));packets.push(Buffer.from(buf));match.advance();
  assert(!match.events.some(row=>row.frame===match.frame&&row.kind==="rejected"),JSON.stringify(decoded));
  return decoded;
 }
 send(0,"pick",{arg:heroes.indexOf("lina")});send(1,"pick",{arg:heroes.indexOf("sniper")});
 const initial=match.checkpoint(),prices={I10:["I0O6",1250,1270],BM0:["I0O6",1250,1270],IO0:["I083",1000,1200],BN0:["I083",1000,1200]};
 function commands(actor,shop){
  const hud=Object.assign(Object.create(DotaHUD.prototype),{
   root:{...element(),querySelector:element},details:element(),bag:element(),name:element(),portraitFocus:element(),commands:element(),
   iconKey:match.hero(actor).key,assets:{urls:new Set()},timeIndicator:{update(){}},cooldownOverlay:{update(){},sync(){}},autocastOverlay:{sync(){}},abilityInputs:{update(){}}
  });
  const issued=[];
  function render(){
   hud.update(match,actor,{id:shop.id,name:shop.name,shop},"",{intent:()=>null,send(type,fields){issued.push(send(actor,type,fields));}});
   const buttons=hud.commands.children;
   assert.equal(buttons.length,shop.offers.length+shop.proxyOnlyOffers.length);
   assert(new Set(buttons.map(b=>b.style.gridArea)).size===buttons.length);
   for(const offer of shop.proxyOnlyOffers){
    const button=buttons.find(b=>b.dataset.command==="recipe-"+offer.proxyId);
    assert(button?.disabled);
    assert.equal(button.style.gridArea,(offer.button[1]+1)+" / "+(offer.button[0]+1));
    const count=issued.length;button.click();assert.equal(issued.length,count);
   }
   return shop.offers.map(o=>buttons.find(b=>b.dataset.command==="buy-"+o.itemId));
  }
  return {render,issued};
 }
 function verifyButton(button,shop,index,hero){
  const offer=shop.offers[index],item=data.itemCatalog[offer.itemId];
  const label=item.name+" · "+offer.cost+" 金";
  assert(!Object.hasOwn(button,"title")&&!Object.hasOwn(button.attributes,"title"),"Native title on shop command "+item.id);
  assert.equal(button.dataset.tooltipTitle,label);assert.equal(button.attributes["aria-label"],label);
  assert.equal(button.dataset.command,"buy-"+item.id);assert.equal(button.disabled,hero.hp===0||hero.gold<offer.cost);
  assert.equal(button.style.gridArea,(offer.button[1]+1)+" / "+(offer.button[0]+1));
 }
 function attempt(label,body){
  try{body();}
  catch(error){report.failures.push({label,error:error.stack});}
 }
 for(const [index,shop]of match.shops.entries()){
  assert.equal(shop.orderId,20000+index);assert(shop.offers.length<=12);
  assert(scene.units.some(u=>u.id===shop.id));
  const actor=shop.xy[0]<0?0:1;
  const boundary=prices[shop.id];
  if(boundary){
   const [id,price,native]=boundary,slot=shop.stock.indexOf(id);
   assert.equal(shop.offers[slot].cost,price);assert.equal(data.itemCatalog[id].nativeCost,native);
   for(const [gold,dead]of [[price-1,false],[price,false],[price+1,false],[native-1,false],[native,true]]){
    attempt(shop.id+" "+id+" "+gold,()=>{
     match.restore(initial);const hero=match.hero(actor),panel=commands(actor,shop);
     hero.gold=price-1;panel.render();hero.gold=gold;if(dead)hero.hp=0;
     const button=panel.render()[slot];verifyButton(button,shop,slot,hero);button.click();
     const allowed=!dead&&gold>=price;
     assert.equal(panel.issued.length,Number(allowed));assert.equal(hero.gold,allowed?gold-price:gold);
     if(allowed){
      assert.equal(panel.issued[0].target,shop.orderId);assert.equal(match.itemIds[panel.issued[0].arg],id);
      assert.equal(hero.inventory[0].id,id);
     }
     report.cases.push({shop:shop.id,id,gold,dead,disabled:button.disabled,title:button.dataset.tooltipTitle,balance:hero.gold});
    });
   }
  }
  for(const [slot,offer]of shop.offers.entries()){
   attempt(shop.id+" "+offer.itemId,()=>{
    match.restore(initial);const hero=match.hero(actor),panel=commands(actor,shop);
    const gold=hero.gold,item=data.itemCatalog[offer.itemId];
    assert(manifest.assets[item.icon]);const button=panel.render()[slot];
    verifyButton(button,shop,slot,hero);assert(!button.disabled);
    button.click();assert.equal(panel.issued.length,1);assert.equal(panel.issued[0].target,shop.orderId);
    assert.equal(match.itemIds[panel.issued[0].arg],item.id);
    assert.equal(packets.at(-1).byteLength,16);assert.equal(hero.gold,gold-offer.cost);
    const received=hero.inventory.find(Boolean)?.id??match.drops.find(value=>value.owner===hero.id)?.itemId;
    assert(received);if(item.id==="I0AV")assert.equal(received,"I0AP");
    if(item.usable)assert(data.itemCatalog[received].active&&!data.itemCatalog[received].active.unavailable);
    report.offers.push({shop:shop.id,slot,actor,id:item.id,cost:offer.cost,received,remote:!hero.inventory.some(Boolean)});
   });
  }
 }
 assert.equal(report.failures.length,0);
 assert.equal(report.cases.length,20);assert.equal(match.shops.length,25);
 assert.equal(report.offers.length,240);assert.equal(new Set(report.offers.map(value=>value.id)).size,102);
 assert.equal(report.offers.filter(value=>value.id==="I0AV").length,2);
 report.passed=true;
}catch(error){report.error=error.stack;}
finally{
 hook.deregister();if(previous===undefined)delete globalThis.document;else globalThis.document=previous;
 const bytes=Buffer.concat(packets);report.packets=packets.length;report.bytes=bytes.byteLength;report.packetSha256=sha(bytes);
 await writeFile(new URL("operations.bin",out),bytes);await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,boundaries:report.cases.length,offers:report.offers.length,packets:report.packets,bytes:report.bytes,failures:report.failures.map(entry=>entry.label),error:report.error}));
assert(report.passed);
