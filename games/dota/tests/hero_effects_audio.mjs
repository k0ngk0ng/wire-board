import {GameAudio}from "../../../web/src/audio.ts";
import {createDotaAudioBridge}from "../web/board.tsx";

export function createHeroEffectsAudio(root){
 const audio=new GameAudio(),errors=[];audio.mount();const port=audio.channel("dota-hero-effects");let prepared=0,unlocked=false;const bridge=createDotaAudioBridge(()=>port,"hero-effects",count=>{prepared=count;}),unlock=()=>{void audio.unlock().then(ready=>{unlocked=ready;}).catch(error=>errors.push(String(error)));};
 root.addEventListener("pointerdown",unlock,{capture:true});window.addEventListener("pagehide",()=>{root.removeEventListener("pointerdown",unlock,true);audio.dispose();},{once:true});
 return {platform:{prepareSound:async(key,source)=>(await bridge.handle("sound-register",{key,source}))?.ready===true,send:(type,value)=>bridge.handle(type,value)},inspect(){return {prepared,unlocked,errors:[...errors],media:[...document.querySelectorAll("audio[data-platform-spatial]")].map(media=>({paused:media.paused,muted:media.muted,readyState:media.readyState,currentTimeMs:Math.round(media.currentTime*1000),volumeMillionths:Math.round(media.volume*1000000),voices:JSON.parse(media.dataset.spatialVoices??"[]").map(voice=>({key:voice.key,source:voice.source,gainMillionths:Math.round((voice.gain??0)*1000000),pitchMilli:voice.pitchMilli,group:voice.group,started:voice.started}))}))};}};
}
