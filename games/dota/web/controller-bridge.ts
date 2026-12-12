import {actionsForKey,KeyboardController,mappedModifiersAllowed}from "../../../web/src/controllers/input";
import type {ControllerModel,ControllerProfile,ControllerSettingsData}from "../../../web/src/controllers/input";
import {PhysicalController,mergeLogicalButtons}from "../../../web/src/controllers/gamepad";
import type {GameControllerBindings}from "../../../web/src/game-api/module";

const modelId="game:dota";
const requests=new Map<string,Promise<ControllerSettingsData>>();
const editor='input,textarea,select,[contenteditable]:not([contenteditable="false"])';
export const dotaAction=(value:unknown):value is string=>typeof value==="string"&&/^(item|skill)[1-6]$/.test(value);

export function documentBlocked(doc:Document){
 if(doc.hidden||doc.activeElement?.closest(editor))return true;
 return [...doc.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"]')].some(node=>node.getClientRects().length&&!node.closest("[inert]"));
}

type BridgeOptions={
 userId:string;
 frame:()=>HTMLIFrameElement|null;
 enabled:()=>boolean;
 load:()=>Promise<ControllerSettingsData>;
 send:(type:string,value?:unknown)=>void;
};

function settings(userId:string,load:BridgeOptions["load"]){
 let pending=requests.get(userId);
 if(!pending){
  pending=load().finally(()=>requests.delete(userId));
  requests.set(userId,pending);
 }
 return pending;
}

export function createControllerBridge({userId,frame,enabled,load,send}:BridgeOptions){
 let live=true,animation=0,focusChanged=false,shift=false;
 let keyboard:KeyboardController|undefined,physical:PhysicalController|undefined;
 let profile:ControllerProfile|undefined,model:ControllerModel|undefined;
 let bindings:GameControllerBindings|undefined;
 let held=new Set<string>();
 const clear=()=>{
  keyboard?.clear();physical?.clear();held.clear();shift=false;
 };
 const blocked=()=>{
  const target=frame();
  return !live||!target||!enabled()||!document.hasFocus()||documentBlocked(document)||Boolean(target.contentDocument&&documentBlocked(target.contentDocument));
 };
 const sample=(at:number,event?:KeyboardEvent)=>{
  if(!profile||!model||!keyboard||blocked()){clear();return;}
  if(focusChanged){
   physical?.dispose();
   physical=new PhysicalController(profile,model);
   focusChanged=false;
  }
  if(document.activeElement===frame())keyboard.clear();
  const pressed=mergeLogicalButtons(keyboard.sample(at),physical?.sample(at)??[]);
  for(const action of pressed)if(dotaAction(action)&&!held.has(action)){
   send("controller-action",{action,shift,ctrl:!!event?.ctrlKey,alt:!!event?.altKey,meta:!!event?.metaKey});
  }
  held=pressed;
 };
 const tick=(at:number)=>{
  if(!live)return;
  sample(at);
  animation=requestAnimationFrame(tick);
 };
 const down=(event:KeyboardEvent)=>{
  if(!profile||!keyboard||event.defaultPrevented||event.isComposing||blocked()||document.activeElement===frame())return;
  if(event.target instanceof Element&&event.target.closest(editor+",button,a[href]"))return;
  shift=event.shiftKey;
  if(!mappedModifiersAllowed(profile,event,false,code=>keyboard!.heldKey(code)))return;
  if(!actionsForKey(profile,event.code).some(dotaAction))return;
  event.preventDefault();event.stopImmediatePropagation();
  keyboard.press(event.code,performance.now(),event.repeat);
  sample(performance.now(),event);
 };
 const up=(event:KeyboardEvent)=>{
  shift=event.shiftKey;
  if(!keyboard?.heldKey(event.code))return;
  keyboard.release(event.code);
  sample(performance.now(),event);
 };
 const blur=()=>{focusChanged=true;clear();};
 const focusIn=()=>{if(blocked())clear();else if(document.activeElement===frame())keyboard?.clear();};
 const configure=(next:ControllerProfile)=>{
  if(!live||!next?.keyboard||!Number.isSafeInteger(next.revision)||profile&&next.revision<profile.revision)return;
  profile=next;
  if(!model)return;
  clear();
  if(keyboard)keyboard.configure(next);
  else keyboard=new KeyboardController(next,model.turboTargets??{});
  if(physical)physical.configure(next);
  else physical=new PhysicalController(next,model);
  bindings={keyboard:{...next.keyboard},keyboardAlt:structuredClone(next.keyboardAlt??{})};
  send("bindings",bindings);
 };
 const changed=(event:Event)=>{
  const change=(event as CustomEvent).detail;
  if(change?.userId===userId&&change.model===modelId)configure(change.profile);
 };
 if(userId){
  window.addEventListener("controller-settings-changed",changed);
  void settings(userId,load).then(result=>{
   if(!live)return;
   model=result.models.find(value=>value.id===modelId&&value.layout==="game");
   if(!model)return;
   const saved=result.profiles[modelId];
   if(profile||saved)configure(profile&&(!saved||profile.revision>=saved.revision)?profile:saved);
   window.addEventListener("keydown",down,true);
   window.addEventListener("keyup",up,true);
   window.addEventListener("blur",blur);
   document.addEventListener("visibilitychange",clear);
   document.addEventListener("focusin",focusIn);
   animation=requestAnimationFrame(tick);
  }).catch(()=>{});
 }
 return {
  get bindings(){return bindings;},
  dispose(){
   if(!live)return;
   live=false;cancelAnimationFrame(animation);
   window.removeEventListener("controller-settings-changed",changed);
   window.removeEventListener("keydown",down,true);
   window.removeEventListener("keyup",up,true);
   window.removeEventListener("blur",blur);
   document.removeEventListener("visibilitychange",clear);
   document.removeEventListener("focusin",focusIn);
   clear();physical?.dispose();
   if(bindings){bindings=undefined;send("bindings",undefined);}
  },
 };
}
