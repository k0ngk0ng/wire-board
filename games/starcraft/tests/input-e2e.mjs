import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {ruleVersion} from "../shared/catalog.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/input/";
for(const folder of [out,local+"followup-input-profile",local+"tmp",local+"config",local+"cache",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CONFIG_HOME:local+"config",XDG_CACHE_HOME:local+"cache",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1",AGENT_BROWSER_DEFAULT_TIMEOUT:"6000"});
const report={passed:false,ruleVersion,cases:[],errors:[]},session=spawnSync("agent-browser",["session","id","--scope","worktree","--prefix","sc-fup-input"],{cwd:root,env,encoding:"utf8"}).stdout.trim();
let address="",socket,cdpSession,messageId=0;
const waiting=new Map();
function browser(...args){
 const run=spawnSync("agent-browser",["--session",session,"--profile",local+"followup-input-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});
 if(run.status)throw Error(run.stderr||run.stdout);
 return run.stdout;
}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"followup-input-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
function inspect(){return evaluate("window.starcraft.inspect()");}
async function cdp(method,params,attached=true){
 const id=++messageId;
 return new Promise((resolve,reject)=>{waiting.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...attached?{sessionId:cdpSession}:{}}));});
}
async function connect(){
 const url=JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl;
 socket=new WebSocket(url);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",event=>{
  const message=JSON.parse(event.data),pending=waiting.get(message.id);
  if(pending){waiting.delete(message.id);if(message.error)pending.reject(Error(message.error.message));else pending.resolve(message.result);}
 });
 const targets=await cdp("Target.getTargets",{},false),page=targets.targetInfos.find(target=>target.type==="page"&&target.url.startsWith(address));
 assert(page);
 cdpSession=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;
}
async function mouse(type,point,button="none",modifiers=0){
 await cdp("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button,modifiers,buttons:type==="mouseReleased"?0:button==="left"?1:button==="right"?2:button==="middle"?4:0,clickCount:type==="mouseMoved"?0:1});
}
async function click(point,button="left",modifiers=0){
 await mouse("mouseMoved",point);
 await mouse("mousePressed",point,button,modifiers);
 await mouse("mouseReleased",point,button,modifiers);
}
async function dragBox(from,to,modifiers=0){
 await mouse("mouseMoved",from);
 await mouse("mousePressed",from,"left",modifiers);
 await mouse("mouseMoved",to,"left",modifiers);
 await mouse("mouseReleased",to,"left",modifiers);
}
let touching=false;
async function touch(type,points){
 await cdp("Input.dispatchTouchEvent",{type,touchPoints:points.map(([x,y,id])=>({x,y,id,radiusX:5,radiusY:5,force:1}))});
 touching=points.length>0;
}
async function tap(point){await touch("touchStart",[[...point,1]]);await touch("touchEnd",[]);}
async function scenario(name,run){
 try{const detail=await run();report.cases.push({name,passed:true,...detail});}
 catch(error){report.cases.push({name,passed:false});report.errors.push({name,error:error.stack});}
}
async function feedbackSample(target,worker,previous=null,at=0){
 const response=await cdp("Runtime.evaluate",{expression:`new Promise(resolve=>{const sample=()=>{const state=window.starcraft.inspect(),canvas=document.querySelector(".sc-canvas"),rect=canvas.getBoundingClientRect(),scale=canvas.width/rect.width;function pixels(point){if(!point)return null;const x=Math.max(0,Math.round((point[0]-rect.left-52)*scale)),y=Math.max(0,Math.round((point[1]-rect.top-12)*scale)),width=Math.min(Math.round(104*scale),canvas.width-x),height=Math.min(Math.round(50*scale),canvas.height-y),data=canvas.getContext("2d").getImageData(x,y,width,height).data;let yellow=0,green=0;for(let i=0;i<data.length;i+=4){const r=data[i],g=data[i+1],b=data[i+2];if(r>=180&&g>=175&&b<=90&&Math.abs(r-g)<=16)yellow++;if(g>150&&g*5>r*6&&g*5>b*6)green++;}return {yellow,green};}const target=state.objects.find(object=>object.id===${target}),worker=state.objects.find(object=>object.id===${worker});resolve({at:Math.round(performance.now()),targetFeedback:state.targetFeedback,selected:state.selected,camera:state.camera,target:{id:target.id,screen:target.screen},worker:{id:worker.id,screen:worker.screen,order:worker.order},pixels:{target:pixels(target.screen),worker:pixels(worker.screen),previous:pixels(${JSON.stringify(previous)})}});};setTimeout(()=>requestAnimationFrame(sample),Math.max(0,${at}-performance.now()));})`,awaitPromise:true,returnByValue:true});
 if(response.exceptionDetails)throw Error(JSON.stringify(response.exceptionDetails));
 return response.result.value;
}
async function screenshot(name){
 const capture=await cdp("Page.captureScreenshot",{format:"png"});
 await writeFile(out+name,Buffer.from(capture.data,"base64"));
}
async function browserNow(){return (await cdp("Runtime.evaluate",{expression:"Math.round(performance.now())",returnByValue:true})).result.value;}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",bytes=>resolve(bytes.toString().trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Server exit "+code)));});
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");browser("set","viewport","1280","800");await connect();
 await scenario("right-click-mineral-target-circle",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0),mineral=start.objects.find(o=>o.kind==="mineral"&&o.screen[0]>70&&o.screen[1]>140);
  await click(worker.screen);
  const before=await feedbackSample(mineral.id,worker.id);
  await click(mineral.screen,"right");
  const commandAt=await browserNow();
  await mouse("mouseMoved",[start.canvasLeft+Math.round(start.battleWidth/2),start.canvasTop+Math.round(start.battleHeight/2)]);
  const after=await feedbackSample(mineral.id,worker.id);
  await screenshot("mining-target.png");
  const early=await feedbackSample(mineral.id,worker.id,null,commandAt+158),late=await feedbackSample(mineral.id,worker.id,null,commandAt+506);
  await screenshot("mining-target-expired.png");
  await writeFile(out+"mining-target-observed.json",JSON.stringify({nativeReference:"Windows Brood War 1.16.1 Expansion action-024-target-feedback-controls",nativeYellow:[220,220,60],nativeObservedMilliseconds:[158,506],commandAt,before,after,early,late},null,2)+"\n");
  assert.equal(after.targetFeedback?.id,mineral.id);
  assert.deepEqual(after.selected,[worker.id]);
  assert(after.pixels.target.yellow>before.pixels.target.yellow+15,"矿区缺少原版对照的黄色目标选圈");
  assert(after.pixels.worker.green>15,"SCV缺少保留的绿色控制选圈");
  assert.equal(after.worker.order.type,"gather");
  assert.equal(early.targetFeedback?.id,mineral.id);
  assert(early.pixels.target.yellow>before.pixels.target.yellow+15,"原版早期观察窗口内目标圈已消失");
  assert.equal(late.targetFeedback,null,"原版后期观察窗口内目标圈仍未消失");
  assert(late.pixels.target.yellow<=before.pixels.target.yellow+15,"矿物目标圈消失后仍残留黄色像素");
  assert.deepEqual(late.selected,[worker.id]);
  await click(mineral.screen);
  assert.deepEqual(inspect().selected,[mineral.id]);
  return {worker:worker.id,target:mineral.id,yellowPixelIncrease:after.pixels.target.yellow-before.pixels.target.yellow,workerGreenPixels:after.pixels.worker.green,earlyMilliseconds:early.at-commandAt,lateMilliseconds:late.at-commandAt,expired:true,leftClickSelectedMineral:true};
 });
 await scenario("mineral-target-feedback-follows-camera",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0),mineral=start.objects.find(o=>o.kind==="mineral"&&o.screen[0]>70&&o.screen[1]>140);
  await click(worker.screen);
  const before=await feedbackSample(mineral.id,worker.id);
  await click(mineral.screen,"right");
  const from=[start.canvasLeft+Math.round(start.battleWidth/2),start.canvasTop+Math.round(start.battleHeight/2)],delta=mineral.screen[1]<from[1]?160:-160,to=[from[0],from[1]+delta];
  await mouse("mouseMoved",from);await mouse("mousePressed",from,"middle");await mouse("mouseMoved",to,"middle");await mouse("mouseReleased",to,"middle");
  const after=await feedbackSample(mineral.id,worker.id,mineral.screen);
  await screenshot("mining-target-camera.png");
  await writeFile(out+"mining-target-camera-observed.json",JSON.stringify({before,after},null,2)+"\n");
  assert(Math.abs(Math.round(after.target.screen[1]-mineral.screen[1]))>120);
  assert.equal(after.targetFeedback?.id,mineral.id);
  assert(after.pixels.target.yellow>before.pixels.target.yellow+15,"镜头变化后目标圈未跟随矿物");
  assert(after.pixels.previous.yellow<=before.pixels.target.yellow+15,"目标圈残留在旧屏幕位置");
  assert.deepEqual(after.selected,[worker.id]);
  assert.equal(after.worker.order.type,"gather");
  return {target:mineral.id,screenShift:Math.round(after.target.screen[1]-mineral.screen[1]),yellowPixels:after.pixels.target.yellow,previousYellowPixels:after.pixels.previous.yellow};
 });
 await scenario("desktop-default-box-and-shift-selection",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),workers=start.objects.filter(o=>o.kind==="scv"&&o.actor===0);
  const left=Math.min(...workers.map(o=>o.screen[0]))-18,right=Math.max(...workers.map(o=>o.screen[0]))+18,y=workers[0].screen[1];
  await dragBox([left,y-18],[right,y+18]);
  const selected=inspect();
  assert.deepEqual(selected.selected.slice().sort((a,b)=>a-b),workers.map(o=>o.id).sort((a,b)=>a-b));
  assert.deepEqual(selected.camera,start.camera);
  assert.equal(evaluate('getComputedStyle(document.querySelector("[data-sc-action=select]")).display'),"none");
  await click(workers[0].screen,"left",8);
  assert(!inspect().selected.includes(workers[0].id));
  await click(workers[0].screen,"left",8);
  assert.equal(inspect().selected.length,4);
  browser("screenshot",out+"default-box.png");
  return {selected:inspect().selected};
 });
 await scenario("control-groups-recall-add-and-reset",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const workers=inspect().objects.filter(o=>o.kind==="scv"&&o.actor===0);
  await click(workers[0].screen);browser("press","Control+1");
  await click(workers[1].screen);browser("press","Shift+1");
  assert.deepEqual(inspect().controlGroups["1"],workers.slice(0,2).map(o=>o.id));
  await click(workers[2].screen);browser("press","1");
  assert.deepEqual(inspect().selected,workers.slice(0,2).map(o=>o.id));
  assert.equal(Math.round(inspect().camera.y),Math.round(workers[0].y/256));
  evaluate("window.starcraft.reset({automated:[false,false]})");
  assert.deepEqual(inspect().controlGroups,{});
  return {groupSize:2,resetCleared:true};
 });
 await scenario("worker-building-pages-and-production-hotkeys",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0),base=start.objects.find(o=>o.kind==="command-center"&&o.actor===0);
  await click(worker.screen);browser("press","b");
  assert.equal(inspect().buildMenu,"basic");
  assert(evaluate('document.querySelectorAll(".sc-commands button").length<=9'));
  browser("press","s");assert.notEqual(inspect().mode,"build:supply-depot");assert(evaluate('document.querySelector(".sc-status").textContent.includes("水晶矿不足")'));
  browser("press","Escape");assert.equal(inspect().buildMenu,null);
  browser("press","v");assert.equal(inspect().buildMenu,"advanced");
  assert(evaluate('Boolean(document.querySelector("[data-sc-command=build-factory]"))'));
  browser("press","Escape");await click(base.screen);browser("press","s");
  assert(inspect().objects.find(o=>o.id===base.id).queue.some(o=>o.kind==="scv"));
  return {maximumButtons:9,buildHotkeys:true,trainHotkeys:true};
 });
 await scenario("shared-fullscreen-and-edge-scroll",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  browser("click",'[data-sc-action="help"]');browser("click","[data-sc-fullscreen]");
  browser("wait","[data-room-fullscreen]");
  assert(evaluate('document.querySelector("[data-room-fullscreen]").hasAttribute("data-game-fullscreen-surface")'));
  assert(evaluate('document.querySelector("[data-room-fullscreen]").contains(document.querySelector(".sc-console"))'));
  const fullscreenMode=evaluate('document.querySelector("[data-room-fullscreen]").dataset.roomFullscreen');
  const before=inspect();
  await mouse("mouseMoved",[innerDimension(before)-3,before.canvasTop+before.battleHeight/2]);
  browser("wait","--fn","window.starcraft.inspect().camera.x>"+before.camera.x+"+25");
  await mouse("mouseMoved",[before.battleWidth/2,before.canvasTop+before.battleHeight/2]);
  const stopped=inspect().camera;
  await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  assert.deepEqual(inspect().camera,stopped);
  browser("screenshot",out+"fullscreen.png");
  browser("click","[data-fullscreen-toggle]");
  browser("wait","[data-room-fullscreen]","--state","detached");
  assert.equal(inspect().fullscreen,false);
  return {edgeMoved:true,sharedSurface:true,fullscreenMode};
 });
 await scenario("shared-page-fullscreen-fallback",async()=>{
  evaluate('window.savedFullscreen=Element.prototype.requestFullscreen;Element.prototype.requestFullscreen=()=>Promise.reject(new DOMException("Test refusal","NotAllowedError"))');
  browser("click",'[data-sc-action="help"]');browser("click","[data-sc-fullscreen]");browser("wait",'[data-room-fullscreen="page"]');
  assert.equal(inspect().fullscreen,true);
  browser("press","Escape");assert.equal(inspect().fullscreen,true);browser("click","[data-fullscreen-toggle]");browser("wait","[data-room-fullscreen]","--state","detached");
  evaluate("Element.prototype.requestFullscreen=window.savedFullscreen;delete window.savedFullscreen");
  return {fallback:"page",escapePreserved:true};
 });
 await scenario("context-menu-and-image-drag-guard",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const result=evaluate(`(()=>{const selectors=[".sc-canvas",".sc-minimap",".sc-command-icon",".sc-console",".sc-portrait"],rows=selectors.map(selector=>{const node=document.querySelector(selector);if(!node)throw Error(selector);const context=new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2}),drag=new Event("dragstart",{bubbles:true,cancelable:true});node.dispatchEvent(context);node.dispatchEvent(drag);return {selector,menu:context.defaultPrevented,drag:drag.defaultPrevented};});const editor=document.createElement("input");document.querySelector(".sc-shell").append(editor);const menu=new MouseEvent("contextmenu",{bubbles:true,cancelable:true});editor.dispatchEvent(menu);editor.remove();return {rows,editor:menu.defaultPrevented};})()`);
  assert(result.rows.every(row=>row.menu&&row.drag),JSON.stringify(result));assert.equal(result.editor,false);
  evaluate('window.nativeMenuEvents=[];document.addEventListener("contextmenu",event=>{if(event.isTrusted)window.nativeMenuEvents.push({prevented:event.defaultPrevented,trusted:event.isTrusted,target:event.target.className});})');
  for(const selector of [".sc-canvas",".sc-minimap",".sc-command-icon"]){const point=evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];})()`);await click(point,"right");}
  result.trusted=evaluate("window.nativeMenuEvents");assert.equal(result.trusted.length,3);assert(result.trusted.every(event=>event.prevented&&event.trusted));
  return result;
 });
 await scenario("minimap-orders-and-camera",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0);await click(worker.screen);
  const box=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};})()'),point=[box.x+box.width*.55,box.y+box.height*.5];
  await click(point,"right");const ordered=inspect(),unit=ordered.objects.find(o=>o.id===worker.id);
  assert.equal(unit.order?.type,"move");assert.deepEqual(ordered.camera,start.camera);
  browser("press","m");await click([point[0]+8,point[1]]);assert.equal(inspect().mode,"select");
  const previous=inspect().camera;await click([box.x+box.width*.8,box.y+box.height*.7]);assert.notDeepEqual(inspect().camera,previous);
  await screenshot("minimap-order.png");return {order:unit.order,ordinaryLeftPan:true};
 });
 await scenario("shift-waypoint-queue",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0);await click(worker.screen);
  const p=[start.canvasLeft+start.battleWidth/2,start.canvasTop+start.battleHeight/2];
  await click(p,"right");await click([p[0]+80,p[1]],"right",8);await click([p[0]+80,p[1]+60],"right",8);
  let unit=evaluate(`window.starcraft.checkpoint().objects.find(o=>o.id===${worker.id})`);assert.equal(unit.orders.length,2);
  browser("press","s");browser("press","m");await click(p,"left",8);assert.equal(inspect().mode,"move");await click([p[0]+80,p[1]],"left",8);await click([p[0]+80,p[1]+60],"left",8);
  unit=evaluate(`window.starcraft.checkpoint().objects.find(o=>o.id===${worker.id})`);assert.equal(unit.orders.length,2);
  const queued=unit.orders,visited=[];browser("press","Escape");assert.equal(inspect().mode,"select");
  for(let frame=0;frame<700;frame++){const current=evaluate(`(()=>{window.starcraft.advance(1);const u=window.starcraft.checkpoint().objects.find(o=>o.id===${worker.id});return {order:u.order,remaining:u.orders.length,x:u.x,y:u.y};})()`);if(!visited.length||JSON.stringify(visited.at(-1).order)!==JSON.stringify(current.order))visited.push(current);if(current.order.type==="stop"&&!current.remaining)break;}
  for(const expected of queued)assert(visited.some(step=>step.order.x===expected.x&&step.order.y===expected.y),"Queued waypoint never executed");const finished=visited.at(-1);assert.equal(finished.remaining,0);assert.equal(finished.order.type,"stop");
  browser("press","m");await click([p[0]+40,p[1]+60]);assert.equal(inspect().mode,"select");
  return {queued,visited,completed:{x:finished.x,y:finished.y}};
 });
 await scenario("building-target-uses-original-selection-mask",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),base=start.objects.find(o=>o.kind==="command-center"&&o.actor===0),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0),original=start.renderedCircles.find(circle=>circle.unit===base.id);
  assert(original);await click(worker.screen);await click(base.screen,"right");const after=inspect(),target=after.renderedCircles.find(circle=>circle.unit===base.id);
  assert(target,"建筑目标未使用原图遮罩");for(const key of ["imageId","x","y","width","height"])assert.equal(target[key],original[key],key);
  assert.equal(after.targetFeedback.id,base.id);await screenshot("building-target-circle.png");return {original,target};
 });
 await scenario("classic-pointer-and-target-mode",async()=>{
  evaluate("window.starcraft.reset({automated:[false,false]})");const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0);
  await mouse("mouseMoved",[start.canvasLeft+start.battleWidth/2,start.canvasTop+start.battleHeight/2]);
  const normal=evaluate('getComputedStyle(document.querySelector(".sc-canvas")).cursor');assert(normal.includes("url("),normal);
  await click(worker.screen);browser("press","m");await mouse("mouseMoved",[start.canvasLeft+start.battleWidth/2+50,start.canvasTop+start.battleHeight/2]);
  const target=evaluate('getComputedStyle(document.querySelector(".sc-canvas")).cursor');assert(target.includes("url("));assert.notEqual(target,normal);browser("press","Escape");
  return {normal,target};
 });
 await scenario("touch-drag-preserved-without-order",async()=>{
  browser("set","viewport","390","844");
  await cdp("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),worker=start.objects.find(o=>o.kind==="scv"&&o.actor===0);
  await tap(worker.screen);
  const p=[300,start.canvasTop+start.battleHeight/2];
  await touch("touchStart",[[...p,1]]);await touch("touchMove",[[p[0],p[1]-50,1]]);await touch("touchEnd",[]);
  assert.notEqual(inspect().camera.y,start.camera.y);
  assert.equal(inspect().events.filter(e=>e.type==="command").length,0);
  assert.equal(evaluate('getComputedStyle(document.querySelector("[data-sc-action=select]")).display')!=="none",true);
  return {trustedTouches:inspect().trustedTouches};
 });
 for(const [width,height] of [[390,844],[844,390],[768,1024],[1024,768]])await scenario("touch-hold-box-"+width,async()=>{
  browser("set","viewport",String(width),String(height));
  await cdp("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});
  evaluate("window.starcraft.reset({automated:[false,false]})");
  const start=inspect(),workers=start.objects.filter(o=>o.actor===0&&o.kind==="scv");
  const a=[Math.min(...workers.map(o=>o.screen[0]))-19,Math.min(...workers.map(o=>o.screen[1]))-21];
  const b=[Math.max(...workers.map(o=>o.screen[0]))+19,Math.max(...workers.map(o=>o.screen[1]))+21];
  const [from,to]=width<height?[a,b]:[b,a];
  const boxPixels=()=>evaluate(`(()=>{const canvas=document.querySelector(".sc-canvas"),r=canvas.getBoundingClientRect(),scale=canvas.width/r.width,x=Math.round((${from[0]}-r.left)*scale),y=Math.round((${from[1]}-r.top)*scale),radius=Math.ceil(26*scale),pixels=canvas.getContext("2d").getImageData(x-radius,y-radius,radius*2,radius*2).data;let green=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+1]>185&&pixels[i+1]-pixels[i]>64&&pixels[i+1]-pixels[i+2]>90)green++;return green})()`);
  const hold=async()=>{
   await touch("touchStart",[[...from,1]]);
   await touch("touchMove",[[from[0]+3,from[1]+2,1]]);
   await new Promise(resolve=>setTimeout(resolve,480));
  };
  try{
   await tap(workers[0].screen);
   assert.deepEqual(inspect().selected,[workers[0].id]);
   const before=boxPixels();
   await hold();
   const held=boxPixels();
   await screenshot("touch-hold-"+width+".png");
   await touch("touchEnd",[]);
   assert.deepEqual(inspect().selected,[workers[0].id]);
   assert.equal(inspect().events.filter(e=>e.type==="command").length,0);
   assert(held>before+24,JSON.stringify({before,held,from,to}));
   await hold();
   await touch("touchMove",[[...to,1]]);
   await screenshot("touch-box-"+width+".png");
   await touch("touchEnd",[]);
   const boxed=inspect();
   assert.deepEqual(boxed.selected,workers.map(o=>o.id));
   assert.deepEqual(boxed.camera,start.camera);
   await hold();
   await touch("touchMove",[[...workers[0].screen,1]]);
   await touch("touchCancel",[]);
   assert.deepEqual(inspect().selected,boxed.selected);
   await hold();
   await touch("touchStart",[[...from,1],[...to,2]]);
   await touch("touchMove",[[...from,1],[(from[0]+to[0])/2,to[1],2]]);
   await touch("touchEnd",[]);
   const pinched=inspect();
   assert.notEqual(pinched.camera.zoom,start.camera.zoom);
   assert.deepEqual(pinched.selected,boxed.selected);
   await touch("touchStart",[[...a,1]]);
   await touch("touchMove",[[a[0]+30,a[1],1]]);
   await new Promise(resolve=>setTimeout(resolve,450));
   await touch("touchMove",[[...b,1]]);
   await touch("touchEnd",[]);
   const moved=inspect();
   assert.notDeepEqual(moved.camera,pinched.camera);
   assert.deepEqual(moved.selected,boxed.selected);
   assert.equal(moved.events.filter(e=>e.type==="command").length,0);
   const worker=moved.objects.find(o=>o.id===workers[1].id);
   await tap(worker.screen);
   assert.deepEqual(inspect().selected,[worker.id]);
   return {width,height,from,to,before,held,selected:boxed.selected,touches:inspect().trustedTouches-start.trustedTouches,zoom:pinched.camera.zoom};
  }finally{if(touching)await touch("touchCancel",[]);}
 });
 report.passed=report.errors.length===0;
}catch(error){let page;try{page=evaluate("({ready:document.querySelector('.sc-shell')?.dataset,loading:document.querySelector('.sc-loading')?.textContent,errors:window.starcraft?.inspect().errors})");}catch{}report.errors.push({name:"setup",error:error.stack,page});}
finally{
 socket?.close();try{browser("close");}catch{}
 server.kill("SIGTERM");
 await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");
}
function innerDimension(state){return state.battleWidth+state.canvasLeft;}
console.log(JSON.stringify(report));
if(!report.passed)process.exitCode=1;
