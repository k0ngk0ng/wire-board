import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {runValidationBatch} from "../build/validation-queue.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const out=new URL("../../../.local/starcraft/validation/computer/",import.meta.url),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function pause(millis){return new Promise(resolve=>setTimeout(resolve,millis));}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});}report.cases.push(row);}
await scenario("empty-batch-does-not-invoke-the-runner",async()=>{await runValidationBatch([],()=>assert.fail("Unexpected invocation"));});
for(const limit of [1,2,3])await scenario("concurrency-"+limit+"-runs-each-job-once-and-waits-for-all",async row=>{let active=0,peak=0;const started=[],finished=[],jobs=Array.from({length:9},(value,index)=>index);await runValidationBatch(jobs,async job=>{active++;peak=Math.max(peak,active);started.push(job);await pause(4);finished.push(job);active--;},limit);assert.equal(active,0);assert.equal(peak,limit);assert.deepEqual(started,jobs);assert.deepEqual(finished.toSorted((a,b)=>a-b),jobs);row.peak=peak;});
await scenario("failed-job-stops-dispatch-and-collects-active-results",async()=>{const started=[],finished=[];await assert.rejects(runValidationBatch([0,1,2,3,4,5],async job=>{started.push(job);await pause(job===0?1:8);finished.push(job);if(job===0)throw Error("first failure");}),error=>error instanceof AggregateError&&error.errors.length===1&&error.message.includes("first failure"));assert.deepEqual(started,[0,1,2]);assert.deepEqual(finished.toSorted((a,b)=>a-b),[0,1,2]);});
await scenario("simultaneous-failures-are-all-reported",async()=>{const finished=[];await assert.rejects(runValidationBatch([0,1,2,3],async job=>{await pause(2);finished.push(job);if(job<2)throw Error("failure "+job);}),error=>error instanceof AggregateError&&error.errors.length===2);assert.deepEqual(finished.toSorted((a,b)=>a-b),[0,1,2]);});
await scenario("synchronous-throw-does-not-start-later-jobs",async()=>{const started=[];await assert.rejects(runValidationBatch([0,1,2],job=>{started.push(job);throw Error("synchronous failure");}),error=>error instanceof AggregateError&&error.errors.length===1);assert.deepEqual(started,[0]);});
for(const limit of [0,4,1.5])await scenario("invalid-concurrency-"+String(limit).replace(".","-"),async()=>{await assert.rejects(runValidationBatch([0],()=>assert.fail("Invalid runner started"),limit));});
report.passed=report.errors.length===0;await writeFile(new URL("validation-queue.json",out),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
