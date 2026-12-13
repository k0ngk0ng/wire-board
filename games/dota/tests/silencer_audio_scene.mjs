import {PerspectiveCamera}from "three";
import {GameAudio}from "../../../web/src/audio.ts";
import * as BoardModule from "../web/board.tsx";
import {DotaSound}from "../web/sound.mjs";
import {ModelSoundEvents}from "../web/model-sounds.mjs";
import {createNativeAudioState,nativeVolumeLevels,setNativeVolumeGroup,resetNativeVolumeGroups}from "../shared/native-audio.mjs";

const probe=window.nativeAudioProbe={ready:false,done:false,cases:[],phases:{},nodes:[],connections:[],decodes:0,mediaPlays:0,requests:[],rms:{},errors:[]},data=await fetch("/data.json").then(value=>value.json()),audio=new GameAudio(),port=audio.channel("dota-native-audio-probe");audio.mount();
const originalCreate=AudioContext.prototype.createBufferSource,originalDecode=AudioContext.prototype.decodeAudioData,originalConnect=AudioNode.prototype.connect,originalPlay=HTMLMediaElement.prototype.play,analysers=new WeakMap();
AudioContext.prototype.createBufferSource=function(){const node=originalCreate.call(this);probe.nodes.push(node);return node;};AudioContext.prototype.decodeAudioData=function(...args){probe.decodes++;return originalDecode.apply(this,args);};HTMLMediaElement.prototype.play=function(...args){if(this.srcObject)probe.mediaPlays++;return originalPlay.apply(this,args);};
AudioNode.prototype.connect=function(destination,...args){probe.connections.push({from:this,to:destination});if(!(destination instanceof MediaStreamAudioDestinationNode))return originalConnect.call(this,destination,...args);let analyser=analysers.get(destination);if(!analyser){analyser=this.context.createAnalyser();analyser.fftSize=2048;analysers.set(destination,analyser);originalConnect.call(analyser,destination);const samples=new Float32Array(analyser.fftSize);setInterval(()=>{if(analyser.context.state!=="running"||!probe.phase||performance.now()-probe.phaseBegin<100)return;analyser.getFloatTimeDomainData(samples);let sum=0;for(const value of samples)sum+=value*value;const rmsMillionths=Math.round(Math.sqrt(sum/samples.length)*1000000);probe.rms[probe.phase]=Math.max(probe.rms[probe.phase]??0,rmsMillionths);},20);}return originalConnect.call(this,analyser,...args);};
const check=(condition,message)=>{if(!condition)throw Error(message);},delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)),phase=name=>{probe.phase=name;probe.phaseBegin=performance.now();probe.rms[name]=0;},native=()=>{const media=document.querySelector("audio[data-platform-spatial]");return {media,time:media?.currentTime??0,voices:JSON.parse(media?.dataset.spatialVoices??"[]")};};
probe.capabilities={bridge:typeof BoardModule.createDotaAudioBridge==="function",volumeGroup:typeof port.volumeGroup==="function",modelEvent:typeof DotaSound.prototype.modelEvent==="function",listener:typeof DotaSound.prototype.updateListener==="function"};
let bridge,sound,match,world;
const start=async()=>{
 try{
  check(Object.values(probe.capabilities).every(Boolean),"Native audio bridge/group/origin/listener contract is missing");void audio.unlock();bridge=BoardModule.createDotaAudioBridge(()=>port,"native-audio-probe");window.dotaPlatform={prepareSound:async(key,source)=>{const result=await bridge.handle("sound-register",{key,source});return result?.ready===true;},send(type,value){probe.requests.push({type,value:structuredClone(value)});return bridge.handle(type,value);}};
  const bytes=new Map(Object.entries(data.clips).map(([path,row])=>[path,Uint8Array.from(atob(row.base64),value=>value.charCodeAt(0)).buffer])),assets={bytes,manifest:{assets:Object.fromEntries(Object.entries(data.clips).map(([path,row])=>[path,{sha256:row.key}]))}};sound=new DotaSound(document.getElementById("game"));await sound.prepare(assets,data.combat.sounds);match={frame:0,nativeAudio:createNativeAudioState(),players:[],units:new Map([[7,{id:7,team:0,actor:0,key:"crystalMaiden",x:100*256,y:0,hp:100000}]]),data:data.combat,visibleTo(){return true;}};
  const camera=new PerspectiveCamera(50,1,16,16000);camera.up.set(0,0,1);camera.position.set(0,0,0);camera.lookAt(0,1,0);camera.updateMatrixWorld();world={camera,cameraTarget:[7000,7000],height(){return 0;},battle:{localActor:0,actor:0,observer:false}};sound.sync(match,0,world);sound.updateListener(world);
  if(data.events.length){
   camera.position.set(7600,7000,1500);
   camera.updateMatrixWorld();
   const requests=performance.getEntriesByType("resource").length;
   const ownage=data.events.find(event=>event.key==="ownage");
   for(const observer of [false,true]){
    world.battle.observer=observer;
    check(!await sound.event(ownage,match,0,world),"Ownage reached an unintended listener");
   }
   world.battle={actor:1,localActor:0,observer:false};
   check(probe.nodes.length===0,"Blocked announcement opened a voice");
   const playback=[];
   for(const event of data.events){
    phase(event.key);
    const count=probe.nodes.length;
    check(await sound.event(event,match,1,world),"Original announcement failed "+event.key);
    for(let attempt=0;attempt<40&&probe.rms[event.key]<=10;attempt++)await delay(30);
    const buffers=probe.nodes.slice(count).map(node=>Math.round((node.buffer?.duration??0)*1000));
    check(probe.rms[event.key]>10&&buffers.filter(length=>length>1000).length===1,"No audible signal "+event.key+" "+JSON.stringify({buffers,rms:probe.rms[event.key]}));
    const sent=probe.requests.filter(row=>row.type==="sound").at(-1).value;
    check(!sent.spatial&&sent.key===data.clips[data.combat.sounds[event.key][0]].key,"Wrong global clip");
    const {media,time}=native(),elapsedMs=Math.round(time*1000);
    check(media&&!media.paused&&elapsedMs>0,"Native output did not advance "+event.key);
    playback.push({key:event.key,elapsedMs,durationMs:buffers.at(-1),sha256:sent.key});
    probe.cases.push(event.key);
    port.stop();
    await delay(60);
   }
   const nodes=probe.nodes.length;
   audio.setEnabled(false);
   await sound.event(data.events[0],match,1,world);
   audio.setEnabled(true);
   sound.sync(match,1,world);
   await delay(200);
   check(nodes===probe.nodes.length,"Mute recovery replayed an old announcement");
   const downloads=performance.getEntriesByType("resource").slice(requests).filter(row=>row.name.startsWith("http"));
   check(!downloads.length,"Unexpected announcement downloads after prepare");
   probe.summary={nodes,decodes:probe.decodes,mediaPlays:probe.mediaPlays,downloads,playback};
   probe.passed=true;
   return;
  }
  const manager=new ModelSoundEvents(data.combat.modelSounds,(key,event)=>sound.modelEvent(key,event)),instance={source:{model:data.model},sequenceIndex:data.sequenceIndex,elapsed:0,effectOneShot:true};phase("near-model");manager.sample(instance,"model:near:1",false,{x:100,y:0,z:0});await delay(230);let state=native();check(state.voices.length===1&&state.voices[0].source.x===100,"Original model SND world origin did not reach native spatial voice");check(probe.rms["near-model"]>10,"Original nearby model sound has no native PCM");const listenerMessage=probe.requests.find(value=>value.type==="sound-listener");check(listenerMessage?.value.listener.x===0&&listenerMessage?.value.listener.y===0,"Listener used hero/focus instead of actual camera");probe.cases.push("original-MDX-nearby-world-origin-native-PCM-and-actual-camera-listener");
  camera.position.set(6000,0,0);camera.lookAt(6000,1,0);camera.updateMatrixWorld();phase("far-model");const beforeNodes=probe.nodes.length,output=state.media,beforeTime=state.time;sound.updateListener(world);manager.sample(instance,"model:far:2",false,{x:100,y:0,z:0});await delay(230);state=native();check(probe.nodes.length===beforeNodes,"Outside-cutoff model created a new voice");check(probe.rms["far-model"]===0,"Far camera still hears battlefield sound");check(Math.round((output.currentTime-beforeTime)*1000)>=150,"Camera distance changed native media progress");check(probe.nodes.every(node=>{const gain=probe.connections.find(value=>value.from===node)?.to.gain;return !gain||Math.round(gain.value*1000000)===0;}),"Active distant voice gain is nonzero");probe.cases.push("actual-camera-move-outside-original-cutoff-mutes-active-battle-and-rejects-new-distant-model-voice");
  const cutoff=Number(data.combat.modelSounds.MFRB.definition.DistanceCutoff);camera.position.set(100+cutoff,0,0);camera.lookAt(100+cutoff,1,0);camera.updateMatrixWorld();sound.updateListener(world);phase("cutoff-exact");manager.sample(instance,"model:cutoff:3",false,{x:100,y:0,z:0});await delay(230);check(probe.nodes.length===beforeNodes+1&&probe.rms["cutoff-exact"]>10,"Exact original cutoff was rejected");camera.position.x+=1/256;camera.updateMatrixWorld();sound.updateListener(world);phase("cutoff-outside");manager.sample(instance,"model:cutoff:4",false,{x:100,y:0,z:0});await delay(230);check(probe.nodes.length===beforeNodes+1&&probe.rms["cutoff-outside"]===0,"One fixed256 step outside original cutoff remained audible");probe.cases.push("original-cutoff-inclusive-and-one-fixed256-step-outside-native-silence-boundary");
  phase("far-ui");sound.event({kind:"skillSound",source:7,key:"vengeSwapError",global:true},match,0,world);await delay(230);check(probe.rms["far-ui"]>10,"Explicit original interface sound was incorrectly camera-gated");probe.cases.push("explicit-original-UI-exception-remains-local-audible-away-from-battle");if(new URLSearchParams(location.search).has("camera-only")){probe.summary={nodes:probe.nodes.length,decodes:probe.decodes,mediaPlays:probe.mediaPlays,listener:listenerMessage.value.listener};probe.passed=true;return;}await delay(1200);
  camera.position.set(0,0,0);camera.lookAt(0,1,0);camera.updateMatrixWorld();sound.updateListener(world);phase("live-pitch");sound.event({kind:"skillSound",source:7,key:"crystalMaidenField",pitchMilli:1200,volume:127,x:100,y:0},match,0,world);await delay(230);state=native();const voice=state.voices.find(value=>value.key.includes(data.clips[data.combat.sounds.crystalMaidenField[0]].key));check(voice&&probe.rms["live-pitch"]>10,"Native1200-pitch nearby voice did not start");check(Math.round(probe.nodes.at(-1).playbackRate.value*1000)===1200,"pitchMilli1200 did not reach actual native source playbackRate");check(voice.group===undefined,"Native unmapped Channel13 was incorrectly assigned a volume group");port.stopSpatial("dota:"+data.clips[data.combat.sounds.crystalMaidenField[0]].key);sound.play("model:MFRB",{source:{x:100,y:0,z:0}},{pitchMilli:1200});await delay(130);state=native();check(state.voices.some(value=>value.group==="SOUND_VOLUMEGROUP_SPELLS"),"Original Channel11 model did not map to native Spells group");const node=probe.nodes.at(-1),liveMedia=state.media,playCount=probe.mediaPlays,nodeCount=probe.nodes.length;const firstTime=liveMedia.currentTime;
  phase("group-muted");setNativeVolumeGroup(match,"SOUND_VOLUMEGROUP_SPELLS",0);match.frame+=20;sound.sync(match,0,world);await delay(230);state=native();check(nativeVolumeLevels(match).SOUND_VOLUMEGROUP_SPELLS===0,"Rule group did not reach native zero");check(probe.rms["group-muted"]===0,"Original group zero did not silence live native PCM");check(Math.round((liveMedia.currentTime-firstTime)*1000)>=150,"Group mute stopped native media position");check(probe.nodes.length===nodeCount&&probe.mediaPlays===playCount,"Group mute restarted native playback");check(Math.round(node.playbackRate.value*1000)===1200,"Group mute changed source pitch");
  phase("group-reset");resetNativeVolumeGroups(match);match.frame+=20;sound.sync(match,0,world);await delay(230);check(probe.rms["group-reset"]>10,"Original reset failed to restore advancing live voice");check(probe.nodes.length===nodeCount&&probe.mediaPlays===playCount,"Original reset replayed the old voice");probe.cases.push("native1200-pitch-and-live-volume-group-zero-reset-preserve-source-node-media-phase-and-prepared-body");
  const loopKey="native-group-loop",loopSource="data:audio/wav;base64,"+data.clips[data.combat.sounds.crystalMaidenField[0]].base64;check(await port.loop(loopKey,[loopSource],{volume:1,pitchMilli:1200,group:"SOUND_VOLUMEGROUP_SPELLS"}),"Native grouped file loop did not start");const loop=document.querySelector('audio[data-platform-loop="'+loopKey+'"]');check(loop&&Math.round(loop.playbackRate*1000)===1200,"Native file loop lost1200 pitch");await delay(120);const loopTime=loop.currentTime;check(port.volumeGroup("SOUND_VOLUMEGROUP_SPELLS",0),"Loop group mute rejected");await delay(180);check(Math.round(loop.volume*10000)===0&&Math.round((loop.currentTime-loopTime)*1000)>=100,"Group mute stopped native file loop instead of changing gain");check(port.volumeGroup("SOUND_VOLUMEGROUP_SPELLS",10000),"Loop group reset rejected");check(Math.round(loop.volume*10000)===10000&&Math.round(loop.playbackRate*1000)===1200,"Loop reset changed source phase or pitch");port.stopLoop(loopKey);probe.cases.push("native-file-loop-group-gain-preserves-media-time-and1200-pitch-without-reload");
  check(!await port.transient("too-slow",[loopSource],{playbackID:"too-slow:1",pitchMilli:250}),"Pitch slowdown exceeded the platform five-second transient bound");for(const value of [-1,10001,0.5,NaN,Number.MAX_SAFE_INTEGER+1])check(port.volumeGroup("SOUND_VOLUMEGROUP_SPELLS",value)===false,"Invalid group gain entered platform state");check(port.volumeGroup("bad group",0)===false,"Invalid group key entered platform state");for(const pitchMilli of [0,249,4001,1200.5,NaN])check(!await port.transient("bad-pitch",[loopSource],{playbackID:"bad:"+pitchMilli,pitchMilli}),"Invalid pitch entered platform state");
  const decodeCount=probe.decodes;phase("platform-muted");audio.setEnabled(false);resetNativeVolumeGroups(match);match.frame+=20;sound.sync(match,0,world);await delay(180);check(native().voices.length===0,"Platform mute left live native voice");audio.setEnabled(true);sound.sync(match,0,world);await delay(180);check(probe.nodes.length===nodeCount,"Group reset resurrected voice stopped by platform mute");check(probe.decodes===decodeCount,"Mute reset reloaded or decoded an old voice");probe.cases.push("platform-mute-priority-clears-native-voices-and-group-reset-unmute-do-not-replay-history");
  const opening=data.combat.source.sounds.openingHorn;
  const sample="data:audio/wav;base64,"+data.clips[data.combat.sounds.openingHorn[0]].base64;
  phase("opening-horn");
  check(await sound.event({kind:"skillSound",key:"openingHorn",global:true,volume:opening.volume},match,0,world),"Opening horn could not start");
  const horn=[...document.querySelectorAll("audio[data-platform-audio]")].find(node=>node.src===sample);
  check(horn&&Math.round(horn.duration*1000)===opening.durationMs&&!horn.paused,"Missing original horn media");
  await delay(5300);
  const hornMs=Math.round(horn.currentTime*1000);
  check(hornMs>5000&&!horn.paused&&Math.round(horn.volume*1000)>0,"Long original horn stopped at short voice limit");
  const hornVolume=Math.round(horn.volume*1000);
  audio.setEnabled(false);await delay(50);
  check(horn.paused,"Platform mute did not stop the horn");
  probe.cases.push("original-global-opening-horn-advances-past-five-seconds-and-stops-on-mute");
  probe.summary={hornMs,hornVolume,nodes:probe.nodes.length,decodes:probe.decodes,mediaPlays:probe.mediaPlays,listener:listenerMessage.value.listener,requests:probe.requests.map(value=>({type:value.type,pitchMilli:value.value?.pitchMilli,group:value.value?.group,spatial:value.value?.spatial}))};probe.passed=true;
 }catch(error){probe.errors.push(String(error.stack??error));probe.passed=false;}finally{probe.done=true;}
};document.getElementById("begin").onclick=()=>{if(!probe.started){probe.started=true;void start();}};probe.ready=true;
