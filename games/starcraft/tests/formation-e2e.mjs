import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,tileSize,squareDistance} from "../shared/catalog.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";
import {formationDestinations} from "../shared/formation.mjs";
import {createHash} from "node:crypto";
import {restoreAnimationFixture} from "../build/animation-checkpoint.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/",root),map=JSON.parse(await readFile(new URL(".local/starcraft/assets/map.json",root)));
await mkdir(out,{recursive:true});const report={passed:false,ruleVersion,cases:[],errors:[]};
function issue(game,type,fields){return game.command({actor:0,sequence:game.sequences[0]+1,type,...fields});}
function fixture(kinds=Array(12).fill("marine")){
 return createFormationFixture(map,kinds);
}
function positions(units){return units.map(o=>({id:o.id,x:o.x,y:o.y}));}
function assertSettled(game,units,destination,radius=5*tileSize){
 if(units.some(o=>o.order?.type!=="stop")){
  const error=Error("Units kept trying to enter an occupied destination");error.moving=units.filter(o=>o.order?.type!=="stop").map(o=>({id:o.id,kind:o.kind,x:o.x,y:o.y,order:o.order,path:o.path.slice(0,2),stalledSteps:o.stalledSteps,blockedSteps:o.blockedSteps}));throw error;
 }
 for(const unit of units)assert(squareDistance(unit,destination)<=radius*radius,"Unit stopped far from the destination");
 for(let i=0;i<units.length;i++)for(let j=0;j<i;j++)assert(squareDistance(units[i],units[j])>=(catalog[units[i].kind].radius+catalog[units[j].kind].radius)**2,"Settled units overlap");
 const before=positions(units);game.advance(480);assert.deepEqual(positions(units),before,"Settled units kept circling");return before;
}
async function scenario(name,run){const row={name};try{await run(row);row.passed=true;}catch(error){row.passed=false;report.errors.push({name,error:error.stack,moving:error.moving});console.error(error.stack);}report.cases.push(row);console.log(JSON.stringify(row));}
for(const type of ["move","attack-move"])await scenario("twelve-soldiers-settle-after-"+type,row=>{
 const {game,units,destination}=fixture(),start=positions(units);assert(issue(game,type,{units:units.map(o=>o.id),...destination}));game.advance(1500);
 row.positions=assertSettled(game,units,destination);assert(units.every((o,index)=>squareDistance(o,start[index])>=(3*tileSize)**2));row.stationaryFrames=480;
});
await scenario("mixed-ground-sizes-and-repeated-destination",row=>{
 const {game,units,destination}=fixture(["siege-tank","marine","goliath","scv","zealot","hydralisk","vulture","marine","siege-tank","zealot","scv","marine"]);
 assert(issue(game,"move",{units:units.map(o=>o.id),...destination}));game.advance(1800);const before=assertSettled(game,units,destination);
 for(let i=0;i<8;i++){assert(issue(game,"move",{units:units.map(o=>o.id),...destination}));game.advance(120);}
 assert.deepEqual(positions(units),before,"Repeating the destination restarted crowd movement");row.units=units.length;row.repeatedCommands=8;
});
await scenario("occupied-center-and-building-do-not-cause-circling",row=>{
 for(const blocker of ["marine","supply-depot"]){
  const {game,units,destination}=fixture(),point=blocker==="marine"?destination:game.snapBuild(blocker,destination.x,destination.y),obstacle=game.add(blocker,0,point.x,point.y);game.updateVisibility();
  assert(issue(game,"move",{units:units.map(o=>o.id),...destination}));game.advance(1800);assertSettled(game,units,destination,7*tileSize);
  assert(units.every(unit=>squareDistance(unit,obstacle)>=(catalog[unit.kind].radius+catalog[blocker].radius)**2||blocker==="supply-depot"));
 }
 row.blockers=["marine","supply-depot"];
});
await scenario("new-blocker-mid-move-still-allows-stopping",row=>{
 const {game,units,destination}=fixture();assert(issue(game,"move",{units:units.map(o=>o.id),...destination}));game.advance(20);
 const goal={x:units[0].order.x,y:units[0].order.y};game.add("marine",0,goal.x,goal.y);game.updateVisibility();game.advance(1800);assertSettled(game,units,destination,7*tileSize);row.blockedDuringMove=true;
});
await scenario("successive-groups-reserve-distant-destinations-before-arriving",async row=>{
 const reference=await import(new URL(".local/starcraft/validation/strategy/performance-baseline/shared/formation.mjs",root));
 for(const type of ["move","attack-move"]){
  const {game,units,destination}=fixture(),followers=[];
  for(let index=0;index<12;index++){const point=game.findFree(units[0].x-3*tileSize,units[0].y+8*tileSize);assert(squareDistance(point,destination)>(5*tileSize)**2);followers.push(game.add("marine",0,point.x,point.y));}
  assert(issue(game,type,{units:units.map(unit=>unit.id),...destination}));
  const expected=reference.formationDestinations(game,followers,destination),actual=formationDestinations(game,followers,destination);
  assert.deepEqual(actual,expected,"Spatial candidates lost a distant reserved destination");
  for(const point of actual.values())for(const unit of units)assert(squareDistance(point,unit.order)>=(2*catalog.marine.radius)**2);
  assert(issue(game,type,{units:followers.map(unit=>unit.id),...destination}));
  for(const unit of followers)assert.deepEqual({x:unit.order.x,y:unit.order.y},{x:expected.get(unit.id).x,y:expected.get(unit.id).y});
 }
 row.groups=2;row.unitsPerGroup=12;row.commandTypes=["move","attack-move"];
});
await scenario("unwalkable-click-chooses-nearby-land-and-settles",row=>{
 const {game,units}=fixture(["marine"]),unit=units[0];let destination,distance=Number.MAX_SAFE_INTEGER;
 for(let index=0;index<map.walk.length;index++)if(!map.walk[index]){const point={x:index%map.width*tileSize+tileSize/2,y:Math.floor(index/map.width)*tileSize+tileSize/2},next=squareDistance(unit,point);if(next<distance){distance=next;destination=point;}}
 assert(destination);assert(issue(game,"move",{units:[unit.id],...destination}));game.advance(2500);assert.equal(unit.order.type,"stop");assert.equal(map.walk[Math.floor(unit.y/tileSize)*map.width+Math.floor(unit.x/tileSize)],1);const before=positions(units);game.advance(480);assert.deepEqual(positions(units),before);row.stationaryFrames=480;
});
await scenario("queued-formation-recovery-and-command-replay",row=>{
 const {game,units,destination}=fixture(),second={x:destination.x-5*tileSize,y:destination.y+3*tileSize};
 assert(issue(game,"move",{units:units.map(o=>o.id),...destination}));assert(issue(game,"move",{units:units.map(o=>o.id),...second,queue:true}));game.advance(30);
 const restored=BroodWarMatch.restore(map,game.checkpoint());game.advance(1800);restored.advance(1800);assert.equal(game.checksum(),restored.checksum());assertSettled(game,units,second);
 const replay=fixture().game;for(const command of game.tape){replay.advance(command.frame-replay.frame,false);assert(replay.command(command));}replay.advance(game.frame-replay.frame,false);assert.equal(replay.worldChecksum(),game.worldChecksum());row.replayed=true;
});
await scenario("a-walker-can-leave-a-friendly-wedge-without-moving-the-blockers",async row=>{
 const level=JSON.parse(await readFile(new URL(".local/starcraft/maps/hunters.json",root))),game=new BroodWarMatch(level,{automated:[false,false]}),unit=game.add("goliath",0,675690,64365),blockers=[["medic",670720,69632],["medic",669696,61440],["firebat",665396,66127]].map(([kind,x,y])=>game.add(kind,0,x,y,{order:{type:"hold"}})),before=positions(blockers),destination={x:unit.x-8*tileSize,y:unit.y};assert(issue(game,"move",{units:[unit.id],...destination}));game.advance(720,false);assert(squareDistance(unit,destination)<=(2*tileSize)**2,"Walker remains trapped beside friendly blockers");assert.deepEqual(positions(blockers),before);row.frames=game.frame;
});
await scenario("saved-seven-seat-crowded-army-regains-motion-with-exact-recovery-and-replay",async row=>{
 const manifest=JSON.parse(await readFile(new URL("../build/computer-regressions.json",import.meta.url))),entry=manifest.movement.find(value=>value.kind==="transport-target-loss-hunters-seven"),bytes=await readFile(new URL(entry.path,root));assert.equal(bytes.length,entry.bytes);assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256);const level=JSON.parse(await readFile(new URL(".local/starcraft/maps/hunters.json",root))),initial=JSON.parse(bytes),game=restoreAnimationFixture(level,initial),copy=game.fork(),ids=[1883,2013,2056],before=new Map(ids.map(id=>{const unit=game.get(id);assert(unit&&unit.actor===6&&unit.order?.type==="attack-move");return [id,{x:unit.x,y:unit.y}];})),tapeLength=game.tape.length;for(const current of [game,copy])current.advance(720);assert.deepEqual(copy.checkpoint(),game.checkpoint());for(const id of ids)assert(squareDistance(game.get(id),before.get(id))>tileSize*tileSize,"Previously trapped unit "+id+" never escaped");const replay=restoreAnimationFixture(level,initial);for(const command of game.tape.slice(tapeLength)){replay.advance(command.frame-replay.frame,false);assert(replay.command(command));}replay.advance(game.frame-replay.frame,false);assert.deepEqual(replay.checkpoint(),game.checkpoint());row.recoveredUnits=ids.length;row.frames=720;row.restored=true;row.replayed=true;
});
report.passed=report.errors.length===0;await writeFile(new URL("formation.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
