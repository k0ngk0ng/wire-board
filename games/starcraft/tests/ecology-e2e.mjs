import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,tileSize,fixedScale,races} from "../shared/catalog.mjs";
import {footprint,tileIndex} from "../shared/pathing.mjs";
import {ecologyFixture} from "./ecology-fixture.mjs";

const out=new URL("../../../.local/starcraft/validation/",import.meta.url),map=JSON.parse(await readFile(new URL("../assets/map.json",out))),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function issue(game,type,fields={}){return game.command({actor:0,sequence:game.sequences[0]+1,type,...fields});}
async function scenario(name,run,synthetic=true){const row={name,syntheticTerrain:synthetic,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
function count(game){return game.ecology.creep.reduce((sum,value)=>sum+value,0);}
function reveal(game,point){game.add("overlord",0,point.x,point.y);game.updateVisibility();}
function area(game,object){const box=footprint(object),cells=[];for(let y=box.top/tileSize;y<box.bottom/tileSize;y++)for(let x=box.left/tileSize;x<box.right/tileSize;x++)cells.push(y*game.map.width+x);return cells;}
for(const [hp,burns]of [[169*256-1,true],[169*256,true],[169*256+1,false],[170*256,false]])await scenario("terran-fire-threshold-"+hp,()=>{
 const {game,point}=ecologyFixture(map,"terran"),unit=game.add("supply-depot",0,point.x+tileSize/2,point.y+tileSize/2,{hp});game.advance(1,false);assert.equal(unit.hp,hp-(burns?20:0));
});
await scenario("burn-bypasses-armor-shields-matrix-and-disable",()=>{
 const {game,point}=ecologyFixture(map,"terran");game.players[0].upgrades["terran-building-armor"]=1;const unit=game.add("bunker",0,point.x+tileSize/2,point.y+tileSize/2,{hp:100*256,shields:100*256,matrixHp:100*256,matrixTicks:100,lockdownTicks:100});game.advance(20,false);assert.equal(unit.hp,100*256-400);assert.equal(unit.shields,100*256);assert.equal(unit.matrixHp,100*256);
});
await scenario("flying-buildings-and-addons-burn-construction-and-units-do-not",()=>{
 const {game,point}=ecologyFixture(map,"terran"),units=[game.add("barracks",0,point.x,point.y,{hp:100*256,lifted:true,flight:{phase:"air",height:42*256}}),game.add("machine-shop",0,point.x+8*tileSize,point.y,{hp:100*256}),game.add("supply-depot",0,point.x+16*tileSize,point.y,{hp:100*256,remaining:300,started:true,worker:null}),game.add("vulture",0,point.x,point.y+8*tileSize,{hp:10*256})],before=units.map(unit=>unit.hp);game.advance(1,false);assert.deepEqual(units.map(unit=>unit.hp),before.map((hp,index)=>hp-(index<2?20:0)));
});
await scenario("burn-destroys-through-normal-death-path-and-releases-garrison",()=>{
 const {game,point}=ecologyFixture(map,"terran"),bunker=game.add("bunker",0,point.x,point.y,{hp:20}),marine=game.add("marine",0,point.x,point.y,{transporter:bunker.id,order:{type:"hold"}});game.advance(1,false);assert(!game.get(bunker.id));assert(bunker.destroyed);assert(!marine.transporter);assert(game.events.some(event=>event.type==="destroyed"&&event.id===bunker.id));
});
await scenario("repair-stops-burning-after-native-threshold",()=>{
 const {game,point}=ecologyFixture(map,"terran"),target=game.add("supply-depot",0,point.x+tileSize/2,point.y+tileSize/2,{hp:168*256}),worker=game.add("scv",0,target.x-catalog["supply-depot"].bounds.left-catalog.scv.bounds.right-5*256,target.y);assert(issue(game,"repair",{units:[worker.id],target:target.id}));for(let frame=0;frame<200&&target.hp<=170*256;frame++)game.advance(1,false);assert(target.hp>170*256);assert(issue(game,"stop",{units:[worker.id]}));const hp=target.hp;game.advance(10,false);assert.equal(target.hp,hp);
});
await scenario("regeneration-follows-native-flag-completion-and-caps",()=>{
 const {game,point}=ecologyFixture(map),kinds=["zergling","drone","larva","egg","cocoon","lurker-egg","hatchery","marine"],units=kinds.map((kind,index)=>game.add(kind,0,point.x+index*tileSize,point.y,{hp:catalog[kind].hp*256-2,order:{type:"hold"},...kind==="egg"?{remaining:100,morphKind:"drone"}:{}})),before=units.map(unit=>unit.hp);game.advance(1,false);for(const [index,unit]of units.entries())assert.equal(unit.hp,Math.min(catalog[unit.kind].hp*256,before[index]+(catalog[unit.kind].flags&128&&!unit.remaining?4:0)),unit.kind);
 const foundation=game.add("spawning-pool",0,point.x,point.y+8*tileSize,{hp:100*256,remaining:100,started:false});game.advance(1,false);assert.equal(foundation.hp,100*256);
});
await scenario("shields-regenerate-during-construction-and-disable",()=>{
 const {game,point}=ecologyFixture(map,"protoss"),pylon=game.add("pylon",0,point.x,point.y,{shields:100*256,remaining:100,started:false,lockdownTicks:100});game.advance(1,false);assert.equal(pylon.shields,100*256+7);pylon.shields=catalog.pylon.shields*256-1;game.advance(1,false);assert.equal(pylon.shields,catalog.pylon.shields*256);
});
await scenario("power-mask-exhaustive-integer-pixel-boundaries",row=>{
 const {game,point}=ecologyFixture(map,"protoss"),pylon=game.add("pylon",0,point.x,point.y),rows=[8,8,7,6,3];let points=0;for(let y=-161;y<=161;y++)for(let x=-257;x<=257;x++){
  const ax=Math.abs(x),ay=Math.abs(y),expected=ax<256&&ay<160&&Math.floor((ax-(x<0?1:0))/32)<rows[Math.floor((ay-(y<0?1:0))/32)];assert.equal(game.powered(0,{x:pylon.x+x*256,y:pylon.y+y*256}),expected,x+","+y);points++;
 }row.points=points;assert(game.powered(0,{x:pylon.x+256*256-1,y:pylon.y}));assert(!game.powered(0,{x:pylon.x+256*256,y:pylon.y}));
});
await scenario("power-needs-complete-live-same-owner-pylon",()=>{
 const {game,point}=ecologyFixture(map,"protoss"),pylon=game.add("pylon",1,point.x,point.y);assert(!game.powered(0,point));pylon.actor=0;pylon.remaining=1;assert(!game.powered(0,point));pylon.remaining=0;assert(game.powered(0,point));game.destroy(pylon);assert(!game.powered(0,point));
});
await scenario("power-checks-building-center-and-pauses-production",()=>{
 const {game,point}=ecologyFixture(map,"protoss"),pylon=game.add("pylon",0,point.x,point.y),site=game.snapBuild("gateway",point.x+7*tileSize,point.y);reveal(game,site);assert(game.canBuild(0,"gateway",site.x,site.y,true));const gateway=game.add("gateway",0,site.x,site.y);game.add("pylon",0,point.x,point.y+12*tileSize);assert(issue(game,"train",{units:[gateway.id],kind:"zealot"}));game.advance(5,false);const left=gateway.queue[0].remaining;game.destroy(pylon);game.advance(10,false);assert.equal(gateway.queue[0].remaining,left);
});
await scenario("initial-creep-is-global-terrain-and-stays-after-save",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",1,point.x,point.y);assert(game.creepAt(0,point));assert(game.creepAt(1,point));const snapshot=game.checkpoint(),restored=BroodWarMatch.restore(game.map,snapshot);assert.deepEqual(restored.ecology,game.ecology);assert.equal(restored.worldChecksum(),game.worldChecksum());assert(count(game)>100);assert(game.get(hatch.id));
});
await scenario("creep-maximum-ellipse-and-native-terrain-eligibility",()=>{
 const {game,point,terrain}=ecologyFixture(map);terrain.creepEligible[48*map.width+65]=0;game.add("hatchery",0,point.x,point.y);assert.equal(game.ecology.creep[48*map.width+65],0);for(let at=0;at<game.ecology.creep.length;at++)if(game.ecology.creep[at]){const x=(at%map.width)*tileSize+tileSize/2-point.x,y=Math.floor(at/map.width)*tileSize+tileSize/2-point.y;if(Math.abs(x)>12*tileSize||Math.abs(y)>8*tileSize)continue;assert(x*x*25+y*y*64<=(320*256)**2*25);}
});
await scenario("incomplete-hatchery-seeds-on-completion-then-grows-one-cell-per-16-frames",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",0,point.x,point.y,{remaining:100,started:false}),before=count(game);assert(!game.creepAt(0,point));hatch.started=true;game.advance(51,false);assert.equal(count(game),before);hatch.remaining=0;game.advance(1,false);const first=count(game);assert.equal(first,before+37);game.advance(15,false);assert.equal(count(game),first);game.advance(1,false);assert.equal(count(game),first+1);
});
await scenario("hatchery-seed-apron-has-native-rounded-corners",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",0,point.x,point.y,{remaining:100,started:true});game.advance(1,false);hatch.remaining=0;game.advance(1,false);const box=footprint(hatch),left=box.left/tileSize-2,top=box.top/tileSize-1;for(let y=0;y<5;y++)for(let x=0;x<8;x++)if(!((x===0||x===7)&&(y===0||y===4)))assert.equal(game.ecology.creep[(top+y)*map.width+left+x],1);
});
await scenario("occupied-buildings-block-creep-and-morphs-keep-spreading",()=>{
 const {game,point}=ecologyFixture(map),blocker=game.add("supply-depot",1,point.x+5*tileSize+tileSize/2,point.y+tileSize/2),hatch=game.add("hatchery",0,point.x,point.y,{remaining:100,started:true});game.advance(1,false);hatch.remaining=0;game.advance(1,false);const before=count(game);hatch.kind="lair";hatch.morphFrom="hatchery";hatch.remaining=100;game.advance(32,false);assert.equal(count(game),before+2);for(const at of area(game,blocker))assert.equal(game.ecology.creep[at],0);
});
await scenario("creep-colony-completion-expands-without-instant-fill",()=>{
 const {game,point}=ecologyFixture(map);game.add("hatchery",0,point.x,point.y);const site=game.snapBuild("creep-colony",point.x+7*tileSize,point.y),colony=game.add("creep-colony",0,site.x,site.y,{remaining:100,started:true});game.advance(1,false);const before=count(game);colony.remaining=0;game.advance(1,false);assert.equal(count(game),before+1);colony.kind="sunken-colony";colony.morphFrom="creep-colony";colony.remaining=100;game.advance(16,false);assert.equal(count(game),before+2);
});
await scenario("provider-destruction-recedes-gradually-and-overlap-sustains",()=>{
 const {game,point}=ecologyFixture(map),first=game.add("hatchery",0,point.x,point.y),second=game.add("hatchery",1,point.x+6*tileSize,point.y);const before=count(game);game.destroy(first);game.advance(1,false);assert(count(game)<before&&count(game)>before-3);assert(game.ecology.receding.length>0);game.advance(4000,false);assert(game.creepAt(0,second));assert(!game.creepAt(0,{x:point.x-7*tileSize,y:point.y}));
});
await scenario("rebuilding-provider-cancels-supported-recession",()=>{
 const {game,point}=ecologyFixture(map),first=game.add("hatchery",0,point.x,point.y);game.destroy(first);game.advance(16,false);assert(game.ecology.receding.length);game.add("hatchery",0,point.x,point.y);assert.equal(game.ecology.receding.length,0);const before=count(game);game.advance(500,false);assert.equal(count(game),before);
});
await scenario("nonspreader-building-sustains-footprint-only",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",0,point.x,point.y),site=game.snapBuild("spawning-pool",point.x+4*tileSize,point.y),pool=game.add("spawning-pool",1,site.x,site.y);game.destroy(hatch);game.advance(4000,false);for(const at of area(game,pool))assert.equal(game.ecology.creep[at],1);assert(!game.creepAt(0,{x:site.x+3*tileSize,y:site.y}));
});
await scenario("extractor-removal-clears-footprint-even-under-other-provider",()=>{
 const {game,point}=ecologyFixture(map);game.add("hatchery",0,point.x,point.y);const site=game.snapBuild("extractor",point.x+4*tileSize,point.y),extractor=game.add("extractor",0,site.x,site.y);game.destroy(extractor);for(const at of area(game,extractor))assert.equal(game.ecology.creep[at],0);
});
await scenario("normal-extractor-construction-seeds-under-the-occupied-geyser",()=>{
 const {game,point}=ecologyFixture(map),site=game.snapBuild("extractor",point.x,point.y),geyser=game.add("geyser",-1,site.x,site.y,{amount:5000}),worker=game.add("drone",0,site.x-4*tileSize,site.y);reveal(game,site);assert(issue(game,"build",{kind:"extractor",units:[worker.id],...site}));const extractor=game.owned(0,"extractor").at(-1);for(let frame=0;frame<2500&&extractor.remaining;frame++)game.advance(1,false);assert.equal(extractor.remaining,0);assert.equal(geyser.occupiedBy,extractor.id);for(const at of area(game,extractor))assert.equal(game.ecology.creep[at],1);game.destroy(extractor);for(const at of area(game,extractor))assert.equal(game.ecology.creep[at],0);
});
await scenario("creep-required-over-full-footprint-and-forbidden-on-terran-protoss",()=>{
 for(const [race,kind]of [["zerg","spawning-pool"],["terran","supply-depot"],["protoss","pylon"]]){const {game,point}=ecologyFixture(map,race),site=game.snapBuild(kind,point.x,point.y);reveal(game,site);const cells=area(game,{kind,...site});for(const at of cells)game.ecology.creep[at]=race==="zerg"?1:0;game.ecology.creep[cells[0]]=race==="zerg"?0:1;assert.equal(game.buildFailure(0,kind,site.x,site.y,true),race==="zerg"?"creep":"creep-blocked");}
});
await scenario("landing-checks-edge-creep-and-uses-last-seen-grid-in-fog",()=>{
 const {game,point}=ecologyFixture(map,"terran"),site=game.snapBuild("barracks",point.x,point.y),unit=game.add("barracks",0,site.x-12*tileSize,site.y,{lifted:true,flight:{phase:"air",height:42*256}}),scout=game.add("overlord",0,site.x,site.y);game.updateVisibility();const at=area(game,{kind:"barracks",...site})[0];assert(game.canLand(unit,site));game.destroy(scout);game.updateVisibility();game.ecology.creep[at]=1;assert(game.canLand(unit,site,true),"Unknown creep leaked through preview");assert(!game.canLand(unit,site));reveal(game,site);assert(!game.canLand(unit,site,true));
});
await scenario("gas-buildings-are-creep-exception-and-hidden-reasons-do-not-leak",()=>{
 for(const [race,kind]of [["terran","refinery"],["protoss","assimilator"],["zerg","extractor"]]){const {game,point}=ecologyFixture(map,race),site=game.snapBuild(kind,point.x,point.y);game.add("geyser",-1,site.x,site.y);reveal(game,site);for(const at of area(game,{kind,...site}))game.ecology.creep[at]=1;assert.equal(game.buildFailure(0,kind,site.x,site.y,true),null,kind);}
 const {game,point}=ecologyFixture(map,"terran"),site=game.snapBuild("supply-depot",point.x,point.y);game.add("marine",1,site.x,site.y);game.ecology.creep[tileIndex(game.map,site.x,site.y)]=1;assert.equal(game.buildFailure(0,"supply-depot",site.x,site.y,true),"vision");
});
await scenario("last-seen-creep-updates-only-in-vision-and-is-checkpointed",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",1,point.x,point.y),at=tileIndex(game.map,point.x,point.y);assert.equal(game.knownCreep[0][at],0);const scout=game.add("overlord",0,point.x,point.y);game.updateVisibility();assert.equal(game.knownCreep[0][at],1);game.destroy(scout);game.updateVisibility();game.destroy(hatch);game.advance(4000,false);assert.equal(game.ecology.creep[at],0);assert.equal(game.knownCreep[0][at],1);const restored=BroodWarMatch.restore(game.map,game.checkpoint());assert.deepEqual(restored.knownCreep,game.knownCreep);reveal(game,point);assert.equal(game.knownCreep[0][at],0);
});
await scenario("ecology-is-hashed-and-restores-in-flight-growth-and-recession",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",0,point.x,point.y);game.destroy(hatch);game.advance(30,false);const restored=BroodWarMatch.restore(game.map,game.checkpoint());assert.equal(restored.worldChecksum(),game.worldChecksum());game.advance(300,false);restored.advance(300,false);assert.equal(restored.worldChecksum(),game.worldChecksum());restored.ecology.creep[0]^=1;assert.notEqual(restored.worldChecksum(),game.worldChecksum());
});
await scenario("growth-checkpoint-between-four-frame-visibility-updates",()=>{
 const {game,point}=ecologyFixture(map);reveal(game,point);const hatch=game.add("hatchery",0,point.x,point.y,{remaining:100,started:true});game.advance(1,false);hatch.remaining=0;game.advance(1,false);assert.equal(game.frame,2);const restored=BroodWarMatch.restore(game.map,game.checkpoint());assert.deepEqual(restored.knownCreep,game.knownCreep);assert.equal(restored.checksum(),game.checksum());game.advance(17,false);restored.advance(17,false);assert.equal(restored.checksum(),game.checksum());
});
await scenario("creep-growth-prefers-frontier-with-most-neighbors",()=>{
 const {game,point}=ecologyFixture(map),hatch=game.add("hatchery",0,point.x,point.y,{remaining:100,started:true});game.advance(1,false);hatch.remaining=0;game.advance(1,false);const before=game.ecology.creep.slice(),neighbors=at=>{const x=at%map.width,y=Math.floor(at/map.width);let sum=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if((dx||dy)&&x+dx>=0&&y+dy>=0&&x+dx<map.width&&y+dy<map.height)sum+=before[(y+dy)*map.width+x+dx];return sum;};let best=0;for(let at=0;at<before.length;at++){const dx=at%map.width*tileSize+tileSize/2-point.x,dy=Math.floor(at/map.width)*tileSize+tileSize/2-point.y;if(!before[at]&&dx*dx*25+dy*dy*64<=(320*256)**2*25)best=Math.max(best,neighbors(at));}game.advance(16,false);const changed=game.ecology.creep.flatMap((value,at)=>value!==before[at]?[at]:[]);assert.equal(changed.length,1);assert.equal(neighbors(changed[0]),best);
});
await scenario("recession-cap-pending-refill-and-checkpoint-above-1024-cells",()=>{
 const {game}=ecologyFixture(map),hatches=[];for(const y of [8,26,44,62,80])for(const x of [10,34,58,82,106])hatches.push(game.add("hatchery",0,x*tileSize,y*tileSize+tileSize/2));for(const hatch of hatches)game.destroy(hatch);assert.equal(game.ecology.receding.length,1024);assert(game.ecology.pending.length>1024);const before=count(game),copy=BroodWarMatch.restore(game.map,game.checkpoint());game.advance(180,false);copy.advance(180,false);assert(count(game)<before);assert(game.ecology.receding.length<=1024);assert.equal(game.worldChecksum(),copy.worldChecksum());
});
await scenario("original-map-mining-build-colony-and-full-command-replay",row=>{
 const game=new BroodWarMatch(map,{races:["zerg","terran"]});for(const worker of game.owned(0,"drone"))assert(issue(game,"gather",{units:[worker.id],target:game.nearestMineral(worker).id}));for(let frame=0;frame<3000&&game.players[0].minerals<100;frame++)game.advance(1,false);assert(game.players[0].minerals>=100);const site=game.findBuildSite(0,"creep-colony");assert(site);assert(issue(game,"build",{kind:"creep-colony",units:[game.owned(0,"drone")[0].id],...site}));const colony=game.owned(0,"creep-colony").at(-1);for(let frame=0;frame<4000&&colony.remaining;frame++)game.advance(1,false);assert.equal(colony.remaining,0);game.advance(200,false);const replay=new BroodWarMatch(map,{races:["zerg","terran"]});for(const input of game.tape){replay.advance(input.frame-replay.frame,false);assert(replay.command(input));}replay.advance(game.frame-replay.frame,false);assert.equal(replay.worldChecksum(),game.worldChecksum());row.frames=game.frame;row.checksum=game.worldChecksum();row.worker=races.zerg.worker;
},false);
report.passed=report.errors.length===0;await writeFile(new URL("ecology.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
