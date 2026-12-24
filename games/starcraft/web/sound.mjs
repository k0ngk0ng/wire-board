import {catalog,isFlying} from "../shared/catalog.mjs";
import {watchAudioSuspended,watchAudioRecovered} from "./runtime.mjs";

export class StarcraftSound{
 static async create(platform,data,load,actor=0){
  const urls={},bodies=new Map();let next=0;const entries=Object.entries(data.clips);
  await Promise.all(Array.from({length:6},async()=>{while(next<entries.length){const [id,entry]=entries[next++];if(!bodies.has(entry.sha256))bodies.set(entry.sha256,(async()=>{const bytes=await load(entry.file),hash=await crypto.subtle.digest("SHA-256",bytes),sha256=[...new Uint8Array(hash)].map(value=>value.toString(16).padStart(2,"0")).join("");if(sha256!==entry.sha256)throw Error("音效摘要不一致 "+entry.file);let binary="";for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));const source="data:"+entry.mime+";base64,"+btoa(binary);if(!await platform.audio.prepare([source]))throw Error("音效初始化失败 "+entry.file);return source;})());urls[id]=await bodies.get(entry.sha256);}}));
  return new StarcraftSound(platform,data,urls,actor);
 }
 constructor(platform,data,urls,actor=0){this.instanceId=crypto.randomUUID();this.actor=actor;this.platform=platform;this.data=data;this.urls=urls;this.prepared=Object.keys(urls).length;this.played=0;this.serial=0;this.castSerial=0;this.epoch=0;this.history=[];this.last=new Map();this.cursor=0;this.pending=[];watchAudioSuspended(()=>this.suspend());watchAudioRecovered(game=>this.bind(game));document.addEventListener("visibilitychange",()=>{this.suspend();if(document.hidden)platform.audio.stop();});window.addEventListener("pagehide",event=>{this.suspend();if(!event.persisted)platform.audio.stop();});}
 suspend(){this.pending=[];if(this.game)this.cursor=this.game.events.length;}
 bind(game){this.game=game;this.suspend();this.epoch++;this.last.clear();this.previousVisible=new Set();this.platform.audio.stop();}
 play(ids,lane="voice",volume=.8,expectedFrame){
  if(!this.platform.enabled||document.hidden||!ids?.length)return;
  const now=Math.floor(performance.now());if(!lane.startsWith("cast-")&&now-(this.last.get(lane)??-10000)<(lane==="voice"?180:70))return;
  const id=ids[this.serial%ids.length],source=this.urls[id];if(!source)return;this.last.set(lane,now);const playbackID=this.instanceId+":"+this.epoch+":"+(++this.serial);
  const row={id,lane,playbackID,frame:this.game?.frame??0,...expectedFrame===undefined?{}:{expectedFrame},played:false};this.history.push(row);if(this.history.length>80)this.history.shift();
  const clip=this.data.clips[id],method=clip.frames>clip.rate*5?"effect":"transient";void this.platform.audio[method](lane,[source],{playbackID,volume}).then(played=>{row.played=played;if(played)this.played++;}).catch(()=>{});
 }
 select(unit){if(unit?.actor===this.actor)this.play(this.data.units[unit.kind]?.select);}
 confirm(unit){if(unit?.actor===this.actor)this.play(this.data.units[unit.kind]?.confirm);}
 error(reason,race){this.play(this.data.errors[race]?.[reason]??this.data.errors[race]?.placement,"advisor");}
 flushCues(game,visible,previous,events){
  this.pending=this.pending.filter(cast=>{
   const unit=game.objects.find(unit=>unit.id===cast.source),executed=events.some(event=>event.type==="cast"&&event.source===cast.source&&event.kind===cast.kind&&event.frame===cast.start+cast.plan.fireAt),active=unit?.hp>0&&unit.casting?.kind===cast.kind&&unit.casting.start===cast.start;
   if(!unit||!active&&!executed||!visible.has(unit.id)&&!(executed&&unit.hp<=0&&previous.has(unit.id)))return false;
   while(cast.index<cast.plan.cues.length){const cue=cast.plan.cues[cast.index],deadline=cast.start+cue.at;if(game.frame<deadline)break;cast.index++;if(game.frame-deadline<=12)this.play(cue.ids,cast.lane,.45,deadline);}
   return cast.index<cast.plan.cues.length;
  });
 }
 update(game,visible){
  if(!this.game)this.bind(game);else this.game=game;
  const previous=this.previousVisible;this.previousVisible=new Set(visible);
  const events=game.events.slice(this.cursor);this.cursor=game.events.length;
  if(!this.platform.enabled||document.hidden){this.suspend();return;}
  for(const event of events)if(event.type==="cast-start"&&game.frame-event.frame<=12&&this.pending.length<16){const plan=this.data.casts?.[event.kind],unit=game.objects.find(unit=>unit.id===event.source);if(plan&&unit?.kind===plan.user)this.pending.push({source:event.source,kind:event.kind,start:event.frame,plan,index:0,lane:"cast-"+(this.castSerial++%16)});}
  this.flushCues(game,visible,previous,events);
  for(const event of events){
   if(game.frame-event.frame>12)continue;
   const object=game.objects.find(unit=>unit.id===(event.source??event.id));
   if(event.type==="trained"&&event.actor===this.actor)this.play(this.data.units[event.kind]?.ready);
   else if(event.type==="constructed"&&event.actor===this.actor&&game.players[this.actor].race==="terran")this.play([136]);
   else if(object&&(visible.has(object.id)||previous.has(object.id)&&(event.type==="destroyed"||event.type==="shot"&&object.hp<=0))){
    if(event.type==="work-start")this.play(this.data.units[object.kind]?.repair,"work",.35);
    if(event.type==="repair-failed"&&event.actor===this.actor)this.error(event.reason,game.players[this.actor].race);
    if(event.type==="shot"){const profile=this.data.units[object.kind],target=game.objects.find(unit=>unit.id===event.target),attack=target&&isFlying(target)?profile?.attackAir??profile?.attack:profile?.attack,ordinary=[catalog[object.kind].groundWeapon?.id,catalog[object.kind].airWeapon?.id].includes(event.weapon);if(ordinary)this.play(attack?.length?attack:this.data.weapons[event.weapon],"battle",.55);else{if(!Object.values(this.data.casts??{}).some(plan=>plan.user===object.kind&&plan.weapon===event.weapon))this.play(attack,"cast",.45);this.play(this.data.weapons[event.weapon],"spell",.55);}}
    if(event.type==="gather-start"&&event.resource==="minerals")this.play(this.data.units[object.kind]?.mine,"mining",.3);
    if(event.type==="destroyed"){const profile=this.data.units[object.kind];this.play(isFlying(object)?profile?.deathFlying??profile?.death:profile?.death,"death",.55);}
   }
  }
 }
 inspect(){return {prepared:this.prepared,played:this.played,pendingCues:this.pending.reduce((total,cast)=>total+cast.plan.cues.length-cast.index,0),history:this.history.slice()};}
}
