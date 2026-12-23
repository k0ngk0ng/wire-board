import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {ruleVersion} from "../shared/catalog.mjs";
import {createCombatFixture} from "./combat-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/combat/",session="sc-combat",report={passed:false,ruleVersion,cases:[],errors:[]};
for(const folder of [out,local+"combat-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"combat-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"combat-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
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
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");await connect();
 const map=JSON.parse(await readFile(local+"assets/map.json")),palette=JSON.parse(await readFile(local+"assets/effect-palette.json"));
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["phone-landscape",844,390],["pad",1024,768]])for(const kind of ["siege-tank-deployed","firebat","mutalisk"]){
  const touch=device!=="desktop";browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});
  const {game,unit,main,ally,victims}=createCombatFixture(map,kind);evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');
  const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()'),center={x:Math.floor((unit.x+main.x)/2),y:unit.y};
  await activate([mini.x+center.x/(128*8192)*mini.width,mini.y+center.y/(96*8192)*mini.height],touch);
  await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+unit.id+').screen'),touch);assert.deepEqual(evaluate("window.starcraft.inspect().selected"),[unit.id]);
  const attack=evaluate('(()=>{const r=document.querySelector("[data-sc-command=attack]").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await activate(attack,touch);
  await activate(evaluate('window.starcraft.inspect().objects.find(o=>o.id==='+main.id+').screen'),touch);evaluate("window.starcraft.advance(6)");
  const visible=evaluate('(()=>{const state=window.starcraft.inspect(),context=document.querySelector(".sc-canvas").getContext("2d");state.effectPixels=state.renderedEffects?.map(effect=>effect.sample?Array.from(context.getImageData(effect.sample.x,effect.sample.y,1,1).data):null);return state;})()');assert(visible.renderedEffects?.length>0,"Native combat effect was not drawn");
  if(kind!=="mutalisk"){
   const effect=visible.renderedEffects.filter(effect=>effect.blend==="ofire"&&effect.pixels>0).at(-1);assert(effect?.sample,"Native background palette remapping was not applied");
   const sample=effect.sample,index=palette.remaps.ofire[(sample.mask-1)*256+sample.background],expected=[...palette.colors[index],255];assert.deepEqual(sample.rgba,expected);
   assert.deepEqual(visible.effectPixels[visible.renderedEffects.indexOf(effect)],expected,"Blended pixel differs from the original palette lookup");
  }
  if(kind==="mutalisk")assert(visible.projectiles?.some(projectile=>projectile.source===unit.id),"No flying projectile");
  browser("screenshot",out+kind+"-"+device+"-effect.png");evaluate("window.starcraft.advance(120)");
  const state=evaluate("window.starcraft.inspect()"),hits=state.events.filter(event=>event.type==="hit"&&event.source===unit.id);
  assert(victims.every(victim=>hits.some(event=>event.target===victim.id)),"Nearby enemy was never hit");assert.equal(hits.some(event=>event.target===ally.id),kind==="siege-tank-deployed","Friendly splash filter is wrong");assert.deepEqual(state.errors,[]);
  if(touch)assert(state.trustedTouches>0);browser("screenshot",out+kind+"-"+device+"-result.png");
  const row={device,width,height,kind,fixture:true,nativeEffects:true,hitTargets:[...new Set(hits.map(event=>event.target))],trustedTouches:state.trustedTouches};report.cases.push(row);console.log(JSON.stringify(row));
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");}catch{}}
finally{socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
