import {heroKit}from "../shared/hero-kits/registry.mjs";
import {nativeVolumeGroups,nativeVolumeLevels}from "../shared/native-audio.mjs";
import {audienceAllows}from "./audience.mjs";

const channelMasks=[512,4126,32,2048,256,128,1024,16384];
function point(value){return value&&[value.x,value.y,value.z].every(Number.isFinite)?{x:Math.round(value.x*256)/256,y:Math.round(value.y*256)/256,z:Math.round(value.z*256)/256}:null;}
function number(value,fallback){const result=Number(value);return value!==undefined&&value!==null&&value!==""&&Number.isFinite(result)?result:fallback;}
function nativeGroup(channel){if(!Number.isSafeInteger(channel)||channel<0||channel>15)return;const index=channelMasks.findIndex(mask=>Boolean(mask&(1<<channel)));return index>=0?nativeVolumeGroups[index]:undefined;}
function profile(match,key,positioned=false){
 const script=match?.data.explicitSounds?.[key]?.source,scriptedPoint=positioned&&script?.is3d===true;
 const model=key.startsWith("model:")?match?.data.modelSounds?.[key.slice(6)]:null,source=model??script??match?.data.source?.sounds?.[key]??{},fields=source.definition??source.labelFields??(scriptedPoint?source.nativeFields:null)??source;
 const table=String(source.source??""),unitResponse=!scriptedPoint&&table.includes("UnitAckSounds.slk"),ui=table.includes("UISounds.slk")||source.ownerOnly===true&&source.is3d===false,channel=number(fields.Channel,number(source.channel,-1)),minDistance=number(fields.MinDistance,number(source.minDistance,0)),maxDistance=number(fields.MaxDistance,number(source.maxDistance,2400)),distanceCutoff=number(fields.DistanceCutoff,number(source.distanceCutoff,Math.min(maxDistance,2400))),volume=number(fields.Volume,number(source.volume,source.volumePercent===undefined?127:source.volumePercent*127/100))/127,pitchMilli=Math.round(number(fields.Pitch,number(source.pitch,1))*1000);
 return {source,fields,unitResponse,ui,centered:unitResponse||ui||source.global===true,group:nativeGroup(channel),channel,minDistance,maxDistance,distanceCutoff,volume:Math.max(0,Math.min(1,volume)),pitchMilli,stopWhenOutOfRange:source.stopWhenOutOfRange===true};
}
function distanceFixed(source,listener){return Math.round(Math.hypot(source.x-listener.x,source.y-listener.y,source.z-listener.z)*256);}
function attenuation(source,listener,definition){const distance=distanceFixed(source,listener),minimum=Math.round(definition.minDistance*256),maximum=Math.round(definition.maxDistance*256),cutoff=Math.round(definition.distanceCutoff*256);if(distance>cutoff)return 0;if(distance<=minimum)return 1;const amount=Math.max(0,(maximum-distance)/Math.max(1,maximum-minimum));return amount*amount;}

function encodeSound(body){
 const bytes=new Uint8Array(body);
 if(typeof bytes.toBase64==="function")return bytes.toBase64();
 const parts=[];
 for(let offset=0;offset<bytes.length;offset+=32768)parts.push(String.fromCharCode(...bytes.subarray(offset,offset+32768)));
 return btoa(parts.join(""));
}

async function prepareClip(platform,entry,path,body){
 if(!platform?.prepareSound)return false;
 const mime=entry.mime==="audio/flac"&&entry.file?.endsWith(".flac")?"audio/flac":path.toLowerCase().endsWith(".mp3")?"audio/mpeg":"audio/wav";
 try{return await platform.prepareSound(entry.sha256,"data:"+mime+";base64,"+encodeSound(body));}
 catch{return false;}
}

export class DotaSound{
 constructor(root,platform=window.dotaPlatform){this.root=root;this.platform=platform;this.clips=new Map();this.last=new Map();this.variants=new Map();this.loops=new Map();this.recent=[];this.groupLevels=new Map();this.played=0;this.listener=null;this.listenerSignature="";this.match=null;this.world=null;document.addEventListener("visibilitychange",()=>{if(document.hidden){this.stopLoops();this.platform?.send("sound-clear");}});}

 async prepare(assets,manifest){
  if(!manifest)return;const paths=[...new Set(Object.values(manifest).flat())],prepared=new Map(),pending=new Map();let cursor=0;
  const load=async()=>{
   while(cursor<paths.length){
    const path=paths[cursor++],body=assets.bytes.get(path);
    if(!body)continue;
    const entry=assets.manifest.assets[path],key=entry.sha256;
    if(!pending.has(key))pending.set(key,prepareClip(this.platform,entry,path,body));
    prepared.set(path,{path,key,ready:await pending.get(key)});
   }
  };
  await Promise.all(Array.from({length:4},load));for(const [key,values]of Object.entries(manifest))this.clips.set(key,values.map(path=>prepared.get(path)).filter(Boolean));
 }

 unlock(){}

 updateGroups(match=this.match){if(!match)return;for(const [group,volumeBasisPoints]of Object.entries(nativeVolumeLevels(match)))if(this.groupLevels.get(group)!==volumeBasisPoints){this.groupLevels.set(group,volumeBasisPoints);this.platform?.send("sound-volume-group",{group,volumeBasisPoints});}}

 updateListener(world=this.world){
  this.world=world;if(!world?.camera)return null;const position=point(world.camera.position);if(!position)return null;const matrix=world.camera.matrixWorld?.elements,yaw=matrix?Math.atan2(-matrix[9],-matrix[8]):Math.PI/2,listener={...position,yaw:Math.round(yaw*1000000)/1000000},signature=JSON.stringify(listener);this.listener=listener;if(signature!==this.listenerSignature){this.listenerSignature=signature;this.platform?.send("sound-listener",{listener});}return listener;
 }

 modelEvent(key,event){if(!event?.origin)return;return this.play(key,{source:event.origin},{identity:[event.token,event.sequence,event.event,event.atMs].join(":"),model:true});}

 event(event,match,actor,world){
  this.match=match;this.world=world;this.updateGroups(match);this.updateListener(world);if(!audienceAllows(event,world.battle?.localActor??actor,world.battle?.actor??actor,world.battle?.observer))return;if(event.kind==="skillSoundStop"){this.stopLoop(event.token);return;}if(event.kind!=="skillSound")return;const source=match.units.get(event.source),definition=profile(match,event.key,Number.isFinite(event.x)&&Number.isFinite(event.y));if(!source&&!definition.centered||source&&!definition.centered&&!match.visibleTo(actor,source))return;const x=event.x??(source?source.x/256:0),y=event.y??(source?source.y/256:0),origin={x,y,z:event.z??world.height(x,y)},spatial=definition.centered?undefined:{source:origin};if(event.loop)return this.playLoop(event.token,event.key,spatial,{pitchMilli:event.pitchMilli,volume:event.volume});return this.play(event.key,spatial,{pitchMilli:event.pitchMilli,volume:event.volume});
 }

 sync(match,actor,world){
  this.match=match;this.world=world;this.updateGroups(match);this.updateListener(world);const desired=new Map();for(const hero of match.players)if(hero)for(const loop of heroKit(hero.key)?.audioLoops?.(match,hero)??[])desired.set(loop.token,loop);for(const token of this.loops.keys())if(!desired.has(token))this.stopLoop(token);if(document.hidden){this.stopLoops();return;}for(const loop of desired.values()){const source=match.units.get(loop.source),definition=profile(match,loop.key);if(!source||!definition.centered&&!match.visibleTo(actor,source)){this.stopLoop(loop.token);continue;}this.event({kind:"skillSound",loop:true,...loop},match,actor,world);}
 }

 play(key,spatial,options={}){
  if(!this.platform||document.hidden)return;const clips=this.clips.get(key);if(!clips?.length)return;this.updateGroups();this.updateListener();const definition=profile(this.match,key,Boolean(spatial?.source)),source=point(spatial?.source),listener=this.listener;if(!source&&!definition.centered)return;if(source&&(!listener||distanceFixed(source,listener)>Math.round(definition.distanceCutoff*256)))return;const pitchMilli=options.pitchMilli??definition.pitchMilli;if(!Number.isSafeInteger(pitchMilli)||pitchMilli<250||pitchMilli>4000)return;const time=Math.round(performance.now()),previous=this.last.get(key);if(definition.unitResponse&&previous!==undefined&&time-previous<300)return;const index=(this.variants.get(key)??0)%clips.length,clip=clips[index];if(!clip.ready)return;const volume=options.volume===undefined?definition.volume:Math.max(0,Math.min(1,options.volume/127)),position=source?{source,listener,volume,minDistance:definition.minDistance,maxDistance:definition.maxDistance,distanceCutoff:definition.distanceCutoff}:undefined;this.last.set(key,time);this.variants.set(key,index+1);const longClip=!position&&pitchMilli===1000&&Number.isSafeInteger(definition.source.durationMs)&&definition.source.durationMs>5000;const message={key:clip.key,sequence:++this.played,pitchMilli,...(longClip?{longClip:true}:{}),...(definition.group?{group:definition.group}:{}),...(position?{spatial:position}:{volumeMilli:Math.round(volume*1000)})};this.record(key,clip,position,{pitchMilli,group:definition.group,identity:options.identity});return this.platform.send("sound",message);
 }

 playLoop(token,key,spatial,options={}){
  if(typeof token!=="string"||!/^[a-zA-Z0-9:_-]{1,128}$/.test(token)||!this.platform||document.hidden)return;const clips=this.clips.get(key);if(!clips?.length)return;this.updateGroups();this.updateListener();const definition=profile(this.match,key,Boolean(spatial?.source)),source=point(spatial?.source),listener=this.listener;if(!source&&!definition.centered||source&&(!listener||distanceFixed(source,listener)>Math.round(definition.distanceCutoff*256))){this.stopLoop(token);return;}const pitchMilli=options.pitchMilli??definition.pitchMilli;if(!Number.isSafeInteger(pitchMilli)||pitchMilli<250||pitchMilli>4000)return;const volume=(options.volume===undefined?definition.volume:Math.max(0,Math.min(1,options.volume/127)))*(source?attenuation(source,listener,definition):1),volumeMilli=Math.round(volume*1000);let entry=this.loops.get(token);if(entry&&entry.key!==key){this.stopLoop(token);entry=null;}if(entry&&entry.volumeMilli===volumeMilli&&entry.pitchMilli===pitchMilli)return;if(!entry){if(this.loops.size>=16)return;const clip=clips[0];if(!clip.ready)return;entry={key,clip,volumeMilli,pitchMilli};this.loops.set(token,entry);}entry.volumeMilli=volumeMilli;entry.pitchMilli=pitchMilli;this.record(key,entry.clip,spatial,{pitchMilli,group:definition.group,token});return this.platform.send("sound",{key:entry.clip.key,sequence:++this.played,loop:true,token,volumeMilli,pitchMilli,...(definition.group?{group:definition.group}:{})});
 }

 stopLoop(token){if(!this.loops.has(token))return;this.loops.delete(token);this.platform?.send("sound-stop",{token});}
 stopLoops(){for(const token of this.loops.keys())this.stopLoop(token);}
 record(key,clip,spatial,details={}){this.recent.push({key,path:clip.path,spatial:Boolean(spatial),...(spatial?.source?{source:{...spatial.source},listener:{...this.listener}}:{}),sequence:this.played,...details});if(this.recent.length>64)this.recent.shift();}
}
