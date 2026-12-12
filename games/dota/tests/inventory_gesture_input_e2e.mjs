import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";

const out=new URL("../../../.local/dota/validation/inventory-gesture-input/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,browserObserved:false,simulatedPointerEvents:true,cases:[],trace:[]};

class Node{
 constructor(name,parent=null){
  this.name=name;this.listeners=new Map();this.parent=null;this.children=[];this.dataset={};this.style={};
  this.captures=new Set();this.draws=[];this.attributes={};this.isConnected=true;
  if(parent)parent.append(this);
 }
 append(child){this.children.push(child);child.parent=this;child.isConnected=true;child.ownerDocument=this.ownerDocument;}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(value=>value!==this);this.parent=null;this.isConnected=false;}
 contains(node){return !!node&&(node===this||this.contains(node.parent));}
 matches(selector){
  if(selector===".dota-game")return this.name==="root";
  if(selector===".dota-world")return this.name==="world";
  if(selector===".dota-inventory")return this.name==="bag";
  if(selector.includes("[data-item]"))return this.name==="button"&&this.dataset.item!==undefined&&this.parent?.name==="bag";
  return selector==="button"&&this.name==="button";
 }
 closest(selector){return this.matches(selector)?this:this.parent?.closest(selector)??null;}
 querySelector(selector){
  for(const node of this.children){
   if(node.matches(selector))return node;
   const nested=node.querySelector(selector);if(nested)return nested;
  }
  return null;
 }
 getBoundingClientRect(){return this.box??{left:80,top:100,width:800,height:600,right:880,bottom:700};}
 setAttribute(key,value){this.attributes[key]=value;}
 addEventListener(name,fn,opts){const row={fn,capture:opts===true||!!opts?.capture};if(!this.listeners.has(name))this.listeners.set(name,[]);this.listeners.get(name).push(row);}
 removeEventListener(name,fn){this.listeners.set(name,(this.listeners.get(name)??[]).filter(row=>row.fn!==fn));}
 setPointerCapture(id){this.captures.add(id);}
 hasPointerCapture(id){return this.captures.has(id);}
 releasePointerCapture(id){this.captures.delete(id);emit(this,"lostpointercapture",{pointerId:id});}
 getContext(){return {drawImage:(...args)=>this.draws.push(args),clearRect:()=>{}};}
}

let now=0,serial=0;
const timers=new Map();
function tick(ms){
 now+=ms;
 for(const [id,task]of timers)if(task.at<=now){timers.delete(id);task.fn();}
}
const win=new Node("window"),doc=new Node("document",win),root=new Node("root",doc),world=new Node("world",root),bag=new Node("bag",root);
const ability=new Node("button",root);
Object.assign(win,{setTimeout:(fn,ms)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id;},clearTimeout:id=>timers.delete(id),performance:{now:()=>now}});
Object.assign(doc,{defaultView:win,hidden:false,createElement:name=>new Node(name)});
Object.assign(root,{ownerDocument:doc,offsetWidth:1600,offsetHeight:1200,clientWidth:1600,clientHeight:1200});
globalThis.window=win;globalThis.document=doc;
let hits,held=false,accepted=true,current,buttons,clicks=0;
const source={width:64,height:64},replacement={width:64,height:64};
function emit(node,type,values={}){
 const event={type,target:node,pointerType:"touch",pointerId:1,button:0,isPrimary:true,clientX:610,clientY:605,timeStamp:now,detail:1,
  preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.stopped=true;},stopImmediatePropagation(){this.stopped=true;},...values};
 const path=[];for(let item=node;item;item=item.parent)path.push(item);
 for(const capture of [true,false]){
  for(const target of capture?[...path].reverse():path){
   for(const entry of target.listeners.get(type)??[])if(entry.capture===capture&&!event.stopped)entry.fn(event);
   if(!capture&&target===node&&type==="click"&&!event.stopped&&!event.defaultPrevented)target.onclick?.();
  }
 }
 return event;
}
function repaint(){
 for(const button of bag.children.slice())button.remove();
 buttons=Array.from({length:6},(_,slot)=>{
  const node=new Node("button",bag);node.dataset.item=String(slot);
  const left=596+40*(slot%2),top=588+38*Math.floor(slot/2);
  node.box={left,top,right:left+31,bottom:top+31,width:31,height:31};
  node.onclick=()=>{clicks++;if(held)held=false;};node.badge=new Node("badge",node);
  return node;
 });
}
doc.elementFromPoint=(x,y)=>buttons.find(node=>x>=node.box.left&&x<=node.box.right&&y>=node.box.top&&y<=node.box.bottom)??(y<500?world:ability);
const mouse={pointerType:"mouse",pointerId:22},right={...mouse,button:2};
const point=(x,y)=>({clientX:x,clientY:y});
const canvas=()=>root.children.find(node=>node.className==="dota-carried-item");
const visible=()=>canvas()&&!canvas().hidden&&canvas().style.display!=="none";
const owner=()=>[root,bag].find(value=>value.hasPointerCapture(1));
const handlers={
 active:()=>held,image:()=>current,
 take(slot,x,y){
  hits.push(["take",slot,x,y]);report.trace.push(["take",slot,x,y]);
  if(!accepted)return false;
  held=true;current=source;
  if(owner())emit(buttons[slot],"lostpointercapture");
  repaint();return true;
 },
 place(x,y){hits.push(["place",x,y]);report.trace.push(["place",x,y]);held=false;},
 cancel(){hits.push(["cancel"]);report.trace.push(["cancel"]);held=false;},
};
try{
 const module=new URL("../web/inventory-gestures.mjs",import.meta.url);
 const {bindInventoryGestures}=await import(module);
 report.sourceSha256=createHash("sha256").update(await readFile(module)).digest("hex");
 repaint();hits=[];
 const gestures=bindInventoryGestures(root,handlers);
 function finish(name){
  gestures.reset();tick(1000);
  assert(!held&&!visible()&&!owner()&&!timers.size,name);
  hits=[];clicks=0;report.cases.push(name);
 }
 function longPress(){
  emit(buttons[0].badge,"pointerdown");tick(449);assert(!held);
  tick(1);assert(held&&owner()&&visible(),"long press must use stable pointer capture");
 }
 assert(!visible());
 for(const type of ["pointerdown","pointerup","click"])assert(!emit(buttons[0],type,mouse).defaultPrevented);
 assert.equal(clicks,1);assert.deepEqual(hits,[]);
 emit(buttons[0].badge,"pointerdown",right);emit(buttons[0],"contextmenu",right);emit(buttons[0],"pointerup",right);
 assert.deepEqual(hits,[["take",0,610,605]]);assert(visible());
 emit(buttons[0],"blur");
 assert(held&&visible(),"HUD button blur must not cancel carry");
 assert.equal(canvas().style.pointerEvents,"none");
 assert.equal(canvas().width,64);assert.equal(canvas().height,64);
 assert.equal(canvas().draws.at(-1)[0],source);
 assert(parseFloat(canvas().style.width)>=48&&parseFloat(canvas().style.width)<=64);
 assert.equal(canvas().style.width,canvas().style.height);
 const position=()=>[canvas().style.left,canvas().style.top,canvas().style.transform];
 const first=position();emit(world,"pointermove",{...mouse,...point(350,240)});assert.notDeepEqual(position(),first);
 const moved=position();gestures.update(540,280);assert.deepEqual(position(),moved);
 assert.equal(canvas().draws.length,1);
 doc.pointerLockElement=world;gestures.update(280,180);const virtual=position();
 emit(world,"pointermove",{...mouse,...point(780,290)});assert.deepEqual(position(),virtual);
 doc.pointerLockElement=null;
 current=replacement;gestures.refresh();assert.equal(canvas().draws.at(-1)[0],replacement);
 current=null;gestures.refresh();assert(!visible());
 current=source;gestures.refresh();assert(visible());
 assert(emit(world,"pointerdown",right).defaultPrevented);assert(!held&&!visible());
 assert(!emit(world,"pointerdown",right).defaultPrevented);assert.equal(hits.length,2);
 finish("right-press-on-replaced-button-icon-follow-and-locked-logical-coordinates");
 buttons[0].disabled=true;emit(buttons[0],"pointerdown",right);buttons[0].disabled=false;
 buttons[0].dataset.item="6";emit(buttons[0],"pointerdown",right);buttons[0].dataset.item="0";
 emit(ability,"pointerdown",right);assert.deepEqual(hits,[]);
 accepted=false;emit(buttons[0],"pointerdown",right);assert(!visible());
 emit(buttons[0],"pointerdown");tick(450);emit(owner()??buttons[0],"pointerup");emit(buttons[0],"click");
 assert(!clicks&&!visible());accepted=true;
 finish("reject-disabled-invalid-and-unavailable-items");
 emit(buttons[0],"pointerdown");tick(449);emit(buttons[0],"pointerup");emit(buttons[0],"click");tick(20);
 assert.equal(clicks,1);assert.deepEqual(hits,[]);
 longPress();emit(owner(),"pointerup");assert(held);
 assert(emit(buttons[0],"click").defaultPrevented);assert.equal(clicks,1);
 const next=point(648,605);
 emit(buttons[1],"pointerdown",next);emit(buttons[1],"pointerup",next);emit(buttons[1],"click",next);
 assert.equal(clicks,2);assert(!held);gestures.refresh();assert(!visible());
 finish("449ms-tap-450ms-hold-synthetic-click-filter-and-next-natural-tap");
 longPress();emit(owner(),"pointerup");
 assert(emit(buttons[0],"click",mouse).defaultPrevented);
 assert(!clicks&&held);
 for(const type of ["pointerdown","pointerup","click"])assert(!emit(buttons[1],type,{...mouse,...next}).defaultPrevented);
 assert.equal(clicks,1);assert(!held);
 finish("compatibility-mouse-click-without-new-down-and-real-PC-click");
 for(const [name,x,y]of [["slot",650,605],["battlefield",420,320]]){
  longPress();
  const capture=owner();
  emit(capture,"pointermove",point(x-1,y+2));emit(capture,"pointerup",point(x,y));
  assert.deepEqual(hits,[["take",0,610,605],["place",x,y]]);
  assert(!owner()&&!held&&!visible());
  emit(buttons[1],"click",{...point(x,y),pointerType:"",sourceCapabilities:{firesTouchEvents:true}});
  assert.equal(clicks,0);
  finish("hold-repaint-drag-release-on-"+name);
 }
 longPress();emit(owner(),"pointermove",point(480,300));emit(owner(),"pointerup",point(611,604));
 assert.equal(hits.length,1);assert(held);
 finish("drag-back-to-source-does-not-place");
 for(const [name,x,y]of [["other-hud",530,610],["outside-game",51,220]]){
  longPress();emit(owner(),"pointerup",point(x,y));assert(!hits.some(entry=>entry[0]==="place"));
  finish("no-placement-"+name);
 }
 emit(buttons[0].badge,"pointerdown");tick(430);emit(buttons[0],"lostpointercapture");tick(50);
 assert(!held&&!hits.length);
 finish("implicit-capture-interrupted-before-long-press");
 emit(buttons[0],"pointerdown");emit(buttons[0],"pointermove",point(648,606));tick(500);emit(buttons[0],"pointerup",point(648,606));emit(buttons[0],"click");
 assert.deepEqual(hits,[]);assert.equal(clicks,0);
 emit(buttons[0],"pointerdown");repaint();tick(500);emit(buttons[0],"pointerup");emit(buttons[0],"click");assert(!clicks&&!held);
 finish("movement-before-threshold-or-replaced-source-cancels-use");
 for(const stage of ["pending","held"]){
  if(stage==="held")longPress();else emit(buttons[0],"pointerdown");
  emit(buttons[1],"pointerdown",{pointerId:2,isPrimary:false});tick(500);
  emit(buttons[1],"pointerup",{pointerId:2});emit(owner()??buttons[0],"pointerup");
  emit(buttons[0],"click");emit(buttons[1],"click",{pointerId:2});
  assert(!held&&!clicks&&!hits.some(entry=>entry[0]==="place"));
  finish("multitouch-aborts-"+stage);
 }
 for(const type of ["pointercancel","lostpointercapture","blur","pagehide","orientationchange","resize","visibilitychange"]){
  longPress();
  if(type.startsWith("pointer")||type==="lostpointercapture")emit(owner(),type);
  else if(type==="visibilitychange"){doc.hidden=true;emit(doc,type);doc.hidden=false;}
  else emit(win,type);
  assert.deepEqual(hits.slice(-1),[["cancel"]],type);assert(!held&&!visible()&&!owner());
  finish("interrupt-"+type);
 }
 emit(world,"pointerdown");assert(!emit(world,"pointerdown",{pointerId:2,isPrimary:false}).stopped);
 emit(world,"pointerup",{pointerId:2});emit(world,"pointerup");assert(!hits.length);
 const pen={pointerType:"pen"};emit(buttons[0],"pointerdown",pen);tick(450);assert(held);
 held=false;gestures.refresh();assert(!visible());
 emit(owner()??buttons[0],"pointerup",{...point(444,320),...pen});assert.equal(hits.length,1);
 finish("world-pinch-pass-through-and-external-carry-cancellation");
 emit(buttons[0],"pointerdown");gestures.destroy();gestures.destroy();tick(900);
 assert(!held&&!canvas()&&!timers.size&&!hits.length);
 for(const node of [root,win,doc,bag])for(const list of node.listeners.values())assert.equal(list.length,0);
 report.cases.push("destroy-releases-capture-timer-canvas-and-listeners");
 report.passed=true;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,groups:report.cases.length}));
