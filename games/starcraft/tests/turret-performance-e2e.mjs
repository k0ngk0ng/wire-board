import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {tileSize,ruleVersion} from "../shared/catalog.mjs";
import {createTurretDensityFixture} from "./turret-density-fixture.mjs";
import {observePressure,browserAcceptance} from "../build/performance-policy.mjs";

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/turrets/",local),map=JSON.parse(await readFile(new URL("maps/big-game-hunters.json",local))),referenceMicros=30000,report={passed:false,ruleVersion,referenceMicros,performanceStandard:"browser-frames-and-native-input",browserAcceptance,runtime:{node:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch},scope:"eight computers and 1000 initial objects with independent turret graphs",cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const {game,units}=createTurretDensityFixture(map);game.advance(24);const initial=game.checkpoint(),copy=game.fork(),samples=[],cycles=[];
 for(let cycle=0;cycle<16;cycle++){const group=[];for(let frame=0;frame<24;frame++){const before=performance.now();game.advance(1);const micros=Math.round((performance.now()-before)*1000);samples.push(micros);group.push(micros);}cycles.push(Math.max(...group));}
 const sorted=cycles.slice().sort((a,b)=>a-b),p95Micros=sorted[Math.ceil(sorted.length*95/100)-1],positions=new Map(initial.objects.map(unit=>[unit.id,unit])),moved=game.objects.filter(unit=>unit.turret&&unit.hp>0&&(unit.x-positions.get(unit.id).x)**2+(unit.y-positions.get(unit.id).y)**2>tileSize*tileSize).length;
 const row={name:"eight-seat-independent-turret-budget",passed:false,initialObjects:1000,independentHeads:units.length,finalObjects:game.objects.length,frames:384,samples,cycles,p95Micros,pressure:observePressure(p95Micros),moved};report.cases.push(row);assert.equal(samples.length,384);assert.equal(cycles.length,16);assert(moved>=128,"Too few independently mounted units moved");assert(game.tape.length>0);copy.advance(384);assert.deepEqual(copy.checkpoint(),game.checkpoint());const restored=BroodWarMatch.restore(map,game.checkpoint());for(const current of [game,restored])current.advance(24);assert.deepEqual(restored.checkpoint(),game.checkpoint());report.checksum=game.checksum();row.passed=true;report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("performance.json",out),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({passed:report.passed,cases:report.cases.map(({samples,...row})=>row),errors:report.errors}));if(!report.passed)process.exitCode=1;
