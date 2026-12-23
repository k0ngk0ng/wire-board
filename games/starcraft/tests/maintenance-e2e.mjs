import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,races,ruleVersion,fixedScale,tileSize,isBuilding,squareDistance} from "../shared/catalog.mjs";
import {maintenanceFixture} from "./maintenance-fixture.mjs";
import {computerOrders} from "../shared/computer.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root))),hud=JSON.parse(await readFile(new URL(".local/starcraft/assets/hud.json",root))),report={passed:false,ruleVersion,cases:[],errors:[]},maintenance=await import("../shared/maintenance.mjs").catch(()=>null);await mkdir(out,{recursive:true});
function issue(game,type,fields={},actor=0){return game.command({actor,sequence:game.sequences[actor]+1,type,...fields});}
function resume(game,frames){const copy=BroodWarMatch.restore(game.map,game.checkpoint());game.advance(frames,false);copy.advance(frames,false);assert.equal(copy.checksum(),game.checksum());}
function settle(game,condition,limit=2400){for(let frame=0;frame<limit&&!condition();frame++)game.advance(1,false);if(!condition())report.failureCheckpoint=game.checkpoint();assert(condition(),"Maintenance did not finish");}
async function scenario(name,run){const row={name};try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack});console.error(error.stack);}report.cases.push(row);console.log(JSON.stringify(row));}
await scenario("native-scv-repair-button-and-fixed-charge-profiles",row=>{
 assert(maintenance);assert(hud.buttonSets[7].some(button=>button.icon===232&&button.slot===3&&button.hotkey==="r"));
 for(const [kind,hp,minerals,gas,frames]of [["scv",46,1,0,20],["supply-depot",192,1,0,20],["factory",240,2,1,40],["wraith",31,1,1,29]])assert.deepEqual(maintenance.repairProfile(kind),{hp,minerals,gas,frames},kind);
 row.icon=232;row.slot=3;row.hotkey="r";
});
await scenario("original-scv-welding-sound-identities",async row=>{
 const sounds=JSON.parse(await readFile(new URL(".local/starcraft/assets/sounds.json",root)));assert.deepEqual(sounds.units.scv.repair,[35,36,37,38,39]);for(const id of sounds.units.scv.repair)assert(sounds.clips[id].original.toLowerCase().includes("edrrep"));row.sounds=5;
});
for(const kind of ["scv","supply-depot","factory","wraith","bunker","siege-tank-deployed","battlecruiser","nuclear-silo"])await scenario(kind+"-repair-restores-health-at-native-fixed-rate",row=>{
 const {game,workers,target}=maintenanceFixture(map,kind),worker=workers[0],start=target.hp;assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);assert.equal(target.hp,start+maintenance.repairProfile(kind).hp);const total=game.players[0].minerals;resume(game,20);assert(game.players[0].minerals<=total);settle(game,()=>target.hp===catalog[kind].hp*fixedScale,4000);assert.equal(worker.order.type,"stop");const wallet=game.players[0].minerals;resume(game,100);assert.equal(game.players[0].minerals,wallet);row.finished=true;
});
await scenario("repair-cost-is-charged-before-healing-with-adjacent-wallets",row=>{
 for(const [minerals,gas,allowed]of [[1,1,false],[2,0,false],[2,1,true],[3,2,true]]){const {game,workers,target}=maintenanceFixture(map,"factory"),worker=workers[0],hp=target.hp;game.players[0].minerals=minerals;game.players[0].gas=gas;assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);assert.equal(target.hp-hp,allowed?240:0);assert.equal(game.players[0].minerals,minerals-(allowed?2:0));assert.equal(game.players[0].gas,gas-(allowed?1:0));}row.boundaries=true;
});
await scenario("repair-timer-charges-on-native-boundaries-and-replays",row=>{
 const {game,workers,target}=maintenanceFixture(map,"factory"),worker=workers[0];assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);assert.equal(game.players[0].minerals,9998);resume(game,40);assert.equal(game.players[0].minerals,9998);game.advance(1,false);assert.equal(game.players[0].minerals,9996);assert.equal(game.players[0].gas,9998);row.intervalFrames=41;
});
await scenario("repair-range-five-native-pixels-and-adjacent-integers",row=>{
 for(const delta of [-1,0,1]){const {game,workers,target}=maintenanceFixture(map),worker=workers[0],hp=target.hp;worker.x-=delta*fixedScale;assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);assert.equal(target.hp>hp,delta<=0);}row.boundaries=[4,5,6];
});
await scenario("repair-approaches-building-and-unit-from-every-side",row=>{
 for(const kind of ["scv","bunker","factory","wraith"])for(const [dx,dy]of [[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,1]]){const {game,workers,target}=maintenanceFixture(map,kind),worker=workers[0];worker.x=target.x+dx*4*tileSize;worker.y=target.y+dy*4*tileSize;game.updateVisibility();assert(issue(game,"repair",{units:[worker.id],target:target.id}));settle(game,()=>target.hp===catalog[kind].hp*fixedScale,4000);assert.equal(worker.order.type,"stop");}row.approaches=24;
});
await scenario("repair-goes-around-adjacent-building-without-crossing-it",row=>{
 const {game,workers,target}=maintenanceFixture(map),worker=workers[0],site=game.snapBuild("barracks",target.x-7*tileSize/2,target.y),block=game.add("barracks",0,site.x,site.y);worker.x=target.x-7*tileSize;worker.y=target.y;game.updateVisibility();assert(issue(game,"repair",{units:[worker.id],target:target.id}));
 for(let frame=0;frame<4000&&target.hp<catalog[target.kind].hp*fixedScale;frame++){game.advance(1,false);const spec=catalog[block.kind];assert(worker.x+catalog.scv.bounds.right<=block.x-spec.bounds.left||worker.x-catalog.scv.bounds.left>=block.x+spec.bounds.right||worker.y+catalog.scv.bounds.bottom<=block.y-spec.bounds.top||worker.y-catalog.scv.bounds.top>=block.y+spec.bounds.bottom,"Repair approach crossed a different building");}assert.equal(target.hp,catalog[target.kind].hp*fixedScale);row.obstacleAvoided=true;
});
await scenario("invalid-workers-targets-self-and-control-permissions-rejected",row=>{
 for(const invalid of ["self","enemy","neutral","marine","probe","hatchery","hidden","unfinished","stasis","hallucination-worker","probe-worker","drone-worker"]){const {game,workers,target}=maintenanceFixture(map),worker=workers[0];let id=target.id;
  if(invalid==="self"){id=worker.id;worker.hp=fixedScale;}
  if(invalid==="enemy")target.actor=1;if(invalid==="neutral")target.actor=-1;
  if(["marine","probe","hatchery"].includes(invalid))target.kind=invalid;
  if(invalid==="hidden")target.transporter=game.owned(0,"command-center")[0].id;
  if(invalid==="unfinished")target.remaining=100;if(invalid==="stasis")target.stasisTicks=100;
  if(invalid==="hallucination-worker")worker.hallucination=true;if(invalid==="probe-worker")worker.kind="probe";if(invalid==="drone-worker")worker.kind="drone";
  assert(!issue(game,"repair",{units:[worker.id],target:id}),invalid);assert.equal(game.players[0].minerals,10000);
 }const foreign=maintenanceFixture(map);assert(!issue(foreign.game,"repair",{units:[foreign.workers[0].id],target:foreign.target.id},1));row.rejections=13;
});
await scenario("multiple-scvs-repair-together-without-overhealing-or-overcharging",row=>{
 const {game,workers,target}=maintenanceFixture(map,"factory",2);workers[1].x=target.x+catalog.factory.bounds.right+catalog.scv.bounds.left+5*fixedScale;workers[1].y=target.y;target.hp=catalog.factory.hp*fixedScale-300;assert(issue(game,"repair",{units:workers.map(worker=>worker.id),target:target.id}));game.advance(1,false);assert.equal(target.hp,catalog.factory.hp*fixedScale);assert.equal(game.players[0].minerals,9996);game.advance(2,false);assert(workers.every(worker=>worker.order.type==="stop"));row.healedRaw=300;
});
await scenario("selected-scv-target-keeps-its-order-while-other-scvs-repair-it",row=>{
 const {game,workers,target}=maintenanceFixture(map,"scv",2),before=target.hp;assert(issue(game,"repair",{units:[target.id,...workers.map(worker=>worker.id)],target:target.id}));game.advance(1,false);assert.equal(target.order.type,"hold");assert(workers.every(worker=>worker.order.type==="repair"));assert.equal(target.hp,before+92);assert.equal(game.players[0].minerals,9998);row.selfExcluded=true;
});
await scenario("repair-follows-moving-target-and-halts-on-hidden-or-dead-target",row=>{
 const {game,workers,target}=maintenanceFixture(map,"wraith"),worker=workers[0];assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);const hp=target.hp;target.x+=5*tileSize;game.updateVisibility();game.advance(1,false);assert.equal(target.hp,hp);settle(game,()=>target.hp>hp);target.docked=true;game.advance(1,false);assert.equal(worker.order.type,"stop");target.docked=false;assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.destroy(target);game.advance(1,false);assert.equal(worker.order.type,"stop");row.followed=true;
});
await scenario("stop-retarget-queue-and-disabled-worker-preserve-charge-state",row=>{
 const {game,workers,target}=maintenanceFixture(map,"factory"),worker=workers[0];assert(issue(game,"repair",{units:[worker.id],target:target.id}));game.advance(1,false);const hp=target.hp,wallet=game.players[0].minerals;worker.lockdownTicks=20;resume(game,10);assert.equal(target.hp,hp);assert.equal(game.players[0].minerals,wallet);worker.lockdownTicks=0;assert(issue(game,"stop",{units:[worker.id]}));resume(game,20);assert.equal(target.hp,hp);assert(issue(game,"repair",{units:[worker.id],target:target.id}));assert(issue(game,"move",{units:[worker.id],x:worker.x-2*tileSize,y:worker.y,queue:true}));settle(game,()=>worker.order.type==="stop"&&worker.orders.length===0,4000);assert.equal(target.hp,catalog.factory.hp*fixedScale);row.queueCompleted=true;
});
await scenario("resume-construction-reserves-one-scv-and-does-not-charge-again",row=>{
 const {game,workers,target}=maintenanceFixture(map,"barracks",2);target.remaining=200;target.started=true;target.worker=null;const id=target.id,hp=target.hp;assert(issue(game,"resume",{units:[workers[0].id],target:id}));assert(!issue(game,"resume",{units:[workers[1].id],target:id}));assert.equal(target.worker,workers[0].id);resume(game,30);assert(target.remaining<200);assert(target.hp>hp);assert.equal(game.players[0].minerals,10000);assert.equal(game.players[0].gas,10000);settle(game,()=>target.remaining===0);assert.equal(target.id,id);row.oneBuilder=true;
});
await scenario("constructor-stop-death-disable-and-new-builder-handoff",row=>{
 const {game,workers,target}=maintenanceFixture(map,"barracks",3);target.remaining=300;target.started=true;target.worker=null;assert(issue(game,"resume",{units:[workers[0].id],target:target.id}));resume(game,10);workers[0].lockdownTicks=100;const remaining=target.remaining;game.advance(20,false);assert.equal(target.remaining,remaining);workers[0].lockdownTicks=0;assert(issue(game,"stop",{units:[workers[0].id]}));resume(game,20);assert.equal(target.remaining,remaining);assert(issue(game,"resume",{units:[workers[1].id],target:target.id}));game.destroy(workers[1]);game.advance(1,false);assert(issue(game,"resume",{units:[workers[2].id],target:target.id}));settle(game,()=>target.remaining===0);row.handoffs=2;
});
await scenario("resume-rejects-protoss-zerg-addons-finished-and-enemy-foundations",row=>{
 for(const kind of ["pylon","hatchery","machine-shop","supply-depot"]){const {game,workers,target}=maintenanceFixture(map,kind);target.remaining=kind==="supply-depot"?0:300;target.worker=null;assert(!issue(game,"resume",{units:[workers[0].id],target:target.id}),kind);}const {game,workers,target}=maintenanceFixture(map);target.remaining=300;target.actor=1;assert(!issue(game,"resume",{units:[workers[0].id],target:target.id}));row.rejected=5;
});
for(const race of ["terran","protoss","zerg"])await scenario(race+"-construction-damage-is-not-erased-by-progress-or-completion",row=>{
 const game=new BroodWarMatch(map,{races:[race,"terran"]}),kind=race==="terran"?"supply-depot":race==="protoss"?"pylon":"spawning-pool",worker=game.owned(0,races[race].worker)[0];game.players[0].minerals=1000;const site=game.findBuildSite(0,kind);assert(site);assert(issue(game,"build",{units:[worker.id],kind,...site}));const building=game.owned(0,kind).at(-1);settle(game,()=>building.started);resume(game,Math.floor(catalog[kind].time/2));const clean=BroodWarMatch.restore(map,game.checkpoint());building.hp-=30*fixedScale;if(catalog[kind].shields)building.shields=Math.max(0,building.shields-20*fixedScale);game.advance(1,false);clean.advance(1,false);assert(clean.get(building.id).hp>building.hp);settle(game,()=>!building.remaining);assert(building.hp<catalog[kind].hp*fixedScale,"Completion erased construction damage");row.damageRetained=true;
});
await scenario("completed-protoss-building-preserves-the-probes-later-construction-and-queue",row=>{
 const game=new BroodWarMatch(map,{races:["protoss","terran"]});game.players[0].minerals=10000;const worker=game.owned(0,"probe")[0],firstSite=game.findBuildSite(0,"pylon");assert(firstSite);assert(issue(game,"build",{units:[worker.id],kind:"pylon",...firstSite}));const first=game.owned(0,"pylon").at(-1);settle(game,()=>first.started);game.advance(first.remaining-12,false);const secondSite=game.findBuildSite(0,"pylon",point=>squareDistance(worker,point)>(5*tileSize)**2);assert(secondSite);assert(issue(game,"build",{units:[worker.id],kind:"pylon",...secondSite}));const second=game.owned(0,"pylon").at(-1),destination={x:worker.x,y:worker.y};assert(issue(game,"move",{units:[worker.id],...destination,queue:true}));resume(game,12);assert.equal(first.remaining,0);assert.equal(second.started,false);assert.equal(worker.order?.type,"construct");assert.equal(worker.order?.target,second.id);assert.equal(worker.orders.length,1);settle(game,()=>second.started);assert.equal(worker.order?.type,"move");settle(game,()=>!second.remaining);assert.equal(game.players[0].minerals,9800);row.first=first.id;row.second=second.id;row.queuePreserved=true;
});
await scenario("normal-mining-construction-interruption-resume-and-command-replay",row=>{
 const game=new BroodWarMatch(map),workers=game.owned(0,"scv");for(const worker of workers)assert(issue(game,"gather",{units:[worker.id],target:game.nearestMineral(worker).id}));settle(game,()=>game.players[0].minerals>=100,2000);const site=game.findBuildSite(0,"supply-depot");assert(site);assert(issue(game,"build",{units:[workers[0].id],kind:"supply-depot",...site}));const building=game.owned(0,"supply-depot").at(-1);settle(game,()=>building.started);assert(issue(game,"stop",{units:[workers[0].id]}));const remaining=building.remaining;resume(game,100);assert.equal(building.remaining,remaining);assert(issue(game,"resume",{units:[workers[1].id],target:building.id}));settle(game,()=>!building.remaining);const replay=new BroodWarMatch(map);for(const command of game.tape){replay.advance(command.frame-replay.frame,false);assert(replay.command(command));}replay.advance(game.frame-replay.frame,false);assert.equal(replay.worldChecksum(),game.worldChecksum());row.complete=true;
});
await scenario("computer-resumes-abandoned-construction-and-repairs-own-building",row=>{
 const {game,workers,target}=maintenanceFixture(map,"barracks",2);target.remaining=80;target.started=true;target.worker=null;const proposed=computerOrders(game,0);assert(proposed.some(order=>order.type==="resume"&&order.target===target.id));game.players[0].automated=true;for(let frame=0;frame<1800&&target.remaining;frame++)game.advance(1,true);assert.equal(target.remaining,0);target.hp=catalog.barracks.hp*fixedScale/2;const repair=computerOrders(game,0);assert(repair.some(order=>order.type==="repair"&&order.target===target.id)||game.owned(0,"scv").some(unit=>unit.order?.type==="repair"&&unit.order.target===target.id));const hp=target.hp;game.advance(1,true);game.advance(24,true);assert(target.hp>hp);assert(game.tape.some(order=>order.type==="repair"));resume(game,100);row.legalCommands=true;row.workers=workers.length;
});
report.passed=report.errors.length===0;await writeFile(new URL("maintenance.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
