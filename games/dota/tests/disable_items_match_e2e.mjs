import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/disable-items/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),actor=2,teams=[0,1,0,1,1];
const report={passed:false,isolatedData:isolated,nativeRuntimeObserved:false,actor,teams,operations:0,maxBytes:0,replayed:0,checks:[],cases:[],failures:[]};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const packets=[];
function test(name,body){
 try{body();report.cases.push(name);}
 catch(error){report.failures.push({name,error:error.stack});}
}
try{
 const {disableItems}=await import("../shared/disable-items.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {spiritBearFor,bearItemCommands}=await import("../shared/bear-inventory.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {isPaused}=await import("../shared/status.mjs");
 const {isDisarmed}=await import("../shared/disarm.mjs");
 const {isSilenced}=await import("../shared/silence.mjs");
 const {spellDamageTakenBasisPoints,hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const active=JSON.parse(await readFile(new URL("data.json",out)));
 Object.assign(report,{ruleVersion,combatSha256:sha(raw),activeSha256:sha(JSON.stringify(active)),heroCount:Object.keys(data.heroes).length});
 for(const [id,item]of Object.entries(active)){
  if(isolated)data.itemCatalog[id].active={...item,family:"disable"};
  const declared=data.itemCatalog[id].active;
  assert(declared&&Object.keys(item).every(key=>JSON.stringify(declared[key])===JSON.stringify(item[key])||key==="effects"&&item.effects.every(asset=>declared.effects.includes(asset))),"incomplete active "+id);
  if(!isolated)for(const name of item.effects)assert(manifest.assets[name]&&sha(await readFile(new URL("assets/"+manifest.assets[name].file,base)))===manifest.assets[name].sha256,name);
 }
 const staticSha=sha(JSON.stringify(data));
 function send(m,type,fields={},accepted=true){
  const seat=fields.actor??actor;
  const buf=encodeOperation({type,actor:seat,...fields,sequence:m.sequences[seat]+1,frame:m.frame+1});
  const before=m.eventId;
  assert(buf.byteLength<=20&&m.apply(decodeOperation(buf)));
  packets.push(Buffer.from(buf));
  report.operations++;report.maxBytes=Math.max(report.maxBytes,buf.byteLength);
  m.advance();
  assert.equal(!m.events.some(x=>x.n>before&&x.kind==="rejected"&&x.actor===seat),accepted,type+" acceptance at "+m.frame);
 }
 function replay(m,frames){
  const snapshot=JSON.stringify(m.checkpoint()),other=new DotaMatch(grid,data,"duel");
  other.restore(JSON.parse(snapshot));assert.equal(other.checksum(),m.checksum());
  for(let i=0;i<frames;i++){
   m.advance();other.advance();assert.equal(other.checksum(),m.checksum(),"resume at "+m.frame);
   report.replayed++;
  }
  report.checks.push({frame:m.frame,frames,checkpoint:sha(snapshot),end:m.checksum()});
 }
 function refresh(m){m.unitBodies.invalidate();m.vision.update(m,true);}
 function place(u,x,y=832){
  Object.assign(u,worldPoint(x,y),{order:{type:"hold"},nextAttack:100000,idleAggro:false,windup:null,target:0,route:[],cursor:0});
 }
 function equip(m,hero,ids){
  hero.inventory=Array.from({length:6},(_,i)=>ids[i]?m.itemRules.newEntry(ids[i],0):null);
  m.syncInventory(hero);m.updateVitals(hero);hero.hp=hero.maxHp;hero.mana=hero.maxMana;
 }
 function fixture(ids,owner="lina"){
  const m=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(const [i,key]of ["zeus","sniper",owner,"sven","mirana"].entries())send(m,"pick",{actor:i,arg:heroes.indexOf(key)});
  const [ally,target,hero,melee,side]=m.players;
  for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
  for(const [unit,x]of [[hero,-960],[ally,-1150],[target,-800],[melee,-670],[side,-320]]){
   place(unit,x);unit.level=18;m.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  equip(m,hero,ids);refresh(m);
  return {m,hero,target,ally,melee,side};
 }
 const events=(m,kind)=>m.events.filter(e=>e.kind===kind);
 const use=(m,unit,slot=0,accepted=true,seat=actor)=>send(m,"useTarget",{actor:seat,arg:slot,target:unit.id},accepted);
 const hasArt=(m,id)=>disableItems.visuals(m).some(row=>active[id].effects.includes(row.model));
 test("self cyclone bypasses own block, avoids landing damage and restores movement",()=>{
  const {m,hero,ally}=fixture(["I08Z"]);
  const mana=hero.mana;
  use(m,ally,0,false);assert.equal(hero.mana,mana);
  hero.skillState.buffs=["B0BI"];hero.magicImmune=true;
  const hp=hero.hp;use(m,hero);assert.equal(hero.mana,mana-7500);assert(isPaused(m,hero)&&hero.invulnerable&&hasArt(m,"I08Z"));
  replay(m,6);assert(hero.skillState.nativeFlyHeightFixed>0);replay(m,44);
  assert(!isPaused(m,hero)&&!hero.invulnerable&&!hero.pathingDisabled);replay(m,1);
  assert.equal(hero.hp,hp);assert.equal(events(m,"itemCycloneImpact").length,0);
 });
 test("cyclone landing follows native duration and separate JASS timer",()=>{
  const {m,hero,target}=fixture(["I08Z"]);target.magicImmune=true;use(m,target,0,false);target.magicImmune=false;
  const hp=target.hp;use(m,target);assert(isPaused(m,target)&&target.invulnerable);
  assert.equal(m.damage(hero,target,3000,"magic"),0);
  replay(m,49);assert(isPaused(m,target));replay(m,1);assert(!isPaused(m,target));assert.equal(target.hp,hp);
  replay(m,1);assert.equal(target.hp,hp-3750);assert.equal(events(m,"itemCycloneImpact").length,1);
  assert(!hasArt(m,"I08Z"));
 });
 test("Eul speed replaces native boots speed without adding another boot",()=>{
  const {m,hero}=fixture([]);
  const base=m.stats(hero).speed;
  for(const [ids,delta]of [[["I08Z"],40],[["I08Z","I08Z"],40],[["I02O","I08Z"],90],[["I08Z","I06B"],140],[["I08Z","I0MI"],95],[[],0]]){
   equip(m,hero,ids);assert.equal(m.stats(hero).speed,base+delta);
  }
 });
 test("Orchid counts settled damage above one and deals one separate magical pulse",()=>{
  const {m,hero,target,ally}=fixture(["I012"]);
  const mana=hero.mana;
  target.order={type:"cast",arg:0,target:hero.id};target.windup={type:"cast",at:100000};
  use(m,target);assert(isSilenced(m,target)&&hasArt(m,"I012"));assert.equal(target.windup,null);
  use(m,target,0,false);assert.equal(hero.mana,mana-10000);
  assert.equal(m.damage(ally,target,100,"pure"),100);
  assert.equal(m.damage(hero,target,10000,"magic"),7500);
  assert.equal(m.damage(ally,target,2500,"pure"),2500);
  replay(m,98);assert(isSilenced(m,target));const hp=target.hp;
  replay(m,1);assert(!isSilenced(m,target));assert.equal(target.hp,hp-2250);
  assert.equal(events(m,"itemSoulBurn").length,1);assert.equal(events(m,"itemSoulBurn")[0].raw,3000);
 });
 test("Orchid dispelled buff settles on the next damage and no repeated timer",()=>{
  const {m,hero,target}=fixture(["I012"]);use(m,target);replay(m,1);
  m.damage(hero,target,10000,"pure");target.skillState.buffs=target.skillState.buffs.filter(buff=>buff!=="B031");
  assert(!isSilenced(m,target));const hp=target.hp;m.damage(hero,target,400,"pure");
  assert.equal(target.hp,hp-400-2250);replay(m,100);assert.equal(events(m,"itemSoulBurn").length,1);
 });
 test("Atos uses the item mana and duration and alters movement only",()=>{
  const {m,hero,target,ally}=fixture(["I0OL"]);const old=m.stats(target),mana=hero.mana;
  use(m,ally,0,false);use(m,target);
  assert.equal(hero.mana,mana-5000);assert.equal(m.stats(target).speed,Math.max(100,Math.floor(old.speed*.4)));
  assert.equal(m.stats(target).interval,old.interval);assert(hasUnitAbility(m,target,"B0F5")&&hasArt(m,"I0OL"));
  replay(m,79);assert(m.stats(target).speed<old.speed);
  replay(m,1);assert.equal(m.stats(target).speed,old.speed);assert(!hasUnitAbility(m,target,"B0F5"));
 });
 test("Halberd suppresses attacks for 3 seconds melee and 4.5 seconds ranged",()=>{
  for(const close of [true,false]){
   const {m,target,melee}=fixture(["I0OV"]),victim=close?melee:target;
   const speed=m.stats(victim).speed;victim.windup={type:"attack",at:100000};
   use(m,victim);assert(isDisarmed(m,victim)&&!isSilenced(m,victim)&&hasArt(m,"I0OV"));
   assert.equal(m.stats(victim).speed,speed);assert.equal(victim.windup,null);
   replay(m,close?59:89);assert(isDisarmed(m,victim));replay(m,1);assert(!isDisarmed(m,victim));
  }
 });
 test("Halberd checks immunity at 100 ms and cleans on death",()=>{
  const {m,target,hero,melee}=fixture(["I0OV"]);use(m,target);target.magicImmune=true;
  replay(m,1);assert(isDisarmed(m,target));replay(m,1);assert(!isDisarmed(m,target));
  hero.itemCooldowns={};use(m,melee);m.damage(hero,melee,melee.hp,"pure");
  assert(!isDisarmed(m,melee));replay(m,2);assert(!hasArt(m,"I0OV"));
 });
 test("targeted block rules consume the item cost without applying effects",()=>{
  for(const id of ["I08Z","I012","I0OL","I0OV"]){
   const {m,target,hero}=fixture([id]);target.skillState.buffs=["B0BI"];
   const mana=hero.mana;use(m,target);
   assert.equal(events(m,"spellBlock").length,1);assert.equal(hero.mana,mana-active[id].manaCostHundredths);
   assert(!isPaused(m,target)&&!isSilenced(m,target)&&!isDisarmed(m,target)&&!hasArt(m,id));
  }
 });
 test("Valor distinguishes teams, bypasses block and expires exactly after seven seconds",()=>{
  for(const friend of [false,true]){
   const {m,hero,target,ally}=fixture(["I0N0"]),victim=friend?ally:target;
   use(m,hero,0,false);victim.skillState.buffs=["B0BI"];
   const sourceArmor=m.stats(hero).armor100,armor=m.stats(victim).armor100;
   use(m,victim);assert.equal(m.stats(hero).armor100,sourceArmor-700);assert.equal(m.stats(victim).armor100,armor+(friend?700:-700));assert(hasArt(m,"I0N0"));
   replay(m,139);assert.equal(m.stats(hero).armor100,sourceArmor-700);
   replay(m,1);assert.equal(m.stats(hero).armor100,sourceArmor);assert.equal(m.stats(victim).armor100,armor);
  }
 });
 test("Discord uses scripted 600+25 boundary and does not double amplify",()=>{
  const {m,hero,target,ally,melee,side}=fixture(["I0O3"]);
  place(target,-335);place(melee,-334);side.nativeAbilities=["A04R"];place(side,-500);refresh(m);
  const cast=()=>send(m,"usePoint",{arg:0,x:-960,y:832});
  cast();assert.equal(spellDamageTakenBasisPoints(m,target),12500);assert(hasArt(m,"I0O3"));
  for(const u of [hero,ally,side,melee])assert.equal(spellDamageTakenBasisPoints(m,u),10000);
  assert.equal(m.damage(hero,target,4000,"magic"),3750);
  equip(m,ally,["I0O3"]);send(m,"usePoint",{actor:0,arg:0,x:-960,y:832});
  assert.equal(spellDamageTakenBasisPoints(m,target),12500);replay(m,498);assert.equal(spellDamageTakenBasisPoints(m,target),12500);
  replay(m,2);assert.equal(spellDamageTakenBasisPoints(m,target),10000);
 });
 test("Purge removes the correct side, shares cooldown and converts the last charge in slot",()=>{
  for(const [id,empty] of [["I08R","I0EV"],["I0J9","I0JA"]]){
   const {m,hero,ally,target}=fixture([id,"I0J9"]);
   target.skillState.buffs=["B001","B002"];
   target.skillState.speedBonuses=[{ability:"A001",buff:"B001",moveBasisPoints:2000,until:m.frame+200}];
   target.skillState.slows=[{ability:"A002",buff:"B002",moveBasisPoints:500,until:m.frame+200}];
   use(m,target);assert.equal(hero.inventory[0].charges,7);assert(!hasUnitAbility(m,target,"B001")&&hasUnitAbility(m,target,"B002"));
   assert.equal(m.stats(target).speed,100);assert(hasArt(m,id));use(m,target,1,false);
   replay(m,39);assert(m.stats(target).speed>100);replay(m,40);assert(!hasUnitAbility(m,target,"Bprg"));
   replay(m,80);hero.inventory[0].charges=1;ally.skillState.buffs=["B003"];
   ally.skillState.slows=[{ability:"A003",buff:"B003",moveBasisPoints:4000,until:m.frame+100}];
   use(m,ally);assert(!hasUnitAbility(m,ally,"B003"));assert.equal(hero.inventory[0].id,empty);assert.equal(hero.inventory[0].charges,0);
   use(m,target,0,false);
  }
 });
 test("Diffusal attacks burn at most 25 on valid hit, including empty blades",()=>{
  for(const [id,amount,illusion] of [["I08R",2500,false],["I0JA",1200,false],["I0J9",2500,true]]){
   const {m,hero,target}=fixture([id]);target.mana=amount;hero.illusion=illusion;
   hero.nextAttack=0;send(m,"attack",{target:target.id});
   for(let i=0;i<50&&!events(m,"attackImpact").length;i++)m.advance();
   assert(events(m,"attackImpact").length>0);assert.equal(events(m,"itemFeedback").length,illusion?0:1);
   if(!illusion)assert(events(m,"itemFeedback")[0].raw<=2500&&target.mana<500);
  }
 });
 test("Halberd maim uses its attack watcher and removes both slows",()=>{
  const {m,hero,target}=fixture(["I0OV"]);
  let selected=0;
  for(let i=1;i<300;i++)if((((Math.imul(i,1664525)+1013904223)>>>0)%10000)<1500){selected=i;break;}
  assert(selected);m.seed=selected;hero.nextAttack=0;
  const before=m.stats(target);send(m,"attack",{target:target.id});
  for(let i=0;i<50&&!events(m,"itemMaim").length;i++)m.advance();
  assert.equal(events(m,"itemMaim").length,1);
  hero.nextAttack=100000;assert(m.stats(target).speed<before.speed&&m.stats(target).interval>before.interval);
  replay(m,81);assert.equal(m.stats(target).speed,before.speed);assert.equal(m.stats(target).interval,before.interval);
 });
 test("queued out-of-range use gets cancelled without charge when target vanishes",()=>{
  const {m,hero,target}=fixture(["I0OV"]);place(target,-200);refresh(m);const mana=hero.mana;
  use(m,target);assert.equal(hero.order?.type,"useItem");assert.equal(hero.mana,mana);
  target.hidden=true;replay(m,1);assert.notEqual(hero.order?.type,"useItem");assert.equal(hero.mana,mana);
 });
 test("Purge pauses creeps for three seconds and explicitly strips E41 abilities",()=>{
  const {m}=fixture(["I08R"]),creep=[...m.units.values()].find(u=>u.kind==="creep"&&u.team===1&&u.role==="melee");
  place(creep,-830);creep.hp=creep.maxHp;creep.nativeAbilities=["Aetl","A1W3","A000"];creep.skillState={buffs:["B02U","BHtc"]};refresh(m);
  use(m,creep);assert(isPaused(m,creep));assert.deepEqual(creep.nativeAbilities,["A000"]);assert(!hasUnitAbility(m,creep,"B02U"));
  replay(m,59);assert(isPaused(m,creep));replay(m,1);assert(!isPaused(m,creep));replay(m,20);assert(!hasUnitAbility(m,creep,"Bprg"));
 });
 test("Purge destroys a hostile summon and does not pause a hero",()=>{
  const {m,target,ally}=fixture(["I08R"]);
  const image=m.spawnSummoned(target,m.blueprint(target),[-870,832],{ability:"image"});
  place(image,-870);image.hp=image.maxHp=100000;refresh(m);
  use(m,image);assert.equal(image.hp,0);equip(m,ally,["I0J9"]);use(m,target,0,true,0);assert(!isPaused(m,target));replay(m,2);
 });
 test("Purge releases cyclone immediately but leaves the separate landing timer",()=>{
  const {m,target,ally}=fixture(["I08Z"]);equip(m,ally,["I08R"]);use(m,target);assert(isPaused(m,target));
  use(m,target,0,true,0);assert(!isPaused(m,target)&&!target.invulnerable);
  replay(m,50);assert.equal(events(m,"itemCycloneImpact").length,1);
 });
 test("A022 excludes duplicate mana burn on the first positive damage",()=>{
  const {m,hero,target}=fixture(["I0J9"],"antiMage");send(m,"learn",{arg:0});
  place(hero,-905);refresh(m);hero.nextAttack=0;send(m,"attack",{target:target.id});
  for(let i=0;i<45&&target.mana===target.maxMana;i++)m.advance();
  assert(target.mana<target.maxMana);assert.equal(events(m,"itemFeedback").length,0);
 });
 test("a Spirit Bear death cannot strand a cycloned target in the air",()=>{
  const {m,hero,target}=fixture([],"loneDruid");
  hero.points=4;
  send(m,"learn",{arg:0});send(m,"learn",{arg:0});send(m,"cast",{arg:0,target:0});m.advance(13);
  const bear=spiritBearFor(m,hero.actor);assert(bear);
  place(bear,-850);refresh(m);
  const drop=m.nextId++;
  m.drops.push({id:drop,itemId:"I08Z",charges:0,x:bear.x,y:bear.y});
  send(m,"unitPickup",{unit:bear.id,target:drop});
  assert.equal(bearItemCommands(m,bear)[0]?.target,"unit");
  send(m,"unitAbilityTarget",{unit:bear.id,arg:8,target:target.id});
  assert(isPaused(m,target)&&target.invulnerable);
  m.damage(target,bear,bear.hp+1,"pure");
  assert.equal(bear.hp,0);replay(m,51);
  assert(!isPaused(m,target)&&!target.invulnerable);
  assert.equal(events(m,"itemCycloneImpact").length,1);
 });
 test("funded shop purchase, eight uses, empty blade, upgrade and shared recharge",()=>{
  const m=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(const [index,name]of ["zeus","sniper","lina","sven","mirana"].entries())send(m,"pick",{actor:index,arg:heroes.indexOf(name)});
  const hero=m.hero(actor),ally=m.hero(0);
  assert.equal(hero.gold,Math.floor(4375/2)-250);
  hero.gold=4375;
  const buy=id=>send(m,"buy",{arg:m.itemIds.indexOf(id)});
  buy("I044");replay(m,19);buy("I044");buy("I04W");buy("I06Y");
  const slot=hero.inventory.findIndex(entry=>entry?.id==="I08R");
  assert(slot>=0);assert.equal(hero.inventory[slot].charges,8);
  for(let i=0;i<8;i++){
   if(i){m.advance(157);replay(m,2);}
   use(m,ally,slot);assert.equal(hero.inventory[slot].charges,7-i);
  }
  assert.equal(hero.inventory[slot].id,"I0EV");
  buy("I06Y");
  const upgraded=hero.inventory.findIndex(entry=>entry?.id==="I0J9");
  assert(upgraded>=0);assert.equal(hero.inventory[upgraded].charges,8);
  use(m,ally,upgraded,false);m.advance(155);replay(m,2);
  use(m,ally,upgraded);assert.equal(hero.inventory[upgraded].charges,7);
 });
 test("Batrider stack abilities are explicitly removed by DU1 only when registered",()=>{
  for(const bat of [true,false]){
   const {m,ally}=fixture(["I08R"],bat?"batrider":"lina"),def=active.I08R;
   ally.nativeAbilities=[def.dynamicIds[0],def.dynamicIds[39],"A000"];
   ally.skillState.buffs=[def.dynamicBuff];
   use(m,ally);assert.equal(ally.nativeAbilities.length,bat?1:3);
   assert.equal(hasUnitAbility(m,ally,def.dynamicBuff),!bat);replay(m,2);
  }
 });
 assert.equal(sha(JSON.stringify(data)),staticSha);
 report.passed=!report.failures.length;
}catch(error){report.error=error.stack;}
finally{
 const name=isolated?"match-isolated":"match",bytes=Buffer.concat(packets);
 report.packetSha256=sha(bytes);
 await writeFile(new URL(name+".bin",out),bytes);await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,commands:report.operations,replayed:report.replayed,error:report.error,failures:report.failures}));
assert(report.passed);
