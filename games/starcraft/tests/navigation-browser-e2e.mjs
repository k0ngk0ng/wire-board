import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createNavigationFixture} from "./navigation-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/navigation/",session="sc-navigation",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"navigation-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"navigation-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"navigation-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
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
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])for(const race of ["terran","protoss","zerg"]){
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const fixture=createNavigationFixture(map,race),{game,units,sources,soldier,worker,rally,factory,shop,origin,landing}=fixture;
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function restore(){evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  function unit(id){return inspect().objects.find(object=>object.id===id);}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){const object=unit(id);assert(object,"Missing unit "+id);await reveal(object);const spec=catalog[object.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0]];for(const [dx,dy]of offsets){const now=unit(id),state=inspect();await activate([now.screen[0]+dx*state.camera.zoom,now.screen[1]+dy*state.camera.zoom],touch);if(inspect().selected.includes(id))return;}assert.fail("Selection failed "+object.kind);}
  async function command(name){const result=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return {point:[r.x+r.width/2,r.y+r.height/2],width:Math.round(r.width),height:Math.round(r.height),key:b.dataset.scHotkey,icon:Number(b.dataset.scIcon),slot:Number(b.dataset.scSlot),text:b.textContent}})()');assert(result,"Missing command "+name);assert.equal(result.text.trim(),"");if(touch)assert(result.width>=44&&result.height>=44);await activate(result.point,touch);return result;}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function right(point){await reveal(point);const state=inspect(),position=unit(point.id).screen;if(touch)await activate(position,true);else for(const type of ["mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:position[0],y:position[1],button:"right",buttons:type==="mousePressed"?2:0,clickCount:1});}
  restore();const tag=race+"-"+device,producer=race==="terran"?factory:race==="protoss"?sources.gateway:sources.hive,kind=race==="terran"?"vulture":race==="protoss"?"zealot":"zergling";
  await select(producer);const rallyAction=await command("rally");assert.equal(rallyAction.key,"r");assert.equal(rallyAction.icon,286);assert.equal(rallyAction.slot,race==="zerg"?1:5);await field(rally);assert.deepEqual({x:unit(producer).rally.x,y:unit(producer).rally.y},rally);
  const before=inspect().objects.filter(object=>object.kind===kind&&object.actor===0).map(object=>object.id);if(race==="zerg"){const larva=inspect().objects.find(object=>object.actor===0&&object.kind==="larva");await select(larva.id);}await command("train-"+kind);advance(catalog[kind].time+2);const trained=inspect().objects.filter(object=>object.kind===kind&&object.actor===0&&!before.includes(object.id));assert.equal(trained.length,race==="zerg"?2:1);assert(trained.every(object=>object.order?.type==="move"&&object.order.x===rally.x&&object.order.y===rally.y));browser("screenshot",out+tag+"-rally.png");
  if(race==="terran"){
   await select(factory);const lift=await command("lift");assert.equal(lift.key,"l");assert.equal(lift.icon,282);assert.equal(lift.slot,8);advance(42);assert(unit(factory).lifted);assert.equal(unit(factory).flight.phase,"air");assert.equal(unit(shop).actor,-1);assert(!evaluate('Boolean(document.querySelector("[data-sc-command=train-vulture]"))'));browser("screenshot",out+tag+"-flight.png");
   await command("move");await field({x:landing.x,y:landing.y-42*fixedScale});advance(250);const landingAction=await command("land");assert.equal(landingAction.icon,283);assert.equal(landingAction.slot,8);assert.equal(inspect().mode,"land");await field(landing);advance(100);assert(!unit(factory).lifted);assert(!unit(factory).addon);await command("lift");advance(42);await command("land");await field(origin);advance(350);assert(!unit(factory).lifted);assert.equal(unit(factory).addon,shop);assert.equal(unit(shop).parent,factory);assert.equal(unit(shop).actor,0);browser("screenshot",out+tag+"-reconnect.png");
  }
  await select(soldier);const start=unit(soldier),patrol=await command("patrol");assert.equal(patrol.key,"p");assert.equal(patrol.icon,254);assert.equal(patrol.slot,3);await field({x:start.x+4*tileSize,y:start.y});advance(350);assert(inspect().events.filter(event=>event.type==="patrol-turn"&&event.id===soldier).length>=3);assert.equal(unit(soldier).order.type,"patrol");browser("screenshot",out+tag+"-patrol.png");await command("stop");advance(1);
  if(touch){await command("move");await field(unit(worker));}else await right(unit(worker));advance(80);assert.equal(unit(soldier).order.type,"follow");assert.equal(unit(soldier).order.target,worker);const prior=unit(soldier);await select(worker);await command("move");const target=unit(worker);await field({x:target.x+5*tileSize,y:target.y-3*tileSize});advance(220);assert(Math.abs(unit(soldier).x-prior.x)+Math.abs(unit(soldier).y-prior.y)>tileSize);await select(soldier);browser("screenshot",out+tag+"-follow.png");await command("attack");await field(unit(worker));advance(120);assert(inspect().events.some(event=>event.type==="hit"&&event.source===soldier&&event.target===worker),"Explicit attack on a friendly target became follow");
  assert.deepEqual(inspect().errors,[]);assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));if(touch)assert(inspect().trustedTouches>0);report.cases.push({device,race,width,height,fixture:true,navigation:race==="terran"?["rally","lift-land","addon-reconnect","patrol","follow","force-attack"]:["rally","patrol","follow","force-attack"],noShortcutOverlay:true,trustedTouches:inspect().trustedTouches});console.log(JSON.stringify(report.cases.at(-1)));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
