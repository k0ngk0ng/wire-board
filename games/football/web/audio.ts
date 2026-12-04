import type { GameAudioPort } from "../../../web/src/game-api/module";

export const CUE_NAMES = [
  "pass",
  "through",
  "loft",
  "shot",
  "header",
  "tackle",
  "post",
  "save",
  "bounce",
  "whistle",
  "foul",
  "yellow_card",
  "red_card",
  "halftime",
  "fulltime",
  "goal",
] as const;

export type CueName = (typeof CUE_NAMES)[number];

const SAMPLE_RATE = 22050;

function encodeMonoWav(samples: Float64Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(44 + samples.length * 2));
  const view = new DataView(bytes.buffer);
  const writeTag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i);
  };
  writeTag(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeTag(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }
  return bytes;
}

function bytesToDataUrl(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return `data:audio/wav;base64,${btoa(text)}`;
}

function pseudoNoise(index: number): number {
  let x = (index + 1) * 1103515245 + 12345;
  x = (x ^ (x >> 16)) * 2246822519;
  x = (x ^ (x >> 13)) * 3266489917;
  return (((x ^ (x >> 16)) >>> 0) / 2147483648) - 1;
}

function makeKick(duration: number, startFreq: number, endFreq: number, gain: number, snap: number): Float64Array {
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  let phase = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const ratio = t / duration;
    const freq = startFreq + (endFreq - startFreq) * Math.min(1, ratio * 2.6);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = t < 0.003 ? t / 0.003 : Math.exp(-ratio * 6.0);
    const click = t < 0.018 ? pseudoNoise(i) * (1 - t / 0.018) * snap : 0;
    const body = Math.sin(phase) * gain + Math.sin(phase * 0.5) * gain * 0.35;
    out[i] = Math.tanh((body + click) * env * 1.15);
  }
  return out;
}

function makeWhistle(pulses: readonly [number, number][]): Float64Array {
  const total = pulses[pulses.length - 1][1] + 0.06;
  const count = Math.floor(total * SAMPLE_RATE);
  const out = new Float64Array(count);
  let air = 0;
  for (const [start, end] of pulses) {
    const i0 = Math.floor(start * SAMPLE_RATE);
    const i1 = Math.min(count, Math.floor(end * SAMPLE_RATE));
    for (let i = i0; i < i1; i += 1) {
      const local = (i - i0) / SAMPLE_RATE;
      const len = end - start;
      const attack = Math.min(1, local / 0.014);
      const release = Math.min(1, (len - local) / 0.028);
      const trill = 0.68 + 0.32 * Math.sin(2 * Math.PI * 34 * local);
      const tone = Math.sin(2 * Math.PI * 2760 * local) * 0.62 + Math.sin(2 * Math.PI * 3020 * local) * 0.38;
      air = air * 0.55 + pseudoNoise(i) * 0.45;
      out[i] += (tone * trill * 0.52 + air * 0.1) * attack * release;
    }
  }
  return out;
}

function makeGoalCheer(): Float64Array {
  const duration = 1.65;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  const chord = [523.25, 659.25, 783.99, 1046.5];
  let smooth = 0;
  let mid = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const swell = t < 0.14 ? t / 0.14 : Math.exp(-(t - 0.14) * 1.35);
    const n = pseudoNoise(i);
    smooth = smooth * 0.84 + n * 0.16;
    mid = mid * 0.62 + (n - smooth) * 0.38;
    let brass = 0;
    for (let k = 0; k < chord.length; k += 1) {
      const onset = k * 0.055;
      if (t >= onset) {
        const lt = t - onset;
        const env = Math.min(1, lt / 0.025) * Math.exp(-lt * 1.85);
        brass += (Math.sin(2 * Math.PI * chord[k] * lt) * 0.68 + Math.sin(4 * Math.PI * chord[k] * lt) * 0.24) * env;
      }
    }
    out[i] = Math.tanh((smooth * 0.65 + mid * 0.35) * swell * 1.15 + brass * 0.28);
  }
  return out;
}

function makeCardTone(severe: boolean): Float64Array {
  const duration = severe ? 0.68 : 0.44;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  let crowd = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.016) * Math.exp(-t * (severe ? 2.8 : 4.2));
    const whistle = t < 0.14 ? Math.sin(2 * Math.PI * 2840 * t) * (1 - t / 0.14) * 0.38 : 0;
    const f1 = severe ? 220 : 493.88;
    const f2 = severe ? 261.63 : 659.25;
    const f3 = severe ? 164.81 : 587.33;
    crowd = crowd * 0.85 + pseudoNoise(i) * 0.15;
    const chord =
      Math.sin(2 * Math.PI * f1 * t) * 0.42 +
      Math.sin(2 * Math.PI * f2 * t) * 0.32 +
      Math.sin(2 * Math.PI * f3 * t) * 0.24;
    out[i] = Math.tanh((chord * env * 0.72 + crowd * env * 0.55 + whistle) * 1.05);
  }
  return out;
}

function makePostClang(): Float64Array {
  const duration = 0.55;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  const partials = [415, 868, 1340, 2110];
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.003) * Math.exp(-t * 7.2);
    let sum = 0;
    for (let k = 0; k < partials.length; k += 1) {
      sum += Math.sin(2 * Math.PI * partials[k] * t) / (k + 1);
    }
    out[i] = Math.tanh(sum * env * 0.62);
  }
  return out;
}

function makeSlide(): Float64Array {
  const duration = 0.3;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  let lp = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.sin((Math.PI * t) / duration);
    lp = lp * 0.72 + pseudoNoise(i) * 0.28;
    const thud = t < 0.08 ? Math.sin(2 * Math.PI * 110 * t) * (1 - t / 0.08) * 0.45 : 0;
    out[i] = Math.tanh((lp * env * 0.82 + thud) * 1.05);
  }
  return out;
}

function makeCrowdLoop(): Float64Array {
  const duration = 2.2;
  const count = Math.floor(duration * SAMPLE_RATE);
  const raw = new Float64Array(count);
  let lp1 = 0;
  let lp2 = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const swell = 0.82 + 0.18 * Math.sin((2 * Math.PI * t) / duration);
    lp1 = lp1 * 0.88 + pseudoNoise(i + 777) * 0.12;
    lp2 = lp2 * 0.96 + lp1 * 0.04;
    raw[i] = (lp1 * 0.55 + lp2 * 0.95) * swell * 0.6;
  }
  const fade = Math.floor(0.18 * SAMPLE_RATE);
  for (let i = 0; i < fade; i += 1) {
    const a = i / fade;
    raw[i] = raw[i] * a + raw[count - fade + i] * (1 - a);
  }
  return raw.subarray(0, count - fade);
}

export function buildCueWavs(): Record<CueName, Uint8Array<ArrayBuffer>> {
  return {
    pass: encodeMonoWav(makeKick(0.12, 205, 68, 0.74, 0.34)),
    through: encodeMonoWav(makeKick(0.13, 232, 74, 0.78, 0.38)),
    loft: encodeMonoWav(makeKick(0.17, 182, 82, 0.76, 0.28)),
    shot: encodeMonoWav(makeKick(0.24, 192, 42, 0.94, 0.52)),
    header: encodeMonoWav(makeKick(0.14, 158, 52, 0.84, 0.24)),
    tackle: encodeMonoWav(makeSlide()),
    post: encodeMonoWav(makePostClang()),
    save: encodeMonoWav(makeKick(0.18, 152, 52, 0.82, 0.48)),
    bounce: encodeMonoWav(makeKick(0.09, 165, 64, 0.46, 0.18)),
    whistle: encodeMonoWav(makeWhistle([[0.01, 0.27]])),
    foul: encodeMonoWav(makeWhistle([[0.01, 0.16], [0.2, 0.48]])),
    yellow_card: encodeMonoWav(makeCardTone(false)),
    red_card: encodeMonoWav(makeCardTone(true)),
    halftime: encodeMonoWav(makeWhistle([[0.01, 0.16], [0.22, 0.52]])),
    fulltime: encodeMonoWav(makeWhistle([[0.01, 0.14], [0.2, 0.34], [0.42, 0.84]])),
    goal: encodeMonoWav(makeGoalCheer()),
  };
}

let cachedCueDataUrls: Record<CueName, string> | undefined;
let cachedAmbienceUrl: string | undefined;

export function buildCueDataUrls(): Record<CueName, string> {
  if (!cachedCueDataUrls) {
    const wavs = buildCueWavs();
    const out = {} as Record<CueName, string>;
    for (const name of CUE_NAMES) {
      out[name] = bytesToDataUrl(wavs[name]);
    }
    cachedCueDataUrls = out;
  }
  return cachedCueDataUrls;
}

function getAmbienceUrl(): string {
  if (!cachedAmbienceUrl) {
    cachedAmbienceUrl = bytesToDataUrl(encodeMonoWav(makeCrowdLoop()));
  }
  return cachedAmbienceUrl;
}

export class FootballAudio {
  private readonly port: GameAudioPort;
  private readonly urls: Record<CueName, string>;
  private readonly ambienceUrl: string;
  private ambienceStarted = false;
  private disposed = false;

  constructor(port: GameAudioPort) {
    this.port = port;
    this.urls = buildCueDataUrls();
    this.ambienceUrl = getAmbienceUrl();
  }

  async prepare(): Promise<void> {
    if (this.disposed) return;
    const core: CueName[] = ["pass", "shot", "tackle", "save", "whistle", "goal"];
    await this.port.prepare(core.map(name => this.urls[name]));
  }

  startAmbience() {
    if (this.disposed || this.ambienceStarted) return;
    this.ambienceStarted = true;
    void this.port.loop("football:crowd", [this.ambienceUrl], { volume: 0.14, continuous: true });
  }

  stopAmbience() {
    if (!this.ambienceStarted) return;
    this.ambienceStarted = false;
    this.port.stopLoop("football:crowd");
  }

  play(kind: string, playbackID: string) {
    if (this.disposed) return;
    const mapped: CueName | undefined =
      kind === "offside" || kind === "backpass"
        ? "foul"
        : kind === "overtime" || kind === "corner" || kind === "goal_kick" || kind === "throw_in" || kind === "free_kick" || kind === "penalty"
          ? "whistle"
          : (CUE_NAMES as readonly string[]).includes(kind)
            ? (kind as CueName)
            : undefined;
    if (!mapped) return;
    const url = this.urls[mapped];
    if (!url) return;
    void this.port.transient(`football:${mapped}`, [url], { playbackID });
  }

  stop() {
    this.ambienceStarted = false;
    this.port.stop();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.ambienceStarted = false;
    this.port.stop();
  }
}
