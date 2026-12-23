import assert from "node:assert/strict";
import {browserEnvironment,evaluateBrowser} from "../build/browser-tools.mjs";
import {spawn,spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {ruleVersion} from "../shared/catalog.mjs";
import {BroodWarMatch} from "../shared/match.mjs";
import {createFormationFixture} from "./formation-fixture.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/hud/",session="sc-hud",report={passed:false,ruleVersion,devices:[],errors:[]};
for(const folder of [out,local+"hud-profile",local+"tmp",local+"cache",local+"config",local+"s"])await mkdir(folder,{recursive:true});
const env=browserEnvironment({...process.env,TMPDIR:local+"tmp",XDG_CACHE_HOME:local+"cache",XDG_CONFIG_HOME:local+"config",AGENT_BROWSER_SOCKET_DIR:local+"s",AGENT_BROWSER_NO_VERSION_CHECK:"1"});
function browser(...args){const run=spawnSync("agent-browser",["--session",session,"--profile",local+"hud-profile",...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(run.status)throw Error(run.stderr||run.stdout);return run.stdout;}
function evaluate(code){return evaluateBrowser(code,{args:["--session",session,"--profile",local+"hud-profile"],cwd:root,env,encoding:"utf8",timeout:45000});}
function artwork(){
 const frames=evaluate('Array.from(document.querySelectorAll(".sc-commands button"),button=>{const c=button.querySelector("canvas"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let left=c.width,top=c.height,right=0,bottom=0;for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)if(d[(y*c.width+x)*4+3]){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);}return {icon:Number(button.dataset.scIcon),rect:[left,top,right-left,bottom-top]}})');
 const expected={0:[2,1,32,31],7:[2,1,32,32],37:[2,1,32,32],64:[2,1,32,31],106:[2,1,32,32],228:[4,3,27,28],229:[4,3,27,28],230:[3,3,29,28],231:[4,4,28,25],234:[7,7,22,20],236:[5,4,26,26],254:[5,3,26,27],255:[4,3,27,28],282:[5,3,26,27],283:[5,3,26,27],286:[4,3,27,27],311:[6,6,23,22]};
 for(const frame of frames)if(expected[frame.icon])assert.deepEqual(frame.rect,expected[frame.icon],"Painted artwork alignment "+frame.icon);
 return frames;
}
let address="",socket,cdpSession,cdpTarget,messageId=0;const waiting=new Map();
function cdp(method,params,attached=true){const id=++messageId;return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{waiting.delete(id);reject(Error("CDP timed out: "+method));},15000);waiting.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params,...attached?{sessionId:cdpSession}:{}}));});}
async function connect(){
 socket=new WebSocket(JSON.parse(browser("get","cdp-url","--json")).data.cdpUrl);await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",event=>{const message=JSON.parse(event.data),pending=waiting.get(message.id);if(pending){waiting.delete(message.id);clearTimeout(pending.timer);if(message.error)pending.reject(Error(message.error.message));else pending.resolve(message.result);}});
 const targets=await cdp("Target.getTargets",{},false),page=targets.targetInfos.find(target=>target.type==="page"&&target.url.startsWith(address));assert(page);cdpTarget=page.targetId;cdpSession=(await cdp("Target.attachToTarget",{targetId:page.targetId,flatten:true},false)).sessionId;
}
async function activate(point,touch){
 if(touch){await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point[0],y:point[1],id:1,radiusX:5,radiusY:5,force:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});}
 else for(const type of ["mouseMoved","mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:point[0],y:point[1],button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});
}
function observeCommandGesture(baseId,suppress){
 const button=document.querySelector("[data-sc-command=train-scv]"),r=button.getBoundingClientRect();
 const probe={baseId,suppress,target:button,point:[r.x+r.width/2,r.y+r.height/2],outside:[r.right+24,r.y+r.height/2],active:true,events:[],samples:[],activations:[],lastQueue:0,lastNativeMicros:0};
 probe.sample=()=>{const state=window.starcraft.inspect(),queue=state.objects.find(unit=>unit.id===probe.baseId)?.queue.length??0,at=Math.round(performance.now()*1000);probe.samples.push({at,queue,minerals:state.minerals});if(queue>probe.lastQueue)probe.activations.push({count:queue-probe.lastQueue,elapsedMicros:at-probe.lastNativeMicros});probe.lastQueue=queue;};window.scHudGesture=probe;
 if(!window.scHudGestureTracing){window.scHudGestureTracing=true;for(const type of ["pointerdown","pointerup","pointercancel","gotpointercapture","lostpointercapture","visibilitychange","click","keydown","keyup"])document.addEventListener(type,event=>{const p=window.scHudGesture;if(!p?.active)return;const row={type,trusted:event.isTrusted,pointerType:event.pointerType??null,pointerId:event.pointerId??null,detail:event.detail??null,command:event.target.closest?.("[data-sc-command]")?.dataset.scCommand??null,micros:Math.round(performance.now()*1000),key:event.key??null};p.events.push(row);if(type==="pointerdown"){p.captureTarget=event.target;p.lastNativeMicros=row.micros;}if(type==="keydown")p.lastNativeMicros=row.micros;queueMicrotask(()=>p.sample());if(type==="click"&&p.suppress&&(event.pointerType==="touch"||event.pointerType==="pen"||event.sourceCapabilities?.firesTouchEvents)){row.controlledSuppression=true;event.stopImmediatePropagation();}},{capture:true});}
 return {point:probe.point,outside:probe.outside};
}
function finishGestureObservation(){
 return new Promise(resolve=>{const p=window.scHudGesture,end=Math.round(performance.now()*1000)+350000;function sample(){p.sample();if(Math.round(performance.now()*1000)<end){requestAnimationFrame(sample);return;}p.active=false;resolve({events:p.events,samples:p.samples,activations:p.activations,originalConnected:p.target.isConnected,afterCommand:document.elementFromPoint(...p.point)?.closest("[data-sc-command]")?.dataset.scCommand??null});}sample();});
}
async function commandGestures(){
 const map=JSON.parse(await readFile(local+"assets/map.json"));
 const touch=async(type,points)=>cdp("Input.dispatchTouchEvent",{type,touchPoints:points.map(([x,y,id])=>({x,y,id,radiusX:5,radiusY:5,force:1}))});
 const cases=[
  ["touch-without-compatible-click",1,true,async p=>activate(p.point,true)],
  ["touch-with-compatible-click",1,false,async p=>activate(p.point,true)],
  ["controlled-legacy-click-on-replaced-slot",1,false,async p=>{await activate(p.point,true);evaluate('document.querySelector("[data-sc-command=train-scv]").dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1,button:0}))');}],
  ["two-independent-touch-gestures",2,false,async p=>{await activate(p.point,true);await activate(p.point,true);}],
  ["touch-then-independent-mouse",2,false,async p=>{await activate(p.point,true);await activate(p.point,false);}],
  ["keyboard-enter",1,false,async()=>{evaluate('document.querySelector("[data-sc-command=train-scv]").focus()');browser("press","Enter");}],
  ["keyboard-space",1,false,async()=>{evaluate('document.querySelector("[data-sc-command=train-scv]").focus()');browser("press","Space");}],
  ["native-pen",1,false,async p=>{for(const type of ["mouseMoved","mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x:p.point[0],y:p.point[1],pointerType:"pen",button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});}],
  ["cancelled-touch",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchCancel",[]);}],
  ["lost-pointer-capture-with-pen",0,false,async p=>{for(const type of ["mouseMoved","mousePressed"])await cdp("Input.dispatchMouseEvent",{type,x:p.point[0],y:p.point[1],pointerType:"pen",button:type==="mouseMoved"?"none":"left",buttons:type==="mousePressed"?1:0,clickCount:type==="mouseMoved"?0:1});evaluate('(()=>{const p=window.scHudGesture,id=p.events.find(event=>event.type==="pointerdown").pointerId;p.target.setPointerCapture(id)})()');await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:p.point[0]+1,y:p.point[1],pointerType:"pen",button:"left",buttons:1});evaluate('(()=>{const p=window.scHudGesture,id=p.events.find(event=>event.type==="pointerdown").pointerId;p.target.releasePointerCapture(id)})()');await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:p.point[0]+2,y:p.point[1],pointerType:"pen",button:"left",buttons:1});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",x:p.point[0]+2,y:p.point[1],pointerType:"pen",button:"left",buttons:0,clickCount:1});}],
  ["slide-out-and-back",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchMove",[[...p.outside,1]]);await touch("touchMove",[[...p.point,1]]);await touch("touchEnd",[]);}],
  ["slide-twelve-pixels-inside",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchMove",[[p.point[0]+12,p.point[1],1]]);await touch("touchEnd",[]);}],
  ...[["below-eight-pixel-boundary",511,1],["at-eight-pixel-boundary",512,1],["above-eight-pixel-boundary",513,0]].map(([name,offset,expected])=>[name,expected,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchMove",[[p.point[0]+offset/64,p.point[1],1]]);await touch("touchEnd",[]);}]),
  ["release-outside-button",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchMove",[[...p.outside,1]]);await touch("touchEnd",[]);}],
  ["second-finger-outside-command-grid",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchStart",[[...p.point,1],[40,180,2]]);await touch("touchEnd",[]);}],
  ["second-finger-on-command-grid",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchStart",[[...p.point,1],[...p.outside,2]]);await touch("touchEnd",[]);}],
  ["disabled-button",0,false,async p=>{evaluate('document.querySelector("[data-sc-command=train-scv]").disabled=true');await activate(p.point,true);}],
  ["disabled-during-press",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);evaluate('document.querySelector("[data-sc-command=train-scv]").disabled=true');await touch("touchEnd",[]);}],
  ["replaced-button-during-press",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);evaluate('window.starcraft.restore(window.scHudGestureCheckpoint)');await touch("touchEnd",[]);}],
  ["controlled-blur-during-release",0,false,async p=>{evaluate('document.addEventListener("pointerup",()=>window.dispatchEvent(new Event("blur")),{capture:true,once:true})');await activate(p.point,true);}],
  ["controlled-blur-during-press",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);evaluate('window.dispatchEvent(new Event("blur"))');await touch("touchEnd",[]);}],
  ["native-hidden-page-during-press",0,false,async p=>{await touch("touchStart",[[...p.point,1]]);const other=await cdp("Target.createTarget",{url:"about:blank",background:false},false);try{await cdp("Target.activateTarget",{targetId:other.targetId},false);const state=await cdp("Runtime.evaluate",{expression:"document.hidden",returnByValue:true});assert.equal(state.result.value,true);}finally{await cdp("Target.activateTarget",{targetId:cdpTarget},false);await cdp("Page.bringToFront",{});await cdp("Target.closeTarget",{targetId:other.targetId},false);}await touch("touchEnd",[]);}],
  ["new-touch-after-cancellation",1,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchCancel",[]);await activate(p.point,true);}],
  ["mouse-and-keyboard-after-cancellation",2,false,async p=>{await touch("touchStart",[[...p.point,1]]);await touch("touchCancel",[]);await activate(p.point,false);evaluate('document.querySelector("[data-sc-command=train-scv]").focus()');browser("press","Enter");}],
  ["target-cancels-pointer-release",0,false,async p=>{evaluate('document.querySelector("[data-sc-command=train-scv]").addEventListener("pointerup",event=>event.preventDefault(),{once:true})');await activate(p.point,true);}],
  ["touch-then-keyboard-enter",2,false,async p=>{await activate(p.point,true);evaluate('document.querySelector("[data-sc-command=train-scv]").focus()');browser("press","Enter");}]
 ];
 for(const [name,expected,suppress,run]of cases){
  const game=new BroodWarMatch(map,{races:["terran","terran"],automated:[false,false]});game.players[0].minerals=1000;const base=game.owned(0,"command-center")[0],checkpoint=JSON.stringify(game.checkpoint());evaluate('window.scHudGestureCheckpoint='+checkpoint+';window.starcraft.restore(window.scHudGestureCheckpoint)');await activate(evaluate('window.starcraft.inspect().objects.find(unit=>unit.id==='+base.id+').screen'),true);assert.deepEqual(evaluate("window.starcraft.inspect().selected"),[base.id]);
  const point=evaluate('('+observeCommandGesture.toString()+')('+base.id+','+suppress+')');await run(point);const observed=evaluate('('+finishGestureObservation.toString()+')()');(report.commandGestures??=[]).push({name,expected,controlledCompatibilitySuppression:suppress,controlledLegacyClick:name==="controlled-legacy-click-on-replaced-slot",...observed});const final=observed.samples.at(-1);assert.equal(final.queue,expected,name+" must enqueue exactly one SCV per valid gesture");assert.equal(final.minerals,1000-expected*50,name+" must charge exactly once per valid gesture");assert(observed.samples.every(sample=>sample.queue<=expected),name+" duplicated a command");assert.equal(observed.activations.reduce((sum,item)=>sum+item.count,0),expected,name+" activation count");assert(observed.activations.every(item=>item.count===1&&item.elapsedMicros>=0&&item.elapsedMicros<=150000),name+" exceeded the original native activation budget");assert(observed.events.some(event=>event.trusted),name+" did not use native input");if(["touch-with-compatible-click","controlled-legacy-click-on-replaced-slot"].includes(name)){assert.equal(observed.originalConnected,false,"Production must rebuild the original button");assert.equal(observed.afterCommand,"train-scv","Production must retain the same command in its new slot");}if(name==="controlled-legacy-click-on-replaced-slot")assert(observed.events.some(event=>event.type==="click"&&!event.trusted&&event.detail===1),"Legacy duplicate probe must be explicitly non-native");if(name==="lost-pointer-capture-with-pen")assert(observed.events.some(event=>event.type==="lostpointercapture"&&event.trusted),"Capture-loss case must observe the actual native loss");if(name==="native-hidden-page-during-press")assert(observed.events.some(event=>event.type==="visibilitychange"&&event.trusted),"Hidden-page case must observe native visibility change");
 }
}
function observeMoveCommand(command){
 const button=document.querySelector("[data-sc-command="+command+"]"),r=button.getBoundingClientRect(),point=[r.x+r.width/2,r.y+r.height/2],hit=document.elementFromPoint(...point)?.closest("[data-sc-command]");
 window.scHudCommandProbe={command,point,target:button,events:[],active:true,mode:window.starcraft.inspect().mode,modeTransitions:[],before:{hitCommand:hit?.dataset.scCommand??null,targetConnected:button.isConnected,rect:[r.x,r.y,r.width,r.height],input:document.querySelector(".sc-shell").dataset.scInput}};
 if(!window.scHudCommandTracing){window.scHudCommandTracing=true;for(const type of ["pointerdown","pointerup","pointercancel","touchend","click"])document.addEventListener(type,event=>{const p=window.scHudCommandProbe;if(!p?.active)return;const target=event.target.closest?.("[data-sc-command]"),position=event.changedTouches?.[0]??event,row={type,command:target?.dataset.scCommand??null,trusted:event.isTrusted,defaultPrevented:event.defaultPrevented,sameNode:target===p.target,connected:target?.isConnected??false,micros:Math.round(performance.now()*1000),x:Number.isFinite(position.clientX)?Math.round(position.clientX):null,y:Number.isFinite(position.clientY)?Math.round(position.clientY):null};p.events.push(row);queueMicrotask(()=>{row.defaultPrevented=event.defaultPrevented;const mode=window.starcraft.inspect().mode;if(mode!==p.mode){p.mode=mode;p.modeTransitions.push({type,trusted:event.isTrusted,mode,micros:Math.round(performance.now()*1000)});if(mode==="move")p.finishedMicros=Math.round(performance.now()*1000);}p.cancelVisible=Boolean(document.querySelector("[data-sc-command=cancel-mode]"));p.settle?.();});},{capture:type!=="click",passive:true});}
 if(!window.scHudCommandReleaseTracing){window.scHudCommandReleaseTracing=true;document.addEventListener("pointerup",event=>{const p=window.scHudCommandProbe;if(!p?.active)return;const mode=window.starcraft.inspect().mode;if(mode!==p.mode){p.mode=mode;p.modeTransitions.push({type:event.type,trusted:event.isTrusted,mode,micros:Math.round(performance.now()*1000)});if(mode==="move")p.finishedMicros=Math.round(performance.now()*1000);}p.cancelVisible=Boolean(document.querySelector("[data-sc-command=cancel-mode]"));p.settle?.();},{passive:true});}
 return {point,before:window.scHudCommandProbe.before};
}
function beginCommandActivation(command){return evaluate('('+observeMoveCommand.toString()+')('+JSON.stringify(command)+')');}
async function finishCommandActivation(device){
 const observed=evaluate('new Promise(resolve=>{const p=window.scHudCommandProbe,started=Math.round(performance.now()*1000);let finished=false;const check=()=>{if(finished)return;const now=Math.round(performance.now()*1000),down=p.events.find(event=>event.type==="pointerdown"&&event.command===p.command),clicks=p.events.filter(event=>event.type==="click"&&event.command===p.command),origin=down?.micros??started;if(p.cancelVisible&&p.modeTransitions.length||now-origin>=150000){finished=true;p.active=false;resolve({before:p.before,events:p.events,modeTransitions:p.modeTransitions,clickCount:clicks.length,elapsedMicros:down&&p.finishedMicros!==undefined?p.finishedMicros-down.micros:null,cancelVisible:Boolean(p.cancelVisible),afterHit:document.elementFromPoint(...p.point)?.closest("[data-sc-command]")?.dataset.scCommand??null,targetConnected:p.target.isConnected});}else requestAnimationFrame(check);};p.settle=check;check();})');
 (report.commandActivations??=[]).push({device,...observed});assert.equal(observed.before.hitCommand,"move","Move target was not under the native touch point");assert.equal(observed.modeTransitions.length,1,"One native activation must enter Move once");assert.deepEqual(observed.modeTransitions.map(item=>({type:item.type,trusted:item.trusted,mode:item.mode})),[{type:device==="desktop"?"click":"pointerup",trusted:true,mode:"move"}],"Move must activate through its native input source");if(device==="desktop")assert.equal(observed.clickCount,1,"One mouse activation must produce one Move click");else assert(observed.clickCount<=1,"One touch must not produce multiple compatible clicks");assert(observed.events.some(event=>event.type==="pointerdown"&&event.command==="move"&&event.trusted&&event.sameNode&&event.connected),"Native Move pointerdown did not reach its original button");assert(observed.events.some(event=>event.type==="pointerup"&&event.command==="move"&&event.trusted&&event.sameNode&&event.connected),"Native Move pointerup did not reach its original button");assert(!observed.events.some(event=>event.type==="pointercancel"&&event.command==="move"),"Native Move pointer was cancelled");assert(Number.isSafeInteger(observed.elapsedMicros)&&observed.elapsedMicros>=0&&observed.elapsedMicros<=150000,"Native Move activation exceeded 150ms: "+JSON.stringify(observed));assert(observed.cancelVisible,"Move command did not update its command panel");
}
const server=spawn("node",["games/starcraft/build/serve.mjs","--port","0"],{cwd:root,env,stdio:["ignore","pipe","pipe"]});
try{
 address=await new Promise((resolve,reject)=>{server.stdout.once("data",data=>resolve(data.toString().trim()));server.once("error",reject);server.once("exit",code=>reject(Error("Server exit "+code)));});
 browser("open",address+"?test=1");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");await connect();
 browser("set","viewport","390","844");await cdp("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5});browser("open",address+"?test=1&initial=touch");browser("wait",'[data-sc-ready="true"]',"--timeout","30000");
 assert(evaluate('Array.from(document.querySelectorAll(".sc-commands button"),button=>{const r=button.getBoundingClientRect();return Math.round(r.width)>=44&&Math.round(r.height)>=44}).every(Boolean)'),"Initial touch command targets are too small before the first gesture");
 browser("screenshot",out+"initial-touch.png");report.initialTouchTargets=true;
 await commandGestures();
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]])for(const [race,workerKind]of [["terran","scv"],["protoss","probe"],["zerg","drone"]]){
  browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:device!=="desktop",maxTouchPoints:5});
  evaluate('window.starcraft.reset({races:["'+race+'","terran"],automated:[false,false]})');
  const worker=evaluate('window.starcraft.inspect().objects.find(o=>o.actor===0&&o.kind==="'+workerKind+'")');await activate(worker.screen,device!=="desktop");
  assert(evaluate('document.querySelector(".sc-shell").classList.contains("sc-classic")'),"Original control skin is absent");
  assert.equal(evaluate('document.querySelector(".sc-shell").dataset.scHudRace'),race);
  assert(evaluate('(async()=>{const source=getComputedStyle(document.querySelector(".sc-minimap-panel"),"::before").backgroundImage.slice(5,-2),image=new Image();image.src=source;await image.decode();return image.naturalWidth>0&&image.naturalHeight>0})()'));
  const buttons=evaluate('Array.from(document.querySelectorAll(".sc-commands button"),button=>{const r=button.getBoundingClientRect(),f=document.querySelector(".sc-console").getBoundingClientRect();return {command:button.dataset.scCommand,icon:Number(button.dataset.scIcon),slot:Number(button.dataset.scSlot),name:button.getAttribute("aria-label"),width:Math.round(r.width),height:Math.round(r.height),inside:Math.round(r.top)>=Math.round(f.top)&&Math.round(r.bottom)<=innerHeight,canvas:Boolean(button.querySelector("canvas"))}})');
  for(const [command,icon,slot]of [["move",228,0],["stop",229,1],["attack",230,2]])assert(buttons.some(button=>button.command===command&&button.icon===icon&&button.slot===slot),command);
  assert(buttons.length<=9&&buttons.every(button=>button.name&&button.canvas));
  assert(evaluate('Array.from(document.querySelectorAll(".sc-commands button"),button=>button.textContent.trim()===""&&!button.querySelector(".sc-command-key")).every(Boolean)'),"Command buttons must not overlay shortcut letters on the native artwork");
  const geometry=evaluate('Array.from(document.querySelectorAll(".sc-commands button"),button=>{const c=button.querySelector("canvas").getBoundingClientRect(),r=button.getBoundingClientRect(),pane=document.querySelector(".sc-commands").getBoundingClientRect(),shell=document.querySelector(".sc-shell");return {slot:Number(button.dataset.scSlot),touch:shell.dataset.scInput==="touch",scale:Math.round(parseFloat(getComputedStyle(shell).getPropertyValue("--sc-ui-scale"))*100),paneLeft:Math.round(pane.left*64),paneBottom:Math.round(pane.bottom*64),icon:[c.left,c.top,c.width,c.height].map(v=>Math.round(v*64)),button:[r.left,r.top,r.width,r.height].map(v=>Math.round(v*64))}})');
  for(const item of geometry){const q=value=>Math.floor(value*item.scale*64/100),x=(race==="zerg"?8:13)+item.slot%3*46,bottom=(race==="zerg"?82:85)-Math.floor(item.slot/3)*40,left=item.paneLeft+q(x-5),top=item.paneBottom-q(bottom)-q(40),icon=[left+q(5),top+q(3),q(36),q(34)];assert.deepEqual(item.icon,icon,"Native command frame alignment "+race+" "+item.slot);assert.deepEqual(item.button,item.touch?[left,top,q(46),q(40)]:icon,"Native command hit area "+race+" "+item.slot);}
  const commandArtwork=artwork();
  if(device!=="desktop")assert(buttons.every(button=>button.width>=44&&button.height>=44&&button.inside),"Touch command target is too small or outside the console");
  assert(evaluate('(()=>{const c=document.querySelector(".sc-wireframe"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;return d.some((value,index)=>index%4===3&&value>0)})()'),"Native wireframe was not painted");
  assert(evaluate('(()=>{const c=document.querySelector(".sc-portrait"),d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;return c.width===60&&c.height===56&&d.some((value,index)=>index%4!==3&&value>20)})()'),"Native portrait was not painted");
  assert(evaluate('Math.round(document.querySelector(".sc-portrait-panel").getBoundingClientRect().right)<=Math.round(document.querySelector(".sc-commands").getBoundingClientRect().left)'),"Portrait overlaps the command grid");
  assert(evaluate("document.documentElement.scrollWidth<=innerWidth"));
  browser("screenshot",out+race+"-"+device+".png");
  if(device==="desktop"){
   const target=evaluate('(()=>{const b=document.querySelector("[data-sc-command=move]"),r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,key:b.dataset.scHotkey}})()');
   assert(evaluate('document.querySelector(".sc-command-tooltip").hidden'));
   await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:target.x,y:target.y,button:"none",buttons:0});
   assert(evaluate('(()=>{const t=document.querySelector(".sc-command-tooltip");return !t.hidden&&t.textContent.includes("(M)")})()'),"Hover must show the command shortcut");
   assert.equal(target.key,"m");browser("screenshot",out+race+"-desktop-hover.png");
   await cdp("Input.dispatchMouseEvent",{type:"mouseMoved",x:50,y:50,button:"none",buttons:0});assert(evaluate('document.querySelector(".sc-command-tooltip").hidden'));
  }
  const button=evaluate('(()=>{const r=document.querySelector("[data-sc-command=basic-build]").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await activate(button,device!=="desktop");
  assert.equal(evaluate('Number(document.querySelector("[data-sc-command=cancel-build]").dataset.scSlot)'),8);
  const buildArtwork=artwork();browser("screenshot",out+race+"-"+device+"-build.png");
  browser("press","Escape");assert.equal(evaluate("window.starcraft.inspect().buildMenu"),null);
  report.devices.push({device,race,width,height,buttons:buttons.length,nativeIcons:true,nativePortrait:true,originalSkin:true,filledCommandFrames:true,centeredArtwork:true,commandArtwork,buildArtwork,noShortcutOverlay:true,hoverShortcut:device==="desktop"});console.log(JSON.stringify(report.devices.at(-1)));
 }
 const map=JSON.parse(await readFile(local+"assets/map.json"));
 for(const [device,width,height]of [["desktop",1280,800],["phone",390,844],["narrow-phone",320,740],["phone-landscape",844,390],["pad",1024,768]]){
  browser("set","viewport",String(width),String(height));await cdp("Emulation.setTouchEmulationEnabled",{enabled:device!=="desktop",maxTouchPoints:5});
  const {game,units,destination}=createFormationFixture(map),ids=units.map(unit=>unit.id);evaluate('window.starcraft.restore('+JSON.stringify(game.checkpoint())+')');
  const mini=evaluate('(()=>{const r=document.querySelector(".sc-minimap").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()'),center={x:units.reduce((sum,unit)=>sum+unit.x,0)/units.length,y:units.reduce((sum,unit)=>sum+unit.y,0)/units.length};
  await activate([mini.x+center.x/(128*8192)*mini.width,mini.y+center.y/(96*8192)*mini.height],device!=="desktop");
  const soldiers=evaluate('window.starcraft.inspect().objects.filter(o=>'+JSON.stringify(ids)+'.includes(o.id))'),left=Math.min(...soldiers.map(o=>o.screen[0]))-17,right=Math.max(...soldiers.map(o=>o.screen[0]))+17,top=Math.min(...soldiers.map(o=>o.screen[1]))-17,bottom=Math.max(...soldiers.map(o=>o.screen[1]))+17;
  if(device!=="desktop"){
   await activate(soldiers[0].screen,true);const control=evaluate('(()=>{const r=document.querySelector("[data-sc-action=select]").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await activate(control,true);
   await cdp("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:left,y:top,id:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:right,y:bottom,id:1}]});await cdp("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  }else{
   for(const [type,x,y,buttons]of [["mouseMoved",left,top,0],["mousePressed",left,top,1],["mouseMoved",right,bottom,1],["mouseReleased",right,bottom,0]])await cdp("Input.dispatchMouseEvent",{type,x,y,button:"left",buttons,clickCount:type==="mouseMoved"?0:1});
  }
  assert.equal(evaluate("window.starcraft.inspect().selected.length"),12);
  if(device!=="desktop")assert(evaluate('Array.from(document.querySelectorAll(".sc-unit-list button"),button=>{const r=button.getBoundingClientRect();return Math.round(r.width)>=44&&Math.round(r.height)>=44}).every(Boolean)'),"Touch group target is too small");
  browser("screenshot",out+"selection-"+device+".png");
  const move=beginCommandActivation("move");await activate(move.point,device!=="desktop");await finishCommandActivation(device);
  assert.equal(evaluate("window.starcraft.inspect().mode"),"move","Move icon did not enter target mode");
  await activate([mini.x+destination.x/(128*8192)*mini.width,mini.y+destination.y/(96*8192)*mini.height],device!=="desktop");
  const point=evaluate('(()=>{const s=window.starcraft.inspect();return [('+destination.x+'/256-s.camera.x)*s.camera.zoom+s.battleWidth/2+s.canvasLeft,('+destination.y+'/256-s.camera.y)*s.camera.zoom+s.battleHeight/2+s.canvasTop]})()');await activate(point,device!=="desktop");evaluate("window.starcraft.advance(1500)");
  const before=evaluate('window.starcraft.inspect().objects.filter(o=>'+JSON.stringify(ids)+'.includes(o.id)).map(o=>({id:o.id,x:o.x,y:o.y,order:o.order?.type??null}))');assert(before.every(o=>o.order==="stop"));evaluate("window.starcraft.advance(480)");
  assert.deepEqual(evaluate('window.starcraft.inspect().objects.filter(o=>'+JSON.stringify(ids)+'.includes(o.id)).map(o=>({id:o.id,x:o.x,y:o.y,order:o.order.type}))'),before);
  browser("screenshot",out+"formation-"+device+".png");report.devices.push({device,race:"terran",width,height,formationSoldiers:12,stationaryFrames:480,fixture:true});
 }
 report.passed=true;
}catch(error){report.errors.push(error.stack);try{browser("screenshot",out+"failure.png");report.failureState=evaluate("window.starcraft.inspect()");report.failureCheckpoint=evaluate("window.starcraft.checkpoint()");report.layout=evaluate('Object.fromEntries([".sc-shell",".sc-console",".sc-minimap-panel",".sc-minimap",".sc-command-grid"].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return [s,{x:r.x,y:r.y,width:r.width,height:r.height,style:e.getAttribute("style"),rows:c.gridTemplateRows,columns:c.gridTemplateColumns}]}))');}catch{}}
finally{for(const pending of waiting.values())clearTimeout(pending.timer);socket?.close();try{browser("close");}catch{}server.kill("SIGTERM");await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");}
if(!report.passed){console.error(JSON.stringify(report.errors));process.exitCode=1;}
