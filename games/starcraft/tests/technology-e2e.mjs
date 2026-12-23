import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,fixedScale,tileSize} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,cases:[],errors:[]};
function issue(game,actor,type,values={}){return game.command({actor,type,sequence:game.sequences[actor]+1,...values});}
async function scenario(name,run){
 const row={name};
 try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}
 report.cases.push(row);console.log(JSON.stringify(row));
}
const workerKinds={terran:"scv",protoss:"probe",zerg:"drone"};
function open(race){
 const game=new BroodWarMatch(map,{races:[race,"terran"]});
 for(const worker of game.owned(0,workerKinds[race]))assert(issue(game,0,"gather",{units:[worker.id],target:game.nearestMineral(worker).id}));
 return game;
}
function afford(game,kind){
 const spec=catalog[kind];assert(spec,"Missing unit "+kind);
 for(let i=0;i<400&&(game.players[0].minerals<spec.minerals||game.players[0].gas<spec.gas);i++)game.advance(100);
 assert(game.players[0].minerals>=spec.minerals&&game.players[0].gas>=spec.gas,"Economy could not fund "+kind);
}
function build(game,kind){
 if(game.players[0].race==="zerg"&&game.owned(0,"drone").length<=4){
  afford(game,"drone");
  for(let i=0;i<400&&!game.owned(0,"larva").length;i++)game.advance(1);
  const larva=game.owned(0,"larva")[0];assert(larva);
  assert(issue(game,0,"train",{kind:"drone",units:[larva.id]}));game.advance(catalog.drone.time+24);
  const worker=game.owned(0,"drone").at(-1);assert(issue(game,0,"gather",{units:[worker.id],target:game.nearestMineral(worker).id}));
 }
 afford(game,kind);
 const worker=game.owned(0,workerKinds[game.players[0].race]).find(o=>o.order?.type!=="construct"),site=game.findBuildSite(0,kind);
 assert(worker&&site,"No build site for "+kind);
 assert(issue(game,0,"build",{kind,units:[worker.id],...site}));
 const building=game.owned(0,kind).at(-1);
 for(let i=0;i<catalog[kind].time+2000&&building.remaining;i++)game.advance(1);
 assert.equal(building.remaining,0,"Construction stalled for "+kind);
 for(const unit of game.owned(0,workerKinds[game.players[0].race]))if(!unit.order||unit.order.type==="stop")assert(issue(game,0,"gather",{units:[unit.id],target:game.nearestMineral(unit).id}));
 return building;
}
function gas(game,kind){
 const building=build(game,kind),workers=game.owned(0,workerKinds[game.players[0].race]);
 assert(issue(game,0,"gather",{units:[workers.at(-1).id],target:building.id}));
 return building;
}
function train(game,producer,kind){
 afford(game,kind);const before={...game.players[0]},supply=game.supply(0);
 assert(issue(game,0,"train",{kind,units:[producer.id]}),"Cannot train "+kind);
 assert.equal(game.players[0].minerals,before.minerals-catalog[kind].minerals);
 assert.equal(game.players[0].gas,before.gas-catalog[kind].gas);
 assert.equal(game.supply(0).reservedHalf,supply.reservedHalf+catalog[kind].supplyHalf*(catalog[kind].count??1));
 game.advance(catalog[kind].time+24);
 const unit=game.owned(0,kind).at(-1);assert(unit,"Production stalled for "+kind);return unit;
}
function replay(game){
 const copy=new BroodWarMatch(map,{races:game.players.map(p=>p.race)});
 for(const command of game.tape){copy.advance(command.frame-copy.frame,false);assert(copy.command(command));}
 copy.advance(game.frame-copy.frame,false);assert.equal(copy.worldChecksum(),game.worldChecksum());
 const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(240);restored.advance(240);assert.equal(restored.checksum(),game.checksum());
}
await scenario("native-weapons-and-unit-attributes",row=>{
 for(const kind of ["vulture","goliath","siege-tank","wraith","firebat","dragoon","scout","hydralisk","mutalisk","scourge","factory","machine-shop","starport","control-tower","academy","armory","cybernetics-core","stargate","hydralisk-den","lair","spire"])assert(catalog[kind],kind);
 assert.equal(catalog.marine.groundWeapon.damage,6);assert.equal(catalog.marine.groundWeapon.range,128*fixedScale);
 assert.equal(catalog.wraith.groundWeapon.damage,8);assert.equal(catalog.wraith.airWeapon.damage,20);
 assert.equal(catalog.dragoon.groundWeapon.damageType,1);assert.equal(catalog.vulture.groundWeapon.damageType,2);
 assert.equal(catalog.scout.airWeapon.damage,14);assert.equal(catalog.scout.groundWeapon.damage,8);
 assert.equal(catalog["siege-tank"].groundWeapon.damage,30);assert.equal(catalog.goliath.airWeapon.damage,10);
 assert.equal(catalog.stargate.id,167);assert.notEqual(catalog.stargate.id,166);
 assert.equal(catalog.hydralisk.gas,25);assert.equal(catalog.mutalisk.gas,100);
 row.kinds=Object.keys(catalog).length;
});
await scenario("terran-gas-factory-linked-addon-and-air-production",row=>{
 const game=open("terran"),worker=game.owned(0,"scv")[0];game.advance(2000);
 assert(!game.findBuildSite(0,"factory"));
 const before=game.players[0].minerals;
 assert(!issue(game,0,"build",{units:[worker.id],kind:"factory",...game.snapBuild("factory",worker.x+5*tileSize,worker.y+4*tileSize)}));
 assert.equal(game.players[0].minerals,before);
 build(game,"supply-depot");build(game,"barracks");gas(game,"refinery");
 const factory=build(game,"factory");afford(game,"siege-tank");
 assert(!issue(game,0,"train",{kind:"siege-tank",units:[factory.id]}));
 afford(game,"machine-shop");
 const addonSite={x:factory.x+(catalog.factory.w+catalog["machine-shop"].w)*tileSize/2,y:factory.y+(catalog.factory.h-catalog["machine-shop"].h)*tileSize/2};
 for(let i=0;i<1200&&!game.canBuild(0,"machine-shop",addonSite.x,addonSite.y);i++)game.advance(1);
 const addonAccepted=issue(game,0,"addon",{kind:"machine-shop",units:[factory.id]});
 if(!addonAccepted)row.addonFailure={factory,nearby:game.owned(0).filter(o=>Math.abs(o.x-factory.x)<6*tileSize&&Math.abs(o.y-factory.y)<6*tileSize),wallet:game.players[0]};
 assert(addonAccepted);
 const shop=game.get(factory.addon);assert(shop&&shop.parent===factory.id);
 assert(!issue(game,0,"addon",{kind:"machine-shop",units:[factory.id]}));
 game.advance(catalog["machine-shop"].time+24);assert.equal(shop.remaining,0);
 afford(game,"siege-tank");const wallet={...game.players[0]},supply=game.supply(0);
 assert(issue(game,0,"train",{kind:"siege-tank",units:[factory.id]}));assert(issue(game,0,"cancel",{units:[factory.id]}));
 assert.equal(game.players[0].minerals,wallet.minerals);assert.equal(game.players[0].gas,wallet.gas);assert.equal(game.supply(0).reservedHalf,supply.reservedHalf);
 const tank=train(game,factory,"siege-tank");assert.equal(tank.actor,0);
 const second=build(game,"factory");afford(game,"siege-tank");
 assert(!issue(game,0,"train",{kind:"siege-tank",units:[second.id]}));
 const starport=build(game,"starport"),wraith=train(game,starport,"wraith");
 assert(catalog[wraith.kind].flying);replay(game);
 Object.assign(row,{frame:game.frame,tank:tank.id,wraith:wraith.id,commands:game.tape.length});
});
await scenario("protoss-cybernetics-dragoon-and-scout",row=>{
 const game=open("protoss");build(game,"pylon");const gateway=build(game,"gateway");gas(game,"assimilator");
 afford(game,"dragoon");assert(!issue(game,0,"train",{kind:"dragoon",units:[gateway.id]}));
 build(game,"cybernetics-core");const dragoon=train(game,gateway,"dragoon"),stargate=build(game,"stargate"),scout=train(game,stargate,"scout");
 assert(dragoon.shields>0&&scout.shields>0);assert(catalog.scout.flying);replay(game);
 Object.assign(row,{frame:game.frame,dragoon:dragoon.id,scout:scout.id,commands:game.tape.length});
});
await scenario("zerg-lair-morph-cancel-hydralisk-and-mutalisk",row=>{
 const game=open("zerg"),hatchery=game.owned(0,"hatchery")[0];
 build(game,"spawning-pool");gas(game,"extractor");
 afford(game,"lair");game.advance(1200);const originalLarvae=game.owned(0,"larva").map(o=>o.id),before={...game.players[0]};assert(issue(game,0,"morph",{units:[hatchery.id],kind:"lair"}));
 assert.equal(game.players[0].gas,before.gas-catalog.lair.gas);
 game.advance(100);assert.equal(hatchery.kind,"lair");assert.equal(hatchery.id,game.owned(0,"lair")[0].id);
 const gasBeforeCancel=game.players[0].gas;
 assert(issue(game,0,"cancel",{units:[hatchery.id]}));assert.equal(hatchery.kind,"hatchery");
 assert.equal(game.players[0].gas,gasBeforeCancel+Math.floor(catalog.lair.gas*3/4));
 assert(!issue(game,0,"cancel",{units:[hatchery.id]}));
 afford(game,"lair");assert(issue(game,0,"morph",{units:[hatchery.id],kind:"lair"}));game.advance(catalog.lair.time+24);
 assert.equal(hatchery.remaining,0);assert(game.owned(0,"larva").every(o=>o.hatchery===hatchery.id));
 assert.deepEqual(game.owned(0,"larva").map(o=>o.id),originalLarvae);
 build(game,"hydralisk-den");const hydralisk=train(game,game.owned(0,"larva")[0],"hydralisk");
 build(game,"spire");const mutalisk=train(game,game.owned(0,"larva")[0],"mutalisk");
 assert(catalog[mutalisk.kind].flying);replay(game);
 Object.assign(row,{frame:game.frame,hydralisk:hydralisk.id,mutalisk:mutalisk.id,commands:game.tape.length});
});
await scenario("air-ground-targets-damage-types-and-self-destruction",row=>{
 const outcomes=[];
 for(const [attackerKind,targetKind,damage]of [["wraith","scv",8],["wraith","overlord",20],["goliath","overlord",20],["scout","overlord",28],["vulture","scv",20],["dragoon","scv",10],["zealot","scv",16],["scourge","overlord",110]]){
  const game=new BroodWarMatch(map),point=game.findFree(map.width*tileSize/2,map.height*tileSize/2),attacker=game.add(attackerKind,0,point.x,point.y),target=game.add(targetKind,1,point.x+6000,point.y);
  game.updateVisibility();const before=target.hp;
  assert(issue(game,0,"attack",{units:[attacker.id],target:target.id}));game.advance(1);
  for(let frame=0;frame<100&&!game.events.some(event=>event.type==="hit"&&event.source===attacker.id);frame++)game.advance(1);
  assert.equal(Math.ceil((before-target.hp)/fixedScale),damage,attackerKind+" → "+targetKind);
  if(attackerKind==="scourge")assert.equal(attacker.hp,0);
  outcomes.push({attacker:attackerKind,target:targetKind,damage});
 }
 const game=new BroodWarMatch(map),point=game.findFree(map.width*tileSize/2,map.height*tileSize/2),zealot=game.add("zealot",0,point.x,point.y),overlord=game.add("overlord",1,point.x+6000,point.y);
 game.updateVisibility();const before=overlord.hp;
 assert(!issue(game,0,"attack",{units:[zealot.id],target:overlord.id}));game.advance(30);assert.equal(overlord.hp,before);
 const shieldGame=new BroodWarMatch(map),scout=shieldGame.add("scout",0,point.x,point.y),probe=shieldGame.add("probe",1,point.x+6000,point.y);shieldGame.updateVisibility();
 assert(issue(shieldGame,0,"attack",{units:[scout.id],target:probe.id}));shieldGame.advance(1);assert.equal(probe.hp,catalog.probe.hp*fixedScale);
 row.outcomes=outcomes;row.invalidAirTargetRejected=true;row.shieldsAbsorbFirst=true;
});
await scenario("air-weapon-exact-range-and-cooldown",row=>{
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),weapon=catalog.wraith.airWeapon,padding=catalog.wraith.radius+catalog.overlord.radius;
  const attacker=game.add("wraith",0,50*tileSize,40*tileSize),target=game.add("overlord",1,50*tileSize+weapon.range+padding+delta,40*tileSize);
  game.updateVisibility();const before=target.hp;
  assert(issue(game,0,"attack",{units:[attacker.id],target:target.id}));game.advance(1);
  assert.equal(game.events.some(event=>event.type==="shot"&&event.source===attacker.id),delta<=0,"Range delta "+delta);
  if(delta<=0){const count=()=>game.events.filter(event=>event.type==="shot"&&event.source===attacker.id).length;assert.equal(count(),1);game.advance(weapon.cooldown-1);assert.equal(count(),1,"Cooldown fired early");game.advance(1);assert.equal(count(),2,"Cooldown failed to fire");for(let frame=0;frame<100&&target.hp>=before;frame++)game.advance(1);assert(target.hp<before);}
 }
 row.boundaries=[-1,0,1];
});
await scenario("air-movement-over-blocked-terrain-and-map-boundaries",row=>{
 const game=new BroodWarMatch(map),unit=game.add("wraith",0,50*tileSize,40*tileSize),target=map.walk.findIndex((walk,index)=>!walk&&index%map.width>15&&index%map.width<100&&Math.floor(index/map.width)>20&&Math.floor(index/map.width)<70);
 assert(target>=0);
 const destination={x:target%map.width*tileSize+tileSize/2,y:Math.floor(target/map.width)*tileSize+tileSize/2};
 assert(issue(game,0,"move",{units:[unit.id],...destination}));game.advance(2000);
 assert.equal(unit.x,destination.x);assert.equal(unit.y,destination.y);
 for(const x of [-1,map.width*tileSize])assert(!issue(game,0,"move",{units:[unit.id],x,y:destination.y}));
 row.crossedBlockedTerrain=true;row.destination=destination;
});
report.passed=report.errors.length===0;
await writeFile(new URL("technology.json",out),JSON.stringify(report,null,2)+"\n");
if(!report.passed)process.exitCode=1;
