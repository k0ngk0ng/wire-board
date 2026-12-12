import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {clearAbilityCooldown}from "../shared/cooldowns.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/lone-druid/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Independent Spirit Bear pickup and item orders on actual ten-seat Match",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[]};
try{
 const {bearItemCommands,bearPickupAllowed,isSpiritBear,spiritBearFor,syncBearInventory}=await import("../shared/bear-inventory.mjs");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 assert(heroes.includes("loneDruid")&&data.heroes.loneDruid);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]},match=new DotaMatch(grid,data,"duel",layout);
 function submit(actor,type,fields={}){
  const payload=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,payload.byteLength);
  return match.apply(decodeOperation(payload));
 }
 function send(actor,type,fields={}){
  assert(submit(actor,type,fields));
  match.advance();
 }
 function replay(count){
  const peer=new DotaMatch(grid,data,"duel",layout);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  for(let i=0;i<count;i++){
   match.advance();
   peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   const actual=spiritBearFor(match,4),restored=spiritBearFor(peer,4);
   assert.deepEqual(actual?.inventory,restored?.inventory);
   assert.deepEqual(actual?.itemCooldowns,restored?.itemCooldowns);
   report.replayFrames++;
  }
 }
 for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","loneDruid","sniper","axe","tinker","lion","lina"].entries())send(actor,"pick",{arg:heroes.indexOf(key)});
 const hero=match.hero(4),enemy=match.hero(5);
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 for(const player of match.players)Object.assign(player,{idleAggro:false,order:{type:"hold"}});
 Object.assign(hero,worldPoint(-960,832),{level:16,points:15});
 match.updateVitals(hero);
 function summon(){
  clearAbilityCooldown(hero,0,0);
  hero.mana=hero.maxMana;
  send(hero.actor,"cast",{arg:0,target:0});
  match.advance(13);
  const result=spiritBearFor(match,hero.actor);
  assert(isSpiritBear(result));
  return result;
 }
 send(hero.actor,"learn",{arg:0});
 send(hero.actor,"learn",{arg:0});
 const bear=summon();
 Object.assign(enemy,worldPoint(-660,832));
 match.vision.update(match,true);
 function addDrop(itemId,offset=50){
  const entry=match.itemRules.newEntry(itemId,0);
  const id=match.nextId++;
  match.drops.push({id,itemId,charges:entry.charges,x:bear.x+offset*256,y:bear.y});
  return id;
 }
 const forbidden=addDrop("I0AW"),first=addDrop("I09M");
 assert.deepEqual(bearItemCommands(match,bear),[]);
 assert(!bearPickupAllowed(match,bear,forbidden));
 match.drops.push({id:match.nextId++,itemId:"I0RC",charges:1,x:bear.x,y:bear.y});
 assert(!bearPickupAllowed(match,bear,match.drops.at(-1).id));
 assert(!bearPickupAllowed(match,bear,1234567));
 assert(!bearPickupAllowed(match,hero,first));
 assert(bearPickupAllowed(match,bear,first));
 assert(!submit(0,"unitPickup",{unit:bear.id,target:first}));
 send(hero.actor,"unitPickup",{unit:bear.id,target:first});
 assert(!bearPickupAllowed(match,bear,first));
 assert.equal(bear.inventory[0].id,"I09M");
 assert(!match.drops.some(value=>value.id===first));
 for(const itemId of ["I04H","I0BD","I05F","I05G","I045"]){
  const target=addDrop(itemId);
  send(hero.actor,"unitPickup",{unit:bear.id,target});
  assert(!match.drops.some(value=>value.id===target));
 }
 assert(!bearPickupAllowed(match,bear,addDrop("I04B")));
 assert.deepEqual(bearItemCommands(match,bear).map(value=>[value.command,value.itemId,value.itemSlot,value.target]),[[8,"I09M",0,"unit"],[9,"I04H",1,"point"],[10,"I0BD",2,"none"],[11,"I05F",3,"unit"],[12,"I05G",4,"unit-or-point"]]);
 assert.equal(hero.inventory.filter(Boolean).length,0);
 report.cases.push("owner-validated-unitPickup-up-to-six-active-command-slots-and-ignored-passives");
 const mana=bear.mana,before=enemy.hp;
 send(hero.actor,"unitAbilityTarget",{unit:bear.id,arg:8,target:enemy.id});
 assert(enemy.hp<before);
 assert.equal(mana-bear.mana,18000);
 assert.equal(bearItemCommands(match,bear).find(value=>value.command===8).until,match.frame+700);
 assert.equal(hero.itemCooldowns.A02O,undefined);
 const point=[[-740,832],[-800,820],[-420,760]].find(([x,y])=>match.nav.walkable(x,y));
 assert(point);
 send(hero.actor,"unitAbilityPoint",{unit:bear.id,arg:9,x:point[0],y:point[1]});
 assert.deepEqual([bear.x,bear.y],[point[0]*256,point[1]*256]);
 assert.equal(bearItemCommands(match,bear).find(value=>value.command===9).until,match.frame+240);
 assert.deepEqual([hero.x,hero.y],[-960*256,832*256]);
 const reduced=bear.mana;
 send(hero.actor,"unitAbilityOrder",{unit:bear.id,arg:10});
 assert(bear.mana>reduced);
 assert.equal(bearItemCommands(match,bear).find(value=>value.command===10).until,match.frame+1100);
 replay(4);
 report.cases.push("real-Dagon-Blink-and-Arcane-Ring-target-point-no-target-cooldowns-and-item-mana");
 bear.hp-=60000;
 const injured=bear.hp;
 send(hero.actor,"unitAbilityTarget",{unit:bear.id,arg:11,target:bear.id});
 assert.equal(bear.inventory[3],null);
 assert(bear.itemRegeneration);
 replay(20);
 assert(bear.hp>=injured+4000);
 match.damage(enemy,bear,1000,"pure");
 assert(!bear.itemRegeneration);
 const distant=addDrop("I04B",650);
 send(hero.actor,"unitPickup",{unit:bear.id,target:distant});
 assert.equal(bear.order.type,"pickup");
 match.drops=match.drops.filter(value=>value.id!==distant);
 replay(2);
 assert.notEqual(bear.order?.type,"pickup");
 assert.equal(bear.inventory[3],null);
 assert(syncBearInventory(match,bear));
 assert.deepEqual(hero.inventory,Array(6).fill(null));
 report.cases.push("Healing-Salve-limited-charges-Regeneration-break-and-disappearing-drop-revalidation");
 const wardCharges=bear.inventory[4].charges,wardAbility=data.itemCatalog.I05G.active;
 const at={x:Math.round(bear.x/256)+160,y:Math.round(bear.y/256)};
 send(hero.actor,"unitAbilityPoint",{unit:bear.id,arg:12,...at});
 assert([...match.units.values()].some(unit=>unit.key===wardAbility.unitId&&unit.owner===bear.id&&unit.x===at.x*256&&unit.y===at.y*256));
 assert.equal(bear.inventory[4]?.charges??0,wardCharges-1);
 if(bear.inventory[4]){
  replay(match,20);
  send(hero.actor,"unitAbilityTarget",{unit:bear.id,arg:12,target:hero.id});
  assert.equal(hero.inventory[0]?.id,"I05G");
  assert.equal(hero.inventory[0].charges,1);
 }
 report.cases.push("Observer-Ward-unit-or-point-placement-and-charge-transfer");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("item-orders.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
