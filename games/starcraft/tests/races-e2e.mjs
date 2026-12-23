import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,races as raceCatalog} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root);
await mkdir(out,{recursive:true});
const map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root))),report={passed:false,ruleVersion,cases:[],errors:[]};
function issue(game,actor,type,values={}){return game.command({actor,type,sequence:game.sequences[actor]+1,...values});}
function gatherAll(game,actor,worker){
 for(const unit of game.owned(actor,worker))assert(issue(game,actor,"gather",{units:[unit.id],target:game.nearestMineral(unit).id}));
}
async function scenario(name,run){
 const row={name};
 try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.message);}
 report.cases.push(row);console.log(JSON.stringify(row));
}
await scenario("three-race-openings-and-native-attributes",row=>{
 for(const [race,base,worker,used,capacity]of [["terran","command-center","scv",4,10],["protoss","nexus","probe",4,9],["zerg","hatchery","drone",4,9]]){
  const game=new BroodWarMatch(map,{races:[race,"terran"]});
  assert.equal(game.players[0].race,race);
  assert.equal(game.owned(0,base).length,1);
  assert.equal(game.owned(0,worker).length,4);
  assert.equal(game.supply(0).used,used);assert.equal(game.supply(0).capacity,capacity);
  if(race==="zerg"){assert.equal(game.owned(0,"larva").length,3);assert.equal(game.owned(0,"overlord").length,1);}
  if(race==="protoss"){const probe=game.owned(0,"probe")[0];assert.equal(probe.hp,20*256);assert.equal(probe.shields,20*256);}
 }
 assert.throws(()=>new BroodWarMatch(map,{races:["invalid","terran"]}));
 row.races=3;
});
await scenario("protoss-warp-in-and-powered-production",row=>{
 const game=new BroodWarMatch(map,{races:["protoss","terran"]}),worker=game.owned(0,"probe")[0];
 gatherAll(game,0,"probe");game.advance(2000);
 assert(!game.findBuildSite(0,"gateway"));
 const pylonSite=game.findBuildSite(0,"pylon");
 assert(pylonSite&&issue(game,0,"build",{units:[worker.id],kind:"pylon",...pylonSite}));
 game.advance(1000);
 assert.equal(game.owned(0,"pylon")[0].remaining,0);
 assert.notEqual(worker.order?.type,"construct");
 const site=game.findBuildSite(0,"gateway");
 assert(site&&issue(game,0,"build",{units:[worker.id],kind:"gateway",...site}));
 game.advance(1600);
 const gateway=game.owned(0,"gateway")[0];
 assert.equal(gateway.remaining,0);
 assert(issue(game,0,"train",{units:[gateway.id],kind:"zealot"}));
 assert(!issue(game,0,"train",{units:[gateway.id],kind:"marine"}));
 game.advance(catalog.zealot.time+24);
 assert.equal(game.owned(0,"zealot").length,1);
 row.units=game.owned(0).map(o=>o.kind);
});
await scenario("grouped-larvae-respect-wallet-and-population",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),larvae=game.owned(0,"larva").map(o=>o.id);
 assert(issue(game,0,"train",{units:larvae,kind:"drone"}));
 assert.equal(game.players[0].minerals,0);
 assert.equal(game.owned(0,"egg").length,1);
 assert.equal(game.owned(0,"larva").length,2);
 assert.equal(game.supply(0).reservedHalf,2);
 game.advance(324);
 assert.equal(game.owned(0,"drone").length,5);
 row.workers=5;row.charged=50;
});
await scenario("zerg-construction-larvae-eggs-and-half-supply",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]});
 gatherAll(game,0,"drone");game.advance(2200);
 const worker=game.owned(0,"drone")[0],site=game.findBuildSite(0,"spawning-pool");
 assert(site&&issue(game,0,"build",{units:[worker.id],kind:"spawning-pool",...site}));
 game.advance(2000);
 assert.equal(game.owned(0,"spawning-pool")[0].remaining,0);
 assert.equal(game.owned(0,"drone").length,3);
 const larva=game.owned(0,"larva")[0],before=game.players[0].minerals;
 assert(issue(game,0,"train",{units:[larva.id],kind:"zergling"}));
 assert.equal(game.players[0].minerals,before-50);
 assert.equal(game.owned(0,"egg").length,1);
 assert.equal(game.supply(0).reservedHalf,2);
 game.advance(catalog.zergling.time+24);
 assert.equal(game.owned(0,"zergling").length,2);
 assert.equal(game.supply(0).usedHalf,8);
 game.advance(1500);
 assert.equal(game.owned(0,"larva").length,3);
 const copy=BroodWarMatch.restore(map,game.checkpoint());
 assert.equal(copy.checksum(),game.checksum());
 row.supply=game.supply(0);row.larvae=game.owned(0,"larva").length;
});
await scenario("three-race-geysers-and-gas-delivery",row=>{
 assert(map.geysers.length>=2);
 for(const [race,workerKind,gasKind]of [["terran","scv","refinery"],["protoss","probe","assimilator"],["zerg","drone","extractor"]]){
  const game=new BroodWarMatch(map,{races:[race,"terran"]});
  gatherAll(game,0,workerKind);game.advance(2200);
  const worker=game.owned(0,workerKind)[0],site=game.findBuildSite(0,gasKind);
  assert(site,race);
  assert(issue(game,0,"build",{units:[worker.id],kind:gasKind,...site}));
  game.advance(2000);
  const building=game.owned(0,gasKind)[0],harvester=game.owned(0,workerKind)[0];
  assert.equal(building.remaining,0);
  assert(issue(game,0,"gather",{units:[harvester.id],target:building.id}));
  game.advance(1600);
  assert(game.players[0].gas>=8,race);
  const saved=BroodWarMatch.restore(map,game.checkpoint());
  game.advance(240);saved.advance(240);
  assert.equal(game.checksum(),saved.checksum());
 }
 row.races=3;
});
await scenario("power-loss-pauses-and-restores-production",row=>{
 const game=new BroodWarMatch(map,{races:["protoss","terran"]}),worker=game.owned(0,"probe")[0];
 gatherAll(game,0,"probe");game.advance(2200);
 assert(issue(game,0,"build",{units:[worker.id],kind:"pylon",...game.findBuildSite(0,"pylon")}));
 game.advance(1000);
 assert(issue(game,0,"build",{units:[worker.id],kind:"gateway",...game.findBuildSite(0,"gateway")}));
 game.advance(1600);
 const gateway=game.owned(0,"gateway")[0],pylon=game.owned(0,"pylon")[0];
 assert(issue(game,0,"train",{units:[gateway.id],kind:"zealot"}));game.advance(650);
 const zealot=game.owned(0,"zealot")[0];
 assert(issue(game,0,"attack",{units:[zealot.id],target:pylon.id}));
 game.advance(700);
 assert(pylon.hp>0);
 assert(issue(game,0,"train",{units:[gateway.id],kind:"zealot"}));
 game.advance(450);
 assert.equal(pylon.hp,0);assert.equal(game.powered(0,gateway),false);
 const remaining=gateway.queue[0].remaining;
 assert(remaining>0);
 game.advance(500);
 assert.equal(gateway.queue[0].remaining,remaining);
 assert(!issue(game,0,"train",{units:[gateway.id],kind:"zealot"}));
 assert(issue(game,0,"build",{units:[worker.id],kind:"pylon",...game.findBuildSite(0,"pylon")}));
 game.advance(1600);
 assert.equal(game.owned(0,"zealot").length,2);
 row.pausedRemaining=remaining;row.resumed=true;
});
await scenario("zerg-construction-cancel-restores-worker-and-refund",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]});
 gatherAll(game,0,"drone");game.advance(2200);
 const worker=game.owned(0,"drone")[0],site=game.findBuildSite(0,"spawning-pool");
 assert(issue(game,0,"build",{units:[worker.id],kind:"spawning-pool",...site}));
 const pool=game.owned(0,"spawning-pool")[0];
 for(let frame=0;frame<400&&!pool.started;frame++)game.advance(1);
 assert(pool.started);assert.equal(game.owned(0,"drone").length,3);
 const before=game.players[0].minerals;
 assert(issue(game,0,"cancel",{units:[pool.id]}));
 assert.equal(game.players[0].minerals,before+150);assert.equal(game.owned(0,"drone").length,4);
 assert.equal(game.supply(0).usedHalf,8);
 row.refund=150;row.workers=4;
});
const selectedPair=process.argv.find(arg=>arg.startsWith("--pair="))?.slice(7),pairs=[["protoss","terran"],["zerg","terran"],["protoss","zerg"]];
if(selectedPair)assert(pairs.some(pair=>pair.join("-")===selectedPair));
await scenario("terran-worker-finishes-building-approach",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"],automated:[true,true]});
 game.advance(4700);
 const barracks=game.objects.find(o=>o.actor===1&&o.kind==="barracks");
 assert(barracks,"Terran never ordered a barracks");
 assert(barracks.started,"SCV never reached construction distance");
 assert(game.events.some(e=>e.type==="trained"&&e.actor===1&&e.kind==="marine"),"Terran opening produced no Marine");
 row.barracksStarted=barracks.started;row.firstMarineFrame=game.events.find(e=>e.type==="trained"&&e.actor===1&&e.kind==="marine").frame;
});
if(process.argv.includes("--full")||selectedPair)for(const races of pairs.filter(pair=>!selectedPair||pair.join("-")===selectedPair))await scenario("complete-match-"+races.join("-"),async row=>{
 const game=new BroodWarMatch(map,{races,automated:[true,true]});
 game.advance(48000);
 try{
  assert.notEqual(game.winner,null);
  assert(game.events.some(e=>e.type==="destroyed"));
  for(const actor of [0,1])assert(game.events.some(event=>event.type==="trained"&&event.actor===actor&&event.kind===raceCatalog[races[actor]].soldier),"No army production for "+races[actor]);
 }catch(error){
  await writeFile(new URL("races-"+races.join("-")+"-failed.json",out),JSON.stringify(game.checkpoint()));
  throw error;
 }
 const copy=new BroodWarMatch(map,{races});
 for(const command of game.tape){copy.advance(command.frame-copy.frame,false);assert(copy.command(command));}
 copy.advance(game.frame-copy.frame,false);
 assert.equal(copy.worldChecksum(),game.worldChecksum());
 Object.assign(row,{frames:game.frame,winner:game.winner,commands:game.tape.length,checksum:game.checksum()});
});
report.passed=report.errors.length===0;
await writeFile(new URL(selectedPair?"races-"+selectedPair+".json":process.argv.includes("--full")?"races.json":"races-core.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases,errors:report.errors}));
if(!report.passed)process.exitCode=1;
