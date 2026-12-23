import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createOperationsFixture} from "./operations-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/operations/",session="sc-operations",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"operations-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"operations-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"operations-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
let address="",socket,cdpSession,messageId=0;const waiting=new Map();
function cdp(method,params,attached=true){const id=++messageId;return new Promise((resolve,reject)=>{waiting.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...attached?{sessionId:cdpSession}:{}}));});}
async function connect(){
 socket=new WebSocket(JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl);await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",event=>{const message=JSON.parse(event.data),pending=waiting.get(message.id);if(pending){waiting.delete(message.id);if(message.error)pending.reject(Error(message.error.message));else pending.resolve(message.result);}});
 const targets=await cdp("Target.getTargets",{},false),page=targets.targetInfos.find(target=>target.type==="page"&&target.url.startsWith(address));assert(page);cdpSession=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;
}
async function activate(point,touch){
 if(touch){await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point[0],y:point[1],id:1,radiusX:5,radiusY:5,force:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}
 else for(const type of ["mouseMoved","mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});
}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",data=>resolve(data.toString().trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Server exit "+code)));});
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");await connect();const map=JSON.parse(await readFile(local+"assets/map.json")),palette=JSON.parse(await readFile(local+"assets/effect-palette.json"));
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])for(const race of ["terran","zerg"]){
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const {game,units,targets,sources,exitPoint}=createOperationsFixture(map,race);
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function restore(){evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  function unit(id){return inspect().objects.find(object=>object.id===id);}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){const object=unit(id);assert(object,"Missing unit "+id);await reveal(object);const spec=catalog[object.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0],[0,-8],[0,-16],[-8,-8],[8,-8],[0,-24],[-12,-16],[12,-16]];const attempts=[];for(const [dx,dy]of offsets){const now=unit(id),state=inspect();await activate([now.screen[0]+dx*state.camera.zoom,now.screen[1]+dy*state.camera.zoom],touch);const selected=inspect().selected;attempts.push({dx,dy,selected});if(selected.includes(id)){if(attempts.length>1)(report.selectionFallbacks??=[]).push({device,race,id,kind:object.kind,frame:state.frame,attempts});return;}}assert.fail("Selection failed "+object.kind+": "+JSON.stringify(attempts));}
  async function command(name){const result=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return {point:[r.x+r.width/2,r.y+r.height/2],width:Math.round(r.width),height:Math.round(r.height),key:b.dataset.scHotkey,text:b.textContent}})()');assert(result,"Missing command "+name);assert.equal(result.text.trim(),"");if(touch)assert(result.width>=44&&result.height>=44);await activate(result.point,touch);return result;}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function right(point){await reveal(point);const state=inspect(),position=unit(point.id).screen;if(touch)await activate(position,true);else for(const type of ["mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:position[0],y:position[1],button:"right",buttons:type==="mousePressed"?2:0,clickCount:1});}
  restore();const tag=race+"-"+device;
  if(race==="terran"){
   await select(sources["machine-shop"]);await command("research-spider-mines");advance(1224);assert.equal(inspect().players[0].upgrades["spider-mines"],1);
   await select(units.vulture);const vehicle=unit(units.vulture),action=await command("cast-spider-mines");assert.equal(action.key,"i");await field(vehicle);advance(80);assert.equal(unit(units.vulture).mines,2);assert(inspect().objects.some(object=>object.kind==="spider-mine"&&object.burrowed));browser("screenshot",out+tag+"-mine.png");
   await select(units.vulture);await command("cast-spider-mines");const enemy=unit(targets.ground);await field({x:enemy.x-tileSize,y:enemy.y});advance(200);assert(unit(targets.ground).hp<150*fixedScale);assert(inspect().events.some(event=>event.type==="impact"&&event.weapon===6));
   await select(sources["nuclear-silo"]);await command("train-nuclear-missile");advance(1524);assert(unit(sources["nuclear-silo"]).nuke);assert(!inspect().objects.some(object=>object.kind==="nuclear-missile"));await select(units.ghost);const strike=await command("nuclear-strike");assert.equal(strike.key,"n");await field(unit(targets.building));advance(30);assert(inspect().renderedStatuses.some(effect=>effect.state==="nuke-target"));browser("screenshot",out+tag+"-target.png");
   let hit=false;for(let step=0;step<125&&!hit;step++){advance(4);hit=inspect().events.some(event=>event.type==="impact"&&event.weapon===31);}assert(hit);assert(inspect().renderedEffects.some(effect=>effect.weapon===31));assert(unit(targets.building).hp<1500*fixedScale);advance(28);assert(inspect().renderedEffects.some(effect=>effect.weapon===31),"Nuclear explosion ended before the native 52-frame animation");browser("screenshot",out+tag+"-nuke.png");
  }else{
   await select(units.queen);const action=await command("cast-infestation");assert.equal(action.key,"i");await field(unit(targets.building));advance(150);assert.equal(unit(targets.building).kind,"infested-command-center");assert.equal(unit(targets.building).actor,0);assert(inspect().renderedStatuses.some(effect=>effect.state==="infested-command-center"));browser("screenshot",out+tag+"-infestation.png");
   await select(targets.building);await command("train-infested-terran");advance(624);assert.equal(inspect().counts["infested-terran"],1);
   await select(units["nydus-canal"]);const money=inspect().minerals;const exitAction=await command("nydus-exit");assert.equal(exitAction.key,"n");await field(exitPoint);assert.equal(inspect().minerals,money);const exitId=unit(units["nydus-canal"]).nydusExit;assert(exitId);advance(624);assert.equal(unit(exitId).remaining,0);browser("screenshot",out+tag+"-exit.png");
   await select(units.hydralisk);await right(unit(units["nydus-canal"]));advance(180);assert(inspect().events.some(event=>event.type==="nydus-travel"&&event.id===units.hydralisk));await select(units.hydralisk);await right(unit(exitId));advance(180);assert.equal(inspect().events.filter(event=>event.type==="nydus-travel"&&event.id===units.hydralisk).length,2);browser("screenshot",out+tag+"-travel.png");
  }
  assert.deepEqual(inspect().errors,[]);assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));if(touch)assert(inspect().trustedTouches>0);report.cases.push({device,race,width,height,fixture:true,operations:race==="terran"?["mine-research","mine-place","mine-explosion","nuclear-production","nuclear-strike"]:["infestation","infested-production","nydus-exit","nydus-two-way"],noShortcutOverlay:true,trustedTouches:inspect().trustedTouches});console.log(JSON.stringify(report.cases.at(-1)));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
