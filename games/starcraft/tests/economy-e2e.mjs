import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,races,ruleVersion,tileSize,fixedScale,squareDistance} from "../shared/catalog.mjs";
import {pathTo,footprint} from "../shared/pathing.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root))),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function issue(game,type,fields={}){return game.command({actor:0,sequence:game.sequences[0]+1,type,...fields});}
function fixture(race="terran",count=4){
 const game=new BroodWarMatch(map,{races:[race,"terran"]}),base=game.owned(0,races[race].base)[0],patch=game.objects.filter(unit=>unit.kind==="mineral").sort((a,b)=>squareDistance(a,base)-squareDistance(b,base))[0];
 for(const unit of game.owned(0,races[race].worker))game.destroy(unit);
 for(const mineral of game.objects.filter(unit=>unit.kind==="mineral"&&unit.id!==patch.id))mineral.amount=0;
 patch.amount=1500;
 const workers=Array.from({length:count},()=>game.add(races[race].worker,0,patch.x+tileSize+8*fixedScale,patch.y));game.updateVisibility();
 for(let at=0;at<workers.length;at+=12)assert(issue(game,"gather",{units:workers.slice(at,at+12).map(unit=>unit.id),target:patch.id}));
 return {game,base,patch,workers};
}
function recovered(game,frames){const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(frames,false);restored.advance(frames,false);assert.equal(restored.checksum(),game.checksum());}
async function scenario(name,run){const row={name};try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}report.cases.push(row);console.log(JSON.stringify(row));}
for(const race of ["terran","protoss","zerg"])await scenario(race+"-one-hundred-workers-share-one-exclusive-mineral-slot",row=>{
 const {game,patch,workers}=fixture(race,100);game.advance(1,false);assert.equal(workers.filter(unit=>unit.gatherUntil>game.frame).length,1);assert.equal(patch.gatherer,workers[0].id);assert.equal(patch.gatherQueue.length,99);
 game.advance(74,false);assert.equal(patch.amount,1500);game.advance(1,false);assert.equal(patch.amount,1492);assert.equal(workers.filter(unit=>unit.cargo>0).length,1);assert.equal(patch.gatherer,workers[1].id);assert.equal(new Set(patch.gatherQueue).size,patch.gatherQueue.length);recovered(game,74);assert.equal(patch.amount,1492);row.workers=100;row.activeMiners=1;row.minimumMiningFrames=75;
});
for(const race of ["terran","protoss","zerg"])await scenario(race+"-mixed-worker-army-and-air-resource-order-is-atomic",row=>{
 const {game,patch,workers}=fixture(race,1),worker=workers[0],soldier=game.add("marine",0,worker.x+tileSize,worker.y+tileSize),air=game.add("overlord",0,worker.x+2*tileSize,worker.y),before=game.checkpoint(),sequence=game.sequences[0]+1,count=game.tape.length,command={type:"gather",actor:0,sequence,units:[worker.id,soldier.id,air.id],target:patch.id,x:patch.x,y:patch.y};game.updateVisibility();assert(game.command(command));assert.equal(game.tape.length,count+1);assert.equal(game.sequences[0],sequence);assert.equal(worker.order.type,"gather");assert.equal(soldier.order.type,"move");assert.equal(air.order.type,"move");const replay=BroodWarMatch.restore(map,before);assert(replay.command(command));game.advance(900,false);replay.advance(900,false);assert(game.players[0].minerals>50);assert.equal(soldier.order.type,"stop");assert.equal(air.order.type,"stop");assert.equal(game.checksum(),replay.checksum());row.workers=1;row.movingNonworkers=2;row.canonicalCommands=1;
});
await scenario("resource-order-without-workers-is-rejected-without-consuming-game-sequence",()=>{
 const {game,workers,patch}=fixture("zerg",1),air=game.add("overlord",0,workers[0].x,workers[0].y),sequence=game.sequences[0];assert(!issue(game,"gather",{units:[air.id],target:patch.id}));assert.equal(game.sequences[0],sequence);
});
await scenario("fifo-waiters-advance-after-stop-death-and-retarget",row=>{
 const {game,patch,workers}=fixture("terran",5);game.advance(1,false);assert(issue(game,"stop",{units:[workers[0].id]}));game.advance(1,false);assert.equal(patch.gatherer,workers[1].id);game.destroy(workers[1]);game.advance(1,false);assert.equal(patch.gatherer,workers[2].id);assert(issue(game,"move",{units:[workers[2].id],x:workers[2].x+tileSize,y:workers[2].y}));game.advance(1,false);assert.equal(patch.gatherer,workers[3].id);recovered(game,74);row.released=3;
});
await scenario("busy-mineral-redirects-to-nearby-visible-free-patch",row=>{
 const {game,patch,workers}=fixture("terran",2),other=game.objects.filter(unit=>unit.kind==="mineral"&&unit.id!==patch.id).sort((a,b)=>squareDistance(a,patch)-squareDistance(b,patch))[0];other.amount=1500;game.updateVisibility();game.advance(160,false);assert.notEqual(workers[0].order.target,workers[1].order.target);assert(other.amount<1500);row.redirected=true;
});
await scenario("mineral-last-five-and-depleted-patch-preserve-resource-total",row=>{
 const {game,patch,workers}=fixture("terran",3);patch.amount=5;game.advance(76,false);assert.equal(patch.amount,0);assert.equal(workers.reduce((sum,unit)=>sum+unit.cargo,0),5);assert(!patch.gatherer);assert.equal(patch.gatherQueue.length,0);recovered(game,400);row.lastLoad=5;
});
for(const race of ["terran","protoss","zerg"])await scenario(race+"-gas-uses-one-slot-and-thirty-seven-frame-cycle",row=>{
 const {game,workers}=fixture(race,3),kind={terran:"refinery",protoss:"assimilator",zerg:"extractor"}[race],geyser=game.objects.filter(unit=>unit.kind==="geyser").sort((a,b)=>squareDistance(a,workers[0])-squareDistance(b,workers[0]))[0],building=game.add(kind,0,geyser.x,geyser.y,{gasNode:geyser.id});geyser.occupiedBy=building.id;geyser.amount=7;
 for(const worker of workers){game.setOrder(worker,{type:"stop"});worker.x=building.x+2*tileSize+8*fixedScale;worker.y=building.y;}
 game.updateVisibility();assert(issue(game,"gather",{units:workers.map(unit=>unit.id),target:building.id}));game.advance(1,false);assert.equal(workers.filter(unit=>unit.gatherUntil>game.frame).length,1);game.advance(36,false);assert.equal(geyser.amount,7);game.advance(1,false);assert.equal(geyser.amount,0);assert.equal(workers[0].cargo,2);assert.equal(workers[0].cargoKind,"gas");assert.equal(workers[0].cargoRace,race);recovered(game,74);row.gasFrames=37;row.depletedGasLoad=2;
});
await scenario("disabled-miner-releases-slot-and-carried-cargo-survives-stop",row=>{
 const {game,patch,workers}=fixture("terran",2);game.advance(1,false);workers[0].lockdownTicks=100;game.advance(2,false);assert.equal(patch.gatherer,workers[1].id);game.advance(75,false);assert.equal(workers[1].cargo,8);assert(issue(game,"stop",{units:[workers[1].id]}));assert.equal(workers[1].cargo,8);recovered(game,50);row.cargoKept=true;
});
await scenario("build-failure-identifies-resources-terrain-occupancy-and-boundaries",row=>{
 const game=new BroodWarMatch(map),base=game.owned(0,"command-center")[0],site=game.snapBuild("supply-depot",base.x+176*fixedScale,base.y-112*fixedScale);assert.equal(game.buildFailure(0,"supply-depot",site.x,site.y),"minerals");
 game.players[0].minerals=99;assert(!game.canBuild(0,"supply-depot",site.x,site.y));game.players[0].minerals=100;assert.equal(game.buildFailure(0,"supply-depot",site.x,site.y),null);assert(game.canBuild(0,"supply-depot",site.x,site.y));
 game.add("marine",0,site.x,site.y);assert.equal(game.buildFailure(0,"supply-depot",site.x,site.y),"occupied");assert.equal(game.buildFailure(0,"supply-depot",0,0),"bounds");row.boundaries=[99,100];
});
await scenario("gather-allows-known-minerals-in-fog-and-rejects-unknown-resources",row=>{
 const game=new BroodWarMatch(map),worker=game.owned(0,"scv")[0],patch=game.nearestMineral(worker),unknown=game.objects.filter(unit=>unit.kind==="mineral").sort((a,b)=>squareDistance(b,worker)-squareDistance(a,worker))[0];
 game.visibility[0].clear();assert(issue(game,"gather",{units:[worker.id],target:patch.id}));assert(!issue(game,"gather",{units:[worker.id],target:unknown.id}));assert.equal(game.nearestMineral(worker).id,patch.id);row.knownFogAllowed=true;
});
await scenario("automatic-base-expansion-preserves-gas-worker-return-route",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]}),base=game.owned(0,"hatchery")[0],worker=game.owned(0,"drone")[0];game.players[0].minerals=10000;game.players[0].gas=10000;game.explored[0]=Array.from({length:map.width*map.height},(value,index)=>index);game.visibility[0]=new Set(game.explored[0]);worker.x=base.x;worker.y=base.y-4*tileSize;worker.cargo=8;worker.cargoKind="gas";worker.order={type:"gather",target:0};
 for(let index=0;index<12;index++){const site=game.findBuildSite(0,"hatchery");assert(site);game.add("hatchery",0,site.x,site.y);const route=pathTo(game,worker,base),end=route.at(-1)??worker,box=footprint(base),dx=Math.max(box.left-end.x,0,end.x-box.right),dy=Math.max(box.top-end.y,0,end.y-box.bottom);assert(dx*dx+dy*dy<=4096**2,"Auto placement blocked the resource return route");}row.buildings=12;
});
await scenario("gas-worker-exits-on-free-ground-after-entry-is-built-over",row=>{
 const {game,workers}=fixture("zerg",1),worker=workers[0],node=game.objects.filter(unit=>unit.kind==="geyser").sort((a,b)=>squareDistance(a,worker)-squareDistance(b,worker))[0],building=game.add("extractor",0,node.x,node.y,{gasNode:node.id});node.occupiedBy=building.id;game.setOrder(worker,{type:"stop"});worker.x=node.x+16*fixedScale;worker.y=node.y+40*fixedScale;game.updateVisibility();assert(issue(game,"gather",{units:[worker.id],target:building.id}));game.advance(1,false);assert(worker.gasHidden);game.add("hydralisk-den",0,worker.x,node.y+64*fixedScale);game.advance(37,false);assert(!worker.gasHidden);assert.equal(worker.cargo,8);assert.equal(game.blockedTiles()[Math.floor(worker.y/tileSize)*map.width+Math.floor(worker.x/tileSize)],0,"Worker emerged inside a building");row.exitedOnFreeGround=true;
});
await scenario("normal-three-race-mining-checkpoint-and-command-replay",row=>{
 for(const race of ["terran","protoss","zerg"]){const game=new BroodWarMatch(map,{races:[race,"terran"]}),base=game.owned(0,races[race].base)[0],patch=game.objects.filter(unit=>unit.kind==="mineral").sort((a,b)=>squareDistance(a,base)-squareDistance(b,base))[0];assert(issue(game,"gather",{units:game.owned(0,races[race].worker).map(unit=>unit.id),target:patch.id}));recovered(game,4000);assert(game.players[0].minerals>100);const replay=new BroodWarMatch(map,{races:[race,"terran"]});for(const command of game.tape)assert(replay.command(command));replay.advance(game.frame,false);assert.equal(replay.checksum(),game.checksum());}row.races=3;
});
report.passed=report.errors.length===0;await writeFile(new URL("economy.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
