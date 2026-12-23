import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createArsenalFixture} from "./arsenal-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/arsenal/",session="sc-arsenal",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"arsenal-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"arsenal-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"arsenal-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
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
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]]){
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const {game,units,targets,sources}=createArsenalFixture(map);
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function restore(){evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  function unit(id){return inspect().objects.find(object=>object.id===id);}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){const object=unit(id);assert(object,"Missing unit "+id);await reveal(object);const spec=catalog[object.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0]];for(const [dx,dy]of offsets){const now=unit(id),state=inspect();await activate([now.screen[0]+dx*state.camera.zoom,now.screen[1]+dy*state.camera.zoom],touch);if(inspect().selected.includes(id))return;}assert.fail("Selection failed "+object.kind);}
  async function command(name){const result=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return {point:[r.x+r.width/2,r.y+r.height/2],width:Math.round(r.width),height:Math.round(r.height),key:b.dataset.scHotkey,text:b.textContent}})()');assert(result,"Missing command "+name);assert.equal(result.text.trim(),"");if(touch)assert(result.width>=44&&result.height>=44);await activate(result.point,touch);return result;}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function right(point){await reveal(point);const state=inspect(),position=unit(point.id).screen;if(touch)await activate(position,true);else for(const type of ["mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:position[0],y:position[1],button:"right",buttons:type==="mousePressed"?2:0,clickCount:1});}
  restore();await select(sources.stargate);const before=inspect();await command("train-carrier");assert.equal(inspect().minerals,before.minerals-catalog.carrier.minerals);advance(catalog.carrier.time+24);assert.equal(inspect().counts.carrier,2);
  restore();await select(units.carrier);for(let index=0;index<4;index++){const action=await command("train-interceptor");assert.equal(action.key,"i");}advance(4*catalog.interceptor.time+10);assert.equal(unit(units.carrier).arsenal.inside,4);assert(!inspect().objects.some(object=>object.kind==="interceptor"));await command("attack");await field(unit(targets.ground));advance(180);assert(unit(targets.ground).hp<1500*fixedScale);assert(unit(units.carrier).arsenal.outside>0);browser("screenshot",out+device+"-carrier.png");await select(units.carrier);await command("stop");advance(1);assert(inspect().objects.filter(object=>object.kind==="interceptor").some(object=>object.fighterPhase==="return")||unit(units.carrier).arsenal.inside>0);
  await select(sources["fleet-beacon"]);await command("research-carrier-capacity");advance(2500+24);assert.equal(inspect().players[0].upgrades["carrier-capacity"],1);await select(units.carrier);for(let index=0;index<4;index++)await command("train-interceptor");advance(4*catalog.interceptor.time+10);assert.equal(unit(units.carrier).arsenal.count,8);
  restore();await select(units.reaver);for(let index=0;index<3;index++){const action=await command("train-scarab");assert.equal(action.key,"r");}advance(3*catalog.scarab.time+10);assert.equal(unit(units.reaver).arsenal.inside,3);await command("attack");await field(unit(targets.ground));let impacted=false;for(let step=0;step<40&&!impacted;step++){advance(4);impacted=inspect().events.some(event=>event.type==="impact"&&event.weapon===82);}assert(impacted);assert(inspect().renderedEffects.some(effect=>effect.weapon===82));browser("screenshot",out+device+"-reaver.png");
  restore();await select(units.battery);const energy=unit(units.battery).energy;const recharge=await command("recharge");assert.equal(recharge.key,"r");await field(unit(units.reaver));advance(3);assert(unit(units.reaver).shields>0);assert(unit(units.battery).energy<energy);assert(inspect().renderedStatuses.some(effect=>effect.state==="recharge"));browser("screenshot",out+device+"-battery.png");
  restore();await select(units.reaver);await right(unit(units.battery));advance(30);assert(inspect().events.some(event=>event.type==="recharged"&&event.target===units.reaver));
  restore();await select(units.reaver);await command("train-scarab");await command("train-scarab");await right(unit(units.shuttle));advance(2*catalog.scarab.time+40);await select(units.shuttle);assert(unit(units.shuttle).passengers.some(passenger=>passenger.id===units.reaver));assert.equal(inspect().counts.scarab,2);assert(!inspect().objects.some(object=>object.kind==="scarab"));browser("screenshot",out+device+"-transport.png");await command("unload");const ship=unit(units.shuttle);await field({x:ship.x,y:ship.y+tileSize});advance(180);assert(unit(units.reaver));assert.equal(unit(units.reaver).arsenal.inside,2);
  assert.deepEqual(inspect().errors,[]);assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));if(touch)assert(inspect().trustedTouches>0);report.cases.push({device,width,height,fixture:true,carrier:true,reaver:true,battery:true,transport:true,noShortcutOverlay:true,trustedTouches:inspect().trustedTouches});console.log(JSON.stringify(report.cases.at(-1)));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
