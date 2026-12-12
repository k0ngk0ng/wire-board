import {documentBlocked,dotaAction}from "./controller-bridge.ts";

const id=document.body.dataset.dotaChannel;
const hostOrigin=document.body.dataset.dotaParentOrigin;
const queue=[];
const soundPreparations=new Map();
let listener,configured=false;
let modifiers={shift:false,ctrl:false,alt:false,meta:false};
window.dotaPlatform={
 manifestURL:"",
 bindings:undefined,
 inputBlocked(){
  try{return !this.enabled||!parent.document.hasFocus()||documentBlocked(parent.document)||documentBlocked(document);}
  catch{return true;}
 },
 controllerModifiers(){return modifiers;},
 send(type,value){parent.postMessage({dota:id,type,value},hostOrigin);},
 listen(callback){listener=callback;while(queue.length)callback(queue.shift());},
 blocked(){return !window.dotaPlatform.enabled;},
 prepareSound(key,source){
  if(soundPreparations.has(key))return soundPreparations.get(key).promise;
  let resolve;const promise=new Promise(done=>{resolve=done;});
  const timeout=setTimeout(()=>{resolve(false);soundPreparations.delete(key);},30000);
  soundPreparations.set(key,{promise,resolve,timeout});window.dotaPlatform.send("sound-register",{key,source});return promise;
 },
};
window.addEventListener("message",event=>{
 if(event.source!==parent||event.origin!==hostOrigin||event.data?.dota!==id)return;
 const message=event.data;
 if(message.type==="bindings"){
  window.dotaPlatform.bindings=message.value;
  window.dispatchEvent(new CustomEvent("dota-bindings-change"));return;
 }
 if(message.type==="controller-action"){
  const value=message.value;
  if(!dotaAction(value?.action)||window.dotaPlatform.inputBlocked())return;
  const previous=modifiers;
  modifiers={shift:!!value.shift,ctrl:!!value.ctrl,alt:!!value.alt,meta:!!value.meta};
  try{window.dispatchEvent(new CustomEvent("dota-controller-action",{detail:value.action}));}
  finally{modifiers=previous;}
  return;
 }
 if(message.type==="sound-prepared"){
  const task=soundPreparations.get(message.value?.key);
  if(task){clearTimeout(task.timeout);task.resolve(message.value.ready===true);}return;
 }
 if(message.type==="config"){
  if(configured)return;configured=true;
  Object.assign(window.dotaPlatform,message.value);
  import(message.value.manifest.runtime.js.url).catch(error=>window.dotaPlatform.send("error",String(error)));
  return;
 }
 if(message.type==="enabled"){window.dotaPlatform.enabled=message.value;return;}
 if(listener)listener(message);else queue.push(message);
});
window.dotaPlatform.send("hello");
