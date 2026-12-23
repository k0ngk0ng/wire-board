import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,tileSize,fixedScale,ruleVersion} from "../shared/catalog.mjs";
import {barSegments,selectionStatus,rasterStatusBars,selectionCircle} from "../web/selection.mjs";
import data from "../web/selection-data.json" with {type:"json"};

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/selection/",local),map=JSON.parse(await readFile(new URL("maps/heartbreak-ridge.json",local))),report={passed:false,ruleVersion,nativeAllColorsVerified:false,cases:[],errors:[]};await mkdir(out,{recursive:true});
function fixture(kind="siege-tank",extra={}){const game=new BroodWarMatch(map),start=map.starts[0],point=game.findFree(start.x+5*tileSize,start.y+4*tileSize),unit=game.add(kind,0,point.x,point.y,{cooldown:10000,...extra});game.updateVisibility();return {game,unit};}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
await scenario("native-tank-geometry-and-full-green-segment-pixels",row=>{
 const {game,unit}=fixture(),state=selectionStatus(game,unit,0);assert.equal(state.width,52);assert.equal(state.height,5);assert.equal(state.left,-26);assert.equal(state.top,29);assert.equal(state.healthPercent,100);assert.equal(state.healthFilled,51);assert.equal(state.colorClass,"green");const pixels=rasterStatusBars(state);assert.equal(pixels.length,52*5*4);for(let y=0;y<5;y++)for(let x=0;x<52;x++){const expected=y===0||y===4||x%3===0?[8,8,8,255]:[36,152,36,255];assert.deepEqual([...pixels.slice((y*52+x)*4,(y*52+x+1)*4)],expected);}row.width=52;row.height=5;row.pixels=260;
});
await scenario("own-selection-circles-use-stock-canvas-and-sprite-anchor",row=>{
 const {game,unit}=fixture(),circle=selectionCircle(unit,0);assert.equal(circle.imageId,564);assert.equal(circle.width,64);assert.equal(circle.height,64);assert.equal(circle.left,-32);assert.equal(circle.top,-27);assert.equal(circle.frameWidth,62);assert.equal(circle.frameHeight,37);assert(circle.maskRuns.length>0);assert.equal(selectionCircle(unit,1),null);unit.animation[12][unit.animation[5]][8]=17;assert.deepEqual(selectionCircle(unit,0),circle);unit.transporter=game.add("dropship",0,unit.x,unit.y).id;assert.equal(selectionCircle(unit,0),null);row.nativeMask=true;
});
await scenario("integer-segment-minimum-rounding-and-display-overflow",row=>{
 for(const [maximum,current,span,percent,filled]of [[150,0,51,0,3],[150,49,51,32,15],[150,50,51,33,15],[150,98,51,65,33],[150,99,51,66,33],[150,150,51,100,51],[200,100,52,50,27],[200,200,22,100,21],[0,0,51,100,51],[1,2,51,200,102]])assert.deepEqual(barSegments(maximum,current,span),{percent,filled});for(const args of [[150,1.5,51],[150,-1,51],[150,100,-1],[150,100,256]])assert.throws(()=>barSegments(...args));row.profiles=14;
});
await scenario("ceil-health-boundaries-and-three-native-cohorts",row=>{
 const {game,unit}=fixture();for(const [hp,percent,color]of [[49*256,32,"red"],[49*256+1,33,"amber"],[50*256,33,"amber"],[98*256,65,"amber"],[98*256+1,66,"green"],[99*256,66,"green"]]){unit.hp=hp;const state=selectionStatus(game,unit,0);assert.equal(state.healthPercent,percent);assert.equal(state.colorClass,color);}row.fixedPointProfiles=6;
});
await scenario("body-atlas-offset-and-independent-turret-do-not-move-bars",row=>{
 const {game,unit}=fixture(),before=selectionStatus(game,unit,0);unit.animation[12][unit.animation[5]][7]=13;unit.animation[12][unit.animation[5]][8]=7;assert.deepEqual(selectionStatus(game,unit,0),before);game.players[0].upgrades["siege-mode"]=1;assert(game.command({actor:0,sequence:1,type:"siege",units:[unit.id]}));for(let count=0;count<160&&unit.tankTransform;count++)game.advance(1,false);assert.equal(unit.kind,"siege-tank-deployed");assert.deepEqual(selectionStatus(game,unit,0),before);row.parentAnchor=true;
});
await scenario("native-building-width-is-not-capped-at64",row=>{
 const {game,unit}=fixture("command-center"),state=selectionStatus(game,unit,0);assert.equal(state.width,109);assert.equal(state.left,-54);assert.equal(state.top,56);assert.equal(data.kinds[unit.kind].rawWidth,110);row.rawWidth=110;row.virtualWidth=109;
});
await scenario("shield-floor-quantization-and-owner-energy-privacy",row=>{
 const {game,unit}=fixture("high-templar",{energy:100*fixedScale}),own=selectionStatus(game,unit,0);assert.equal(own.height,13);assert.equal(own.meterKind,"energy");assert.equal(own.meterVisible,true);unit.shields=50*fixedScale-1;const a=selectionStatus(game,unit,0);unit.shields=49*fixedScale;assert.equal(selectionStatus(game,unit,0).shieldFilled,a.shieldFilled);const before=selectionStatus(game,unit,1),pixels=rasterStatusBars(before);unit.energy=0;assert.deepEqual(selectionStatus(game,unit,1),before);assert.deepEqual(rasterStatusBars(selectionStatus(game,unit,1)),pixels);assert.equal(before.meterVisible,false);assert.equal(before.meterKind,null);assert.equal(before.height,13);row.hiddenEnergyProtected=true;
});
await scenario("own-hallucination-and-broodling-timers-are-read-only",row=>{
 for(const [kind,extra,duration]of [["marine",{hallucination:true},1350],["broodling",{},1800]]){const {game,unit}=fixture(kind,{...extra,expires:duration});const before=game.checkpoint(),first=selectionStatus(game,unit,0);assert.equal(first.meterKind,"lifetime");assert.equal(first.meterPercent,100);game.frame=Math.floor(duration/2);const middle=selectionStatus(game,unit,0);assert.equal(middle.meterPercent,50);assert.equal(selectionStatus(game,unit,1).meterVisible,false);game.frame=0;for(let count=0;count<100;count++){selectionStatus(game,unit,0);rasterStatusBars(first);}assert.deepEqual(game.checkpoint(),before);}row.timedTypes=2;
});
await scenario("dead-hidden-resources-and-nonselectable-objects-have-no-bars",row=>{
 const {game,unit}=fixture(),transport=game.add("dropship",0,unit.x,unit.y);unit.transporter=transport.id;assert.equal(selectionStatus(game,unit,0),null);unit.transporter=null;unit.hp=0;assert.equal(selectionStatus(game,unit,0),null);for(const kind of ["mineral","geyser"]){const object=game.objects.find(object=>object.kind===kind);assert.equal(selectionStatus(game,object,0),null);}const missile=game.add("nuclear-missile",0,transport.x,transport.y);assert.equal(selectionStatus(game,missile,0),null);row.filteredTypes=5;
});
await scenario("spectators-do-not-own-neutral-energy-or-lifetime-bars",row=>{
 for(const [kind,extra]of [["ghost",{}],["marine",{hallucination:true,expires:1350}]]){const {game,unit}=fixture(kind,extra);game.defeat(0);assert.equal(unit.actor,-1);const state=selectionStatus(game,unit,-1);assert.equal(state.meterVisible,false);assert.equal(state.meterKind,null);assert.equal(state.meterPercent,undefined);}row.neutralProfiles=2;
});
report.passed=report.errors.length===0;await writeFile(new URL("rules.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
