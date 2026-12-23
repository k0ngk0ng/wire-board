import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {catalog,ruleVersion,tileSize,fixedScale} from "../shared/catalog.mjs";
import {createArcaneFixture} from "./arcane-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/arcane/",session="sc-arcane",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"arcane-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"arcane-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"arcane-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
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
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])for(const race of ["protoss","zerg"]){
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});const {game,units,targets,sources}=createArcaneFixture(map,race);
  function inspect(){return evaluate("window.starcraft.inspect()");}
  function restore(){evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');}
  function advance(frames){evaluate("window.starcraft.advance("+frames+")");}
  function unit(id){return inspect().objects.find(object=>object.id===id);}
  async function reveal(point){const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()');await activate([mini.x+point.x/(128*tileSize)*mini.width,mini.y+point.y/(96*tileSize)*mini.height],touch);}
  async function select(id){const object=unit(id);assert(object,"Missing unit "+id);await reveal(object);const spec=catalog[object.kind],offsets=spec.building?[[0,0],[-(spec.w*16-8),0],[(spec.w*16-8),0],[0,-(spec.h*16-8)],[0,(spec.h*16-8)]]:[[0,0]];for(const [dx,dy]of offsets){const now=unit(id),state=inspect();await activate([now.screen[0]+dx*state.camera.zoom,now.screen[1]+dy*state.camera.zoom],touch);if(inspect().selected.includes(id))return;}assert.fail("Selection failed "+object.kind);}
  async function command(name){const result=evaluate('(()=>{const b=document.querySelector('+JSON.stringify('[data-sc-command="'+name+'"]')+');if(!b)return null;const r=b.getBoundingClientRect();return {point:[r.x+r.width/2,r.y+r.height/2],width:Math.round(r.width),height:Math.round(r.height),icon:Number(b.dataset.scIcon),slot:Number(b.dataset.scSlot)}})()');assert(result,"Missing command "+name);if(touch)assert(result.width>=44&&result.height>=44);await activate(result.point,touch);return result;}
  async function field(point){await reveal(point);const state=inspect();await activate([(point.x/fixedScale-state.camera.x)*state.camera.zoom+state.battleWidth/2+state.canvasLeft,(point.y/fixedScale-state.camera.y)*state.camera.zoom+state.battleHeight/2+state.canvasTop],touch);}
  async function spell(source,kind,target,frames=100){await select(source);await command("cast-"+kind);await field(typeof target==="number"?unit(target):target);advance(frames);assert.equal(inspect().mode,"select");}
  async function group(ids){const objects=ids.map(id=>unit(id)),center={x:objects.reduce((sum,o)=>sum+o.x,0)/ids.length,y:objects.reduce((sum,o)=>sum+o.y,0)/ids.length};await reveal(center);const positions=ids.map(id=>unit(id).screen),left=Math.min(...positions.map(p=>p[0]))-10,right=Math.max(...positions.map(p=>p[0]))+10,top=Math.min(...positions.map(p=>p[1]))-12,bottom=Math.max(...positions.map(p=>p[1]))+12;if(touch){await commandSelect();await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:left,y:top,id:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:right,y:bottom,id:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}else for(const [type,x,y,buttons]of [["mousePressed",left,top,1],["mouseMoved",right,bottom,1],["mouseReleased",right,bottom,0]])await cdp("Input.dispatchMouseEvent",{type,x,y,button:"left",buttons,clickCount:type==="mouseMoved"?0:1});assert.deepEqual(inspect().selected.slice().sort((a,b)=>a-b),ids.slice().sort((a,b)=>a-b));}
  async function commandSelect(){const point=evaluate('(()=>{const r=document.querySelector("[data-sc-action=select]").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await activate(point,true);}
  const completed=[];restore();
  if(race==="protoss"){
   await select(sources.gateway);await command("train-high-templar");advance(catalog["high-templar"].time+24);assert.equal(inspect().counts["high-templar"],3);
   restore();await spell(units.templar,"psionic-storm",unit(targets.battlecruiser),40);assert(inspect().projectiles.some(projectile=>projectile.weapon===84));browser("screenshot",out+race+"-"+device+"-storm.png");advance(80);assert(unit(targets.battlecruiser).hp<500*fixedScale);completed.push("psionic-storm");
   restore();await spell(units.templar,"hallucination",units.ally,10);assert(inspect().objects.filter(object=>object.hallucination).length===2);completed.push("hallucination");
   restore();await spell(units.archon,"feedback",targets.battlecruiser);assert(unit(targets.battlecruiser).hp<500*fixedScale);assert(inspect().events.some(event=>event.type==="feedback"));completed.push("feedback");
   restore();await spell(units.archon,"mind-control",targets.tank);assert.equal(unit(targets.tank).actor,0);browser("screenshot",out+race+"-"+device+"-control.png");completed.push("mind-control");
   restore();await spell(units.archon,"maelstrom",unit(targets.marine));assert(unit(targets.marine).maelstromTicks>0);completed.push("maelstrom");
   restore();await spell(units.arbiter,"stasis-field",unit(targets.tank));assert(unit(targets.tank).stasisTicks>0);browser("screenshot",out+race+"-"+device+"-stasis.png");completed.push("stasis-field");
   restore();const source={x:unit(units.ally).x,y:unit(units.ally).y};await spell(units.arbiter,"recall",source,30);const arbiter=unit(units.arbiter),recalled=unit(units.ally);assert((arbiter.x-recalled.x)**2+(arbiter.y-recalled.y)**2<=(8*tileSize)**2);completed.push("recall");
   restore();await spell(units.corsair,"disruption-web",unit(targets.tank));assert(inspect().fields.some(field=>field.kind==="disruption-web"));completed.push("disruption-web");
   restore();await group([units.templar,units.second]);const merge=await command("merge-archon");assert.equal(merge.slot,8);advance(1200);assert(inspect().counts.archon>0);completed.push("archon");
   restore();await group([units.dark,units.other]);await command("merge-dark-archon");advance(1200);assert.equal(inspect().counts["dark-archon"],2);await reveal(unit(units.dark));assert(inspect().renderedStatuses.some(effect=>effect.unit===units.dark&&effect.state==="archon-body"));browser("screenshot",out+race+"-"+device+"-meld.png");completed.push("dark-archon");
  }else{
   const larva=inspect().objects.find(object=>object.actor===0&&object.kind==="larva");await select(larva.id);await command("train-defiler");advance(catalog.defiler.time+24);assert.equal(inspect().counts.defiler,2);
   restore();await spell(units.queen,"parasite",targets.battlecruiser);assert(unit(targets.battlecruiser).parasiteMask>0);completed.push("parasite");
   restore();await spell(units.queen,"spawn-broodlings",targets.tank);assert.equal(inspect().counts.broodling,2);completed.push("spawn-broodlings");browser("screenshot",out+race+"-"+device+"-broodlings.png");
   restore();await spell(units.queen,"ensnare",unit(targets.marine));assert(unit(targets.marine).ensnareTicks>0);completed.push("ensnare");browser("screenshot",out+race+"-"+device+"-ensnare.png");
   restore();await spell(units.defiler,"dark-swarm",unit(targets.tank));assert(inspect().fields.some(field=>field.kind==="dark-swarm"));completed.push("dark-swarm");browser("screenshot",out+race+"-"+device+"-swarm.png");
   restore();await spell(units.defiler,"plague",unit(targets.dragoon));assert(unit(targets.dragoon).plagueTicks>0);assert(unit(targets.dragoon).hp<catalog.dragoon.hp*fixedScale);completed.push("plague");browser("screenshot",out+race+"-"+device+"-plague.png");
   restore();await spell(units.defiler,"consume",units.food);assert(!unit(units.food));completed.push("consume");
  }
  assert.deepEqual(inspect().errors,[]);assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));if(touch)assert(inspect().trustedTouches>0);report.cases.push({device,race,width,height,fixture:true,completed,trustedTouches:inspect().trustedTouches});console.log(JSON.stringify(report.cases.at(-1)));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
