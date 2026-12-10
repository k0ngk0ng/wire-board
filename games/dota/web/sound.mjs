export class DotaSound {
  constructor(root) {
    this.root = root;
    this.platform=window.dotaPlatform;
    this.muted = localStorage.getItem("dota-sound-muted") === "true";
    this.clips = new Map();
    this.last = new Map();
    this.played = 0;
    this.voices = new Set();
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
      if (this.muted) for (const voice of this.voices) voice.stop();
      label();
    };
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
    if(event.kind!=="skillSound")return;
    if(event.audienceActor!==undefined&&event.audienceActor!==actor)return;
    const source=match.units.get(event.source),definition=match.data.explicitSounds?.[event.key]?.source;
    if(!source||!event.global&&!match.visibleTo(actor,source))return;
    const [x,y]=world.cameraTarget;
    const spatial=event.global?undefined:{source:{x:source.x/256,y:source.y/256,z:world.height(source.x/256,source.y/256)},listener:{x,y,z:world.height(x,y),yaw:0},volume:(definition?.volume??100)/100,maxDistance:2400};
    this.play(event.key,spatial);
  }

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
