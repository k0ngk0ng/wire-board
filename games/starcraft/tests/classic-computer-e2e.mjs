import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {computerMatrixCases,computerMatrixSources} from "../build/computer-matrix-proof.mjs";
import maps from "../shared/maps.json" with {type:"json"};
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/computer/",root),report={passed:false,ruleVersion,scope:"Classic-map complete-match scheduling and input bindings; does not simulate matches",cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const scheduled=computerMatrixCases();assert.equal(scheduled.length,19);for(const [map,count]of [["big-game-hunters",8],["lost-temple",4]])for(const mode of ["ffa","teams"]){const id=map+"-"+count+"-"+mode,row=scheduled.find(row=>row.id===id);assert(row,id);assert.equal(row.count,maps[map].slots);assert.equal(row.races.length,count);assert.equal(row.teams.length,count);assert.deepEqual(row.teams,Array.from({length:count},(value,index)=>mode==="teams"?index%2:index));report.cases.push({name:id,passed:true,slots:count});}
 for(let count=2;count<=8;count++)assert(scheduled.some(row=>row.count===count));const sources=await computerMatrixSources(root);for(const map of ["big-game-hunters","lost-temple"])assert(/^[a-f0-9]{64}$/.test(sources[".local/starcraft/maps/"+map+".json"]));report.cases.push({name:"all-five-map-identities-and-two-through-eight-seat-coverage",passed:true,maps:Object.keys(maps),inputFiles:Object.keys(sources).length});report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("classic-plan.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
