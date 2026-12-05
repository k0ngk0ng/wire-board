import type { GameAudioPort } from '../../../web/src/game-api/module';
import type { SoundClip } from './assets';
import type { AudioEvent, AudioFeed } from './runtime';

type AudioPort = Pick<GameAudioPort, 'prepare' | 'transient' | 'stop'>;

export class OriginalAudio {
  private sources = new Map<string, string>();
  private seen = new Map<string, number>();
  private floor = 0;
  private port: AudioPort;
  private epoch: string;
  private closed = false;
  private playing = true;

  private constructor(port: AudioPort, epoch: string) { this.port = port; this.epoch = epoch; }

  static async create(sounds: Map<string, SoundClip>, port: AudioPort, epoch: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const audio = new OriginalAudio(port, epoch);
    const entries = [...sounds];
    let next = 0;
    const prepare = async () => {
      while (next < entries.length) {
        signal.throwIfAborted();
        const [name, clip] = entries[next++];
        let binary = '';
        for (let offset = 0; offset < clip.bytes.length; offset += 8192) binary += String.fromCharCode(...clip.bytes.subarray(offset, offset + 8192));
        const url = 'data:audio/flac;base64,' + btoa(binary);
        try { if (await port.prepare([url], { signal })) audio.sources.set(name.toUpperCase(), url); } catch { signal.throwIfAborted(); }
      }
    };
    try { await Promise.all(Array.from({ length: 4 }, prepare)); signal.throwIfAborted(); return audio; }
    catch (failure) { audio.close(); throw failure; }
  }

  get retained() { return this.seen.size; }

  private entries(feed: AudioFeed): [string, AudioEvent][] {
    const occurrences = new Map<string, number>();
    return feed.events.map(event => {
      const identity = `${event.frame}:${event.kind}:${event.player}:${event.name.toUpperCase()}:${event.x}:${event.y}`;
      const ordinal = (occurrences.get(identity) ?? 0) + 1;
      occurrences.set(identity, ordinal);
      return [`${identity}:${ordinal}`, event];
    });
  }

  sync(feed: AudioFeed, frame: number) {
    this.floor = Math.max(this.floor, frame);
    for (const [key, event] of this.entries(feed)) this.seen.set(key, event.frame);
    this.prune(frame);
  }

  update(feed: AudioFeed, frame: number, playing: boolean, audible: (event: AudioEvent) => boolean = () => true) {
    if (this.closed) return;
    if (!playing) {
      if (this.playing) this.port.stop();
      this.playing = false;
      this.sync(feed, frame);
      return;
    }
    this.playing = true;
    const cutoff = Math.max(this.floor, frame - 3);
    for (const [key, event] of this.entries(feed)) {
      if (this.seen.has(key)) continue;
      this.seen.set(key, event.frame);
      const source = this.sources.get(event.name.toUpperCase());
      if (!source || event.frame < cutoff || event.frame > frame || !audible(event)) continue;
      try { void this.port.transient(event.kind === 1 ? 'redalert-voice' : 'redalert-' + event.name.toUpperCase(), [source], { playbackID: this.epoch + ':' + key }).catch(() => {}); } catch {}
    }
    this.prune(frame);
  }

  private prune(frame: number) {
    for (const [key, at] of this.seen) if (at < frame - 180) this.seen.delete(key);
    while (this.seen.size > 46336) { const key = this.seen.keys().next().value; if (key === undefined) break; this.seen.delete(key); }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.port.stop();
    this.sources.clear(); this.seen.clear();
  }
}
