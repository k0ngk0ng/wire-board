import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/utility-items/",base);
await mkdir(out,{recursive:true});
const actor=2,teams=[0,1,0,1,1],isolated=process.argv.includes("--isolated");
const report={passed:false,isolatedData:isolated,nativeRuntimeObserved:false,teams,actor,operations:0,maxBytes:0,replayed:0,checks:[],cases:[],failures:[]};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const packets=[];
function test(name,body){
 try{body();report.cases.push(name);}
 catch(error){report.failures.push({name,error:error.stack});}
}
try{
 const {utilityItems}=await import("../shared/utility-items.mjs");
 const {itemFamily}=await import("../shared/item-events.mjs");
 const {itemTarget}=await import("../shared/item-effects.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const active=JSON.parse(await readFile(new URL("data.json",out)));
 if(isolated){
  const extras=JSON.parse(await readFile(new URL("supplement.json",out)));
  for(const [id,values]of Object.entries(extras))Object.assign(values.chargeListener?data.itemCatalog[id]:data.itemCatalog[id].active,values);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(raw),activeSha256:sha(JSON.stringify(active)),heroCount:Object.keys(data.heroes).length});
 for(const [id,definition]of Object.entries(active)){
  if(isolated)data.itemCatalog[id].active=definition;
  const actual=data.itemCatalog[id].active;
  assert.equal(itemFamily(actual),utilityItems,id);
  for(const key of Object.keys(definition))assert.deepEqual(actual[key],definition[key],id+" "+key);
  if(!isolated)for(const name of definition.effects)assert(manifest.assets[name]&&sha(await readFile(new URL("assets/"+manifest.assets[name].file,base)))===manifest.assets[name].sha256);
 }
 const staticSha=sha(JSON.stringify(data));
 function send(m,type,fields={},accepted=true){
  const seat=fields.actor??actor;
  const buf=encodeOperation({type,actor:seat,...fields,frame:m.frame+1,sequence:m.sequences[seat]+1});
  const n=m.eventId;
  assert(buf.byteLength<=20&&m.apply(decodeOperation(buf)));
  packets.push(Buffer.from(buf));report.operations++;report.maxBytes=Math.max(report.maxBytes,buf.byteLength);
  m.advance();
  assert.equal(!m.events.some(e=>e.n>n&&e.kind==="rejected"&&e.actor===seat),accepted,type+" at "+m.frame);
 }
 function replay(m,frames){
  const saved=JSON.stringify(m.checkpoint()),peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(saved));assert.equal(peer.checksum(),m.checksum());
  for(let i=0;i<frames;i++){
   m.advance();peer.advance();assert.equal(peer.checksum(),m.checksum(),"frame "+m.frame);
   assert.deepEqual(peer.hero(actor).inventory,m.hero(actor).inventory);report.replayed++;
  }
  report.checks.push({frame:m.frame,frames,checkpoint:sha(saved),end:m.checksum()});
 }
 const refresh=m=>{m.unitBodies.invalidate();m.vision.update(m,true);};
 function place(unit,x,y=832){
  Object.assign(unit,worldPoint(x,y),{order:{type:"hold"},idleAggro:false,route:[],cursor:0,nextAttack:100000,target:0,windup:null});
 }
 function fixture(items=[],key="lina",natural=false,enemy="sniper"){
  const m=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(const [seat,id]of ["zeus",enemy,key,"mirana","doom"].entries())send(m,"pick",{actor:seat,arg:heroes.indexOf(id)});
  const [ally,target,hero,far,side]=m.players;
  if(!natural){
   for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
   for(const [unit,x,y]of [[hero,-960,832],[ally,-1056,832],[target,-748,832],[far,-520,1320],[side,-570,455]]){
    place(unit,x,y);unit.level=16;m.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
   }
   hero.inventory=Array.from({length:6},(_,i)=>items[i]?m.itemRules.newEntry(items[i],0):null);m.syncInventory(hero);refresh(m);
  }
  return {m,hero,target,ally};
 }
 function tree(m,x=-864,y=832){
  const definition=data.abilities.A21E.tree;
  const id=m.destructibles.createTemporary(definition,{...worldPoint(x,y),source:m.hero(actor).id,facingMilliDegrees:270000,variation:0,durationMs:90000,scaleBasisPoints:10000});
  return {id,x,y};
 }
 const events=(m,kind)=>m.events.filter(row=>row.kind===kind);
 const point=(m,p,slot=0,ok=true,seat=actor)=>send(m,"usePoint",{arg:slot,x:p.x,y:p.y,actor:seat},ok);
 const share=(m,unit,slot=0,ok=true,seat=actor)=>send(m,"useTarget",{arg:slot,target:unit.id,actor:seat},ok);
 const buy=(m,id)=>send(m,"buy",{arg:m.itemIds.indexOf(id)});
 test("original shop converts ranged and melee blades and drops duplicates and Admiral's blade",()=>{
  for(const [key,result]of [["lina","I0HP"],["sven","I0HR"],["kunkka",null]]){
   const {m,hero}=fixture([],key,true),previous=structuredClone(m.drops);buy(m,"I0HR");assert.equal(hero.gold,Math.floor(4375/2)-250-225);
   assert.equal(hero.inventory.find(Boolean)?.id??null,result);
   if(result){replay(m,19);buy(m,"I0HR");assert.equal(hero.inventory.filter(Boolean).length,1);}
   const blades=m.drops.filter(row=>row.itemId==="I0HR"||row.itemId==="I0HP");
   assert.equal(blades.length,1);assert.equal(blades[0].owner,hero.id);assert.equal(blades[0].itemId,"I0HR");
   assert.deepEqual(m.drops.filter(row=>row.id!==blades[0].id),previous);replay(m,2);
  }
 });
 test("quelling cuts a single original tree and updates geometry, sight and cooldown",()=>{
  const {m,hero}=fixture(["I0HR"]);
  const tree=m.destructibles.livingTrees().find(value=>Math.abs(value.x/256)<4500&&Math.abs(value.y/256)<4500);
  const pos={x:Math.round(tree.x/256),y:Math.round(tree.y/256)};
  place(hero,pos.x-180,pos.y);refresh(m);
  const epoch=m.destructibles.epoch;
  point(m,pos);assert(!m.destructibles.alive(tree.id));assert.equal(m.destructibles.epoch,epoch+1);
  assert.deepEqual(m.destroyedTrees.map(row=>row.id),[tree.id]);assert.equal(events(m,"treeDeath").length,1);
  assert.equal(hero.itemCooldowns.A1FD,(m.frame-m.started)*50+5000);
  assert(utilityItems.visuals(m).some(row=>row.model===active.I0HP.effects[0]));replay(m,5);
  point(m,pos,0,false);assert.equal(events(m,"treeDeath").length,1);
 });
 test("invalid ground and a lost chased tree cost no Tango charges",()=>{
  const {m,hero}=fixture(["I05C"]);point(m,{x:-960,y:832},0,false);assert.equal(hero.inventory[0].charges,4);
  const distant=tree(m,-470,832);
  point(m,distant);assert.equal(hero.order?.type,"useItem");assert.equal(hero.inventory[0].charges,4);
  assert(m.destructibles.killTree(distant.id,{source:m.hero(1).id}));replay(m,2);
  assert.notEqual(hero.order?.type,"useItem");assert.equal(hero.inventory[0].charges,4);assert(!hasUnitAbility(m,hero,"B07L"));
 });
 test("Tango consumes one temporary tree and restores sixteen integer pulses despite damage",()=>{
  const {m,hero,target}=fixture(["I05C"]);hero.hp-=50000;
  const close=tree(m);point(m,close);assert.equal(hero.inventory[0].charges,3);
  assert(!m.destructibles.alive(close.id));assert(hasUnitAbility(m,hero,"B07L"));
  assert.equal(events(m,"tangoHeal").length,1);assert.equal(events(m,"tangoHeal")[0].amount,700);
  point(m,close,0,false);assert.equal(hero.inventory[0].charges,3);
  m.damage(target,hero,4000,"pure");replay(m,299);const healed=events(m,"tangoHeal");
  assert.equal(healed.length,16);assert.equal(healed.reduce((n,e)=>n+e.amount,0),11200);
  assert.deepEqual(healed.map(e=>e.frame),Array.from({length:16},(_,i)=>healed[0].frame+i*20));
  replay(m,20);assert(!hasUnitAbility(m,hero,"B07L")&&!hasUnitAbility(m,hero,"A0PV"));
 });
 test("Aeat refreshes the existing stream while A2VG cannot refresh it",()=>{
  for(const shared of [true,false]){
   const {m,hero}=fixture(["I05C","I0Q6"]);hero.hp-=50000;
   const first=tree(m);point(m,first);replay(m,29);
   const second=tree(m,-960,928);point(m,second,shared?1:0);
   assert.equal(events(m,"tangoHeal").length,2);replay(m,330);
   assert.equal(events(m,"tangoHeal").length,shared?16:18);
   assert.equal(hero.inventory[0].charges,shared?3:2);
  }
 });
 test("sharing a single Tango requires another allied hero with a free slot",()=>{
  const {m,hero,target,ally}=fixture(["I05C"]);
  share(m,hero,0,false);share(m,target,0,false);
  ally.inventory=Array.from({length:6},()=>m.itemRules.newEntry("I044",0));m.syncInventory(ally);share(m,ally,0,false);
  ally.inventory[3]=null;m.syncInventory(ally);share(m,ally);assert.equal(hero.inventory[0].charges,3);
  assert.equal(ally.inventory[3].id,"I0Q6");assert.equal(ally.inventory[3].charges,1);
  assert(!hasUnitAbility(m,hero,"B07L"));share(m,hero,3,false,0);
  const food=tree(m,-1056,928);point(m,food,3,true,0);
  assert.equal(ally.inventory[3],null);assert.equal(ally.itemCooldowns.A2VG,(m.frame-m.started)*50+60000);
  assert(hasUnitAbility(m,ally,"B07L"));replay(m,2);
 });
 test("Tango caps at current maximum life and releases its native status on death",()=>{
  const {m,hero,target}=fixture(["I05C"]);hero.hp-=200;
  point(m,tree(m));assert.equal(hero.hp,hero.maxHp);assert.equal(events(m,"tangoHeal")[0].amount,200);
  m.damage(target,hero,hero.hp,"pure");assert.equal(hero.hp,0);assert(!hasUnitAbility(m,hero,"B07L"));
  replay(m,22);assert.equal(events(m,"tangoHeal").length,1);
 });
 test("ward damage is limited to visible enemy Observer and Sentry Wards",()=>{
  for(const key of ["o004","oeye"]){
   const {m,hero,target}=fixture(["I0HR"]);
   const ward=m.spawnSummoned(target,data.summonedUnits[key],[-765,832],{ability:"ward",durationMs:420000});
   place(ward,-765);ward.hidden=true;refresh(m);const aim={x:-765,y:832};
   point(m,aim,0,false);ward.hidden=false;ward.team=hero.team;point(m,aim,0,false);
   ward.team=target.team;m.reveal(hero,worldPoint(-765,832),500,10000,{trueSightRadius:500,ability:"Adt1"});refresh(m);
   point(m,aim);assert.equal(ward.maxHp-ward.hp,10000);assert.equal(events(m,"treeDeath").length,0);
   point(m,aim,0,false);replay(m,98);point(m,aim);assert.equal(ward.hp,0);
  }
 });
 test("Quelling modifies only eligible primary attacks, not magical hits or attacks on heroes",()=>{
  for(const [key,factor]of [["lina",11200],["sven",13200]]){
   const {m,hero,target}=fixture(["I0HR"],key);
   const creep=[...m.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1&&unit.role==="melee");
   place(creep,-855);creep.hp=creep.maxHp;refresh(m);
   assert.equal(m.damage(hero,creep,100,"magic"),100);
   hero.nextAttack=0;send(m,"attack",{target:creep.id});
   for(let i=0;i<45&&!events(m,"itemQuellingBonus").length;i++)m.advance();
   const bonus=events(m,"itemQuellingBonus")[0];assert(bonus);assert.equal(bonus.amount,Math.floor(bonus.raw*factor/10000));
   place(target,-855);place(creep,-1500);hero.nextAttack=0;refresh(m);send(m,"attack",{target:target.id});replay(m,25);
   assert.equal(events(m,"itemQuellingBonus").length,1);
  }
 });
 test("unavailable peach and powder definitions do not grant abilities or shop offers",()=>{
  for(const key of ["I0QF","I0QH","I0GF"]){
   const {m,hero}=fixture([key]);
   assert(!m.shops.some(shop=>shop.stock.includes(key)));
   assert(active[key].unavailable);
   const previous=JSON.stringify(hero.inventory);
   const result=m.itemRules.use(hero,0,{nowMs:0,validTarget:true,point:{x:-960,y:832}});
   assert(!result.ok);point(m,{x:-960,y:832},0,false);send(m,"use",{arg:0},false);
   assert.equal(JSON.stringify(hero.inventory),previous);assert.equal(events(m,"item").length,0);replay(m,2);
  }
 });
 report.naturalApproaches=[];
 for(const id of ["I05C","I0HR"])test("natural "+id+" purchase and approach from spawn to an original forest edge",()=>{
  const {m,hero}=fixture([],"lina",true);
  const original=m.destructibles.livingTrees().find(value=>value.id===4816);
  const click={x:original.x/256,y:original.y/256},origin={x:hero.x,y:hero.y};
  const count=id==="I05C"?4:0;
  assert(original);buy(m,id);assert.equal(hero.inventory[0].charges,count);
  const selected=active[hero.inventory[0].id];
  const op=Object.freeze({type:"usePoint",arg:0,...click});
  const first=itemTarget(m,hero,selected,op);
  assert(first.valid);assert.deepEqual(first.point,click);
  assert.equal(first.range,selected.castRange);
  assert(!itemTarget(m,hero,selected,{...op,x:-6864,y:-6784,target:original.id}).valid);
  point(m,click);
  const decoded=decodeOperation(Uint8Array.from(packets.at(-1)).buffer);
  assert.deepEqual([decoded.x,decoded.y],[click.x,click.y]);
  assert.equal(hero.order?.type,"useItem");assert.equal(hero.inventory[0].charges,count);
  assert.equal(hero.order.input.x,click.x);assert.equal(hero.order.input.y,click.y);
  replay(m,8);
  for(let i=0;i<220&&m.destructibles.alive(original.id);i++)m.advance();
  assert(!m.destructibles.alive(original.id),"tree still alive at distance "+Math.round(Math.hypot(hero.x-original.x,hero.y-original.y)/256));
  assert.equal(events(m,"treeDeath").length,1);
  assert.deepEqual(events(m,"item").at(-1).point,click);
  const traveled=Math.round(Math.hypot(hero.x-origin.x,hero.y-origin.y)/256);
  const edgeDistance=Math.round(Math.hypot(Math.max(0,Math.abs(hero.x-original.x)/256-64),Math.max(0,Math.abs(hero.y-original.y)/256-64)));
  assert(traveled>100&&edgeDistance<=selected.castRange);
  if(count)assert.equal(hero.inventory[0].charges,3);
  assert.equal(hasUnitAbility(m,hero,"B07L"),Boolean(count));
  report.naturalApproaches.push({id,frame:m.frame,tree:original.id,hero:[hero.x,hero.y],click,traveled,edgeDistance,range:selected.castRange});
  replay(m,2);
 });
 test("Storm Bolt actually grants a visible Stick charge and consumes it once",()=>{
  const {m,hero,target}=fixture(["I0GC"],"lina",false,"sven");
  send(m,"use",{arg:0},false);send(m,"learn",{actor:1,arg:0});
  send(m,"cast",{actor:1,arg:0,target:hero.id});
  assert.equal(hero.inventory[0].charges,0);
  for(let i=0;i<35&&!events(m,"cast").length;i++)m.advance();
  assert(events(m,"cast").some(e=>e.source===target.id&&e.skill===0));assert.equal(hero.inventory[0].charges,1);
  assert(utilityItems.visuals(m).some(row=>row.model===data.itemCatalog.I0GC.chargeListener.art.model));
  replay(m,65);hero.hp-=5000;hero.mana-=5000;const hp=hero.hp,mana=hero.mana;
  send(m,"use",{arg:0});assert.equal(hero.inventory[0].charges,0);
  assert.equal(hero.hp,hp+1500);assert.equal(hero.mana,mana+1500);
  m.syncInventory(hero);assert.equal(hero.inventory[0].charges,0);replay(m,5);
 });
 test("JKO and JYO filter real source ids, visibility, distance and first held slot",()=>{
  for(const [id,limit]of [["I0GC",10],["I0HB",17]]){
   const {m,hero,target,ally}=fixture([id,"I0GC"],"lina",false,"sven");
   const notify=(source,ability="A190")=>m.notifySpellEffect(source,{ability,kind:"hero",slot:0,target:hero.id});
   notify(ally);
   for(const ability of ["A0H6","Aeat","A0FO","A0JY","A2N1"])notify(target,ability);
   target.hidden=true;notify(target);target.hidden=false;
   target.nativeAbilities=["A04R"];notify(target);target.nativeAbilities=[];
   place(target,266);refresh(m);m.reveal(hero,worldPoint(266,832),600,3000,{ability:"Adt1"});notify(target);
   assert.equal(hero.inventory[0].charges,0);
   place(target,265);refresh(m);assert(m.visibleTo(hero.team,target));notify(target);
   assert.equal(hero.inventory[0].charges,1);
   for(let i=0;i<limit+1;i++)notify(target);
   assert.equal(hero.inventory[0].charges,limit);assert.equal(hero.inventory[1].charges,0);replay(m,3);
  }
 });
 test("actual Wand recipe inherits a live Stick once and does not refill on sync",()=>{
  const {m,hero,target}=fixture([],"lina",true,"sven");
  buy(m,"I0GC");assert.equal(hero.inventory[0].charges,0);
  const original=[target.x,target.y];target.x=hero.x+128*256;target.y=hero.y;refresh(m);
  for(let i=0;i<3;i++)m.notifySpellEffect(target,{ability:"A190",kind:"hero",slot:0,target:hero.id});
  [target.x,target.y]=original;refresh(m);
  assert.equal(hero.inventory[0].charges,3);
  for(let i=0;i<3;i++){if(i)m.advance(19);buy(m,"I04G");}
  buy(m,"I0H7");const wand=hero.inventory.findIndex(value=>value?.id==="I0HB");assert(wand>=0);
  assert.equal(hero.inventory[wand].charges,3);m.syncInventory(hero);assert.equal(hero.inventory[wand].charges,3);
  send(m,"use",{arg:wand});assert.equal(hero.inventory[wand].charges,0);
  m.syncInventory(hero);m.syncInventory(hero);replay(m,8);assert.equal(hero.inventory[wand].charges,0);
 });
 test("bottle, salve and clarity cannot be consumed across the map",()=>{
  for(const id of ["I0AP","I0AO","I0AN","I05D","I05F"]){
   const {m,hero,ally}=fixture([id]);place(hero,-1536,1024);place(ally,-1936,1024);refresh(m);
   assert(m.nav.walkable(-1536,1024)&&m.nav.walkable(-1936,1024));
   share(m,ally);
   assert.equal(hero.order?.type,"useItem");assert.equal(hero.inventory[0].id,id);
   assert(!ally.itemRegeneration);send(m,"stop");replay(m,2);assert.equal(hero.inventory[0].id,id);
   place(hero,-1536,1024);place(ally,-1584,1024);refresh(m);share(m,ally);
   assert(ally.itemRegeneration);assert.equal(hero.inventory[0]?.id,data.itemCatalog[id].active.transformTo);
  }
 });
 test("bottle transfer walks into actual contact and all three self-use forms still work",()=>{
  const {m,hero,ally}=fixture(["I0AP"]);place(hero,-1536,1024);place(ally,-1936,1024);refresh(m);share(m,ally);
  assert.equal(hero.inventory[0].id,"I0AP");
  for(let i=0;i<100&&!ally.itemRegeneration;i++)m.advance();
  assert(ally.itemRegeneration);assert.equal(hero.inventory[0].id,"I0AO");
  assert(Math.hypot(hero.x-ally.x,hero.y-ally.y)<=256*(hero.radius+ally.radius+1));
  replay(m,9);send(m,"use",{arg:0});assert.equal(hero.inventory[0].id,"I0AN");
  replay(m,9);share(m,hero);assert.equal(hero.inventory[0].id,"I0AM");
 });
 assert.equal(sha(JSON.stringify(data)),staticSha);
 report.passed=!report.failures.length;
}catch(error){report.error=error.stack;}
finally{
 const name=isolated?"match-isolated":"match",bytes=Buffer.concat(packets);
 report.packetSha256=sha(bytes);
 await writeFile(new URL(name+".bin",out),bytes);await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,operations:report.operations,replayed:report.replayed,error:report.error,failures:report.failures}));
assert(report.passed);
