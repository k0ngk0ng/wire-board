import {mkdir,readFile,writeFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {ruleVersion} from "../shared/catalog.mjs";
import hostData from "../shared/host-data.json" with {type:"json"};

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/hosting/",checks=[],started=performance.now();
for(const directory of [out,local+"cache/go-build",local+"cache/go-mod",local+"cache/clang",local+"tmp"])await mkdir(directory,{recursive:true});
const env={...process.env,GOTOOLCHAIN:"local",GOCACHE:local+"cache/go-build",GOMODCACHE:local+"cache/go-mod",GOTMPDIR:local+"tmp",TMPDIR:local+"tmp",CLANG_MODULE_CACHE_PATH:local+"cache/clang"};
async function run(name,command,args){
 const begin=performance.now(),remaining=30*60*1000-Math.ceil(begin-started);if(remaining<=0)throw Error("StarCraft validation exceeded 30 minutes");
 const child=spawn(command,args,{cwd:root,env,stdio:["ignore","pipe","pipe"]});let output="";child.stdout.on("data",value=>{output+=value;});child.stderr.on("data",value=>{output+=value;});
 const timer=setTimeout(()=>child.kill("SIGTERM"),remaining),code=await new Promise((resolve,reject)=>{child.once("exit",resolve);child.once("error",reject);});clearTimeout(timer);await writeFile(out+name+".log",output);
 checks.push({name,command:[command,...args],passed:code===0,millis:Math.ceil(performance.now()-begin)});if(code!==0)throw Error(name+" failed: "+output.slice(-3000));console.log(JSON.stringify(checks.at(-1)));
}
const report={passed:false,ruleVersion,identity:hostData.identity,protocol:hostData.protocol,checks,errors:[]};
try{
 await run("identity","node",["games/starcraft/build/host-identity.mjs","--check"]);
 await run("rules","node",["games/starcraft/tests/hosting-e2e.mjs"]);
 await run("forks","node",["games/starcraft/tests/fork-e2e.mjs"]);
 await run("multiplayer-forks","node",["games/starcraft/tests/multiplayer-fork-e2e.mjs"]);
 await run("multiplayer-rules","node",["games/starcraft/tests/multiplayer-e2e.mjs"]);
 await run("relay-race","go",["test","-race","./games/starcraft/server","-run","^(TestRelay|TestPreparation|TestMultiplayer)","-count=1"]);
 await run("platform","node",["games/starcraft/tests/hosting-platform-e2e.mjs"]);
 await run("multiplayer-platform","node",["games/starcraft/tests/multiplayer-platform-e2e.mjs"]);
 await run("source-policy","node",["games/starcraft/build/lint.mjs"]);
 await run("source-policy-cases","node",["games/starcraft/tests/lint-e2e.mjs"]);
 const rules=JSON.parse(await readFile(out+"rules.json")),platform=JSON.parse(await readFile(out+"platform/result.json")),forks=JSON.parse(await readFile(local+"validation/multiplayer/fork.json"));if(!rules.passed||!platform.passed||!forks.passed||forks.ruleVersion!==ruleVersion||forks.cases.length!==6||!forks.cases.every(row=>row.passed))throw Error("Hosting evidence is incomplete");
 report.ruleCases=rules.cases.length;report.platformCases=platform.cases.length;report.multiplayerForkCases=forks.cases.length;report.stream=platform.stream;report.sourceHashes={};
 for(const file of [...hostData.sourceFiles,"games/starcraft/shared/host-data.json","games/starcraft/server/identity.go"]){const bytes=await readFile(root+file);report.sourceHashes[file]=createHash("sha256").update(bytes).digest("hex");}
 report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
report.millis=Math.ceil(performance.now()-started);await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
