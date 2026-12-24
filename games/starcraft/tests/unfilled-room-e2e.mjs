import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdir,readFile,writeFile,rm} from "node:fs/promises";
import {fileURLToPath} from "node:url";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/start-hud/rooms/",report={passed:false,cases:[],errors:[]};
for(const name of [out,local+"cache/go-build",local+"cache/go-mod",local+"tmp"])await mkdir(name,{recursive:true});
for(const name of ["stop","server.json"])await rm(out+name,{force:true});
const env={...process.env,GOTOOLCHAIN:"local",GOTELEMETRY:"off",GOCACHE:local+"cache/go-build",GOMODCACHE:local+"cache/go-mod",GOTMPDIR:local+"tmp",TMPDIR:local+"tmp",STARCRAFT_PLATFORM_E2E:"1",STARCRAFT_PLATFORM_OUTPUT:out},server=spawn("go",["test","./games/starcraft/server","-run","^TestHostingPlatform$","-count=1","-v"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
let log="",exited=false,origin="",cookies="",nonce=0;
server.stdout.on("data",body=>{log+=body;});server.stderr.on("data",body=>{log+=body;});server.once("exit",()=>{exited=true;});
async function until(test,millis=120000){const started=Date.now();for(;;){const result=await test();if(result)return result;assert(!exited&&Date.now()-started<millis,"Room fixture timed out: "+log.slice(-1800));await new Promise(resolve=>setTimeout(resolve,40));}}
async function request(method,path,body){const response=await fetch(origin+path,{method,headers:{"Content-Type":"application/json",Cookie:cookies},body:body===undefined?undefined:JSON.stringify(body)});if(response.headers.getSetCookie().length)cookies=response.headers.getSetCookie().map(row=>row.split(";")[0]).join("; ");return {status:response.status,value:await response.json()};}
async function room(){return(await request("GET","/api/state")).value.room;}
async function command(type){const current=await room();return request("POST","/api/rooms/"+current.id,{type,version:current.version,nonce:"unfilled-start-"+String(++nonce).padStart(12,"0")});}
try{
 origin=(await until(async()=>{try{return JSON.parse(await readFile(out+"server.json"));}catch{return null;}})).url;
 assert.equal((await request("POST","/api/login",{name:"星际验收管理员",password:"starcraft-test-password"})).status,200);
 const cases=[[2,2,"heartbreak-ridge"],[4,2,"lost-temple"],...Array.from({length:7},(entry,index)=>[8,index+2,"big-game-hunters"])];
 for(const [capacity,players,map]of cases){
  const races=Array.from({length:capacity},(entry,index)=>["terran","protoss","zerg"][index%3]),teams=Array.from({length:capacity},(entry,index)=>index),row={capacity,players,map,passed:false};
  try{
   const created=await request("POST","/api/rooms",{kind:"starcraft",name:"未满房间开局回归",capacity,options:{map,races,teams}});assert.equal(created.status,201,JSON.stringify(created));
   for(let index=1;index<players;index++)assert.equal((await command("add_bot")).status,200);
   assert.equal((await command("ready")).status,200);assert((await room()).seats.every(seat=>seat.ready));
   const started=await command("start");row.startResponse=started;assert.equal(started.status,200,"Ready occupied seats must start without filling capacity: "+JSON.stringify(started));
   const current=await room(),sync=await request("GET","/api/rooms/"+current.id+"/sync");assert.equal(current.status,"playing");assert.equal(current.seats.length,players);assert.equal(current.capacity,capacity);assert.equal(sync.status,200);
   assert.deepEqual(sync.value.data.options,{map,races:races.slice(0,players),teams:teams.slice(0,players)});assert.deepEqual(sync.value.data.automated,[false,...Array(players-1).fill(true)]);row.passed=true;delete row.startResponse;
  }catch(error){row.error=error.message;report.errors.push(error.message);}
  finally{const current=await room();if(current){if(current.status==="playing")assert.equal((await command("close")).status,200);assert.equal((await command("leave")).status,200);assert(!(await room()));}}
  report.cases.push(row);console.log(JSON.stringify(row));
 }
 const baseline={map:"big-game-hunters",races:Array(8).fill("terran"),teams:Array.from({length:8},(entry,index)=>index)};
 for(const [name,capacity,options]of [["native-map-capacity",8,{...baseline,map:"heartbreak-ridge"}],["unknown-unused-race",8,{...baseline,races:[...Array(7).fill("terran"),"invalid"]}],["unequal-option-arrays",8,{...baseline,teams:baseline.teams.slice(0,7)}],["unused-team-out-of-range",8,{...baseline,teams:[0,1,2,3,4,5,6,8]}],["too-few-races",2,{map:"heartbreak-ridge",races:["terran"],teams:[0]}],["too-many-races",8,{...baseline,races:Array(9).fill("terran"),teams:Array(9).fill(0)}]]){
  const response=await request("POST","/api/rooms",{kind:"starcraft",capacity,options});assert.equal(response.status,400,name);assert(!(await room()));report.cases.push({name,passed:true,status:response.status});
 }
 const allied=await request("POST","/api/rooms",{kind:"starcraft",capacity:8,options:{...baseline,teams:[0,0,2,3,4,5,6,7]}});assert.equal(allied.status,201);await command("add_bot");await command("ready");const rejected=await command("start");assert.equal(rejected.status,400);assert.equal((await room()).status,"waiting");await command("leave");assert(!(await room()));report.cases.push({name:"empty-enemy-seats-do-not-count-as-opponents",passed:true,status:rejected.status});
 report.passed=report.cases.every(row=>row.passed);
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
finally{await writeFile(out+"stop","stop\n");await until(()=>exited,10000).catch(()=>server.kill("SIGTERM"));await writeFile(out+"server.log",log);await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed)process.exitCode=1;
