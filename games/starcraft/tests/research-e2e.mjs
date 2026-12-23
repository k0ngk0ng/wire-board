import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,fixedScale,tileSize} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,cases:[],errors:[]};
function issue(game,type,fields={}){return game.command({actor:0,type,sequence:game.sequences[0]+1,...fields});}
async function scenario(name,run){
 const row={name};
 try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}
 report.cases.push(row);console.log(JSON.stringify(row));
}
let researchCatalog,researchCost;
try{({researchCatalog,researchCost}=await import("../shared/research.mjs"));}catch(error){report.errors.push({name:"initialization",error:error.stack});}
const workerKinds={terran:"scv",protoss:"probe",zerg:"drone"};
function idleMiners(game){
 for(const worker of game.owned(0,workerKinds[game.players[0].race]))if(!worker.order||worker.order.type==="stop"){
  const target=game.visible(0).filter(o=>o.kind==="mineral"&&o.amount>0).sort((a,b)=>(a.x-worker.x)**2+(a.y-worker.y)**2-(b.x-worker.x)**2-(b.y-worker.y)**2||a.id-b.id)[0];
  if(target)assert(issue(game,"gather",{units:[worker.id],target:target.id}));
 }
}
function fund(game,price){
 for(let i=0;i<400&&(game.players[0].minerals<price.minerals||game.players[0].gas<price.gas);i++){idleMiners(game);game.advance(100);}
 assert(game.players[0].minerals>=price.minerals&&game.players[0].gas>=price.gas,"Economy could not fund project");
}
function open(race){const game=new BroodWarMatch(map,{races:[race,"terran"]});idleMiners(game);return game;}
function build(game,kind){
 const spec=catalog[kind];assert(spec,kind);fund(game,spec);
 const worker=game.owned(0,workerKinds[game.players[0].race]).find(o=>o.order?.type!=="construct"&&o.cargoKind!=="gas"),site=game.findBuildSite(0,kind);
 assert(worker&&site,"No site for "+kind);assert(issue(game,"build",{kind,units:[worker.id],...site}));
 const building=game.owned(0,kind).at(-1);game.advance(spec.time+2000);assert.equal(building.remaining,0,kind);idleMiners(game);return building;
}
function gas(game,kind){const building=build(game,kind),worker=game.owned(0,workerKinds[game.players[0].race]).at(-1);assert(issue(game,"gather",{units:[worker.id],target:building.id}));return building;}
function research(game,building,kind){
 const level=game.players[0].upgrades[kind]??0,price=researchCost(kind,level);fund(game,price);
 assert(issue(game,"research",{units:[building.id],kind}));game.advance(price.time+1);assert.equal(game.players[0].upgrades[kind],level+1);
}
function replay(game){
 const copy=new BroodWarMatch(map,{races:game.players.map(p=>p.race)});
 for(const command of game.tape){copy.advance(command.frame-copy.frame,false);assert(copy.command(command));}
 copy.advance(game.frame-copy.frame,false);assert.equal(copy.worldChecksum(),game.worldChecksum());
 const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(120);restored.advance(120);assert.equal(restored.checksum(),game.checksum());
}
await scenario("native-research-costs-and-three-level-increments",row=>{
 assert(researchCatalog);assert.equal(researchCatalog["infantry-weapons"].id,7);
 assert.deepEqual(researchCost("infantry-weapons",0),{minerals:100,gas:100,time:4000});
 assert.deepEqual(researchCost("infantry-weapons",1),{minerals:175,gas:175,time:4480});
 assert.deepEqual(researchCost("infantry-weapons",2),{minerals:250,gas:250,time:4960});
 assert.equal(researchCatalog["siege-mode"].id,5);assert.equal(researchCost("siege-mode",0).minerals,150);assert.equal(researchCost("siege-mode",0).gas,150);
 for(const kind of ["engineering-bay","forge","evolution-chamber","science-facility","citadel-of-adun","templar-archives","fleet-beacon","queens-nest","hive","siege-tank-deployed"])assert(catalog[kind],kind);
 row.projects=Object.keys(researchCatalog).length;
});
if(researchCatalog)await scenario("terran-research-cancel-global-duplication-tiers-and-replay",row=>{
 const game=open("terran");build(game,"supply-depot");build(game,"barracks");gas(game,"refinery");
 const bay=build(game,"engineering-bay"),second=build(game,"engineering-bay");fund(game,{minerals:200,gas:200});
 const before={...game.players[0]};assert(issue(game,"research",{units:[bay.id],kind:"infantry-weapons"}));
 assert.equal(game.players[0].minerals,before.minerals-100);assert.equal(game.players[0].gas,before.gas-100);
 assert(!issue(game,"research",{units:[second.id],kind:"infantry-weapons"}));game.advance(100);
 const refund={...game.players[0]};assert(issue(game,"cancel",{units:[bay.id]}));assert.equal(game.players[0].minerals,refund.minerals+100);assert.equal(game.players[0].gas,refund.gas+100);
 assert(!issue(game,"cancel",{units:[bay.id]}));research(game,bay,"infantry-weapons");
 fund(game,researchCost("infantry-weapons",1));assert(!issue(game,"research",{units:[bay.id],kind:"infantry-weapons"}));
 build(game,"factory");build(game,"starport");build(game,"science-facility");research(game,bay,"infantry-weapons");research(game,bay,"infantry-weapons");
 assert.equal(game.players[0].upgrades["infantry-weapons"],3);assert(!issue(game,"research",{units:[bay.id],kind:"infantry-weapons"}));
 const altered=game.checkpoint();altered.players[0].upgrades["infantry-weapons"]=2;assert.notEqual(BroodWarMatch.restore(map,altered).worldChecksum(),game.worldChecksum());
 replay(game);Object.assign(row,{level:3,frame:game.frame,commands:game.tape.length});
});
if(researchCatalog)await scenario("powered-protoss-research-pauses-and-resumes",row=>{
 const game=open("protoss"),pylon=build(game,"pylon"),forge=build(game,"forge");gas(game,"assimilator");fund(game,researchCost("ground-weapons",0));
 assert(issue(game,"research",{units:[forge.id],kind:"ground-weapons"}));game.advance(100);
 const point=game.findFree(pylon.x+3*tileSize,pylon.y),attacker=game.add("zealot",0,point.x,point.y);
 assert(issue(game,"attack",{units:[attacker.id],target:pylon.id}));
 for(let i=0;i<2000&&pylon.hp;i++)game.advance(1);
 assert.equal(pylon.hp,0);const remaining=forge.research.remaining;assert(remaining>0);game.advance(100);assert.equal(forge.research.remaining,remaining);
 assert(issue(game,"stop",{units:[attacker.id]}));build(game,"pylon");game.advance(remaining+1);assert.equal(game.players[0].upgrades["ground-weapons"],1);
 const restored=BroodWarMatch.restore(map,game.checkpoint());assert.equal(restored.checksum(),game.checksum());row.resumed=true;
});
if(researchCatalog)await scenario("siege-research-transform-supply-occupancy-and-restore",row=>{
 const game=open("terran");build(game,"supply-depot");build(game,"barracks");gas(game,"refinery");const factory=build(game,"factory");fund(game,catalog["machine-shop"]);
 const x=factory.x+3*tileSize,y=factory.y+tileSize/2;
 for(let i=0;i<1200&&!game.canBuild(0,"machine-shop",x,y);i++)game.advance(1);
 assert(issue(game,"addon",{units:[factory.id],kind:"machine-shop"}));game.advance(catalog["machine-shop"].time+1);
 const shop=game.get(factory.addon);fund(game,catalog["siege-tank"]);assert(issue(game,"train",{units:[factory.id],kind:"siege-tank"}));game.advance(catalog["siege-tank"].time+1);
 const tank=game.owned(0,"siege-tank")[0],id=tank.id,hp=tank.hp,supply=game.supply(0).usedHalf;
 assert(!issue(game,"siege",{units:[id]}));research(game,shop,"siege-mode");assert(issue(game,"siege",{units:[id]}));
 assert(!issue(game,"siege",{units:[id]}));assert(!issue(game,"move",{units:[id],x:tank.x+tileSize,y:tank.y}));
 const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(37);restored.advance(37);assert(tank.tankTransform);assert.equal(restored.checksum(),game.checksum());for(let frame=0;frame<160&&tank.tankTransform;frame++){game.advance(1);restored.advance(1);}assert(!tank.tankTransform);assert.equal(restored.checksum(),game.checksum());
 assert.equal(tank.kind,"siege-tank-deployed");assert.equal(tank.id,id);assert.equal(tank.hp,hp);assert.equal(game.supply(0).usedHalf,supply);
 assert(!issue(game,"move",{units:[id],x:tank.x+tileSize,y:tank.y}));assert(issue(game,"hold",{units:[id]}));
 assert(!game.canBuild(0,"supply-depot",...Object.values(game.snapBuild("supply-depot",tank.x,tank.y))));
 assert(issue(game,"siege",{units:[id]}));game.advance(37);assert(tank.tankTransform);for(let frame=0;frame<160&&tank.tankTransform;frame++)game.advance(1);assert(!tank.tankTransform);assert.equal(tank.kind,"siege-tank");
 assert(issue(game,"move",{units:[id],...game.findFree(tank.x+3*tileSize,tank.y+3*tileSize)}));game.advance(300);row.id=id;row.retainedSupply=supply;
});
if(researchCatalog)await scenario("combat-upgrades-affect-existing-units-and-shields",row=>{
 const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),marine=game.add("marine",0,point.x,point.y),enemy=game.add("marine",1,point.x+6000,point.y);
 game.players[0].upgrades["infantry-weapons"]=1;game.players[0].upgrades["infantry-armor"]=1;game.updateVisibility();
 assert(issue(game,"attack",{units:[marine.id],target:enemy.id}));game.advance(1);
 assert.equal(enemy.hp,33*fixedScale);assert.equal(marine.hp,35*fixedScale);
 const shieldGame=new BroodWarMatch(map),attacker=shieldGame.add("marine",0,point.x,point.y),probe=shieldGame.add("probe",1,point.x+6000,point.y,{shields:6*fixedScale});
 shieldGame.players[0].upgrades["infantry-weapons"]=1;shieldGame.players[1].upgrades["plasma-shields"]=1;shieldGame.updateVisibility();
 assert(issue(shieldGame,"attack",{units:[attacker.id],target:probe.id}));shieldGame.advance(1);assert.equal(probe.hp,20*fixedScale);
 row.weaponDamage=7;row.armorDamage=5;row.shieldsAbsorbed=6;
});
if(researchCatalog)await scenario("zerg-three-tier-upgrades-preserve-larvae-and-base",row=>{
 const game=open("zerg");fund(game,{minerals:150,gas:0});
 assert(issue(game,"train",{units:game.owned(0,"larva").map(o=>o.id),kind:"drone"}));game.advance(1500);idleMiners(game);
 build(game,"spawning-pool");gas(game,"extractor");const chamber=build(game,"evolution-chamber"),base=game.owned(0,"hatchery")[0],larvae=game.owned(0,"larva").map(o=>o.id);
 research(game,chamber,"melee-attacks");fund(game,catalog.lair);assert(issue(game,"morph",{units:[base.id],kind:"lair"}));game.advance(catalog.lair.time+1);
 research(game,chamber,"melee-attacks");build(game,"queens-nest");fund(game,catalog.hive);assert(issue(game,"morph",{units:[base.id],kind:"hive"}));game.advance(catalog.hive.time+1);
 research(game,chamber,"melee-attacks");assert.equal(game.players[0].upgrades["melee-attacks"],3);assert.equal(base.kind,"hive");
 assert.deepEqual(game.owned(0,"larva").map(o=>o.id),larvae);assert(game.owned(0,"larva").every(o=>o.hatchery===base.id));
 replay(game);row.level=3;row.base=base.kind;row.larvae=larvae.length;
});
if(researchCatalog)await scenario("deployed-tank-minimum-range-boundaries",row=>{
 assert.equal(catalog["siege-tank-deployed"].groundWeapon.damage,70);
 for(const delta of [-1,0,1]){
  const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),tank=game.add("siege-tank-deployed",0,point.x,point.y),weapon=catalog[tank.kind].groundWeapon;
  const enemy=game.add("scv",1,point.x+weapon.minimumRange+catalog[tank.kind].radius+catalog.scv.radius+delta,point.y);game.updateVisibility();
  assert(issue(game,"attack",{units:[tank.id],target:enemy.id}));const hp=enemy.hp;game.advance(1);
  assert.equal(enemy.hp<hp,delta>=0,"Minimum range delta "+delta);
  assert(!issue(game,"move",{units:[tank.id],x:tank.x+tileSize,y:tank.y}));
  const free=game.findFree(tank.x,tank.y);assert(free.x!==tank.x||free.y!==tank.y);
 }
 row.boundaries=[-1,0,1];
});
if(researchCatalog)await scenario("range-speed-and-adrenal-research-change-combat",row=>{
 for(const [kind,project,targetKind]of [["marine","u-238-shells","scv"],["dragoon","singularity-charge","scv"],["goliath","charon-boosters","overlord"],["hydralisk","grooved-spines","scv"]]){
  const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),unit=game.add(kind,0,point.x,point.y),weapon=targetKind==="overlord"?catalog[kind].airWeapon:catalog[kind].groundWeapon;
  const target=game.add(targetKind,1,point.x+weapon.range+catalog[kind].radius+catalog[targetKind].radius+1,point.y);game.add("overlord",0,target.x,target.y+tileSize);game.updateVisibility();
  assert(issue(game,"hold",{units:[unit.id]}));assert(game.command({actor:1,sequence:1,type:"hold",units:[target.id]}));game.advance(1);const hp=target.hp;
  const control=BroodWarMatch.restore(map,game.checkpoint());game.players[0].upgrades[project]=1;game.advance(1);control.advance(1);
  assert.equal(control.get(target.id).hp,hp);assert(game.events.some(event=>event.type==="shot"&&event.source===unit.id),project);for(let frame=0;frame<100&&target.hp>=hp;frame++)game.advance(1);assert(target.hp<hp,project);
 }
 for(const [kind,project]of [["vulture","ion-thrusters"],["overlord","overlord-speed"],["zergling","metabolic-boost"],["hydralisk","muscular-augments"],["zealot","leg-enhancements"]]){
  const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),unit=game.add(kind,0,point.x,point.y),target=game.findFree(point.x+6*tileSize,point.y),control=BroodWarMatch.restore(map,game.checkpoint());
  game.players[0].upgrades[project]=1;assert(issue(game,"move",{units:[unit.id],...target}));assert(issue(control,"move",{units:[unit.id],...target}));game.advance(1);control.advance(1);
  const copy=control.get(unit.id);assert((unit.x-point.x)**2+(unit.y-point.y)**2>(copy.x-point.x)**2+(copy.y-point.y)**2,project);
 }
 const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),zergling=game.add("zergling",0,point.x,point.y),target=game.add("marine",1,point.x+6000,point.y);game.players[0].upgrades["adrenal-glands"]=1;game.updateVisibility();assert(issue(game,"attack",{units:[zergling.id],target:target.id}));game.advance(1);assert.equal(zergling.cooldown,5);
 row.rangeProjects=4;row.speedProjects=5;row.adrenalCooldown=5;
});
report.passed=report.errors.length===0;
await writeFile(new URL("research.json",out),JSON.stringify(report,null,2)+"\n");
if(!report.passed)process.exitCode=1;
