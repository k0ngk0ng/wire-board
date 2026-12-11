import {heroKit}from "../shared/hero-kits/registry.mjs";
import {audienceAllows}from "./audience.mjs";

export class DotaSound {
  constructor(root) {
    this.root = root;
    this.platform=window.dotaPlatform;
    this.muted = localStorage.getItem("dota-sound-muted") === "true";
    this.clips = new Map();
    this.last = new Map();
    this.played = 0;
    this.voices = new Set();
    this.loops = new Map();
    this.recent=[];
    this.variants=new Map();
    const button = root.querySelector('[data-command="sound"]');
    const label = () => {
      button.textContent = this.muted ? "静音" : "声音";
      button.setAttribute("aria-pressed", String(!this.muted));
    };
    label();
    button.onclick = () => {
      this.muted = !this.muted;
      localStorage.setItem("dota-sound-muted", String(this.muted));
      if (this.gain) this.gain.gain.value = this.muted ? 0 : 0.6;
      if (this.muted){this.stopLoops();for (const voice of this.voices) voice.stop();}
      label();
    };
    document.addEventListener("visibilitychange",()=>{if(document.hidden){this.stopLoops();for(const voice of this.voices)voice.stop();}});
  }

  async prepare(assets, manifest) {
    if (!manifest) return;
    if(!this.platform){
      if(!globalThis.AudioContext)return;
      this.context = new AudioContext();
      this.gain = this.context.createGain();
      this.gain.gain.value = this.muted ? 0 : 0.6;
      this.gain.connect(this.context.destination);
      this.root.addEventListener("pointerdown", () => this.unlock(), {
        capture: true,
      });
      this.root.addEventListener("keydown", () => this.unlock(), {
        capture: true,
      });
    }
    const paths=[...new Set(Object.values(manifest).flat())],decoded=new Map();let cursor=0;
    const prepare=async()=>{
      while(cursor<paths.length){
        const path=paths[cursor++],body=assets.bytes.get(path);
        if(!body)throw Error("缺少原版声音 "+path);
        const clip={path,key:assets.manifest.assets[path].sha256};
        if(this.platform){
          const bytes=new Uint8Array(body),parts=[];
          for(let offset=0;offset<bytes.length;offset+=32768)parts.push(String.fromCharCode(...bytes.subarray(offset,offset+32768)));
          clip.source="data:audio/wav;base64,"+btoa(parts.join(""));
          if(!await this.platform.prepareSound(clip.key,clip.source))throw Error("无法准备原版声音 "+path);
        }else clip.buffer=await this.context.decodeAudioData(body.slice(0));
        decoded.set(path,clip);
      }
    };
    await Promise.all(Array.from({length:4},prepare));
    for(const [key,values]of Object.entries(manifest))this.clips.set(key,values.map(path=>decoded.get(path)));
  }

  unlock() {
    if (!this.muted && this.context?.state === "suspended" && !this.resuming) {
      this.resuming = this.context
        .resume()
        .catch(() => {})
        .finally(() => {
          this.resuming = null;
        });
    }
  }

  event(event,match,actor,world){
    if(!audienceAllows(event,world.battle?.localActor??actor,world.battle?.actor??actor,world.battle?.observer))return;
    if(event.kind==="skillSoundStop"){this.stopLoop(event.token);return;}
    if(event.kind!=="skillSound")return;
    const source=match.units.get(event.source),definition=match.data.explicitSounds?.[event.key]?.source;
    if(!source||!event.global&&!match.visibleTo(actor,source))return;
    const [x,y]=world.cameraTarget;
    const px=event.x??source.x/256,py=event.y??source.y/256;
    const spatial=event.global?undefined:{source:{x:px,y:py,z:world.height(px,py)},listener:{x,y,z:world.height(x,y),yaw:0},volume:(definition?.volume??127)/127,maxDistance:2400};
    if(event.loop)this.playLoop(event.token,event.key,spatial);else this.play(event.key,spatial);
  }

  sync(match,actor,world){
    const desired=new Map();for(const hero of match.players)if(hero)for(const loop of heroKit(hero.key)?.audioLoops?.(match,hero)??[])desired.set(loop.token,loop);
    for(const token of this.loops.keys())if(!desired.has(token))this.stopLoop(token);
    if(this.muted||document.hidden){this.stopLoops();return;}
    for(const loop of desired.values()){
      const source=match.units.get(loop.source);if(!source||!loop.global&&!match.visibleTo(actor,source)){this.stopLoop(loop.token);continue;}
      this.event({kind:"skillSound",loop:true,...loop},match,actor,world);
    }
  }

  playLoop(token,key,spatial){
    if(typeof token!=="string"||!/^[a-zA-Z0-9:_-]{1,128}$/.test(token)||this.muted||document.hidden)return;
    const clips=this.clips.get(key);if(!clips?.length)return;
    let entry=this.loops.get(token);if(entry&&entry.key!==key){this.stopLoop(token);entry=null;}
    const dx=spatial?spatial.source.x-spatial.listener.x:0,dy=spatial?spatial.source.y-spatial.listener.y:0,maximum=spatial?.maxDistance??2400,volume=(spatial?.volume??1)*Math.max(0,1-Math.hypot(dx,dy)/maximum),pan=Math.max(-1,Math.min(1,dx/maximum));
    if(entry){
      if(entry.gain)entry.gain.gain.value=volume;if(entry.panner)entry.panner.pan.value=pan;
      const volumeMilli=Math.round(volume*1000);if(entry.platform&&entry.volumeMilli!==volumeMilli){entry.volumeMilli=volumeMilli;this.platform.send("sound",{key:entry.clip.key,sequence:++this.played,loop:true,token,volumeMilli});}return;
    }
    if(this.loops.size>=16)return;
    const clip=clips[0];entry={token,key,clip,platform:Boolean(this.platform),volumeMilli:Math.round(volume*1000)};
    if(this.platform){this.platform.send("sound",{key:clip.key,sequence:++this.played,loop:true,token,volumeMilli:entry.volumeMilli});this.loops.set(token,entry);this.record(key,clip,spatial);return;}
    if(this.context?.state!=="running"||this.voices.size>=32)return;
    const voice=this.context.createBufferSource(),gain=this.context.createGain(),panner=this.context.createStereoPanner();voice.buffer=clip.buffer;voice.loop=true;gain.gain.value=volume;panner.pan.value=pan;voice.connect(gain);gain.connect(panner);panner.connect(this.gain);Object.assign(entry,{voice,gain,panner});
    this.loops.set(token,entry);this.voices.add(voice);voice.onended=()=>{this.voices.delete(voice);if(this.loops.get(token)===entry)this.loops.delete(token);voice.disconnect();gain.disconnect();panner.disconnect();};voice.start();this.played++;this.record(key,clip,spatial);
  }

  stopLoop(token){const entry=this.loops.get(token);if(!entry)return;this.loops.delete(token);if(entry.platform)this.platform.send("sound-stop",{token});else{this.voices.delete(entry.voice);entry.voice.stop();}}

  stopLoops(){for(const token of this.loops.keys())this.stopLoop(token);}

  play(key,spatial) {
    const clips = this.clips.get(key);
    if(!clips?.length||this.muted||document.hidden)return;
    const now=Math.round(performance.now()),previous=this.last.get(key);
    if(previous!==undefined&&/(?:Select|Move)$/.test(key)&&now-previous<300)return;
    const index=(this.variants.get(key)??0)%clips.length,clip=clips[index];
    if(this.platform){
      this.last.set(key,now);this.variants.set(key,index+1);
      this.platform.send("sound",{key:clip.key,sequence:++this.played,spatial});this.record(key,clip,spatial);return;
    }
    if (
      this.context.state !== "running" ||
      this.voices.size >= 32
    )
      return;
    this.last.set(key,now);this.variants.set(key,index+1);
    const voice = this.context.createBufferSource();
    voice.buffer = clip.buffer;
    const gain=this.context.createGain(),panner=this.context.createStereoPanner();let volume=spatial?.volume??1;
    if(spatial){
      const dx=spatial.source.x-spatial.listener.x,dy=spatial.source.y-spatial.listener.y,distance=Math.hypot(dx,dy);
      volume*=Math.max(0,1-distance/spatial.maxDistance);panner.pan.value=Math.max(-1,Math.min(1,dx/spatial.maxDistance));
    }
    gain.gain.value=volume;voice.connect(gain);gain.connect(panner);panner.connect(this.gain);
    this.voices.add(voice);
    voice.onended = () => {
      this.voices.delete(voice);
      voice.disconnect();gain.disconnect();panner.disconnect();
    };
    voice.start();
    this.played++;
    this.record(key,clip,spatial);
  }

  record(key,clip,spatial){this.recent.push({key,path:clip.path,spatial:Boolean(spatial),sequence:this.played});if(this.recent.length>64)this.recent.shift();}
}
