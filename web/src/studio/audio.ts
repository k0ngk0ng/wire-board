import { NativeAudioPreparation } from "../audio-preparation.ts";
import {
  NativeSpatialAudio,
  normalizeSpatialOptions,
  type SpatialOptions,
  type TransientOptions,
} from "../audio-spatial.ts";

type Clip = {
  src: string;
  volume?: number;
  fallback?: string;
  startOffset?: number;
  loopStartSeconds?: number;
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
  audio: StudioAudio;
  signature: string;
  playbackID?: string;
  pending: Promise<boolean>;
  paused: boolean;
  stopped: boolean;
  clip: Clip;
  loop: boolean;
  rate: number;
};

export type { TransientOptions };

export class StudioAudio {
  private media?: HTMLAudioElement;
  private mediaOwner?: string;
  private background?: StudioAudio;
  private backgroundOwner?: string;
  private backgroundSources = "";
  private spatial?: NativeSpatialAudio;
  private spatialHistory = new Map<string, Set<string>>();
  private tracks = new Map<string, TrackVoice>();
  private silent = false;
  private pausedOwners = new Set<string>();
  private factory: () => HTMLAudioElement;
  private allowed = true;
  private level = 1;
  private clipVolume = 1;
  private task?: Task;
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
    this.spatial?.setVolume(this.level);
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
    } catch {}
  }

  pause(owner: string) {
    this.pausedOwners.add(owner);
    if (this.spatial?.owner === owner) {
      this.spatial.stop();
      this.spatial = undefined;
    }
    if (this.task?.owner === owner) {
      this.task.generation++;
      this.media?.pause();
    }
    this.background?.pause(owner);
    for (const voice of this.tracks.values())
      if (voice.owner === owner && !voice.stopped) voice.audio.pause(owner);
  }

  async resume(owner: string): Promise<boolean> {
    if (!this.pausedOwners.delete(owner) || !this.available()) return false;
    const pending: Promise<boolean>[] = [];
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
    if (this.background) pending.push(this.background.resume(owner));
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
    if (owner === undefined || this.spatial?.owner === owner) {
      this.spatial?.stop();
      this.spatial = undefined;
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

  private stopEffects(owner?: string) {
    if (owner !== undefined && (this.task?.owner ?? this.mediaOwner) !== owner)
      return;
    this.task = undefined;
    this.mediaOwner = undefined;
    if (this.media) {
      this.media.onended = null;
      this.media.onerror = null;
      this.media.onloadedmetadata = null;
      this.media.muted = true;
      this.media.pause();
      this.media.removeAttribute("src");
      this.media.load();
    }
  }

  dispose() {
    this.stop();
    this.preparation.cancel();
    this.tracks.clear();
    this.background?.dispose();
    this.media?.remove();
    this.media = undefined;
  }

  channel(owner: string) {
    return {
      prepare: (
        sources: readonly string[],
        options: { signal?: AbortSignal } = {},
      ) => this.preparation.prepare(owner, sources, options.signal),
      play: (sources: readonly string[], options: PlaybackOptions = {}) => {
        if (
          !options ||
          (options.volume !== undefined && !Number.isFinite(options.volume))
        )
          return Promise.resolve(false);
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
      transient: (
        key: string,
        sources: readonly string[],
        options: TransientOptions,
      ) =>
        this.startTransient(owner, key, sources, {
          ...options,
          playbackID: options?.playbackID,
          source: { x: 0, y: 0, z: 0 },
          listener: { x: 0, y: 0, z: 0, yaw: 0 },
        }),
      stop: () => this.stop(owner),
      pause: () => this.pause(owner),
      resume: () => this.resume(owner),
      music: (sources: readonly string[], options: MusicOptions = {}) =>
        this.startMusic(sources, owner, options),
      stopMusic: () => this.background?.stop(owner),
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

  private startTransient(
    owner: string,
    key: string,
    requested: readonly string[],
    options: SpatialOptions,
  ): Promise<boolean> {
    const normalized = normalizeSpatialOptions(options);
    const sources = [
      ...new Set(
        requested.filter(
          (source) =>
            typeof source === "string" &&
            source.length > 0 &&
            (source.startsWith("data:audio/")
              ? source.length <= 2800000
              : source.length <= 4096),
        ),
      ),
    ];
    if (
      !normalized ||
      typeof key !== "string" ||
      !key ||
      key.length > 128 ||
      !sources.length ||
      sources.length > 4
    )
      return Promise.resolve(false);
    normalized.centered = true;
    let history = this.spatialHistory.get(owner);
    if (!history) {
      if (this.spatialHistory.size >= 8)
        this.spatialHistory.delete(this.spatialHistory.keys().next().value!);
      this.spatialHistory.set(owner, (history = new Set()));
    }
    const identity = JSON.stringify([true, key, normalized.playbackID]);
    if (history.has(identity)) return Promise.resolve(false);
    if (history.size >= 256) history.delete(history.values().next().value!);
    history.add(identity);
    if (!this.available() || this.pausedOwners.has(owner))
      return Promise.resolve(false);
    if (this.spatial && (this.spatial.owner !== owner || this.spatial.stopped)) {
      this.spatial.stop();
      this.spatial = undefined;
    }
    if (!this.spatial) {
      this.playbackSession();
      this.spatial = NativeSpatialAudio.prepare(
        owner,
        () => this.createElement(),
        () => this.available() && !this.pausedOwners.has(owner),
      );
    }
    if (!this.spatial) return Promise.resolve(false);
    this.spatial.setVolume(this.level);
    return this.spatial.play(key, sources, normalized);
  }

  private releaseTrack(voice: TrackVoice) {
    voice.stopped = true;
    voice.paused = false;
    voice.audio.dispose();
  }

  private silenceTrack(voice: TrackVoice, muted: boolean) {
    voice.audio.silent = muted;
    if (voice.audio.media)
      voice.audio.media.muted = muted || !this.available();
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
    const id = this.trackKey(owner, key);
    const previous = this.tracks.get(id);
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
    const audio = new StudioAudio(this.factory);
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
    const audio = new StudioAudio(this.factory);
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

  private startMusic(
    sources: readonly string[],
    owner: string,
    options: MusicOptions,
  ): Promise<boolean> {
    if (
      !options ||
      (options.volume !== undefined && !Number.isFinite(options.volume))
    )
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
    this.background ??= new StudioAudio(this.factory);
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
    this.stopEffects(undefined);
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
    const sources = [clip.src, clip.fallback].filter((s): s is string => !!s);
    for (const src of sources) {
      if (this.task !== task || !this.available()) return false;
      task.starting = true;
      const generation = task.generation;
      this.mediaOwner = task.owner;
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
        } catch {}
      }
      if (media.readyState >= 1)
        media.onloadedmetadata?.(new Event("loadedmetadata"));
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
        return true;
      } catch {
        if (this.task !== task || task.generation !== generation) return false;
        task.starting = false;
        if (this.pausedOwners.has(task.owner)) return false;
      }
    }
    if (this.task === task) this.stopEffects(task.owner);
    return false;
  }
}
