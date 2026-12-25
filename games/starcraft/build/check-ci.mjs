import assert from "node:assert/strict";
import {mkdir,readFile,readdir,writeFile,rm} from "node:fs/promises";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {ruleVersion} from "../shared/catalog.mjs";
import host from "../shared/host-data.json" with {type:"json"};
import {runValidationBatch} from "./validation-queue.mjs";

const args=process.argv.slice(2);assert(args.every(value=>["--plan","--frontend-only","--extended"].includes(value)),"Unknown StarCraft CI scope");assert.equal(new Set(args).size,args.length,"Duplicate StarCraft CI scope");
const frontend=args.includes("--frontend-only"),extended=args.includes("--extended"),root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/ci/",budgetMillis=1800000,checks=[];
assert(!(frontend&&extended),"StarCraft frontend and extended scopes cannot be combined");
function add(name,phase,command){checks.push({name,phase,command});}
function node(name,phase,entry,extra=[]){add(name,phase,["node","games/starcraft/tests/"+entry+".mjs",...extra]);}
add("restore-inputs","prepare",["python3","-B","games/starcraft/build/runtime_inputs.py","--tests"]);
node("performance-policy","prepare","performance-policy-e2e");
if(!frontend)node("computer-rules","prepare","computer-e2e",["--full"]);
node("browser-tools","prepare","browser-tools-e2e");node("production-entry","prepare","production-entry-e2e");node("production-assets","prepare","production-assets-e2e");
for(const [name,path]of [["publication-contract","publication_e2e.py"],["runtime-input-contract","runtime_inputs_e2e.py"]])add(name,"prepare",["python3","-B","games/starcraft/tests/"+path]);
node("matrix-cache-contract","prepare","matrix-cache-e2e");if(!extended)add("restore-computer-matrix","prepare",["node","games/starcraft/build/matrix-cache.mjs","--restore"]);
for(const name of ["assets","hud-assets","economy-assets","selection-assets"])node(name,"assets",name+"-e2e");node("classic-assets","assets","multiplayer-assets-e2e",["--classic-maps"]);node("classic-computer-plan","assets","classic-computer-e2e");node("selection-status","assets","selection-e2e");
node("construction-assets","assets","construction-assets-e2e");node("resource-hud-assets","assets","resource-hud-assets-e2e");node("cursor-assets","assets","cursor-assets-e2e");
node("ecology-paint","assets","ecology-paint-e2e");
node("host-forecast","assets","host-forecast-e2e");
node("room-start","prepare","unfilled-room-e2e");
node("computer-matrix","prepare","computer-matrix-e2e",extended?[]:["--verify"]);
if(!frontend){
 add("registration","prepare",["go","test","./games","-run","^TestStarcraftRegistrationSupportsEightSeats$","-count=1"]);add("hosting","prepare",["node","games/starcraft/build/hosting-check.mjs"]);node("session","prepare","session-e2e");node("matrix-proof-contract","prepare","computer-matrix-proof-e2e");node("classic-rules","prepare","classic-maps-e2e");
 for(const name of ["animation-data","animation-kernel","animation-checkpoint","strategy","match","races","technology","research","transport","formation","movement-crowd","combat","roster","spells","arcane","arsenal","operations","navigation","economy","maintenance","ecology","visibility","spatial","collision-prefilter","connectivity-data","path-regions","computer-resource","computer-scan","computer-redirect","computer-connectivity","computer-recovery","lookup","fork","animation"])node(name+"-rules","rules",name+"-e2e",name==="races"?["--full"]:[]);
 node("history-contract","rules","history-e2e");node("rich-economy","rules","rich-economy-e2e");
 node("computer-combat","performance","computer-combat-e2e");node("computer-building","performance","computer-building-e2e");node("dense-rules","performance","dense-e2e");node("turret-rules","performance","turret-e2e");node("turret-performance","performance","turret-performance-e2e");
 node("late-history-performance","performance","history-performance-e2e");
}
node("dense-host","browser","dense-browser-e2e",["--turrets"]);node("dense-guest","browser","dense-browser-e2e",["--turrets","--guest"]);node("room","browser","room-browser-e2e");node("bgh-room","browser","multiplayer-room-e2e",["--map=big-game-hunters"]);node("input","browser","input-e2e");node("hud","browser","hud-e2e");node("selection","browser","selection-browser-e2e");node("selection-meters","browser","selection-meters-browser-e2e");node("selection-circles","browser","selection-circle-browser-e2e");node("turrets","browser","turret-browser-e2e",["--selection"]);node("animation","browser","animation-browser-e2e",["--selection"]);node("economy","browser","economy-browser-e2e");node("audio","browser","audio-browser-e2e");node("cues","browser","cue-browser-e2e");node("core-play","browser","browser-e2e",["--races","--technology","--transport"]);
node("waiting-maps","browser","waiting-map-browser-e2e");
node("presentation","browser","presentation-browser-e2e");
node("construction","browser","construction-browser-e2e");node("resource-hud","browser","resource-hud-browser-e2e");
add("source-policy","source",["node","games/starcraft/build/lint.mjs"]);node("source-policy-cases","source","lint-e2e");
const deferredNames=new Set(extended?[]:["dense-host","dense-guest"]),deferredChecks=checks.filter(check=>deferredNames.has(check.name)).map(check=>({...check,reason:"User requested shipping before eight-seat thousand-object stress optimization"})),requiredChecks=checks.filter(check=>!deferredNames.has(check.name));
const plan={ruleVersion,identity:host.identity,budgetMillis,resourceDownloadBudget:0,ruleConcurrency:3,frontendOnly:frontend,extended,deferredChecks,checks:requiredChecks};
if(args.includes("--plan"))console.log(JSON.stringify(plan));
else{
 for(const directory of [out,local+"tmp",local+"cache/go-build",local+"cache/go-mod",local+"cache/clang"])await mkdir(directory,{recursive:true});
 const started=Math.round(process.uptime()*1000),report={...plan,passed:false,results:[],errors:[],sources:{},physicalDeviceVerified:false,originalFrameParityVerified:false},env={...process.env,GOTOOLCHAIN:"local",GOTELEMETRY:"off",GOCACHE:process.env.GOCACHE??local+"cache/go-build",GOMODCACHE:process.env.GOMODCACHE??local+"cache/go-mod",GOTMPDIR:local+"tmp",TMPDIR:local+"tmp",CLANG_MODULE_CACHE_PATH:local+"cache/clang"};let saving=Promise.resolve();
 function save(){saving=saving.then(()=>writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n"));return saving;}
 async function run(check){const began=Math.round(process.uptime()*1000),remaining=budgetMillis-(began-started);assert(remaining>0,"StarCraft checks exceeded 30 minutes");const child=spawn(check.command[0],check.command.slice(1),{cwd:root,env,stdio:["ignore","pipe","pipe"]});let output="",expired=false;child.stdout.on("data",value=>{output+=value;});child.stderr.on("data",value=>{output+=value;});const timer=setTimeout(()=>{expired=true;child.kill("SIGTERM");},remaining);let code;try{code=await new Promise((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject);});}finally{clearTimeout(timer);}await writeFile(out+check.name+".log",output);const row={...check,passed:code===0&&!expired,millis:Math.round(process.uptime()*1000)-began,expired};report.results.push(row);await save();console.log(JSON.stringify({name:check.name,passed:row.passed,millis:row.millis}));if(!row.passed)throw Error(check.name+" failed: "+output.slice(-4000));}
 async function sources(directory){for(const entry of await readdir(root+directory,{withFileTypes:true})){const path=directory+entry.name;if(entry.isDirectory())await sources(path+"/");else{const body=await readFile(root+path);report.sources[path]={bytes:body.length,sha256:createHash("sha256").update(body).digest("hex")};}}}
 await save();
 try{
  for(const phase of ["prepare","assets","rules","performance","browser","source"]){const jobs=requiredChecks.filter(check=>check.phase===phase);if(phase==="rules")await runValidationBatch(jobs,run,3);else for(const check of jobs)await run(check);}
  for(const directory of ["shared","web","build","tests","server"])await sources("games/starcraft/"+directory+"/");for(const path of ["games/starcraft/README.md","games/registry.go","games/starcraft_registration_test.go","web/vite.config.ts"]){const body=await readFile(root+path);report.sources[path]={bytes:body.length,sha256:createHash("sha256").update(body).digest("hex")};}report.passed=true;
 }catch(error){report.errors.push(error.stack);console.error(error.stack);}
 report.millis=Math.round(process.uptime()*1000)-started;if(report.millis>budgetMillis){report.passed=false;report.errors.push("StarCraft checks exceeded 30 minutes");}if(report.passed)await rm(local+"profiles/",{recursive:true,force:true});await save();if(!report.passed)process.exitCode=1;
}
