import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {catalog} from "../shared/catalog.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/start-hud/presentation/",report={passed:false,scope:"Viewport and SCV production progress; construction remains separately recorded",cases:[],errors:[],physicalDeviceVerified:false};
for(const name of [out,local+"profiles/start-hud",local+"cache/browser",local+"tmp",local+"config",local+"s"])await mkdir(name,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache/browser",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:process.env.STARCRAFT_BROWSER_SOCKET_DIR??local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"}),named=spawnSync("agent-browser",["session","id","--scope","worktree","--prefix","scph"],{cwd:root,env,encoding:"utf8"});assert.equal(named.status,0);const session=named.stdout.trim();
function browser(...args){const result=spawnSync("agent-browser",["--session",session,"--profile",local+"profiles/start-hud",...args],{cwd:root,env,encoding:"utf8",timeout:45000,maxBuffer:4<<20});assert.equal(result.status,0,result.stderr||result.stdout);return result.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"profiles/start-hud"],cwd:root,env,encoding:"utf8",timeout:45000,maxBuffer:4<<20});}
let socket,attached,serial=0,address="";const pending=new Map();
function cdp(method,params={},sessionId=attached){const id=++serial;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pending.delete(id);reject(Error("Presentation CDP timed out: "+method));},15000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...sessionId?{sessionId}:{}}));});}
async function connect(){socket=new WebSocket(JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl);await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});socket.addEventListener("message",event=>{const value=JSON.parse(event.data),wait=pending.get(value.id);if(wait){pending.delete(value.id);clearTimeout(wait.timer);if(value.error)wait.reject(Error(value.error.message));else wait.resolve(value.result);}});const pages=await cdp("Target.getTargets",{},null),page=pages.targetInfos.find(row=>row.type==="page"&&row.url.startsWith(address));assert(page);attached=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},null)).sessionId;}
async function viewport(width,height,touch=false){await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false,screenWidth:width,screenHeight:height});await cdp("Emulation.setTouchEmulationEnabled",{enabled:touch,maxTouchPoints:5});}
async function click(point,touch=false){if(touch){await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point[0],y:point[1],id:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}else for(const type of ["mouseMoved","mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});}
async function control(command,touch=false){const point=evaluate('(()=>{const r=document.querySelector("[data-sc-command='+command+']").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await click(point,touch);}
async function check(name,action){const row={name,passed:false};try{Object.assign(row,await action());row.passed=true;}catch(error){row.error=error.stack;report.errors.push(error.stack);}report.cases.push(row);console.log(JSON.stringify({name,passed:row.passed,error:row.error}));}
function progress(){return evaluate('(()=>{const e=document.querySelector(".sc-production [role=progressbar]");if(!e||!e.getClientRects().length)return null;const r=e.getBoundingClientRect(),fill=e.firstElementChild?.getBoundingClientRect();return {value:Number(e.getAttribute("aria-valuenow")),max:Number(e.getAttribute("aria-valuemax")),width:r.width,height:r.height,fill:fill?.width??0,left:r.left,right:r.right,top:r.top,bottom:r.bottom}})()');}
async function capture(name){const result=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});await writeFile(out+name+".png",Buffer.from(result.data,"base64"));}
const server=spawn(process.execPath,["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});let log="";server.stderr.on("data",value=>{log+=value;});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",body=>resolve(String(body).trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Presentation server exit "+code+" "+log)));});
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","45000");await connect();
 for(const [device,width,height]of [["desktop",1280,900],["desktop-hd",1920,1080],["desktop-qhd",2560,1440],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])await check("viewport-"+device,async()=>{
  const touch=!device.startsWith("desktop");await viewport(width,height,touch);evaluate('window.starcraft.reset({races:["terran","terran"],automated:[false,false]})');
  const worker=evaluate('window.starcraft.inspect().objects.find(unit=>unit.actor===0&&unit.kind==="scv")');await click(worker.screen,touch);
  const layout=evaluate('(()=>{const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();return {width:innerWidth,height:innerHeight,shell:rect(".sc-shell"),battle:rect(".sc-canvas"),console:rect(".sc-console"),icon:rect(".sc-command-icon"),commands:[...document.querySelectorAll(".sc-commands button")].map(button=>button.getBoundingClientRect().toJSON()),overflow:document.documentElement.scrollWidth>innerWidth}})()');
  await capture(device);assert.equal(Math.round(layout.shell.width),width);assert.equal(Math.round(layout.shell.height),height);assert.equal(layout.shell.x,0);assert.equal(layout.shell.y,0);assert(!layout.overflow);assert(layout.battle.width===width&&layout.battle.height>100);
  if(device.startsWith("desktop")){assert(Math.round(layout.console.height*1000)>=Math.floor((height-48)*128000/480*9/10),"Classic console must scale with the screen: "+JSON.stringify(layout));assert(Math.round(layout.icon.width)>=54,"Desktop command icons remain too small");}
  assert(layout.commands.every(r=>Math.round(r.width)>=44&&Math.round(r.height)>=44&&r.left>=0&&r.right<=width&&r.top>=0&&r.bottom<=height));return layout;
 });
 for(const [device,width,height,touch]of [["desktop",1280,900,false],["phone",390,844,true],["narrow-phone",320,740,true]])await check("scv-production-progress-"+device,async()=>{
  await viewport(width,height,touch);evaluate('window.starcraft.reset({races:["terran","terran"],automated:[false,false]})');await control("train-scv",touch);const unit=evaluate('window.starcraft.inspect().objects.find(unit=>unit.actor===0&&unit.kind==="command-center")'),first=progress();
  assert(first,"Training must display a visible production progress bar");assert.equal(first.value,0);assert.equal(first.max,1000);assert(first.width>=36&&first.height>=5&&first.left>=0&&first.right<=width&&first.bottom<=height);
  evaluate('window.starcraft.advance('+Math.floor(catalog.scv.time/2)+')');const middle=progress();assert(middle.value>=499&&middle.value<=501&&middle.fill>first.fill);await capture(device+"-production-half");
  await control("cancel",touch);assert.equal(progress(),null,"Cancelled production must clear the bar");assert.equal(evaluate('window.starcraft.inspect().objects.find(unit=>unit.id==='+unit.id+').queue.length'),0);
  await control("train-scv",touch);evaluate('window.starcraft.advance('+catalog.scv.time+')');assert.equal(progress(),null);assert.equal(evaluate('window.starcraft.inspect().counts.scv'),5);return {first,middle,cancelled:true,completed:true};
 });
 report.passed=report.cases.every(row=>row.passed);
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
finally{socket?.close();for(const wait of pending.values())clearTimeout(wait.timer);try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"server.log",log);await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed)process.exitCode=1;
