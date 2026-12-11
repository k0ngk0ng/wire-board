import { silenceDataURL } from "./audio-silence.ts";
import { toneDataURL, type Sound } from "./audio-tones.ts";
import { NativeAudioStream, normalizeStreamConfig } from "./audio-stream.ts";
import { NativePCMStream, normalizePCMConfig } from "./audio-pcm-stream.ts";
import { NativeContinuousLoops } from "./audio-continuous.ts";
import { NativeSpatialAudio, normalizeSpatialOptions, type SpatialListener, type SpatialOptions, type TransientOptions } from "./audio-spatial.ts";
import { NativeAudioPreparation } from "./audio-preparation.ts";
import type {
  GameAudioPCMStreamConfig,
  GameAudioPCMStreamHandle,
} from "./game-api/audio-pcm-stream";
import type {
  GameAudioStreamConfig,
  GameAudioStreamHandle,
} from "./game-api/audio-stream";
export type { Sound } from "./audio-tones.ts";
type Clip = {
  src: string;
  volume?: number;
  fallback?: string;
  alternatives?: readonly string[];
  startOffset?: number;
  loopStartSeconds?: number;
  reuseLoaded?: boolean;
};
type Task = {
  owner: string;
  priority: number;
  clips: Clip[];
  starting: boolean;
  generation: number;
  pendingLoopRestart?: number;
  deferredStart?: boolean;
};
type PlaybackOptions = { volume?: number };
type MusicOptions = PlaybackOptions & {
  loop?: boolean;
  startOffset?: number;
  playbackID?: string;
  loopStartSeconds?: number;
};
type TrackOptions = MusicOptions & { muted?: boolean; rate?: number };
type TrackRestoreOptions = {
  startOffset: number;
  muted?: boolean;
  paused?: boolean;
};
type TrackVoice = {
  owner: string;
  key: string;
  audio: GameAudio;
  signature: string;
  playbackID?: string;
  pending: Promise<boolean>;
  paused: boolean;
  stopped: boolean;
  clip: Clip;
  loop: boolean;
  rate: number;
};
type LoopOptions = { volume?: number; rate?: number; continuous?: boolean; seamOverlapMS?: number; pitchMilli?: number; group?: string };
type EffectOptions = {
  playbackID: string;
  startOffset?: number;
  reuseLoaded?: boolean;
};
type FiniteVoice = {
  owner: string;
  playbackID: string;
  sources: string;
  player: GameAudio;
  pending: Promise<boolean>;
};
type LoopVoice = {
  owner: string;
  key: string;
  sources: string[];
  media: HTMLAudioElement;
  sourceIndex: number;
  starting: boolean;
  generation: number;
  pending: Promise<boolean>;
  volume: number;
  rate: number;
  group?: string;
  frame?: number;
};
const SILENCE = silenceDataURL();



export class GameAudio {
  private media?: HTMLAudioElement;


  private mediaOwner?: string;
  private background?: GameAudio;
  private backgroundOwner?: string;
  private backgroundSources = "";
  private loops = new Map<string, LoopVoice>();
  private continuous?: NativeContinuousLoops;
  private spatial?: NativeSpatialAudio;
  private spatialHistory = new Map<string, Set<string>>();
  private groupVolumes = new Map<string, Map<string, number>>();


  private tracks = new Map<string, TrackVoice>();
  private silent = false;
  private pausedOwners = new Set<string>();
  private factory: () => HTMLAudioElement;
  private allowed = true;
  private level = 1;
  private clipVolume = 1;
  private primed = false;
  private unlocking?: Promise<boolean>;
  private cancelUnlock?: () => void;
  private serial = 0;
  private task?: Task;
  private assets = "";
  private preparation: NativeAudioPreparation;
  constructor(factory: () => HTMLAudioElement = () => new Audio()) {
    this.factory = factory;
    this.preparation = new NativeAudioPreparation(factory);
  }
  get enabled() {
    return this.allowed && this.level > 0;
  }
  setVolume(value: number) {
    if (!Number.isFinite(value)) return;
    this.level = Math.max(0, Math.min(1, value));
    if (this.level === 0) this.stop();
    if (this.media) this.media.volume = this.level * this.clipVolume;
    this.background?.setVolume(this.level);
    this.stream?.controller.setVolume(this.level);
    this.pcm?.controller.setVolume(this.level);
    this.continuous?.setVolume(this.level);
    this.spatial?.setVolume(this.level);
    for (const voice of this.finite.values())
      voice.player.setVolume(this.level);
    for (const voice of this.loops.values())
      voice.media.volume = voice.volume * this.level * this.groupLevel(voice.owner, voice.group) / 10000;
    for (const voice of this.tracks.values()) voice.audio.setVolume(this.level);
  }
  private setClipVolume(value: number) {
    this.clipVolume = value;
    if (this.media) this.media.volume = this.level * value;
  }
  private createElement() {
    const media = this.factory();
    media.dataset.platformAudio = "";
    media.preload = "none";
    media.hidden = true;
    media.muted = !this.allowed || this.silent;
    media.volume = this.level * this.clipVolume;
    if (typeof document !== "undefined") document.body.append(media);
    return media;
  }
  private element() {
    this.media ??= this.createElement();
    return this.media;
  }
  mount() {
    this.element();
  }
  setAssetsBase(value: string) {
    this.assets = value.replace(/\/$/, "");
  }
  setEnabled(value: boolean) {
    this.allowed = value;
    if (!value) this.stop();
  }
  private available() {
    return (
      this.enabled && (typeof document === "undefined" || !document.hidden)
    );
  }
  private playbackSession() {
    try {
      const session = (
        navigator as Navigator & { audioSession?: { type: string } }
      ).audioSession;
      if (session && session.type !== "playback") session.type = "playback";
    } catch {
      /* HTML media remains the fallback where Audio Session is absent. */
    }
  }
  async unlock(): Promise<boolean> {
    if (!this.available()) return false;
    if (this.unlocking) return this.unlocking;
    void this.background?.unlock();
    void this.continuous?.unlock();
    void this.spatial?.unlock();
    if (this.primed || this.task) return true;
    const media = this.element(),
      serial = this.serial;
    this.playbackSession();
    this.mediaOwner = undefined;
    media.src = SILENCE;
    media.muted = true;
    const pending = new Promise<boolean>((resolve) => {
      let finished = false;
      const finish = (success: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        media.removeEventListener("error", cancel);
        if (this.cancelUnlock === cancel) this.cancelUnlock = undefined;
        const current = serial === this.serial;
        const primed =
          success && current && this.available() && media.src === SILENCE;
        if (current) {
          this.primed = primed;
          if (media.src === SILENCE) {
            media.pause();
            media.removeAttribute("src");
            media.load();
          }
        }
        resolve(primed);
      };
      const cancel = () => finish(false);
      const timeout = setTimeout(cancel, 2000);
      this.cancelUnlock = cancel;
      media.addEventListener("error", cancel, { once: true });
      try {
        void media.play().then(() => finish(true), cancel);
      } catch {
        cancel();
      }
    }).finally(() => {
      if (this.unlocking === pending) this.unlocking = undefined;
    });
    this.unlocking = pending;
    return pending;
  }
  pause(owner: string) {
    this.pausedOwners.add(owner);
    this.continuous?.pause(owner);
    if (this.spatial?.owner === owner) { this.spatial.stop(); this.spatial = undefined; }
    if (this.task?.owner === owner) {
      this.task.generation++;
      this.media?.pause();
    }
    for (const voice of this.loops.values()) {
      if (voice.owner !== owner) continue;
      voice.generation++;
      voice.media.pause();
      if (voice.frame !== undefined) cancelAnimationFrame(voice.frame);
      voice.frame = undefined;
    }
    this.background?.pause(owner);
    if (this.stream?.owner === owner) this.stream.controller.pause();
    if (this.pcm?.owner === owner) this.pcm.controller.pause();
    for (const voice of this.finite.values()) if (voice.owner === owner) voice.player.pause(owner);
    for (const voice of this.tracks.values())
      if (voice.owner === owner && !voice.stopped) voice.audio.pause(owner);
  }
  async resume(owner: string): Promise<boolean> {
    if (!this.pausedOwners.delete(owner) || !this.available()) return false;
    const pending: Promise<boolean>[] = [];
    if (this.continuous?.owner === owner) pending.push(this.continuous.resume(owner));
    const task = this.task;
    if (task?.owner === owner && task.deferredStart) {
      task.deferredStart = false;
      pending.push(this.next(task));
    } else if (task?.owner === owner && this.media?.src) {
      const media = this.media;
      const generation = ++task.generation;
      task.starting = false;
      pending.push(
        (async () => {
          try {
            this.seekPendingLoopRestart(task, media);
            await media.play();
            if (
              this.task !== task ||
              task.generation !== generation ||
              !this.available() ||
              this.pausedOwners.has(owner)
            ) {
              if (!this.task || this.pausedOwners.has(this.task.owner))
                media.pause();
              return false;
            }
            return true;
          } catch {
            if (this.task === task && task.generation === generation)
              this.stopEffects(owner);
            return false;
          }
        })(),
      );
    }
    for (const voice of this.loops.values()) {
      if (voice.owner !== owner) continue;
      const generation = ++voice.generation;
      voice.starting = false;
      pending.push(
        (async () => {
          try {
            await voice.media.play();
            if (
              !this.loopCurrent(voice) ||
              voice.generation !== generation ||
              this.pausedOwners.has(owner)
            ) {
              if (!this.loopCurrent(voice) || this.pausedOwners.has(owner))
                voice.media.pause();
              return false;
            }
            this.tuneLoop(voice, {});
            return true;
          } catch {
            if (voice.generation === generation) this.releaseLoop(voice);
            return false;
          }
        })(),
      );
    }
    if (this.background) pending.push(this.background.resume(owner));
    if (this.stream?.owner === owner) pending.push(this.stream.controller.resume());
    if (this.pcm?.owner === owner) pending.push(this.pcm.controller.resume());
    for (const voice of this.finite.values()) if (voice.owner === owner) pending.push(voice.player.resume(owner));
    for (const voice of this.tracks.values()) {
      if (voice.owner !== owner || voice.stopped || voice.paused) continue;
      voice.pending = voice.audio.resume(owner);
      pending.push(voice.pending);
    }
    return (await Promise.all(pending)).some(Boolean);
  }
  stop(owner?: string) {
    if (owner !== undefined) this.preparation.cancel(owner);
    if (owner === undefined) this.pausedOwners.clear();
    else this.pausedOwners.delete(owner);
    this.stopEffects(owner);
    if (owner === undefined || this.continuous?.owner === owner) { this.continuous?.stop();this.continuous = undefined; }
    if (owner === undefined || this.spatial?.owner === owner) { this.spatial?.stop(); this.spatial = undefined; }
    if (owner === undefined || this.stream?.owner === owner)
      this.stream?.controller.stop();
    if (owner === undefined || this.pcm?.owner === owner)
      this.pcm?.controller.stop();
    for (const voice of this.loops.values())
      if (owner === undefined || voice.owner === owner) this.releaseLoop(voice);
    for (const [key, voice] of this.finite)
      if (owner === undefined || voice.owner === owner) {
        this.finite.delete(key);
        voice.player.dispose();
      }
    this.background?.stop(owner);
    for (const voice of this.tracks.values())
      if (owner === undefined || voice.owner === owner)
        this.releaseTrack(voice);
    if (owner === undefined || this.backgroundOwner === owner) {
      this.backgroundOwner = undefined;
      this.backgroundSources = "";
    }
  }
  private stopEffects(owner?: string, keepLoadedSource = false) {
    if (owner !== undefined && (this.task?.owner ?? this.mediaOwner) !== owner)
      return;
    this.serial++;
    this.cancelUnlock?.();
    this.unlocking = undefined;
    this.task = undefined;
    this.mediaOwner = undefined;
    if (this.media) {
      this.media.onended = null;
      this.media.onerror = null;
      this.media.onloadedmetadata = null;
      this.media.muted = true;
      this.media.pause();
      if (!keepLoadedSource) {
        this.media.removeAttribute("src");
        this.media.load();
      }
    }
  }
  dispose() {
    this.stop();
    this.groupVolumes.clear();
    this.preparation.cancel();
    this.tracks.clear();
    this.background?.dispose();
    this.media?.remove();
    this.media = undefined;
    this.primed = false;
  }
  channel(owner: string) {
    return {
      prepare: (sources: readonly string[], options: { signal?: AbortSignal } = {}) => this.preparation.prepare(owner, sources, options.signal),
      play: (sources: readonly string[], options: PlaybackOptions = {}) => {
        if (!options || (options.volume !== undefined && !Number.isFinite(options.volume))) return Promise.resolve(false);
        const volume = Math.max(0, Math.min(1, options.volume ?? 1));
        return this.start(
          sources.map((src) => ({ src, volume })),
          owner,
          1,
        );
      },
      playWithFallback: (sources: readonly string[]) =>
        sources.length
          ? this.start([{ src: sources[0], fallback: sources[1] }], owner, 1)
          : Promise.resolve(false),
      effect: (
        lane: string,
        sources: readonly string[],
        options: EffectOptions,
      ) => this.startFinite(owner, lane, sources, options),
      stopEffect: (lane: string, expectedPlaybackID?: string) => {
        const key = JSON.stringify([owner, lane]);
        const voice = this.finite.get(key);
        if (
          !voice ||
          (expectedPlaybackID !== undefined &&
            voice.playbackID !== expectedPlaybackID)
        )
          return;
        this.finite.delete(key);
        voice.player.dispose();
      },
      spatial: (key: string, sources: readonly string[], options: SpatialOptions) => this.startSpatial(owner, key, sources, options),
      transient: (key: string, sources: readonly string[], options: TransientOptions) => this.startSpatial(owner, key, sources, {
        ...options,
        playbackID: options?.playbackID,
        source: { x: 0, y: 0, z: 0 },
        listener: { x: 0, y: 0, z: 0, yaw: 0 },
      }, true),
      spatialListener: (listener: SpatialListener) => { if (this.spatial?.owner === owner) this.spatial.setListener(listener); },
      volumeGroup: (group: string, volumeBasisPoints: number) => this.setGroupVolume(owner, group, volumeBasisPoints),
      stopSpatial: (key?: string) => { if (this.spatial?.owner === owner) this.spatial.stopKey(key); },
      openStream: (options: GameAudioStreamConfig) =>
        this.openStream(owner, options),
      openPCMStream: (options: GameAudioPCMStreamConfig) =>
        this.openPCMStream(owner, options),
      stop: () => this.stop(owner),
      pause: () => this.pause(owner),
      resume: () => this.resume(owner),
      music: (sources: readonly string[], options: MusicOptions = {}) =>
        this.startMusic(sources, owner, options),
      stopMusic: () => this.background?.stop(owner),
      loop: (
        key: string,
        sources: readonly string[],
        options: LoopOptions = {},
      ) => this.startLoop(owner, key, sources, options),
      stopLoop: (key: string) => {
        if (this.continuous?.owner === owner) this.continuous.stopKey(key);
        const voice = this.loops.get(key);
        if (voice?.owner === owner) this.releaseLoop(voice);
      },
      track: (
        key: string,
        sources: readonly string[],
        options: TrackOptions = {},
      ) => this.startTrack(owner, key, sources, options),
      stopTrack: (key: string) => {
        const voice = this.tracks.get(this.trackKey(owner, key));
        if (voice) this.releaseTrack(voice);
      },
      muteTrack: (key: string, muted: boolean) => {
        const voice = this.tracks.get(this.trackKey(owner, key));
        if (voice && !voice.stopped) this.silenceTrack(voice, muted);
      },
      pauseTrack: (key: string) => {
        const voice = this.tracks.get(this.trackKey(owner, key));
        if (!voice || voice.stopped) return;
        voice.paused = true;
        voice.audio.pause(owner);
      },
      resumeTrack: (key: string) => this.resumeTrack(owner, key),
      seekTrack: (key: string, offsetSeconds: number) =>
        this.seekTrack(owner, key, offsetSeconds),
      restoreTrack: (
        key: string,
        playbackID: string,
        options: TrackRestoreOptions,
      ) => this.restoreTrack(owner, key, playbackID, options),
    };
  }
  private trackKey(owner: string, key: string) {
    return JSON.stringify([owner, key]);
  }
  private groupLevel(owner: string, group?: string) { return group ? this.groupVolumes.get(owner)?.get(group) ?? 10000 : 10000; }
  private setGroupVolume(owner: string, group: string, volumeBasisPoints: number) {
    if (typeof group !== "string" || !/^[a-zA-Z0-9:_-]{1,64}$/.test(group) || !Number.isSafeInteger(volumeBasisPoints) || volumeBasisPoints < 0 || volumeBasisPoints > 10000) return false;
    let groups = this.groupVolumes.get(owner);
    if (!groups) {
      if (this.groupVolumes.size >= 8) this.groupVolumes.delete(this.groupVolumes.keys().next().value!);
      this.groupVolumes.set(owner, groups = new Map());
    }
    if (!groups.has(group) && groups.size >= 32) return false;
    groups.set(group, volumeBasisPoints);
    if (this.spatial?.owner === owner) this.spatial.setGroupVolume(group, volumeBasisPoints);
    for (const voice of this.loops.values()) if (voice.owner === owner && voice.group === group) this.tuneLoop(voice, {}, true);
    return true;
  }
  private startSpatial(owner: string, key: string, requested: readonly string[], options: SpatialOptions, centered = false): Promise<boolean> {
    const normalized = normalizeSpatialOptions(options);
    const sources = [...new Set(requested.filter(source => typeof source === "string" && source.length > 0 && (source.startsWith("data:audio/") ? source.length <= 2_800_000 : source.length <= 4096)))];
    if (!normalized || typeof key !== "string" || !key || key.length > 128 || !sources.length || sources.length > 4) return Promise.resolve(false);
    if (centered) normalized.centered = true;
    let history = this.spatialHistory.get(owner);
    if (!history) {
      if (this.spatialHistory.size >= 8) this.spatialHistory.delete(this.spatialHistory.keys().next().value!);
      this.spatialHistory.set(owner, history = new Set());
    }
    const identity = JSON.stringify([centered, key, normalized.playbackID]);
    if (history.has(identity)) return Promise.resolve(false);
    if (history.size >= 256) history.delete(history.values().next().value!);
    history.add(identity);
    if (!this.available() || this.pausedOwners.has(owner)) return Promise.resolve(false);
    if (this.spatial && (this.spatial.owner !== owner || this.spatial.stopped)) { this.spatial.stop(); this.spatial = undefined; }
    if (!this.spatial) {
      this.playbackSession();
      this.spatial = NativeSpatialAudio.prepare(owner, () => this.createElement(), () => this.available() && !this.pausedOwners.has(owner));
    }
    if (!this.spatial) return Promise.resolve(false);
    this.spatial.setVolume(this.level);
    for (const [group, value] of this.groupVolumes.get(owner) ?? []) this.spatial.setGroupVolume(group, value);
    return this.spatial.play(key, sources, normalized);
  }
  private releaseTrack(voice: TrackVoice) {
    voice.stopped = true;
    voice.paused = false;
    voice.audio.dispose();
  }
  private silenceTrack(voice: TrackVoice, muted: boolean) {
    voice.audio.silent = muted;
    if (voice.audio.media) voice.audio.media.muted = muted || !this.available();
  }
  private resumeTrack(owner: string, key: string): Promise<boolean> {
    const voice = this.tracks.get(this.trackKey(owner, key));
    if (!voice || voice.stopped || !voice.paused || !this.available())
      return Promise.resolve(false);
    voice.paused = false;
    if (this.pausedOwners.has(owner)) return Promise.resolve(false);
    voice.pending = voice.audio.resume(owner);
    return voice.pending;
  }
  private seekTrack(owner: string, key: string, offset: number): boolean {
    const voice = this.tracks.get(this.trackKey(owner, key));
    const media = voice?.audio.media;
    const task = voice?.audio.task;
    if (
      !this.available() ||
      !voice ||
      voice.stopped ||
      !task ||
      !Number.isFinite(offset) ||
      offset < 0
    )
      return false;
    if (task.deferredStart) {
      voice.clip.startOffset = offset;
      return true;
    }
    if (!media?.src) return false;
    const loopStart = voice.clip.loopStartSeconds;
    if (media.ended && !media.loop && loopStart === undefined) return false;
    if (media.readyState === 0) {


      voice.clip.startOffset = offset;
      task.pendingLoopRestart = undefined;
      return true;
    }
    const duration = media.duration;
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      (loopStart !== undefined && loopStart >= duration) ||
      (!media.loop && loopStart === undefined && offset >= duration)
    )
      return false;
    const position =
      loopStart !== undefined && offset >= loopStart
        ? loopStart + ((offset - loopStart) % (duration - loopStart))
        : media.loop
          ? offset % duration
          : offset;
    try {
      media.currentTime = position;
    } catch {
      return false;
    }
    voice.clip.startOffset = offset;


    task.pendingLoopRestart = undefined;
    return true;
  }
  private restoreTrack(
    owner: string,
    key: string,
    playbackID: string,
    options: TrackRestoreOptions,
  ): Promise<boolean> {
    const id = this.trackKey(owner, key),
      previous = this.tracks.get(id);
    if (
      !this.available() ||
      this.pausedOwners.has(owner) ||
      !previous?.loop ||
      !playbackID ||
      previous.playbackID !== playbackID ||
      !Number.isFinite(options.startOffset) ||
      options.startOffset < 0
    )
      return Promise.resolve(false);
    const paused = options.paused ?? previous.paused;
    if (!previous.stopped && previous.audio.task) {
      if (!this.seekTrack(owner, key, options.startOffset))
        return Promise.resolve(false);
      if (options.muted !== undefined)
        this.silenceTrack(previous, options.muted);
      if (paused) {
        previous.paused = true;
        previous.audio.pause(owner);
        return Promise.resolve(true);
      }
      if (previous.paused) return this.resumeTrack(owner, key);
      return previous.pending;
    }
    const muted = options.muted ?? previous.audio.silent;
    this.releaseTrack(previous);
    const audio = new GameAudio(this.factory);
    audio.setVolume(this.level);
    audio.silent = muted;
    const media = audio.element();
    media.dataset.platformTrack = key;
    media.loop = previous.loop && previous.clip.loopStartSeconds === undefined;
    media.defaultPlaybackRate = previous.rate;
    media.playbackRate = previous.rate;
    const clip = { ...previous.clip, startOffset: options.startOffset };
    const voice: TrackVoice = {
      ...previous,
      audio,
      clip,
      paused,
      stopped: false,
      pending: Promise.resolve(false),
    };
    this.tracks.set(id, voice);
    voice.pending = audio.start([clip], owner, 1, paused);
    return voice.pending;
  }
  private startTrack(
    owner: string,
    key: string,
    requested: readonly string[],
    options: TrackOptions,
  ): Promise<boolean> {
    if (
      !this.available() ||
      this.pausedOwners.has(owner) ||
      !key ||
      key.length > 128
    )
      return Promise.resolve(false);
    const loop = options.loop ?? false;
    const loopStart = options.loopStartSeconds ?? 0;
    const rate = options.rate ?? 1;
    if (
      (options.startOffset !== undefined &&
        (!Number.isFinite(options.startOffset) || options.startOffset < 0)) ||
      !Number.isFinite(loopStart) ||
      loopStart < 0 ||
      (options.loopStartSeconds !== undefined && !loop) ||
      !Number.isFinite(rate) ||
      rate < 0.25 ||
      rate > 4
    )
      return Promise.resolve(false);
    const sources = [...new Set(requested.filter(Boolean))];
    if (!sources.length) return Promise.resolve(false);
    const id = this.trackKey(owner, key);
    const previous = this.tracks.get(id);
    const signature = JSON.stringify([sources, loop, loopStart, rate]);
    if (
      previous &&
      options.playbackID !== undefined &&
      previous.playbackID === options.playbackID
    ) {
      if (
        previous.signature !== signature ||
        previous.stopped ||
        !previous.audio.task
      )
        return Promise.resolve(false);
      if (options.muted !== undefined)
        this.silenceTrack(previous, options.muted);
      return previous.pending;
    }
    if (previous?.paused) return Promise.resolve(false);
    if (!previous && this.tracks.size >= 64) {


      const retired = [...this.tracks.entries()].find(
        ([, v]) => v.owner !== owner && v.stopped,
      );
      if (!retired) return Promise.resolve(false);
      this.tracks.delete(retired[0]);
    }
    if (previous) this.releaseTrack(previous);
    const audio = new GameAudio(this.factory);
    audio.setVolume(this.level);
    audio.silent = options.muted ?? false;
    const media = audio.element();
    media.dataset.platformTrack = key;
    media.loop = loop && loopStart === 0;
    media.defaultPlaybackRate = rate;
    media.playbackRate = rate;
    const clip: Clip = {
      src: sources[0],
      fallback: sources[1],
      startOffset: options.startOffset ?? 0,
      loopStartSeconds: loopStart > 0 ? loopStart : undefined,
    };
    const voice: TrackVoice = {
      owner,
      key,
      audio,
      signature,
      playbackID: options.playbackID,
      pending: Promise.resolve(false),
      paused: false,
      stopped: false,
      clip,
      loop,
      rate,
    };
    this.tracks.set(id, voice);


    voice.pending = audio.start([clip], owner, 1);
    return voice.pending;
  }
  private loopCurrent(voice: LoopVoice) {
    return this.loops.get(voice.key) === voice && this.available();
  }
  private releaseLoop(voice: LoopVoice) {
    if (this.loops.get(voice.key) === voice) this.loops.delete(voice.key);
    if (voice.frame !== undefined) cancelAnimationFrame(voice.frame);
    voice.frame = undefined;
    const media = voice.media;
    media.onended = null;
    media.onerror = null;
    media.muted = true;
    media.pause();
    media.removeAttribute("src");
    media.load();
    media.remove();
  }
  private tuneLoop(voice: LoopVoice, options: LoopOptions, immediate = false) {
    const bounded = (
      value: number | undefined,
      previous: number,
      min: number,
      max: number,
    ) =>
      value !== undefined && Number.isFinite(value)
        ? Math.max(min, Math.min(max, value))
        : previous;
    voice.volume = bounded(options.volume, voice.volume, 0, 1);
    voice.rate = bounded(options.pitchMilli === undefined ? options.rate : options.pitchMilli / 1000, voice.rate, 0.25, 4);
    voice.group = options.group ?? voice.group;
    const media = voice.media;
    if (immediate || typeof requestAnimationFrame === "undefined") {
      media.volume = voice.volume * this.level * this.groupLevel(voice.owner, voice.group) / 10000;
      media.playbackRate = voice.rate;
      return;
    }
    if (voice.frame !== undefined) return;
    let previous: number | undefined;
    const ramp = (now: number) => {
      voice.frame = undefined;
      if (!this.loopCurrent(voice)) {
        this.releaseLoop(voice);
        return;
      }
      const elapsed = previous === undefined ? 16 : Math.max(1, now - previous);
      previous = now;
      const blend = 1 - Math.exp(-elapsed / 40);
      const targetVolume = voice.volume * this.level * this.groupLevel(voice.owner, voice.group) / 10000;
      media.volume += (targetVolume - media.volume) * blend;
      media.playbackRate += (voice.rate - media.playbackRate) * blend;
      if (
        Math.abs(media.volume - targetVolume) < 0.001 &&
        Math.abs(media.playbackRate - voice.rate) < 0.001
      ) {
        media.volume = targetVolume;
        media.playbackRate = voice.rate;
      } else voice.frame = requestAnimationFrame(ramp);
    };
    voice.frame = requestAnimationFrame(ramp);
  }
  private startLoop(owner: string, key: string, requested: readonly string[], options: LoopOptions): Promise<boolean> {
    if (!options || typeof options !== "object" || options.pitchMilli !== undefined && (!Number.isSafeInteger(options.pitchMilli) || options.pitchMilli < 250 || options.pitchMilli > 4000) || options.group !== undefined && (typeof options.group !== "string" || !/^[a-zA-Z0-9:_-]{1,64}$/.test(options.group))) return Promise.resolve(false);
    if (options.group && options.continuous) options = { ...options, continuous: false };
    if (!this.available() || this.pausedOwners.has(owner) || !key) return Promise.resolve(false);
    if (this.continuous && (this.continuous.owner !== owner || this.continuous.stopped)) { this.continuous.stop();this.continuous = undefined; }
    if (!options.continuous) {
      if (this.continuous?.owner === owner) this.continuous.stopKey(key);
      return this.startNativeLoop(owner, key, requested, options);
    }
    const sources = [...new Set(requested.filter(Boolean))];
    for (const voice of this.loops.values()) if (voice.owner !== owner) this.releaseLoop(voice);
    if (!sources.length) {
      this.continuous?.stopKey(key);
      const old = this.loops.get(key);if (old?.owner === owner) this.releaseLoop(old);
      return Promise.resolve(false);
    }
    if (!this.continuous) {
      this.playbackSession();this.continuous = NativeContinuousLoops.prepare(owner, () => this.createElement(), () => this.available());
    }
    const backend = this.continuous;
    if (!backend) return this.startNativeLoop(owner, key, sources, options, "unsupported-capability");
    backend.setVolume(this.level);this.playbackSession();
    if (backend.failed(key, sources)) return this.startNativeLoop(owner, key, sources, options, "decode-failed");
    const previous = this.loops.get(key);if (previous) this.releaseLoop(previous);
    return backend.loop(key, sources, options).then(ok => {
      if (!ok && this.continuous === backend && backend.failed(key, sources) && this.available() && !this.pausedOwners.has(owner))
        return this.startNativeLoop(owner, key, sources, options, "decode-failed");
      return ok;
    });
  }
  private startNativeLoop(
    owner: string,
    key: string,
    requested: readonly string[],
    options: LoopOptions,
    fallback?: string,
  ): Promise<boolean> {
    if (!this.available() || this.pausedOwners.has(owner) || !key)
      return Promise.resolve(false);
    const sources = [...new Set(requested.filter(Boolean))];


    for (const voice of this.loops.values())
      if (voice.owner !== owner) this.releaseLoop(voice);
    const previous = this.loops.get(key);
    if (
      previous &&
      JSON.stringify(previous.sources) === JSON.stringify(sources)
    ) {
      this.tuneLoop(previous, options);
      return previous.pending;
    }
    if (previous) this.releaseLoop(previous);
    if (!sources.length) return Promise.resolve(false);
    const media = this.createElement();
    media.dataset.platformLoop = key;
    if (fallback) media.dataset.continuousFallback = fallback;
    media.loop = true;


    const pitch = media as HTMLAudioElement & {
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    pitch.preservesPitch = false;
    if ("mozPreservesPitch" in pitch) pitch.mozPreservesPitch = false;
    if ("webkitPreservesPitch" in pitch) pitch.webkitPreservesPitch = false;
    const voice: LoopVoice = {
      owner,
      key,
      sources,
      media,
      sourceIndex: 0,
      starting: false,
      generation: 0,
      pending: Promise.resolve(false),
      volume: 0.15,
      rate: 1,
    };
    this.loops.set(key, voice);
    this.tuneLoop(voice, options, true);
    this.playbackSession();
    voice.pending = this.playLoopSource(voice);
    return voice.pending;
  }
  private async playLoopSource(voice: LoopVoice): Promise<boolean> {
    const media = voice.media;
    while (voice.sourceIndex < voice.sources.length) {
      if (!this.loopCurrent(voice)) {
        this.releaseLoop(voice);
        return false;
      }
      if (this.pausedOwners.has(voice.owner)) return false;
      const index = voice.sourceIndex;
      media.onerror = () => {
        if (
          !this.loopCurrent(voice) ||
          this.pausedOwners.has(voice.owner) ||
          voice.starting ||
          voice.sourceIndex !== index
        )
          return;
        voice.sourceIndex++;
        voice.pending = this.playLoopSource(voice);
      };
      voice.starting = true;
      const generation = voice.generation;



      media.defaultPlaybackRate = voice.rate;
      media.src = voice.sources[index];
      this.tuneLoop(voice, {}, true);
      media.muted = this.silent;
      try {
        await media.play();
        if (!this.loopCurrent(voice)) {


          this.releaseLoop(voice);
          return false;
        }
        if (voice.generation !== generation) {
          if (this.pausedOwners.has(voice.owner)) media.pause();
          return false;
        }
        voice.starting = false;
        if (this.pausedOwners.has(voice.owner)) {
          media.pause();
          return false;
        }
        return true;
      } catch {
        if (voice.generation !== generation) return false;
        voice.starting = false;
        if (!this.loopCurrent(voice)) {
          this.releaseLoop(voice);
          return false;
        }
        if (this.pausedOwners.has(voice.owner)) return false;
        voice.sourceIndex++;
      }
    }
    this.releaseLoop(voice);
    return false;
  }
  private startMusic(
    sources: readonly string[],
    owner: string,
    options: MusicOptions,
  ): Promise<boolean> {
    if (!options || (options.volume !== undefined && !Number.isFinite(options.volume)))
      return Promise.resolve(false);
    if (
      options.startOffset !== undefined &&
      (!Number.isFinite(options.startOffset) || options.startOffset < 0)
    )
      return Promise.resolve(false);
    if (
      options.loopStartSeconds !== undefined &&
      (!Number.isFinite(options.loopStartSeconds) ||
        options.loopStartSeconds < 0 ||
        options.loop === false)
    )
      return Promise.resolve(false);
    if (!this.available() || this.pausedOwners.has(owner) || !sources.length)
      return Promise.resolve(false);
    const volume = Math.max(0, Math.min(1, options.volume ?? 1));
    const loopStart = options.loopStartSeconds ?? 0;
    const key = JSON.stringify([
      sources,
      options.loop ?? true,
      options.playbackID ?? null,
      loopStart,
    ]);
    if (
      this.backgroundOwner === owner &&
      this.backgroundSources === key &&
      this.background?.media &&
      !this.background.media.paused
    ) {
      this.background.setClipVolume(volume);
      return Promise.resolve(true);
    }
    this.background ??= new GameAudio(this.factory);
    this.background.setVolume(this.level);
    const media = this.background.element();
    media.dataset.platformMusic = "";
    media.loop = (options.loop ?? true) && loopStart === 0;
    this.backgroundOwner = owner;
    this.backgroundSources = key;
    return this.background.start(
      [
        {
          src: sources[0],
          volume,
          fallback: sources[1],
          startOffset: options.startOffset,
          loopStartSeconds: loopStart > 0 ? loopStart : undefined,
        },
      ],
      owner,
      1,
    );
  }
  play(sound: Sound): Promise<boolean> {
    if (!this.available()) return Promise.resolve(false);
    const fallback = toneDataURL(sound);
    const src = this.assets
      ? `${this.assets}/platform/audio/v1/${sound}.wav`
      : fallback;
    return this.start(
      [{ src, fallback: src === fallback ? undefined : fallback }],
      "platform",
      sound === "preview"
        ? 4
        : sound === "finish"
          ? 3
          : sound === "turn"
            ? 2
            : 1,
    );
  }
  private async start(
    clips: Clip[],
    owner: string,
    priority: number,
    initiallyPaused = false,
  ): Promise<boolean> {
    if (!this.available() || this.pausedOwners.has(owner) || !clips.length)
      return false;
    if (this.task && !this.media?.paused && this.task.priority > priority)
      return false;
    this.stopEffects(undefined, clips.length === 1 && !!clips[0].reuseLoaded);
    this.playbackSession();
    const task: Task = {
      owner,
      priority,
      clips: clips.slice(0, 4),
      starting: false,
      generation: 0,
    };
    this.task = task;
    if (initiallyPaused) {
      task.deferredStart = true;
      this.pausedOwners.add(owner);
      return true;
    }
    return this.next(task);
  }
  private seekPendingLoopRestart(task: Task, media: HTMLAudioElement) {
    if (task.pendingLoopRestart === undefined) return;
    media.currentTime = task.pendingLoopRestart;
    task.pendingLoopRestart = undefined;
  }
  private async restartMusicSuffix(task: Task, media: HTMLAudioElement) {
    if (
      this.task !== task ||
      task.pendingLoopRestart === undefined ||
      !this.available() ||
      this.pausedOwners.has(task.owner)
    )
      return false;
    const generation = ++task.generation;
    task.starting = true;
    try {
      this.seekPendingLoopRestart(task, media);
      await media.play();
      if (this.task !== task) {
        if (!this.task) media.pause();
        return false;
      }
      if (task.generation !== generation) {
        if (this.pausedOwners.has(task.owner)) media.pause();
        return false;
      }
      task.starting = false;
      if (!this.available() || this.pausedOwners.has(task.owner)) {
        media.pause();
        return false;
      }
      return true;
    } catch {
      if (this.task === task && task.generation === generation)
        this.stopEffects(task.owner);
      return false;
    }
  }
  private async next(task: Task): Promise<boolean> {
    if (
      this.task !== task ||
      !this.available() ||
      this.pausedOwners.has(task.owner)
    )
      return false;
    const clip = task.clips.shift();
    if (!clip) {
      this.task = undefined;
      return false;
    }
    const media = this.element();
    this.setClipVolume(clip.volume ?? 1);
    media.onended = () => {
      if (this.task !== task || task.starting) return;
      if (clip.loopStartSeconds !== undefined) {


        task.pendingLoopRestart = clip.loopStartSeconds;
        void this.restartMusicSuffix(task, media);
      } else void this.next(task);
    };
    media.onerror = () => {
      if (this.task === task && !task.starting) this.stopEffects(task.owner);
    };
    const sources = [
      clip.src,
      clip.fallback,
      ...(clip.alternatives ?? []),
    ].filter((s): s is string => !!s);
    const loadedSourceMatches = (source: string) => {
      if (media.src === source) return true;
      try {
        return media.src === new URL(
          source,
          typeof document === "undefined" ? undefined : document.baseURI,
        ).href;
      } catch {
        return false;
      }
    };
    if (clip.reuseLoaded && !media.error) {
      const cached = sources.findIndex(loadedSourceMatches);
      if (cached > 0) sources.unshift(...sources.splice(cached, 1));
    }
    for (const src of sources) {
      if (this.task !== task || !this.available()) return false;
      task.starting = true;
      const generation = task.generation;
      this.mediaOwner = task.owner;
      if (!clip.reuseLoaded || media.error || !loadedSourceMatches(src))
        media.src = src;
      const loadedSource = media.src;
      media.onloadedmetadata =
        clip.startOffset === undefined && clip.loopStartSeconds === undefined
          ? null
          : () => {



              if (
                this.task !== task ||
                !this.available() ||
                media.src !== loadedSource
              )
                return;
              if (media.currentSrc && media.currentSrc !== loadedSource) return;
              const duration = media.duration;
              const loopStart = clip.loopStartSeconds;
              if (
                !Number.isFinite(duration) ||
                duration <= 0 ||
                (loopStart !== undefined && loopStart >= duration)
              ) {
                this.stopEffects(task.owner);
                return;
              }
              const offset = clip.startOffset ?? 0;
              if (
                !media.loop &&
                loopStart === undefined &&
                offset >= duration
              ) {
                this.stopEffects(task.owner);
                return;
              }
              try {
                media.currentTime =
                  loopStart !== undefined && offset >= loopStart
                    ? loopStart +
                      ((offset - loopStart) % (duration - loopStart))
                    : media.loop
                      ? offset % duration
                      : offset;
              } catch {
                this.stopEffects(task.owner);
              }
            };
      if (clip.startOffset !== undefined) {


        try {
          media.currentTime = clip.startOffset;
        } catch {
          /* Seek on metadata. */
        }
      }

      if (media.readyState >= 1) media.onloadedmetadata?.(new Event("loadedmetadata"));
      if (this.task !== task) return false;
      media.muted = this.silent;
      try {
        await media.play();
        if (!this.allowed) {
          media.muted = true;
          media.pause();
          return false;
        }
        if (this.task !== task) {
          if (!this.task) media.pause();
          return false;
        }
        if (task.generation !== generation) {
          if (this.pausedOwners.has(task.owner)) media.pause();
          return false;
        }
        task.starting = false;
        if (this.pausedOwners.has(task.owner)) {
          media.pause();
          return false;
        }
        this.primed = true;
        return true;
      } catch {
        if (this.task !== task || task.generation !== generation) return false;
        task.starting = false;
        if (this.pausedOwners.has(task.owner)) return false;
        this.primed = false;
      }
    }
    if (this.task === task) this.stopEffects(task.owner);
    return false;
  }

private finite = new Map<string, FiniteVoice>();
private stream?: { owner: string; controller: NativeAudioStream };
private pcm?: { owner: string; controller: NativePCMStream };
private openStream(
    owner: string,
    options: GameAudioStreamConfig,
  ): GameAudioStreamHandle | undefined {
    if (!this.available() || this.pausedOwners.has(owner)) return;
    const config = normalizeStreamConfig(options);
    if (!config) return;
    const old = this.stream;
    if (
      old?.owner === owner &&
      old.controller.status().playbackID === config.playbackID
    )
      return old.controller.matches(config) ? old.controller : undefined;
    let controller: NativeAudioStream | undefined;
    controller = NativeAudioStream.prepare(
      config,
      () => this.createElement(),
      () => this.available(),
      () => {
        if (this.stream?.controller === controller) this.stream = undefined;
      },
    );
    if (!controller) return;
    this.stream = { owner, controller };
    old?.controller.stop();
    this.pcm?.controller.stop();
    controller.setVolume(this.level);
    this.playbackSession();
    controller.begin();
    return controller;
  }
private openPCMStream(
    owner: string,
    options: GameAudioPCMStreamConfig,
  ): GameAudioPCMStreamHandle | undefined {
    if (!this.available() || this.pausedOwners.has(owner)) return;
    const config = normalizePCMConfig(options);
    if (!config) return;
    const old = this.pcm;
    if (
      old?.owner === owner &&
      old.controller.status().playbackID === config.playbackID
    )
      return old.controller.matches(config) ? old.controller : undefined;
    let controller: NativePCMStream | undefined;
    controller = NativePCMStream.prepare(
      config,
      () => this.createElement(),
      () => this.available(),
      () => {
        if (this.pcm?.controller === controller) this.pcm = undefined;
      },
    );
    if (!controller) return;
    this.pcm = { owner, controller };
    old?.controller.stop();
    this.stream?.controller.stop();
    controller.setVolume(this.level);
    this.playbackSession();
    controller.begin();
    return controller;
  }
private startFinite(
    owner: string,
    lane: string,
    sources: readonly string[],
    options: EffectOptions,
  ): Promise<boolean> {
    if (
      !this.available() ||
      this.pausedOwners.has(owner) ||
      typeof lane !== "string" ||
      !lane.trim() ||
      lane.length > 128 ||
      !Array.isArray(sources) ||
      !sources.length ||
      sources.length > 4 ||
      sources.some((source) => typeof source !== "string" || !source) ||
      !options ||
      typeof options.playbackID !== "string" ||
      !options.playbackID.trim() ||
      options.playbackID.length > 256 ||
      (options.startOffset !== undefined &&
        (!Number.isFinite(options.startOffset) || options.startOffset < 0)) ||
      (options.reuseLoaded !== undefined &&
        typeof options.reuseLoaded !== "boolean")
    )
      return Promise.resolve(false);
    const key = JSON.stringify([owner, lane]);
    const identity = JSON.stringify(sources);
    const previous = this.finite.get(key);
    if (previous?.playbackID === options.playbackID) {
      if (previous.sources !== identity || !previous.player.task)
        return Promise.resolve(false);
      if (
        previous.player.media &&
        !previous.player.media.paused &&
        !previous.player.task.starting
      )
        return Promise.resolve(true);
      return previous.pending;
    }


    if (
      !previous &&
      (this.finite.size >= 32 ||
        [...this.finite.values()].filter((voice) => voice.owner === owner)
          .length >= 16)
    )
      return Promise.resolve(false);
    const reusable =
      options.reuseLoaded === true && previous?.sources === identity;
    if (!reusable) previous?.player.dispose();
    const player = reusable ? previous.player : new GameAudio(this.factory);
    player.setVolume(this.level);
    const media = player.element();
    media.dataset.platformEffectLane = lane;
    media.loop = false;
    const voice: FiniteVoice = {
      owner,
      playbackID: options.playbackID,
      sources: identity,
      player,
      pending: Promise.resolve(false),
    };
    this.finite.set(key, voice);
    voice.pending = player.start(
      [
        {
          src: sources[0],
          fallback: sources[1],
          alternatives: sources.slice(2),
          startOffset: options.startOffset ?? (options.reuseLoaded ? 0 : undefined),
          reuseLoaded: options.reuseLoaded,
        },
      ],
      owner,
      1,
    );
    return voice.pending;
  }
}
