import type { GameAudioPort } from "../../../web/src/game-api/module";

export const CUE_NAMES = [
  "pass",
  "through",
  "loft",
  "shot",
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

const SAMPLE_RATE = 44100;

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
    const freq = startFreq + (endFreq - startFreq) * Math.min(1, ratio * 2.4);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = t < 0.004 ? t / 0.004 : Math.exp(-ratio * 6.5);
    const click = t < 0.015 ? pseudoNoise(i) * (1 - t / 0.015) * snap : 0;
    out[i] = (Math.sin(phase) * gain + click) * env;
  }
  return out;
}

function makeWhistle(pulses: readonly [number, number][]): Float64Array {
  const total = pulses[pulses.length - 1][1] + 0.06;
  const count = Math.floor(total * SAMPLE_RATE);
  const out = new Float64Array(count);
  for (const [start, end] of pulses) {
    const i0 = Math.floor(start * SAMPLE_RATE);
    const i1 = Math.min(count, Math.floor(end * SAMPLE_RATE));
    for (let i = i0; i < i1; i += 1) {
      const local = (i - i0) / SAMPLE_RATE;
      const len = end - start;
      const attack = Math.min(1, local / 0.018);
      const release = Math.min(1, (len - local) / 0.03);
      const trill = 0.72 + 0.28 * Math.sin(2 * Math.PI * 36 * local);
      const tone = Math.sin(2 * Math.PI * 2820 * local) * 0.65 + Math.sin(2 * Math.PI * 3080 * local) * 0.35;
      out[i] += tone * trill * attack * release * 0.24;
    }
  }
  return out;
}

function makeGoalCheer(): Float64Array {
  const duration = 1.45;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  const chord = [523.25, 659.25, 783.99, 1046.5];
  let smooth = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const swell = t < 0.18 ? t / 0.18 : Math.exp(-(t - 0.18) * 1.65);
    smooth = smooth * 0.88 + pseudoNoise(i) * 0.12;
    let brass = 0;
    for (let k = 0; k < chord.length; k += 1) {
      const onset = k * 0.06;
      if (t >= onset) {
        const lt = t - onset;
        const env = Math.min(1, lt / 0.03) * Math.exp(-lt * 2.2);
        brass += (Math.sin(2 * Math.PI * chord[k] * lt) * 0.7 + Math.sin(4 * Math.PI * chord[k] * lt) * 0.2) * env;
      }
    }
    out[i] = smooth * swell * 0.55 + brass * 0.16;
  }
  return out;
}

function makeCardTone(severe: boolean): Float64Array {
  const duration = severe ? 0.52 : 0.34;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  let crowd = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.02) * Math.exp(-t * (severe ? 3.5 : 5.5));
    const f1 = severe ? 220 : 440;
    const f2 = severe ? 277.18 : 554.37;
    crowd = crowd * 0.9 + pseudoNoise(i) * 0.1;
    out[i] = ((Math.sin(2 * Math.PI * f1 * t) * 0.45 + Math.sin(2 * Math.PI * f2 * t) * 0.3) * env + crowd * env * 0.35) * 0.55;
  }
  return out;
}

function makePostClang(): Float64Array {
  const duration = 0.52;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  const partials = [415, 868, 1340, 2110];
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.003) * Math.exp(-t * 8.2);
    let sum = 0;
    for (let k = 0; k < partials.length; k += 1) {
      sum += Math.sin(2 * Math.PI * partials[k] * t) / (k + 1);
    }
    out[i] = sum * env * 0.3;
  }
  return out;
}

function makeSlide(): Float64Array {
  const duration = 0.28;
  const count = Math.floor(duration * SAMPLE_RATE);
  const out = new Float64Array(count);
  let lp = 0;
  for (let i = 0; i < count; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.sin((Math.PI * t) / duration);
    lp = lp * 0.76 + pseudoNoise(i) * 0.24;
    out[i] = lp * env * 0.48;
  }
  return out;
}

export function buildCueWavs(): Record<CueName, Uint8Array<ArrayBuffer>> {
  return {
    pass: encodeMonoWav(makeKick(0.11, 210, 72, 0.44, 0.22)),
    through: encodeMonoWav(makeKick(0.12, 235, 78, 0.48, 0.26)),
    loft: encodeMonoWav(makeKick(0.15, 190, 88, 0.46, 0.18)),
    shot: encodeMonoWav(makeKick(0.21, 185, 44, 0.72, 0.38)),
    tackle: encodeMonoWav(makeSlide()),
    post: encodeMonoWav(makePostClang()),
    save: encodeMonoWav(makeKick(0.16, 155, 54, 0.56, 0.32)),
    bounce: encodeMonoWav(makeKick(0.08, 165, 68, 0.26, 0.1)),
    whistle: encodeMonoWav(makeWhistle([[0.01, 0.26]])),
    foul: encodeMonoWav(makeWhistle([[0.01, 0.16], [0.2, 0.48]])),
    yellow_card: encodeMonoWav(makeCardTone(false)),
    red_card: encodeMonoWav(makeCardTone(true)),
    halftime: encodeMonoWav(makeWhistle([[0.01, 0.16], [0.22, 0.52]])),
    fulltime: encodeMonoWav(makeWhistle([[0.01, 0.14], [0.2, 0.34], [0.42, 0.85]])),
    goal: encodeMonoWav(makeGoalCheer()),
  };
}

export class FootballAudio {
  private readonly port: GameAudioPort;
  private readonly urls = new Map<CueName, string>();
  private disposed = false;

  constructor(port: GameAudioPort) {
    this.port = port;
    const wavs = buildCueWavs();
    for (const name of CUE_NAMES) {
      const blob = new Blob([wavs[name]], { type: "audio/wav" });
      this.urls.set(name, URL.createObjectURL(blob));
    }
  }

  async prepare(): Promise<void> {
    if (this.disposed) return;
    await this.port.prepare([...this.urls.values()]);
  }

  play(kind: string, playbackID: string) {
    if (this.disposed) return;
    const mapped: CueName | undefined =
      kind === "overtime" || kind === "corner" || kind === "goal_kick" || kind === "throw_in" || kind === "free_kick" || kind === "penalty"
        ? "whistle"
        : (CUE_NAMES as readonly string[]).includes(kind)
          ? (kind as CueName)
          : undefined;
    if (!mapped) return;
    const url = this.urls.get(mapped);
    if (!url) return;
    void this.port.transient(`football:${mapped}`, [url], { playbackID });
  }

  stop() {
    this.port.stop();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.port.stop();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
