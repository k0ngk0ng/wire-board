import {useEffect,useRef,useState}from "react";
import type {BoardProps,GameAudioPort}from "../../../web/src/game-api/module";
import {normalizeSpatialOptions,spatialListenerValid}from "../../../web/src/audio-spatial";
import type {SpatialOptions,SpatialListener}from "../../../web/src/audio-spatial";
import {api}from "../../../web/src/ui/board-host";
import html from "./index.html?raw";
import "./platform.css";
import {deliveryManifest}from "./delivery";
import {DotaSoundBank}from "./sound-bank";
import {createControllerBridge}from "./controller-bridge";
import {dotaViewsSince,type DotaView}from "./stream-delta";

type SoundMessage={key?:unknown;source?:unknown;longClip?:unknown;sequence?:unknown;loop?:unknown;token?:unknown;volumeMilli?:unknown;pitchMilli?:unknown;group?:unknown;volumeBasisPoints?:unknown;spatial?:unknown;listener?:unknown};

export function createDotaAudioBridge(audio:()=>GameAudioPort,epoch:string,onPrepared:(count:number)=>void=()=>{}){
 const sounds=new DotaSoundBank(),preparations=new Map<string,Promise<boolean>>(),loops=new Set<string>();let prepared=0,lastSequence=0;
 return {
  async handle(type:string,input:unknown){
   const value=(input&&typeof input==="object"?input:{}) as SoundMessage;
   if(type==="sound-register"){
    if(!sounds.register(value))return {key:value.key,ready:false};const key=value.key as string,source=value.source as string;let preparation=preparations.get(key);
    if(!preparation){preparation=audio().prepare([source]).then(ready=>{if(ready)onPrepared(++prepared);return ready;});preparations.set(key,preparation);}return {key,ready:await preparation};
   }
   if(type==="sound-listener"){const listener=value.listener as SpatialListener;if(!spatialListenerValid(listener))return false;audio().spatialListener(listener);return true;}
   if(type==="sound-volume-group")return typeof value.group==="string"&&typeof value.volumeBasisPoints==="number"&&audio().volumeGroup(value.group,value.volumeBasisPoints);
   if(type==="sound-clear"){loops.clear();audio().stop();return true;}
   if(type==="sound-stop"){if(typeof value.token!=="string"||!loops.delete(value.token))return false;audio().stopLoop("dota-loop:"+value.token);return true;}
   if(type!=="sound")return false;const source=sounds.get(String(value.key));
   if(!source||!Number.isSafeInteger(value.sequence)||typeof value.sequence!=="number"||value.sequence<=lastSequence||value.pitchMilli!==undefined&&(typeof value.pitchMilli!=="number"||!Number.isSafeInteger(value.pitchMilli)||value.pitchMilli<250||value.pitchMilli>4000)||value.group!==undefined&&(typeof value.group!=="string"||!/^[a-zA-Z0-9:_-]{1,64}$/.test(value.group)))return false;
   lastSequence=value.sequence;const playbackID=epoch+":"+value.sequence,pitchMilli=value.pitchMilli as number|undefined,group=value.group as string|undefined;
   if(value.loop){if(typeof value.token!=="string"||!/^[a-zA-Z0-9:_-]{1,128}$/.test(value.token)||typeof value.volumeMilli!=="number"||!Number.isSafeInteger(value.volumeMilli)||value.volumeMilli<0||value.volumeMilli>1000||!loops.has(value.token)&&loops.size>=16)return false;loops.add(value.token);return audio().loop("dota-loop:"+value.token,[source],{volume:value.volumeMilli/1000,pitchMilli,group});}
   if(value.spatial){if(typeof value.spatial!=="object"||Array.isArray(value.spatial))return false;const options=normalizeSpatialOptions({...value.spatial as SpatialOptions,playbackID,pitchMilli,group});return options?audio().spatial("dota:"+value.key,[source],options):false;}
   const volume=value.volumeMilli===undefined?1:typeof value.volumeMilli==="number"&&Number.isSafeInteger(value.volumeMilli)&&value.volumeMilli>=0&&value.volumeMilli<=1000?value.volumeMilli/1000:null;if(volume===null)return false;
   if(value.longClip===true&&pitchMilli===1000)return audio().play([source],{volume});
   return audio().transient("dota:"+value.key,[source],{playbackID,pitchMilli,group,volume});
  },
  dispose(){loops.clear();audio().stop();},
 };
}

export function Board(props:BoardProps<DotaView>){
 const latest=useRef(props);latest.current=props;
 const iframe=useRef<HTMLIFrameElement>(null);
 const controller=useRef<ReturnType<typeof createControllerBridge>|null>(null);
 const userId=!props.room.spectating&&props.room.you>=0?props.room.seats?.[props.room.you]?.id??"":"";
 const [document,setDocument]=useState("");
 const [failure,setFailure]=useState("");
 const channel=useRef("");
 const active=useRef(false);
 const forwarded=useRef(-1);
 const forwardViews=()=>{
  const destination=iframe.current?.contentWindow;
  if(!destination)return;
  const {data,room}=latest.current;
  const automated=room.seats.map(s=>Boolean(s.bot||s.autoPlay));
  const connected=active.current&&(latest.current.inputWindow??0)>0&&!room.loading&&room.status==="playing";
  destination.postMessage({dota:channel.current,type:"transport",value:{connected,latency:room.seats[room.you]?.network?.rttMs}},location.origin);
  for(const view of dotaViewsSince(data,forwarded.current)){
   destination.postMessage({dota:channel.current,type:"view",value:{...view,automated:view.automated??automated}},location.origin);
   forwarded.current=view.revision;
  }
 };
 const canAct=()=>active.current&&(latest.current.inputWindow??0)>0&&!latest.current.busy&&latest.current.room.you>=0&&!latest.current.room.spectating&&!latest.current.room.seats[latest.current.room.you]?.autoPlay&&!latest.current.room.seats[latest.current.room.you]?.left;
 useEffect(()=>{
  let mounted=true;
  const id=crypto.randomUUID();channel.current=id;active.current=false;forwarded.current=-1;
  const soundBridge=createDotaAudioBridge(()=>latest.current.audio,id,count=>{if(iframe.current)iframe.current.dataset.dotaPreparedSounds=String(count);});
  const base=new URL("/dota-delivery.json",location.href).href;
  const delivery=deliveryManifest(props.room.id+":"+props.room.matchId);
  const send=(type:string,value?:unknown)=>{
   if(mounted)iframe.current?.contentWindow?.postMessage({dota:id,type,value},location.origin);
  };
  const handler=async(event:MessageEvent)=>{
   if(event.source!==iframe.current?.contentWindow||event.origin!==location.origin||event.data?.dota!==id)return;
   const {type,value}=event.data;
   if(type==="hello")send("config",{manifestURL:base,manifest:await delivery,bindings:controller.current?.bindings,playerNames:latest.current.room.seats.map(seat=>seat.name)});
   if(type==="sync"){
    try{const checkpoint=await api("/rooms/"+encodeURIComponent(latest.current.room.id)+"/sync");if(!mounted)return;send("checkpoint",checkpoint.data);forwarded.current=checkpoint.data.revision;forwardViews();}
    catch(error){send("error",String(error));}
   }
   if(type==="operation"){
    try{await latest.current.act(value);}
    catch(error){send("rejected",error instanceof Error?error.message:String(error));}
   }
   if(type==="progress")latest.current.onLoadProgress?.(Math.round(value.loaded*100/Math.max(1,value.total)),"DotA 原版资源",{loaded:value.loaded,total:value.total});
   if(type==="ready"){active.current=true;forwardViews();send("enabled",canAct());latest.current.onReady?.();}
   if(type==="error"){setFailure(String(value));latest.current.onLoadError?.(String(value));}
   if(typeof type==="string"&&type.startsWith("sound")){const result=await soundBridge.handle(type,value);if(type==="sound-register"&&result&&typeof result==="object")send("sound-prepared",result);}
  };
  window.addEventListener("message",handler);
  void(async()=>{
   const manifest=await delivery;
   const entry=manifest.runtime;
   if(!entry?.js?.url||!entry.css?.url)throw Error("DotA 发布清单缺少界面模块");
   const attribute=(value:string)=>value.replaceAll("&","&amp;").replaceAll('"',"&quot;");
   const bootstrap='<script type="module" crossorigin="anonymous" src="'+attribute(entry.bootstrap.url)+'"></script>';
   let page=html.replace('<link rel="stylesheet" href="/style.css" />','<link rel="stylesheet" href="'+attribute(entry.css.url)+'" crossorigin="anonymous" />').replace('<script type="module" src="/client.js"></script>',bootstrap);
   page=page.replace("<body>",'<body data-dota-channel="'+id+'" data-dota-parent-origin="'+attribute(location.origin)+'">');
   page=page.replace("</head>",'<style>.dota-sound,[data-command="fullscreen"],.dota-result{display:none!important}</style></head>');
   if(mounted)setDocument(page);
  })().catch(error=>{if(mounted){setFailure(String(error));props.onLoadError?.(String(error));}});
  return()=>{mounted=false;active.current=false;window.removeEventListener("message",handler);soundBridge.dispose();};
 },[props.room.id,props.data.epoch]);
 useEffect(()=>{
  const bridge=createControllerBridge({
   userId,frame:()=>iframe.current,enabled:canAct,
   load:()=>api("/controllers?game=dota"),
   send:(type,value)=>iframe.current?.contentWindow?.postMessage({dota:channel.current,type,value},location.origin),
  });
  controller.current=bridge;
  return()=>{bridge.dispose();controller.current=null;};
 },[userId,props.room.id]);
 useEffect(()=>{
  forwardViews();
  iframe.current?.contentWindow?.postMessage({dota:channel.current,type:"enabled",value:canAct()},location.origin);
 },[props.data,props.room.seats,props.busy,props.room.you,props.room.spectating,props.room.loading,props.room.status,props.inputWindow]);
 return <div className="dota-platform">
  {failure?<div role="alert">{failure}</div>:document?<iframe ref={iframe} data-game-focus key={document} srcDoc={document} title="DotA 战场" allow="fullscreen; autoplay" />:null}
  <div className="dota-platform-hud" aria-hidden="true">
   <div className="dota-platform-top" data-chat-protected data-fullscreen-protected />
   <div className="dota-platform-bottom" data-chat-protected data-fullscreen-protected />
  </div>
 </div>;
}
