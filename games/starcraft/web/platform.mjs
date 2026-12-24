import {createElement,useLayoutEffect,useRef,useState,useCallback} from "react";
import {createRoot} from "react-dom/client";
import {createPortal} from "react-dom";
import {GameFullscreen} from "../../../web/src/ui/room-fullscreen.tsx";
import {GameAudio} from "../../../web/src/audio.ts";
import {readAudioPreferences} from "../../../web/src/audio-preferences.ts";
import {SoundControls} from "../../../web/src/ui/sound-controls.tsx";
import {installRuntime,suspendAudio} from "./runtime.mjs";

const shell=document.querySelector(".sc-shell"),actions=document.querySelector(".sc-top-actions"),host=document.createElement("div");
host.className="sc-platform";shell.remove();document.body.append(host);
const engine=new GameAudio(),audio=engine.channel("starcraft-development");
installRuntime({audio,get enabled(){return engine.enabled;}});
function gameContent(){
 const target=useRef(null);
 useLayoutEffect(()=>{target.current.append(shell);void import("./board.mjs");},[]);
 return createElement("div",{className:"sc-stage-root",ref:target});
}
function gamePage(){
 const [preferences,setPreferences]=useState(readAudioPreferences);
 const fullscreen=useRef(null),[ready,setReady]=useState(false),[active,setActive]=useState(false);
 const onReadyChange=useCallback(()=>{},[]);
 useLayoutEffect(()=>{engine.setEnabled(preferences.enabled);engine.setVolume(preferences.volume);if(!engine.enabled)suspendAudio();try{localStorage.setItem("wb_sound",preferences.enabled?"on":"off");localStorage.setItem("wb_volume",String(preferences.volume));}catch{}},[preferences]);
 useLayoutEffect(()=>{
  engine.mount();const unlock=()=>{void engine.unlock();},sync=()=>setPreferences(readAudioPreferences()),hide=()=>{if(document.hidden)audio.stop();};
  document.addEventListener("pointerdown",unlock,true);document.addEventListener("keydown",unlock,true);document.addEventListener("visibilitychange",hide);window.addEventListener("storage",sync);
  return ()=>{document.removeEventListener("pointerdown",unlock,true);document.removeEventListener("keydown",unlock,true);document.removeEventListener("visibilitychange",hide);window.removeEventListener("storage",sync);engine.dispose();};
 },[]);
 useLayoutEffect(()=>{
  const update=()=>{setReady(shell.dataset.scReady==="true");setActive(Boolean(host.querySelector("[data-room-fullscreen]")));};
  const observer=new MutationObserver(update);
  observer.observe(host,{attributes:true,subtree:true,attributeFilter:["data-sc-ready","data-room-fullscreen"]});
  update();
  return ()=>observer.disconnect();
 },[]);
 const button=createElement("button",{"data-sc-fullscreen":true,"aria-label":"全屏","aria-pressed":active,hidden:active,disabled:!ready,onClick:()=>{shell.querySelector(".sc-help").close();void fullscreen.current?.enter();}},"⛶");
 const sound=createElement(SoundControls,{portalTarget:shell.querySelector(".sc-help"),enabled:preferences.enabled,volume:preferences.volume,onVolume:volume=>setPreferences(value=>({...value,volume})),onMute:()=>setPreferences(value=>({...value,enabled:!value.enabled})),onPreview:async()=>await engine.play("preview")?"音效已播放":"请先点击页面后重试"});
 return createElement(GameFullscreen,{ref:fullscreen,scope:"starcraft-development",enabled:ready,toolbarOverlay:true,onReadyChange},createElement(gameContent),createPortal(createElement("div",{className:"sc-platform-actions"},button,sound),actions));
}
createRoot(host).render(createElement(gamePage));
