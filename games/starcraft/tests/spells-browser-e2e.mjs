import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createSpellsFixture} from "./spells-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/spells/",session="sc-spells",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"spells-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"spells-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"spells-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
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
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const fixture=createSpellsFixture(map),{game,units,targets,sources}=fixture;
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function restore(){evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  function verifyBlend(state,lookup){const visible=evaluate('(()=>{const state=window.starcraft.inspect(),context=document.querySelector(".sc-canvas").getContext("2d");state.effectPixels=state.renderedStatuses.map(effect=>effect.sample?Array.from(context.getImageData(effect.sample.x,effect.sample.y,1,1).data):null);return state;})()'),effect=visible.renderedStatuses.filter(effect=>effect.state===state&&effect.blend===lookup&&effect.pixels>0).at(-1);assert(effect?.sample);const sample=effect.sample,index=palette.remaps[lookup][(sample.mask-1)*256+sample.background],expected=[...palette.colors[index],255];assert.deepEqual(sample.rgba,expected);assert.deepEqual(visible.effectPixels[visible.renderedStatuses.indexOf(effect)],expected);}
  function unit(id){return inspect().objects.find(object=>object.id===id);}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){const object=unit(id);assert(object,"Missing unit "+id);await reveal(object);const spec=catalog[object.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0]];for(const [dx,dy]of offsets){const current=inspect(),now=unit(id);await activate([now.screen[0]+dx*current.camera.zoom,now.screen[1]+dy*current.camera.zoom],touch);if(inspect().selected.includes(id))return;}assert.fail("Selection failed "+object.kind);}
  async function command(name){const result=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return {point:[r.x+r.width/2,r.y+r.height/2],width:Math.round(r.width),height:Math.round(r.height),icon:Number(b.dataset.scIcon),slot:Number(b.dataset.scSlot),key:b.dataset.scHotkey}})()');assert(result,"Missing command "+name);if(touch)assert(result.width>=44&&result.height>=44);await activate(result.point,touch);return result;}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function spell(source,kind,target,frames=100){await select(source);await command("cast-"+kind);await field(typeof target==="number"?unit(target):target);advance(frames);assert.equal(inspect().mode,"select");}
  restore();await select(sources.barracks);const money=inspect().minerals;await command("train-medic");assert.equal(inspect().minerals,money-catalog.medic.minerals);advance(catalog.medic.time+1);assert.equal(inspect().counts.medic,2);await select(sources.starport);await command("train-science-vessel");advance(catalog["science-vessel"].time+1);assert.equal(inspect().counts["science-vessel"],2);
  restore();await select(units.marine);const stim=await command("cast-stim-packs");assert.equal(stim.icon,237);assert.equal(stim.slot,6);assert.equal(stim.key,"t");assert.equal(unit(units.marine).hp,30*fixedScale);await spell(units.medic,"healing",units.marine,60);assert(unit(units.marine).hp>30*fixedScale);
  restore();await spell(units["science-vessel"],"defensive-matrix",units.marine,15);assert(unit(units.marine).matrixHp>0);assert(inspect().renderedStatuses.some(effect=>effect.unit===units.marine&&effect.state==="matrix"));verifyBlend("matrix","bfire");browser("screenshot",out+device+"-matrix.png");
  restore();await spell(units.ghost,"lockdown",targets.wraith);assert(unit(targets.wraith).lockdownTicks>0);await spell(units.medic,"restoration",targets.wraith);assert.equal(unit(targets.wraith).lockdownTicks,0);
  restore();await spell(units["science-vessel"],"emp-shockwave",unit(targets.dragoon));assert(unit(targets.dragoon).shields<5*fixedScale);
  restore();await spell(units["science-vessel"],"irradiate",targets.ultralisk);assert(unit(targets.ultralisk).irradiateTicks>0);assert(unit(targets.ultralisk).hp<catalog.ultralisk.hp*fixedScale);verifyBlend("irradiate","gfire");browser("screenshot",out+device+"-irradiate.png");
  restore();await spell(units.medic,"optical-flare",targets.observer);assert(unit(targets.observer).blind);
  restore();await spell(units.battlecruiser,"yamato-gun",targets.battlecruiser,2);assert(unit(units.battlecruiser).casting);await reveal(unit(units.battlecruiser));assert.equal(inspect().renderedStatuses.find(effect=>effect.state==="yamato-charge")?.frame,4);browser("screenshot",out+device+"-yamato-charge.png");advance(150);assert.equal(unit(targets.battlecruiser).hp,243*fixedScale);
  restore();await select(units.medic);await command("cast-restoration");if(touch)await command("cancel-mode");else browser("press","Escape");assert.equal(inspect().mode,"select");
  restore();await spell(units["comsat-station"],"scanner-sweep",fixture.scan,1);assert(unit(targets.hidden));assert(inspect().scans.length>0);browser("screenshot",out+device+"-scan.png");advance(inspect().scans[0].until-inspect().frame+1);assert(!unit(targets.hidden));
  assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));assert.deepEqual(inspect().errors,[]);if(touch)assert(inspect().trustedTouches>0);report.cases.push({device,width,height,fixture:true,produced:["medic","science-vessel"],spells:10,nativeEffects:true,trustedTouches:inspect().trustedTouches});console.log(JSON.stringify(report.cases.at(-1)));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
