export class DotaSound {
  constructor(root) {
    this.root = root;
    this.platform=window.dotaPlatform;
    this.muted = localStorage.getItem("dota-sound-muted") === "true";
    this.clips = new Map();
    this.last = new Map();
    this.played = 0;
    this.voices = new Set();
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
    if(this.platform){
      for(const [key,paths]of Object.entries(manifest)){
        const body=assets.bytes.get(paths[0]);
        if(!body)continue;
        const bytes=new Uint8Array(body),parts=[];
        for(let offset=0;offset<bytes.length;offset+=32768)parts.push(String.fromCharCode(...bytes.subarray(offset,offset+32768)));
        const source="data:audio/wav;base64,"+btoa(parts.join(""));
        this.clips.set(key,source);
        this.platform.send("sound-register",{key,source});
      }
      return;
    }
    if(!globalThis.AudioContext)return;
    try {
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
      await Promise.all(
        Object.entries(manifest).map(async ([key, paths]) => {
          const bytes = assets.bytes.get(paths[0]);
          if (bytes)
            this.clips.set(
              key,
              await this.context.decodeAudioData(bytes.slice(0)),
            );
        }),
      );
    } catch {
      return;
    }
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

  play(key) {
    if(this.platform){if(this.clips.has(key))this.platform.send("sound",{key,sequence:++this.played});return;}
    const clip = this.clips.get(key);
    if (
      !clip ||
      this.muted ||
      this.context.state !== "running" ||
      document.hidden ||
      this.voices.size >= 10
    )
      return;
    const time = this.context.currentTime,
      previous = this.last.get(key);
    if (previous !== undefined && time - previous < 0.3) return;
    this.last.set(key, time);
    const voice = this.context.createBufferSource();
    voice.buffer = clip;
    voice.connect(this.gain);
    this.voices.add(voice);
    voice.onended = () => {
      this.voices.delete(voice);
      voice.disconnect();
    };
    voice.start();
    this.played++;
  }
}
