import type { ClassicLoadedEngine } from "./classic-audio";
import { classicVehicle } from "./classic-motion.ts";

import type { ImportedCar, ModernCar } from "./classic-catalog";

type EngineID = ModernCar | ImportedCar;

function motorWave(id: EngineID) {
  const frequency = 24000;
  const samples = frequency / 2;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset);
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, frequency, true);
  view.setUint32(28, frequency * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  const firing = { tesla: 120, mustang: 120, veyron: 240, evo10: 64, spyderrs: 96, octavia: 64, model3: 160, ae86: 64 }[id];
  for (let i = 0; i < samples; i++) {
    const phase = (2 * Math.PI * i) / frequency;
    const rotor = Math.sin(phase * 200) + 0.32 * Math.sin(phase * 400);
    const whine = Math.sin(phase * 800 + 0.15 * Math.sin(phase * 6));
    const stroke = firing * phase;
    const pulse =
      Math.sin(stroke) +
      0.59 * Math.sin(2 * stroke + 0.6) +
      0.35 * Math.sin(3 * stroke + 0.8) +
      0.21 * Math.sin(5 * stroke);
    const exhaust = Math.sin(stroke / 2) + 0.4 * Math.sin(stroke / 4) + 0.28 * Math.sin(stroke * 1.5);
    let engine = 0.46 * pulse + 0.23 * exhaust + 0.09 * Math.sin(phase * 962);
    if (id === "mustang") engine = 0.42 * pulse + 0.42 * exhaust;
    if (id === "evo10") engine = 0.56 * pulse + 0.25 * exhaust + 0.085 * Math.sin(phase * 730);
    if (id === "spyderrs") engine = 0.41 * pulse + 0.25 * Math.sin(stroke * 4) + 0.18 * Math.sin(stroke * 6);
    if (id === "octavia") engine = 0.34 * pulse + 0.14 * exhaust + 0.04 * Math.sin(phase * 514);
    if (id === "ae86") engine = 0.44 * pulse + 0.15 * exhaust + 0.25 * Math.sin(4 * stroke + 0.25 * Math.sin(phase * 8));
    const value = id === "tesla" ? 11700 * rotor + 2400 * whine
      : id === "model3" ? 9100 * Math.sin(stroke) + 2800 * Math.sin(3 * stroke) + 1600 * Math.sin(stroke * 6)
      : 14500 * Math.tanh(engine);
    view.setInt16(44 + i * 2, Math.round(value), true);
  }
  return "data:audio/wav;base64," + btoa(String.fromCharCode(...bytes));
}

const engines = new Map<EngineID, ClassicLoadedEngine>();

export function modernEngine(id: EngineID): ClassicLoadedEngine {
  const loaded = engines.get(id);
  if (loaded) return loaded;
  const { idleRPM, redlineRPM } = classicVehicle(id);
  const path = id + "-motor";
  const speed = Array.from({ length: 512 }, (_, i) => i / 511);
  const electric = id === "tesla" || id === "model3";
  const rate = speed.map((x) => (electric ? 0.36 + 2.42 * x : Math.max(idleRPM, redlineRPM * x) / 1900));
  const tables = ["load", "coast"].map((kind) => ({
    kind,
    rate,
    volume: speed.map((x) =>
      electric
        ? (kind === "load" ? 85 : 29) * Math.min(x * 30, 1) * (1 - 0.3 * x)
        : kind === "load"
          ? 85 + 29 * x
          : 39 + 12 * x,
    ),
  }));
  const engine = {
    metadata: {
      id,
      idleRPM,
      redlineRPM,
      mapping: { index0RPM: 0, rpmPerIndex: redlineRPM / 511 },
      samples: [{ patch: 0, path, timbreVolume: 127, tables }],
    },
    sources: new Map([[path, motorWave(id)]]),
  };
  engines.set(id, engine);
  return engine;
}
