import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {performance} from "node:perf_hooks";
import {BroodWarMatch} from "../shared/match.mjs";
import {appendEvent,appendCommand} from "../shared/history.mjs";
import {ruleVersion} from "../shared/catalog.mjs";
import {observePressure,browserAcceptance} from "../build/performance-policy.mjs";

const local=new URL("../../../.local/starcraft/",import.meta.url),out=new URL("validation/history/",local),map=JSON.parse(await readFile(new URL("maps/hunters.json",local))),report={passed:false,ruleVersion,synthetic:true,performanceStandard:"browser-frames-and-native-input",browserAcceptance,runtime:{node:process.version,v8:process.versions.v8,platform:process.platform,arch:process.arch},cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const game=new BroodWarMatch(map,{races:Array(8).fill("terran"),automated:Array(8).fill(false)});for(let actor=0;actor<8;actor++)for(let index=0;index<100;index++){const start=map.starts[actor],point=game.findFree(start.x,start.y);game.add("marine",actor,point.x,point.y);}assert.equal(game.objects.length,1000);for(let index=0;index<600000;index++)appendEvent(game,{type:"harvest",frame:Math.floor(index/10),actor:index%8,id:index%1000,amount:8,resource:"minerals"});for(let index=0;index<70000;index++)appendCommand(game,{type:"stop",actor:index%8,sequence:index+1,frame:index,units:[index%1000+1]});const samples=[];let copy;for(let count=0;count<10;count++){const start=Math.round(performance.now()*1000);copy=game.fork();samples.push(Math.round(performance.now()*1000)-start);assert.equal(copy.events.length,game.events.length);assert.equal(copy.tape.length,game.tape.length);assert.equal(copy.events[0],game.events[0]);assert.equal(copy.events.at(-1),game.events.at(-1));assert.notEqual(copy.events,game.events);}const sorted=samples.slice(2).sort((a,b)=>a-b),p95=sorted[Math.ceil(sorted.length*95/100)-1];assert.equal(samples.length,10);assert.equal(copy.checksum(),game.checksum());report.cases.push({name:"complete-late-history-forks-without-recloning-immutable-entries",passed:true,events:600000,commands:70000,objects:game.objects.length,samplesMicros:samples,p95Micros:p95,referenceMicros:30000,pressure:observePressure(p95)});report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("performance.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
