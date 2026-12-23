import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {researchCost} from "../shared/research.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,cases:[],errors:[]},workerKinds={terran:"scv",protoss:"probe",zerg:"drone"};
function issue(game,actor,type,fields={}){return game.command({actor,type,sequence:game.sequences[actor]+1,...fields});}
async function scenario(name,run){
 const row={name};
 try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}
 report.cases.push(row);console.log(JSON.stringify(row));
}
function idleMiners(game){
 for(const worker of game.owned(0,workerKinds[game.players[0].race]))if(!worker.transporter&&(!worker.order||worker.order.type==="stop")){
  const target=game.visible(0).filter(o=>o.kind==="mineral"&&o.amount>0).sort((a,b)=>(a.x-worker.x)**2+(a.y-worker.y)**2-(b.x-worker.x)**2-(b.y-worker.y)**2||a.id-b.id)[0];
  if(target)assert(issue(game,0,"gather",{units:[worker.id],target:target.id}));
 }
}
function fund(game,price){
 for(let i=0;i<400&&(game.players[0].minerals<price.minerals||game.players[0].gas<price.gas);i++){idleMiners(game);game.advance(100);}
 assert(game.players[0].minerals>=price.minerals&&game.players[0].gas>=price.gas);
}
function build(game,kind){
 fund(game,catalog[kind]);const worker=game.owned(0,workerKinds[game.players[0].race]).find(o=>o.order?.type!=="construct"&&o.cargoKind!=="gas"),site=game.findBuildSite(0,kind);
 assert(worker&&site,kind);assert(issue(game,0,"build",{units:[worker.id],kind,...site}));game.advance(catalog[kind].time+2000);
 const building=game.owned(0,kind).at(-1);assert.equal(building.remaining,0);idleMiners(game);return building;
}
function gas(game,kind){const building=build(game,kind),worker=game.owned(0,workerKinds[game.players[0].race]).at(-1);assert(issue(game,0,"gather",{units:[worker.id],target:building.id}));}
function train(game,producer,kind){fund(game,catalog[kind]);assert(issue(game,0,"train",{units:[producer.id],kind}));game.advance(catalog[kind].time+1);return game.owned(0,kind).at(-1);}
function replay(game){
 const copy=new BroodWarMatch(map,{races:game.players.map(p=>p.race)});
 for(const command of game.tape){copy.advance(command.frame-copy.frame,false);assert(copy.command(command));}
 copy.advance(game.frame-copy.frame,false);assert.equal(copy.worldChecksum(),game.worldChecksum());
}
await scenario("native-transport-capacity-space-and-producers",row=>{
 for(const kind of ["dropship","shuttle","robotics-facility","bunker"])assert(catalog[kind],kind);
 assert.equal(catalog.dropship.id,11);assert.equal(catalog.shuttle.id,69);assert.equal(catalog["robotics-facility"].id,155);assert.equal(catalog.bunker.id,125);
 for(const kind of ["dropship","shuttle","overlord"])assert.equal(catalog[kind].spaceProvided,8);
 assert.equal(catalog.bunker.spaceProvided,4);assert.equal(catalog.scv.spaceRequired,1);assert.equal(catalog.zealot.spaceRequired,2);assert.equal(catalog["siege-tank"].spaceRequired,4);
 row.capacities=[8,8,8,4];
});
if(catalog.dropship)for(const race of ["terran","protoss","zerg"])await scenario("economy-to-transport-"+race,row=>{
 const game=new BroodWarMatch(map,{races:[race,"terran"]});idleMiners(game);let carrier,soldier;
 if(race==="terran"){
  build(game,"supply-depot");const barracks=build(game,"barracks");gas(game,"refinery");build(game,"factory");const starport=build(game,"starport");fund(game,catalog.dropship);
  assert(!issue(game,0,"train",{units:[starport.id],kind:"dropship"}));fund(game,catalog["control-tower"]);
  const x=starport.x+3*tileSize,y=starport.y+tileSize/2;for(let i=0;i<1200&&!game.canBuild(0,"control-tower",x,y);i++)game.advance(1);
  assert(issue(game,0,"addon",{units:[starport.id],kind:"control-tower"}));game.advance(catalog["control-tower"].time+1);carrier=train(game,starport,"dropship");soldier=train(game,barracks,"marine");
 }
 if(race==="protoss"){
  build(game,"pylon");const gateway=build(game,"gateway");gas(game,"assimilator");build(game,"cybernetics-core");const robotics=build(game,"robotics-facility");carrier=train(game,robotics,"shuttle");soldier=train(game,gateway,"zealot");
 }
 if(race==="zerg"){
  build(game,"spawning-pool");gas(game,"extractor");carrier=game.owned(0,"overlord")[0];const worker=game.owned(0,"drone")[0];
  assert(!issue(game,0,"load",{units:[worker.id],target:carrier.id}));fund(game,catalog.lair);const base=game.owned(0,"hatchery")[0];assert(issue(game,0,"morph",{units:[base.id],kind:"lair"}));game.advance(catalog.lair.time+1);
  const cost=researchCost("ventral-sacs",0);fund(game,cost);assert(issue(game,0,"research",{units:[base.id],kind:"ventral-sacs"}));game.advance(cost.time+1);soldier=train(game,game.owned(0,"larva")[0],"zergling");
 }
 const point=game.findFree(map.starts[0].x+6*tileSize,map.starts[0].y+6*tileSize);assert(issue(game,0,"move",{units:[carrier.id],...point}));game.advance(1500);
 const worker=game.owned(0,workerKinds[race])[0],passengers=[worker,soldier],hp=passengers.map(o=>o.hp),supply=game.supply(0).usedHalf;
 assert(issue(game,0,"load",{units:passengers.map(o=>o.id),target:carrier.id}));game.advance(1500);
 for(const unit of passengers){assert.equal(unit.transporter,carrier.id);assert(!game.visible(0).some(o=>o.id===unit.id));assert(!issue(game,0,"move",{units:[unit.id],...point}));}
 assert.equal(game.supply(0).usedHalf,supply);assert.deepEqual(passengers.map(o=>o.hp),hp);
 const restored=BroodWarMatch.restore(map,game.checkpoint()),destination=game.findFree(point.x+4*tileSize,point.y+4*tileSize);
 assert(issue(game,0,"unload",{units:[carrier.id],...destination}));assert(issue(restored,0,"unload",{units:[carrier.id],...destination}));game.advance(1500);restored.advance(1500);assert.equal(game.checksum(),restored.checksum());
 for(const unit of passengers){assert(!unit.transporter);assert(game.visible(0).some(o=>o.id===unit.id));}
 assert.equal(game.supply(0).usedHalf,supply);
 if(race==="terran"){
  const bunker=build(game,"bunker");assert(issue(game,0,"load",{units:[soldier.id],target:bunker.id}));game.advance(1200);assert.equal(soldier.transporter,bunker.id);
  assert(issue(game,0,"unload",{units:[bunker.id]}));game.advance(120);assert(!soldier.transporter);
 }
 replay(game);row.carrier=carrier.kind;row.passengers=2;row.frame=game.frame;
});
if(catalog.dropship)await scenario("capacity-reservations-hidden-passengers-and-carrier-destruction",row=>{
 const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),carrier=game.add("dropship",0,point.x,point.y),passengers=[];
 for(let i=0;i<9;i++){const free=game.findFree(point.x+(i%3-1)*tileSize,point.y+(Math.floor(i/3)-1)*tileSize);passengers.push(game.add("marine",0,free.x,free.y));}
 game.updateVisibility();assert(issue(game,0,"load",{units:passengers.slice(0,8).map(o=>o.id),target:carrier.id}));assert(!issue(game,0,"load",{units:[passengers[8].id],target:carrier.id}));game.advance(1200);
 assert.equal(passengers.filter(o=>o.transporter===carrier.id).length,8);
 const enemy=game.add("marine",1,carrier.x+6000,carrier.y);game.add("overlord",1,carrier.x,carrier.y+tileSize);game.updateVisibility();
 assert(game.visible(1).some(o=>o.id===carrier.id));assert(!game.visible(1).some(o=>o.id===passengers[0].id));assert(!issue(game,1,"attack",{units:[enemy.id],target:passengers[0].id}));
 carrier.hp=1;assert(issue(game,1,"attack",{units:[enemy.id],target:carrier.id}));game.advance(1);assert.equal(carrier.hp,0);assert(passengers.slice(0,8).every(o=>o.hp===0));row.destroyedPassengers=8;
});
if(catalog.bunker)await scenario("bunker-garrison-fires-and-survives-building-destruction",row=>{
 const game=new BroodWarMatch(map),raw=game.findFree(50*tileSize,40*tileSize),point=game.snapBuild("bunker",raw.x,raw.y),bunker=game.add("bunker",0,point.x,point.y),free=game.findFree(point.x,point.y+2*tileSize),marine=game.add("marine",0,free.x,free.y);game.updateVisibility();
 assert(issue(game,0,"load",{units:[marine.id],target:bunker.id}));game.advance(600);assert.equal(marine.transporter,bunker.id);
 const enemy=game.add("scv",1,bunker.x+5*tileSize,bunker.y);game.updateVisibility();assert(issue(game,1,"hold",{units:[enemy.id]}));const hp=enemy.hp;game.advance(20);assert(enemy.hp<hp);
 const attacker=game.add("marine",1,bunker.x+tileSize,bunker.y+tileSize);game.updateVisibility();bunker.hp=1;assert(issue(game,1,"attack",{units:[attacker.id],target:bunker.id}));game.advance(1);
 assert.equal(bunker.hp,0);assert(marine.hp>0);assert(!marine.transporter);assert(game.visible(0).some(o=>o.id===marine.id));row.savedPassenger=marine.id;
});
if(catalog.dropship)await scenario("blocked-landing-keeps-passenger-and-single-unload-recovers",row=>{
 const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),carrier=game.add("dropship",0,point.x,point.y),passenger=game.add("marine",0,point.x,point.y);
 assert(issue(game,0,"load",{units:[passenger.id],target:carrier.id}));game.advance(2);assert.equal(passenger.transporter,carrier.id);
 let blocked;
 for(let y=2;y<map.height-2&&!blocked;y++)for(let x=2;x<map.width-2&&!blocked;x++){
  let clear=true;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(map.walk[(y+dy)*map.width+x+dx])clear=false;
  if(clear)blocked={x:x*tileSize+tileSize/2,y:y*tileSize+tileSize/2};
 }
 assert(blocked);assert(issue(game,0,"unload",{units:[carrier.id],...blocked}));game.advance(3000);assert.equal(passenger.transporter,carrier.id);assert.equal(carrier.order.type,"unload");
 for(const invalid of [0,-1,0.5,String(passenger.id)]){const before=game.worldChecksum();assert(!issue(game,0,"unload",{units:[carrier.id],passenger:invalid,...point}));assert.equal(game.worldChecksum(),before);}
 assert(!issue(game,0,"unload",{units:[carrier.id],passenger:game.owned(0,"scv")[0].id,...point}));
 assert(issue(game,0,"unload",{units:[carrier.id],passenger:passenger.id,...point}));game.advance(3000);assert(!passenger.transporter);assert.equal(game.passengers(carrier).length,0);
 row.retainedUntilLand=true;row.singleUnload=true;
});
if(catalog.dropship)await scenario("illegal-passengers-rejected-without-changing-state",row=>{
 const game=new BroodWarMatch(map),point=game.findFree(50*tileSize,40*tileSize),carrier=game.add("dropship",0,point.x,point.y),bunker=game.add("bunker",0,point.x+4*tileSize,point.y);
 const units=[game.add("wraith",0,point.x,point.y),game.add("siege-tank-deployed",0,point.x,point.y),game.add("larva",0,point.x,point.y),game.owned(0,"command-center")[0]];
 for(const unit of units){const before=game.worldChecksum();assert(!issue(game,0,"load",{units:[unit.id],target:carrier.id}));assert.equal(game.worldChecksum(),before);}
 const enemy=game.add("marine",1,point.x,point.y),hydralisk=game.add("hydralisk",0,point.x,point.y);
 assert(!issue(game,0,"load",{units:[carrier.id],target:enemy.id}));assert(!issue(game,0,"load",{units:[hydralisk.id],target:bunker.id}));
 row.rejectedKinds=units.map(o=>o.kind);row.enemyRejected=true;
});
report.passed=report.errors.length===0;
await writeFile(new URL("transport.json",out),JSON.stringify(report,null,2)+"\n");
if(!report.passed)process.exitCode=1;
