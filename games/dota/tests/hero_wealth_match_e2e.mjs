import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {heroWealth}from "../shared/hero-wealth.mjs";
import {inventoryArgument}from "../shared/inventory-orders.mjs";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {summonItems}from "../shared/summon-items.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/nearby-rewards/wealth-match/",root);
await mkdir(out,{recursive:true});
const raw=await readFile(process.argv[2]??new URL("assets/combat.json",root)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),commands:0,maxBytes:0,stages:[],cases:[],failures:[]};

function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(error){report.failures.push({name,error:error.stack});}
}

function send(match,actor,type,fields={},frames=1){
 const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,arg:0,...fields});
 report.commands++;
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 assert(match.apply(decodeOperation(packet)),type+" by seat "+actor);
 match.advance(frames);
}

function fixture(keys=["sven","sniper"],playerTeams=[0,1]){
 const match=new DotaMatch(grid,data,"duel",{playerTeams});
 for(const [actor,key]of keys.entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
 assert.equal(match.phase,"playing");
 return match;
}

function check(match,stage,items){
 const cash=match.players.map((hero,actor)=>hero?.gold??match.draft.opening.balances[actor]);
 const checksum=match.checksum(),wealth=heroWealth(match);
 assert.deepEqual(wealth,cash.map((value,actor)=>value+items[actor]),stage);
 assert(wealth.every(Number.isSafeInteger));
 assert.equal(match.checksum(),checksum);
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.deepEqual(heroWealth(copy),wealth,stage+" after restore");
 assert.equal(copy.checksum(),checksum);
 report.stages.push({stage,frame:match.frame,cash,items,wealth,checksum});
 return wealth;
}

function equip(match,hero,ids){
 hero.inventory=Array.from({length:6},(_,i)=>ids[i]?match.itemRules.newEntry(ids[i],match.frame*50):null);
 match.syncInventory(hero);
}

function give(match,source,target,slot=0){
 send(match,source.ownerActor??source.actor,"unitGiveItem",{unit:source.id,target:target.id,arg:inventoryArgument(match,source,slot)},12);
}

test("ten seats, draft balances and reliable gold",()=>{
 const playerTeams=[1,0,1,1,0,1,0,0,1,0],match=DotaMatch.open(grid,data,"duel",{playerTeams});
 const roster=["sven","sniper","lina","lion","lich","axe","warlock","tinker","meepo","loneDruid"];
 const empty=Array(10).fill(0),start=check(match,"before picks",empty);
 assert.deepEqual(start,Array(10).fill(875));
 match.advance(300);
 match.factionGold=[1100,2200];
 for(const [actor,key]of roster.entries()){
  match.creditPlayerGold(actor,actor+1);
  if(actor===9){
   assert.deepEqual(check(match,"nine picked",empty),roster.map((_,i)=>(i===9?875:625)+i+1));
  }
  send(match,actor,"pick",{arg:heroes.indexOf(key)});
 }
 assert.deepEqual(start,Array(10).fill(875));
 for(const hero of match.players){
  assert.equal(hero.skillState.buyback.reliableGold,hero.actor+1);
  equip(match,hero,hero.actor%2?["I02O"]:["I05G"]);
 }
 const values=check(match,"all ten picked",roster.map((_,i)=>i%2?450:150));
 assert.deepEqual(values,roster.map((_,i)=>625+i+1+(i%2?450:150)));
 return {playerTeams,values};
});

test("purchase, loan, return, bear, ground, pickup, storage and courier",()=>{
 const match=DotaMatch.open(grid,data,"duel",{playerTeams:[0,0,1]});
 match.advance(300);
 for(const [actor,key]of ["loneDruid","sven","sniper"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
 const [hero,ally,enemy]=match.players;
 const before=check(match,"uneven teams",[0,0,0]);
 send(match,0,"buy",{arg:match.itemIds.indexOf("I02O"),target:20005});
 assert.deepEqual(check(match,"purchase",[450,0,0]),before);
 send(match,0,"learn");
 send(match,0,"cast",{},20);
 const bear=match.units.get(hero.skillState.loneDruid.bearId);
 assert.equal(bear.key,"n004");
 give(match,hero,ally);
 assert.deepEqual([ally.inventory[0].id,ally.inventory[0].originalId,ally.inventory[0].owner],["I00A","I02O",hero.id]);
 check(match,"loan",[0,0,0]);
 give(match,ally,hero);
 assert.equal(hero.inventory[0].id,"I02O");
 check(match,"return",[450,0,0]);
 give(match,hero,bear);
 assert.equal(bear.inventory[0].id,"I02O");
 check(match,"bear",[450,0,0]);
 send(match,0,"unitDropItem",{unit:bear.id,x:Math.trunc(hero.x/256)+16,y:Math.trunc(hero.y/256),arg:inventoryArgument(match,bear,0)},12);
 const drop=match.drops.find(entry=>entry.itemId==="I02O");
 assert.equal(drop.owner,hero.id);
 check(match,"ground",[0,0,0]);
 send(match,0,"pickup",{target:drop.id},12);
 check(match,"pickup",[450,0,0]);
 give(match,hero,bear);
 match.damage(enemy,bear,bear.hp+1000,"pure");
 assert.equal(hero.skillState.loneDruid.storage.slots[0].id,"I02O");
 check(match,"bear storage",[0,0,0]);
 equip(match,ally,["I05J","I02O"]);
 send(match,1,"use");
 const courier=[...match.units.values()].find(unit=>summonItems.isCourier(unit));
 assert(courier);
 give(match,ally,courier,1);
 assert.equal(courier.inventory[0].id,"I02O");
 check(match,"courier",[0,0,0]);
 return {bear:bear.key,courier:courier.key};
});

test("FU0 from first matching FT0, FR0 or FQ0",()=>{
 const match=fixture(),hero=match.hero(0),rows=data.itemRegistration.rows;
 const codes=new Set(rows.flatMap(row=>[row.FT0,row.FR0,row.FQ0]).filter(Boolean));
 assert.equal(rows.length,364);
 assert.equal(codes.size,921);
 const prices={};
 for(const code of codes){
  const rawcode=Buffer.alloc(4);
  rawcode.writeUInt32BE(code);
  const id=rawcode.toString("ascii"),first=rows.find(row=>row.FT0===code||row.FR0===code||row.FQ0===code);
  hero.inventory[5]={id,charges:3,acquiredAtMs:0};
  const value=heroWealth(match)[0]-hero.gold;
  assert.equal(value,first.FU0??0,id);
  prices[id]=value;
 }
 const exclusive=Object.entries(data.itemCatalog).filter(([,item])=>item.name.startsWith("Aghanim's Scepter (")&&item.id!=="I0AY");
 assert.equal(exclusive.length,67);
 for(const [id]of exclusive)assert.equal(prices[id],0);
 for(const [id,expected]of Object.entries({I02O:450,I00A:450,I02Q:450,I0AY:4200,I0K6:1960,I08R:3150,I0J9:3850,I0EV:0,I0JA:0,I0A1:7800,I0LJ:7800,I0B1:1000})){
  assert.equal(prices[id],expected,id);
 }
 hero.inventory=[{id:"h011"},{id:"ZZZZ"},null,{id:"I0R7",originalId:"I0AY"},null,{id:"I02O"},{id:"I0A1"}];
 assert.equal(heroWealth(match)[0],hero.gold+450);
 const alternate=new DotaMatch(grid,{...data,itemRegistration:{rows:[{inventoryId:"I02O"},...rows]}},"duel");
 send(alternate,0,"pick",{arg:heroes.indexOf("sven")});
 equip(alternate,alternate.hero(0),["I02O"]);
 assert.equal(heroWealth(alternate)[0],alternate.hero(0).gold);
 assert.equal(heroWealth(match)[0],hero.gold+450);
 return {rows:rows.length,codes:codes.size,exclusive:exclusive.length,pricesHash:createHash("sha256").update(JSON.stringify(prices)).digest("hex")};
});

test("charges and cross-owner ward stacks",()=>{
 const match=fixture(["sven","lina","lion","sniper"],[0,0,0,1]),[hero,ally,helper]=match.players;
 const charges=[0,1,2,8,99];
 equip(match,hero,["I05G","I05G","I05H","I0GH","I0HB","I0BK"]);
 for(const count of charges){
  for(const entry of hero.inventory)entry.charges=count;
  check(match,"charges "+count,[150+150+200+180+500+5075,0,0,0]);
 }
 equip(match,hero,["I05G","I05H"]);
 equip(match,ally,["I05G","I05H"]);
 give(match,ally,helper,1);
 assert.equal(helper.inventory[0].owner,ally.id);
 give(match,hero,ally);
 assert.equal(ally.inventory[0].charges,4);
 assert.equal(ally.inventory[0].owner,undefined);
 check(match,"own stack received foreign wards",[200,150,0,0]);
 give(match,hero,ally,1);
 give(match,helper,ally);
 assert.equal(ally.inventory[1].charges,4);
 assert.equal(ally.inventory[1].owner,hero.id);
 check(match,"foreign stack received own wards",[0,150,0,0]);
 return {charges};
});

test("rapier combines, drops on death and retains ownership on capture",()=>{
 const match=fixture(),[owner,enemy]=match.players,shop=match.shops.find(value=>value.id==="u");
 Object.assign(owner,worldPoint(...shop.xy),{gold:6200});
 equip(match,owner,[null,null,null,null,null,"I02O"]);
 for(const id of ["I049","I04X"])send(match,0,"buy",{arg:match.itemIds.indexOf(id),target:shop.orderId});
 assert.equal(owner.gold,0);
 assert.equal(owner.inventory[0].id,"I0A1");
 check(match,"crafted sword",[8250,0]);
 Object.assign(enemy,worldPoint(shop.xy[0]+70,shop.xy[1]));
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.damage(enemy,owner,owner.hp+1000,"pure");
 assert.equal(owner.hp,0);
 const drop=match.drops.find(entry=>entry.itemId==="I0A1");
 assert.equal(drop.owner,owner.id);
 check(match,"dead with boots",[450,0]);
 send(match,1,"pickup",{target:drop.id},12);
 assert.deepEqual([enemy.inventory[0].id,enemy.inventory[0].owner],["I0LJ",owner.id]);
 check(match,"captured sword",[450,0]);
 return {cost:6200,wealth:7800};
});

test("CI1 carriers and excluded units in constructed Match states",()=>{
 const match=fixture(),owner=match.hero(1),other=match.hero(0);
 const types=data.experience.ancientExceptions;
 assert.deepEqual(types,["n004","n01G","n01C","n018","e00K","e00I","e00L","e01J"]);
 const body=data.creeps.sentinel.melee;
 function carrier(definition){
  const unit=match.spawnSummoned(owner,definition,[0,0],{controllable:false});
  unit.inventory=[{id:"I02O",owner:owner.id},{id:"I0A1",owner:other.id},null,null,null,{id:"I05G"}];
  unit.gold=5000;
  return unit;
 }
 carrier(body);
 const bear=data.abilities.A0A5.bears[0];
 carrier(bear).isIllusion=true;
 carrier(data.summonedUnits.N0MM).illusion=true;
 carrier(bear).ownerHeroId=other.id;
 check(match,"ineligible carriers",[0,0]);
 for(const [index,id]of types.entries()){
  carrier(data.abilities.A0A5.bears.find(value=>value.id===id)??{...body,id});
  check(match,"carrier "+id,[0,600*(index+1)]);
 }
 const clone=carrier(data.abilities[data.heroes.meepo.abilities[3]].clone);
 assert.equal(clone.key,"H00J");
 assert(data.experience.heroTypes.includes(clone.key));
 check(match,"native hero type without script marker",[0,5400]);
 return {bearTypes:types.slice(0,4),injectedIgnisTypes:types.slice(4)};
});

test("Tempest Double and Divided We Stand",()=>{
 const match=fixture(["arcWarden","meepo"]),[hero,meepo]=match.players;
 for(const player of match.players){
  player.level=6;
  match.updateVitals(player);
  player.mana=player.maxMana;
 }
 equip(match,hero,["I02O","I05G","I05H","I0GH","I0AW","I0A1"]);
 equip(match,meepo,["I02O"]);
 send(match,0,"learn",{arg:3});
 send(match,1,"learn",{arg:3});
 const clone=match.units.get(meepo.skillState.meepo.clones[0]);
 assert.equal(clone.key,"H00J");
 assert.equal(clone.inventory[0].id,"I02O");
 const base=450+150+200+180+7800;
 check(match,"copied boots",[base,450]);
 send(match,0,"cast",{arg:3},20);
 const double=match.units.get(hero.skillState.arcWarden.doubles[0].unit);
 assert.equal(double.key,"N0MM");
 assert.deepEqual(double.inventory.map(entry=>entry?.id??null),["I02O",null,null,"I0GH",null,"I0A1"]);
 check(match,"copied gear",[base+450+180+7800,450]);
 match.damage(meepo,double,double.hp+1000,"pure");
 assert.equal(double.hp,0);
 check(match,"dead double before removal",[base+450+180+7800,450]);
 match.advance(60);
 assert(!match.units.has(double.id));
 check(match,"removed double",[base,450]);
 clone.inventory[1]={...match.itemRules.newEntry("I05G",0),owner:meepo.id};
 check(match,"explicitly owned clone item",[base,600]);
 return {double:double.key,clone:clone.key};
});

report.passed=!report.failures.length;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,ruleVersion,cases:report.cases.length,stages:report.stages.length,commands:report.commands,maxBytes:report.maxBytes,failures:report.failures}));
if(!report.passed)process.exitCode=1;
