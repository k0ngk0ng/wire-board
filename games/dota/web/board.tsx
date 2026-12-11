import {useEffect,useRef,useState}from "react";
import type {BoardProps}from "../../../web/src/game-api/module";
import {api}from "../../../web/src/ui/board-host";
import html from "./index.html?raw";
import "./platform.css";
import {deliveryManifest}from "./delivery";
import {DotaSoundBank}from "./sound-bank";

type View={epoch:string;frame:number;phase:string;checksum:string;revision:number;operations?:string;automated?:boolean[]};
export function Board(props:BoardProps<View>){
 const latest=useRef(props);latest.current=props;
 const iframe=useRef<HTMLIFrameElement>(null);
 const [document,setDocument]=useState("");
 const [failure,setFailure]=useState("");
 const channel=useRef("");
 const active=useRef(false);
 const canAct=()=>active.current&&(latest.current.inputWindow??0)>0&&!latest.current.busy&&latest.current.room.you>=0&&!latest.current.room.spectating&&!latest.current.room.seats[latest.current.room.you]?.autoPlay&&!latest.current.room.seats[latest.current.room.you]?.left;
 useEffect(()=>{
  let mounted=true;
  const id=crypto.randomUUID();channel.current=id;active.current=false;
  const sounds=new DotaSoundBank();
  const soundPreparations=new Map<string,Promise<boolean>>();
  let preparedSounds=0;
  const activeLoops=new Set<string>();
  const base=new URL("/dota-delivery.json",location.href).href;
  const delivery=deliveryManifest(props.room.id+":"+props.room.matchId);
  const send=(type:string,value?:unknown)=>{
   if(mounted)iframe.current?.contentWindow?.postMessage({dota:id,type,value},location.origin);
  };
  const handler=async(event:MessageEvent)=>{
   if(event.source!==iframe.current?.contentWindow||event.origin!==location.origin||event.data?.dota!==id)return;
   const {type,value}=event.data;
   if(type==="hello")send("config",{manifestURL:base,manifest:await delivery});
   if(type==="sync"){
    try{const checkpoint=await api("/rooms/"+encodeURIComponent(latest.current.room.id)+"/sync");send("checkpoint",checkpoint.data);send("view",{...latest.current.data,automated:latest.current.room.seats.map(s=>Boolean(s.bot||s.autoPlay))});}
    catch(error){send("error",String(error));}
   }
   if(type==="operation"){
    try{await latest.current.act(value);}
    catch(error){send("rejected",error instanceof Error?error.message:String(error));}
   }
   if(type==="progress")latest.current.onLoadProgress?.(Math.round(value.loaded*100/Math.max(1,value.total)),"DotA 原版资源",{loaded:value.loaded,total:value.total});
   if(type==="ready"){active.current=true;send("enabled",canAct());latest.current.onReady?.();}
   if(type==="error"){setFailure(String(value));latest.current.onLoadError?.(String(value));}
   if(type==="sound-register"){
    if(!sounds.register(value)){send("sound-prepared",{key:value?.key,ready:false});return;}
    let preparation=soundPreparations.get(value.key);
    if(!preparation){preparation=latest.current.audio.prepare([value.source]).then(ready=>{if(ready){preparedSounds++;if(iframe.current)iframe.current.dataset.dotaPreparedSounds=String(preparedSounds);}return ready;});soundPreparations.set(value.key,preparation);}
    send("sound-prepared",{key:value.key,ready:await preparation});
   }
   if(type==="sound"){
    const source=sounds.get(String(value?.key));
    if(source&&Number.isSafeInteger(value?.sequence)&&value.sequence>0){
     const playbackID=id+":"+value.sequence;
     if(value.loop){
      if(typeof value.token==="string"&&/^[a-zA-Z0-9:_-]{1,128}$/.test(value.token)&&Number.isSafeInteger(value.volumeMilli)&&value.volumeMilli>=0&&value.volumeMilli<=1000&&(activeLoops.has(value.token)||activeLoops.size<16)){activeLoops.add(value.token);void latest.current.audio.loop("dota-loop:"+value.token,[source],{volume:value.volumeMilli/1000});}
     }
     else if(value.spatial)void latest.current.audio.spatial("dota:"+value.key,[source],{...value.spatial,playbackID});
     else void latest.current.audio.transient("dota:"+value.key,[source],{playbackID});
    }
   }
   if(type==="sound-stop"&&typeof value?.token==="string"&&activeLoops.delete(value.token))latest.current.audio.stopLoop("dota-loop:"+value.token);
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
   page=page.replace("</head>",'<style>.dota-invite,.dota-sound,[data-command="fullscreen"],.dota-result{display:none!important}</style></head>');
   if(mounted)setDocument(page);
  })().catch(error=>{if(mounted){setFailure(String(error));props.onLoadError?.(String(error));}});
  return()=>{mounted=false;active.current=false;window.removeEventListener("message",handler);latest.current.audio.stop();};
 },[props.room.id,props.data.epoch]);
 useEffect(()=>{
  iframe.current?.contentWindow?.postMessage({dota:channel.current,type:"view",value:{...props.data,automated:props.room.seats.map(s=>Boolean(s.bot||s.autoPlay))}},location.origin);
  iframe.current?.contentWindow?.postMessage({dota:channel.current,type:"enabled",value:canAct()},location.origin);
 },[props.data,props.room.seats,props.busy,props.room.you,props.room.spectating,props.inputWindow]);
 return <div className="dota-platform" data-fullscreen-protected>{failure?<div role="alert">{failure}</div>:document?<iframe ref={iframe} key={document} srcDoc={document} title="DotA 战场" allow="fullscreen; autoplay" />:null}</div>;
}
