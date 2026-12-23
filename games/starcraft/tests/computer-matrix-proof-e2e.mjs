import assert from "node:assert/strict";
import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {computerMatrixCases,computerMatrixSources,computerMatrixArtifacts,verifyComputerMatrix} from "../build/computer-matrix-proof.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const local=new URL("../../../.local/starcraft/validation/computer/",import.meta.url),fixtures=new URL("proof-fixtures/",local),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(local,{recursive:true});await mkdir(fixtures,{recursive:true});
async function save(url,value){await writeFile(url,JSON.stringify(value,null,2)+"\n");}
async function fixture(name){
 const root=new URL(name+"/",fixtures);for(const path of ["games/starcraft/shared/","games/starcraft/build/","games/starcraft/tests/",".local/starcraft/maps/",".local/starcraft/validation/computer/matrix/"])await mkdir(new URL(path,root),{recursive:true});
 for(const path of ["games/starcraft/shared/catalog.mjs","games/starcraft/build/computer-matrix-proof.mjs","games/starcraft/tests/computer-matrix-e2e.mjs"])await writeFile(new URL(path,root),"fixture "+path);
 for(const map of ["hunters","python","heartbreak-ridge","big-game-hunters","lost-temple"])await save(new URL(".local/starcraft/maps/"+map+".json",root),{sourceHash:"fixture-"+map});
 const specs=computerMatrixCases(),out=new URL(".local/starcraft/validation/computer/matrix/",root),rows=[];
 for(const spec of specs){const row={...spec,passed:true,ruleVersion,frame:2,winners:[0],commands:1,checksum:"abcdef01",manualActor:spec.count-1,manualFrames:24,restored:true,replayed:true,millis:1};rows.push(row);await save(new URL(spec.id+"-result.json",out),row);await save(new URL(spec.id+"-end.json",out),{frame:2,winner:0,winners:[0],tape:[{}]});}
 const result={passed:true,ruleVersion,scope:"Core game only",sources:await computerMatrixSources(root),artifacts:await computerMatrixArtifacts(root,specs),cases:rows,errors:[],expected:specs.map(spec=>spec.id),workers:2,budgetMillis:1800000,millis:100};return {root,out,result};
}
async function scenario(name,mutate,rejected=true){const row={name,passed:false};try{const {root,out,result}=await fixture(name);await mutate(result,root,out);if(name!=="missing-report")await save(new URL("result.json",out),result);if(rejected)await assert.rejects(verifyComputerMatrix(root));else{const proof=await verifyComputerMatrix(root);assert.equal(proof.cases.length,19);}row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.message);}report.cases.push(row);}
try{
 await scenario("valid-complete-matrix",()=>{},false);
 await scenario("budget-one-millisecond-below",value=>{value.millis=1799999;},false);
 await scenario("budget-exactly-at-limit",value=>{value.millis=1800000;},false);
 await scenario("budget-one-millisecond-over",value=>{value.millis=1800001;});
 await scenario("budget-cannot-be-extended",value=>{value.budgetMillis=1800001;});
 await scenario("noninteger-elapsed-time",value=>{value.millis=1.5;});
 await scenario("missing-report",()=>{});
 await scenario("failed-run",value=>{value.passed=false;});
 await scenario("worker-errors",value=>{value.errors.push("abnormal worker exit");});
 await scenario("wrong-rule-version",value=>{value.ruleVersion="obsolete";});
 await scenario("missing-case",value=>{value.cases.pop();});
 await scenario("duplicate-case",value=>{value.cases[1]=value.cases[0];});
 await scenario("changed-case-configuration",value=>{value.cases[0].races[0]="zerg";});
 await scenario("failed-case",value=>{value.cases[0].passed=false;});
 await scenario("missing-manual-control",value=>{value.cases[0].manualFrames=0;});
 await scenario("missing-restore",value=>{value.cases[0].restored=false;});
 await scenario("missing-replay",value=>{value.cases[0].replayed=false;});
 await scenario("invalid-winner",value=>{value.cases[0].winners=[8];});
 await scenario("frame-limit-exceeded",value=>{value.cases[0].frame=60001;});
 await scenario("no-commands",value=>{value.cases[0].commands=0;});
 await scenario("changed-runtime-input",async(value,root)=>{await writeFile(new URL("games/starcraft/shared/catalog.mjs",root),"changed");});
 await scenario("added-runtime-input",async(value,root)=>{await writeFile(new URL("games/starcraft/shared/extra.mjs",root),"new input");});
 await scenario("missing-input-inventory",value=>{delete value.sources[Object.keys(value.sources)[0]];});
 await scenario("changed-driver",async(value,root)=>{await writeFile(new URL("games/starcraft/tests/computer-matrix-e2e.mjs",root),"changed");});
 await scenario("changed-verifier",async(value,root)=>{await writeFile(new URL("games/starcraft/build/computer-matrix-proof.mjs",root),"changed");});
 await scenario("changed-map",async(value,root)=>{await writeFile(new URL(".local/starcraft/maps/python.json",root),"changed");});
 await scenario("changed-big-game-hunters",async(value,root)=>{await writeFile(new URL(".local/starcraft/maps/big-game-hunters.json",root),"changed");});
 await scenario("changed-lost-temple",async(value,root)=>{await writeFile(new URL(".local/starcraft/maps/lost-temple.json",root),"changed");});
 await scenario("missing-artifact-inventory",value=>{delete value.artifacts;});
 await scenario("missing-artifact",async(value,root,out)=>{await rm(new URL(value.cases[0].id+"-end.json",out));});
 await scenario("changed-checkpoint",async(value,root,out)=>{await writeFile(new URL(value.cases[0].id+"-end.json",out),"changed");});
 await scenario("changed-case-result",async(value,root,out)=>{await writeFile(new URL(value.cases[0].id+"-result.json",out),"changed");});
 await scenario("omitted-artifact",value=>{delete value.artifacts[Object.keys(value.artifacts)[0]];});
 await scenario("artifact-path-escape",value=>{value.artifacts["../outside.json"]={sha256:"0".repeat(64),bytes:1};});
 await scenario("false-artifact-size",value=>{value.artifacts[Object.keys(value.artifacts)[0]].bytes++;});
 await scenario("inconsistent-checkpoint",async(value,root,out)=>{const file=new URL(value.cases[0].id+"-end.json",out),state=JSON.parse(await readFile(file));state.frame++;await save(file,state);value.artifacts=await computerMatrixArtifacts(root,computerMatrixCases());});
}finally{await rm(fixtures,{recursive:true,force:true});}
report.passed=report.errors.length===0;await save(new URL("matrix-proof.json",local),report);console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
