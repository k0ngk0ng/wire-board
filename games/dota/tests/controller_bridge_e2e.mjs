import assert from "node:assert/strict";
import {createRequire}from "node:module";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {fileURLToPath}from "node:url";
import vm from "node:vm";

const root=new URL("../../../",import.meta.url);
const out=new URL(".local/dota/validation/controller-bridge/",root);
const require=createRequire(new URL("web/package.json",root));
const {build}=require("esbuild");
const report={passed:false,simulatedGamepad:true,browserObserved:false,cases:[]};
await mkdir(out,{recursive:true});

class Events{
 constructor(){this.listeners=new Map();}
 addEventListener(kind,fn){if(!this.listeners.has(kind))this.listeners.set(kind,new Set());this.listeners.get(kind).add(fn);}
 removeEventListener(kind,fn){this.listeners.get(kind)?.delete(fn);}
 fire(kind,event={}){for(const fn of [...this.listeners.get(kind)??[]])fn(event);}
 dispatchEvent(event){this.fire(event.type,event);}
 count(){return [...this.listeners.values()].reduce((a,b)=>a+b.size,0);}
}
class Element{
 constructor(tag){this.tag=tag;this.dataset={};}
 closest(query){return query.includes(this.tag)?this:null;}
 getClientRects(){return [{}];}
 contains(target){return target===this;}
}
function page(){
 const value=new Events();
 value.body=new Element("body");value.activeElement=value.body;value.hidden=false;value.focused=true;
 value.hasFocus=()=>value.focused;value.querySelectorAll=()=>value.modal?[new Element("dialog")]:[];
 return value;
}
const host=new Events(),child=new Events(),outer=page(),inner=page();
const origin="https://fixture.test",channel="dota-test";
inner.body.dataset={dotaParentOrigin:origin,dotaChannel:channel};
host.document=outer;child.document=inner;host.postMessage=()=>{};
const iframe=new Element("iframe");iframe.contentWindow=child;iframe.contentDocument=inner;
let frame=0,now=0,pads=[],allowed=true,loads=0;
const frames=new Map();
function tick(){
 now+=17;
 const tasks=[...frames.values()];frames.clear();
 for(const task of tasks)task(now);
}
function key(code,options={}){
 const event={target:outer.activeElement,code,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;},...options};
 host.fire("keydown",event);return event;
}
const up=code=>host.fire("keyup",{code});
const settle=()=>new Promise(resolve=>setImmediate(resolve));
const scope={structuredClone,Element,HTMLElement:Element,CustomEvent,performance:{now:()=>now},setTimeout,clearTimeout,console,
 requestAnimationFrame:fn=>{frames.set(++frame,fn);return frame;},cancelAnimationFrame:id=>frames.delete(id),navigator:{getGamepads:()=>pads}};
async function moduleAt(name,context){
 const entry=fileURLToPath(new URL("../web/"+name,import.meta.url));
 const built=await build({entryPoints:[entry],bundle:true,write:false,format:"cjs",target:"es2022",platform:"browser"});
 const module={exports:{}};
 vm.runInNewContext(built.outputFiles[0].text,{...scope,...context,module,exports:module.exports});
 return module.exports;
}
const profile={revision:1,turboHz:10,keyboard:Object.fromEntries(["item","skill"].flatMap(prefix=>Array.from({length:6},(_,i)=>[prefix+(i+1),prefix==="item"?"Numpad"+(i+1):""]))),keyboardAlt:{item1:["KeyQ"],skill2:["Digit2"]}};
const model={id:"game:dota",layout:"game",name:"DotA",buttons:Object.keys(profile.keyboard).map(id=>({id,label:id})),defaults:profile,standardGamepad:{skill1:[{type:"button",index:0}]}};
const settings={models:[model],profiles:{"game:dota":profile}};
function message(type,value,override={}){
 child.fire("message",{origin,source:host,data:{dota:channel,type,value},...override});
}
const updates=[],actions=[];
const deliver=(type,value)=>message(type,structuredClone(value));
const change=(userId,revision,keyboard,model="game:dota")=>host.fire("controller-settings-changed",{detail:{userId,model,profile:{...profile,revision,keyboard:{...profile.keyboard,...keyboard},keyboardAlt:{}}}});
try{
 const {createControllerBridge}=await moduleAt("controller-bridge.ts",{window:host,document:outer});
 await moduleAt("platform-bootstrap.mjs",{window:child,parent:host,document:inner});
 const platform=child.dotaPlatform;
 assert.equal(platform.bindings,undefined);assert(platform.inputBlocked());
 child.addEventListener("dota-bindings-change",()=>updates.push(structuredClone(platform.bindings)));
 child.addEventListener("dota-controller-action",event=>actions.push({detail:event.detail,modifiers:platform.controllerModifiers()}));
 message("enabled",true);
 const options={userId:"alice",frame:()=>iframe,enabled:()=>allowed,send:deliver};
 const pending=[];
 const load=()=>{loads++;return new Promise(resolve=>pending.push(resolve));};
 const guest=createControllerBridge({...options,userId:"",load});
 guest.dispose();assert.equal(loads,0);
 const old=createControllerBridge({...options,load});
 old.dispose();
 const current=createControllerBridge({...options,load});
 await settle();assert.equal(loads,1);
 change("bob",8,{item1:"KeyM"});change("alice",9,{item1:"KeyR"},"game:other");
 pending.shift()(settings);await settle();
 assert.deepEqual(Object.keys(platform.bindings).sort(),["keyboard","keyboardAlt"]);
 assert.equal(platform.bindings.keyboard.skill1,"");
 assert.equal(platform.bindings.keyboardAlt.item1[0],"KeyQ");
 report.cases.push("one-inflight-request-guest-suppression-and-filtered-profile");
 message("bindings",null,{origin:"https://other.test"});
 message("bindings",null,{source:{}});
 message("bindings",null,{data:{dota:"stale",type:"bindings"}});
 assert.equal(platform.bindings.keyboard.item1,"Numpad1");
 message("controller-action",{action:"skill7"});
 assert.equal(actions.length,0);
 const hit=key("KeyQ",{shiftKey:true});assert(hit.stopped&&hit.defaultPrevented);
 key("KeyQ",{repeat:true});key("Numpad1");up("KeyQ");up("Numpad1");
 assert.deepEqual(actions.map(entry=>entry.detail),["item1"]);assert.equal(actions[0].modifiers.shift,true);
 assert(!platform.controllerModifiers().shift);
 for(const options of [{isComposing:true},{ctrlKey:true},{altKey:true},{metaKey:true},{defaultPrevented:true}])assert(!key("Digit2",options).stopped);
 key("Digit2");up("Digit2");assert.equal(actions.at(-1).detail,"skill2");
 report.cases.push("origin-channel-keyboard-edge-alternates-and-modifier-protection");
 change("alice",4,{item1:"",skill3:"KeyH"});
 change("alice",2,{item1:"KeyR"});
 change("bob",6,{item1:"KeyR"});
 assert.equal(platform.bindings.keyboard.item1,"");
 assert.equal(Object.keys(platform.bindings.keyboardAlt).length,0);
 assert(!key("KeyQ").stopped&&!key("Numpad1").stopped);
 key("KeyH");up("KeyH");assert.equal(actions.at(-1).detail,"skill3");
 outer.modal=true;tick();assert(platform.inputBlocked());assert(!key("KeyH").stopped);
 outer.modal=false;outer.activeElement=new Element("input");assert(platform.inputBlocked());assert(!key("KeyH").stopped);
 outer.activeElement=iframe;inner.activeElement=new Element("textarea");assert(platform.inputBlocked());
 inner.activeElement=inner.body;assert(!platform.inputBlocked());assert(!key("KeyH").stopped);
 const pad={index:3,connected:true,id:"virtual",mapping:"standard",buttons:[{pressed:true,value:1}],axes:[]};
 const press=value=>{pad.buttons[0]={pressed:value,value:Number(value)};tick();};
 pads=[null,null,null,pad];host.fire("blur");tick();assert.equal(actions.length,3);
 press(false);press(true);press(true);assert.equal(actions.length,4);assert.equal(actions.at(-1).detail,"skill1");
 outer.modal=true;tick();outer.modal=false;tick();assert.equal(actions.length,4);
 press(false);press(true);assert.equal(actions.length,5);
 allowed=false;tick();allowed=true;tick();assert.equal(actions.length,5);
 outer.hidden=true;outer.fire("visibilitychange");tick();outer.hidden=false;tick();assert.equal(actions.length,5);
 pads=[];tick();pads=[null,null,null,pad];tick();assert.equal(actions.length,5);
 press(false);press(true);assert.equal(actions.length,6);
 report.cases.push("same-user-clear-live-rebind-iframe-focus-modal-rearm-and-disconnect");
 const rawPad={index:7,connected:true,id:"custom",mapping:"",buttons:[],axes:[0]};
 pads=[rawPad];tick();rawPad.axes[0]=1;tick();
 assert.equal(actions.length,6);
 const custom={...profile,revision:6,gamepadDevice:"raw:custom",gamepads:{"raw:custom":{deadzone:0.4,bindings:{item6:[{type:"axis",index:0,direction:1}]}}}};
 host.fire("controller-settings-changed",{detail:{userId:"alice",model:"game:dota",profile:custom}});
 tick();assert.equal(actions.length,6);
 rawPad.axes[0]=0;tick();rawPad.axes[0]=0.5;tick();assert.equal(actions.at(-1).detail,"item6");
 rawPad.axes[0]=0.3;tick();rawPad.axes[0]=0.5;tick();assert.equal(actions.length,7);
 outer.activeElement=outer.body;key("Numpad6");rawPad.axes[0]=0;tick();assert.equal(actions.length,7);
 up("Numpad6");key("Numpad6");up("Numpad6");assert.equal(actions.length,8);
 key("ShiftLeft",{shiftKey:true});rawPad.axes[0]=0.8;tick();
 assert.equal(actions.at(-1).modifiers.shift,true);
 up("ShiftLeft");rawPad.axes[0]=0;tick();rawPad.axes[0]=0.8;tick();
 assert.equal(actions.at(-1).modifiers.shift,false);assert.equal(actions.length,10);
 message("enabled",false);message("controller-action",{action:"item2"});assert.equal(actions.length,10);
 message("enabled",true);outer.focused=false;host.fire("blur");tick();assert(platform.inputBlocked());
 outer.focused=true;host.fire("focus");tick();assert(!platform.inputBlocked());
 report.cases.push("nonstandard-axis-neutral-and-hysteresis-merged-with-parent-keyboard");
 current.dispose();assert.equal(platform.bindings,undefined);
 const slow=createControllerBridge({...options,load});await settle();slow.dispose();
 const next=createControllerBridge({...options,userId:"bob",load});await settle();
 assert.equal(loads,3);
 change("bob",8,{item2:"KeyU"});
 pending.pop()(settings);pending.pop()(settings);await settle();
 assert.equal(platform.bindings.keyboard.item2,"KeyU");
 assert.equal(platform.bindings.keyboard.skill3,"");
 next.dispose();
 assert.equal(platform.bindings,undefined);
 const wrong=createControllerBridge({...options,load:async()=>({...settings,models:[{...model,layout:"navigation"}]})});
 await settle();assert.equal(platform.bindings,undefined);assert.equal(frames.size,0);
 wrong.dispose();
 const failed=createControllerBridge({...options,load:async()=>{throw Error("settings unavailable");}});
 await settle();assert.equal(platform.bindings,undefined);assert(!key("KeyQ").stopped);
 failed.dispose();
 report.cases.push("wrong-layout-or-unavailable-api-leaves-native-controls-intact");
 assert.equal(host.count(),0);assert.equal(outer.count(),0);assert.equal(frames.size,0);
 assert(updates.length>=3);
 report.cases.push("late-user-and-revision-ordering-disposal");
 report.passed=true;
 report.actions=actions;
 report.loads=loads;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:true,cases:report.cases.length}));
