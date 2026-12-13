import { GameAudio } from "../../../web/src/audio";
import { NetworkScene } from "../web/network-scene";
import { MatchAudio } from "../web/audio";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CreateRoom } from "../../../web/src/ui/create-room";
import { loadNetworkWasm } from "../web/wasm";
import { BattleRecord } from "../web/battle-record";
import { BattlePlayback } from "../web/battle-playback";
import { loadAssets } from "../web/assets";
import { Cover } from "../web/Cover";
import { createPainter } from "../web/modern-painter";
import { loadRemaster, planeLength } from "../web/remaster-assets";
import { remasterPainter } from "../web/remaster-painter";
import { Board } from "../web/Board";
import { Preparation } from "../web/Preparation";
import type { NetworkView, CheckpointResponse } from "../web/types";
import type { GameRoom } from "../../../web/src/game-api/module";
import "../../../web/src/style.css";
import "../../../web/src/ui/lobby-theme.css";

const audio = new GameAudio().channel("match");
const root = createRoot(document.getElementById("root")!);
const state = {
  submissions: [] as unknown[],
  errors: [] as string[],
  loaded: false,
  frames: 0,
  syncs: 0,
  masks: [] as number[],
};
const kind = "yuyuhakusho";
const profile = {
  revision: 0,
  turboHz: 10,
  keyboard: {
    up: "KeyW",
    down: "KeyS",
    left: "KeyA",
    right: "KeyD",
    mode: "KeyF",
    start: "Space",
    a: "KeyJ",
    b: "KeyK",
    c: "KeyL",
    x: "KeyU",
    y: "KeyI",
    z: "KeyO",
  },
};
let initial: CheckpointResponse["data"];
let frames: NetworkView[];
const room: GameRoom = {
  id: "demo",
  name: "demo",
  kind,
  host: "p1",
  status: "waiting",
  capacity: 2,
  version: 1,
  you: 0,
  seats: [
    { id: "p1", name: "山狸", ready: true },
    { id: "p2", name: "电脑", bot: true, ready: true },
  ],
};
const mount = (element: React.ReactNode) =>
  flushSync(() => root.render(element));
const create = () =>
  mount(
    <CreateRoom
      availableGames={[kind, "other"]}
      busy={false}
      onClose={() => {}}
      renderCover={() => (
        <div className="cover">
          <Cover />
        </div>
      )}
      onSubmit={(body) => state.submissions.push(body)}
    />,
  );
const prepare = (modern: boolean, host: boolean, restored = false) =>
  mount(
    <Preparation
      assets={location.origin}
      room={room}
      options={{
        characters: [3, 1],
        arena: 0,
        teamBattle: false,
        ...(modern ? { edition: "modern" as const, pace: 8 } : {}),
        ...(restored ? { edition: "remastered" as const } : {}),
      }}
      busy={false}
      host={host}
      prepare={async (action) => {
        state.submissions.push(action);
      }}
    />,
  );
const show = (view: NetworkView) => {
  room.version++;
  room.status = view.phase === "result" ? "finished" : "playing";
  const props = {
    audio,
    busy: false,
    command: async () => {},
    room: { ...room },
    data: view,
    assets: location.origin,
    clock: { receivedAt: performance.now(), serverNow: view.serverAt, rtt: 0 },
    sound: false,
    inputWindow: 8,
    act: async (action: Record<string, unknown>) => {
      if (action.type === "input" || action.type === "release")
        state.masks.push(Number(action.buttons ?? 0));
    },
    onReady: () => {
      state.loaded = true;
    },
    onLoadError: (e: string) => state.errors.push(e),
  };
  mount(<Board {...props} />);
};
const open = async (classic = false, mixed = false) => {
  state.loaded = false;
  const stream = await (
    await fetch(mixed ? "/mixed.json" : "/trace.json")
  ).json();
  if (mixed) {
    room.capacity = 4;
    room.seats.push(
      { id: "3", name: "丙", ready: true, bot: true },
      { id: "4", name: "丁", ready: true, bot: true },
    );
  }
  initial = classic ? stream.classic : stream.initial;
  frames = classic ? stream.original : stream.views;
  state.frames = frames.length;
  show(initial.view);
};
const advance = (from: number, to: number) => {
  for (let i = from; i < to; i++) show(frames[i]);
};
const remastered = async (arena: number) => {
  state.loaded = false;
  const trace = await (await fetch("/arena-" + arena + ".json")).json();
  initial = trace.initial;
  frames = trace.views;
  state.frames = frames.length;
  room.capacity = initial.view.options.characters.length;
  room.seats = initial.view.inputs.map((input, i) => ({
    name: "玩家" + i,
    id: "p" + (i + 1),
    ready: true,
    bot: input.automated,
  }));
  show(initial.view);
};
let cursor = 0;
let timer = 0;
const start = () => {
  advance(0, 3);
  cursor = 3;
  timer = window.setInterval(
    () => {
      if (cursor < frames.length) show(frames[cursor++]);
    },
    room.capacity === 4 ? 200 : 110,
  );
};
const finish = () => {
  clearInterval(timer);
  return cursor;
};
const api = async (path: string) => {
  if (path.startsWith("/controllers"))
    return { profiles: { "md-6": profile }, models: [] };
  state.syncs++;
  return { data: initial, version: 1 };
};
let still: Parameters<
  NonNullable<Awaited<ReturnType<typeof createPainter>>>["paint"]
>;
let screen: HTMLCanvasElement;
let painter: Awaited<ReturnType<typeof createPainter>>;
const measure = async () => {
  if (!painter) {
    const stage = document.createElement("div");
    stage.style.cssText =
      "position:fixed;inset:0;overflow:hidden;background:black";
    screen = document.createElement("canvas");
    screen.style.cssText =
      "width:100%;height:100%;object-fit:contain;display:block";
    stage.appendChild(screen);
    document.body.appendChild(stage);
    painter = await createPainter(screen, () => {});
    if (!painter) throw Error("WebGL 2 unavailable");
  }
  painter.paint(...still);
  const gl = screen.getContext("webgl2")!;
  return {
    frame: still[2].frame,
    dpr: devicePixelRatio,
    width: gl.drawingBufferWidth,
    height: gl.drawingBufferHeight,
    screenWidth: screen.clientWidth,
    screenHeight: screen.clientHeight,
  };
};
const clearMeasure = () => {
  painter?.dispose();
  painter = undefined;
  screen.parentElement?.remove();
};
const verify = async () => {
  const record = new BattleRecord();
  record.restore(
    initial.checkpoint,
    BigInt(initial.view.frame),
    initial.view.phase === "loading",
  );
  for (const view of frames) record.append(view.replay, BigInt(view.frame));
  const end = frames.at(-1)!;
  const runtime = await loadNetworkWasm(
    location.origin + "/yuyuhakusho/v1/runtime",
  );
  const raw = await loadAssets(
    location.origin,
    0,
    end.resourceDescriptorSHA256,
    new AbortController().signal,
    () => {},
  );
  const asset = runtime.load(0, raw);
  const player = new BattlePlayback(runtime, asset, record, end);
  try {
    for (let i = 0; !player.ended && i < record.length; i++) {
      player.sample(160 * i);
      if (i === 62 && player.view)
        still = [player.pixels.slice(), player.plane.slice(), player.view, end];
    }
    if (!player.ended || !player.view?.completed) throw Error("未回放至终局");
    return {
      frames: player.index,
      rules: end.digest,
      presentation: end.presentationDigest,
    };
  } finally {
    player.dispose();
    runtime.request({ op: "disposeAssets", asset });
  }
};
const checkMatchSounds = async () => {
  const trace = await (await fetch("/arena-0.json")).json();
  const first: NetworkView = trace.initial.view;
  const updates: NetworkView[] = trace.views.slice(0, 53);
  const runtime = await loadNetworkWasm(
    location.origin + "/yuyuhakusho/v1/runtime",
  );
  const raw = await loadAssets(
    location.origin,
    0,
    first.resourceDescriptorSHA256,
    new AbortController().signal,
    () => {},
  );
  const asset = runtime.load(0, raw);
  const checkpoint = trace.initial.checkpoint;
  const { session } = runtime.request({
    op: "restoreCheckpoint",
    asset,
    checkpoint,
  });
  const pixels = new Uint8Array(320 * 224 * 4);
  const expected: string[] = [],
    heard: string[] = [];
  const port = (log: string[]) =>
    new MatchAudio(
      {
        ...audio,
        transient: async (_key, _sources, options) => {
          log.push(options.playbackID);
          return true;
        },
        music: async () => true,
        stop: () => {},
      },
      location.origin,
      first.epoch,
      0,
    );
  const reference = port(expected),
    live = port(heard);
  const scene = new NetworkScene(runtime, asset, 0, (tick, codes) =>
    live.consume(tick, codes),
  );
  try {
    scene.restore(checkpoint, first);
    for (const player of [reference, live]) {
      player.restore(first);
      player.sync(first, undefined, true, true, false);
    }
    const automated = first.inputs.reduce(
      (mask, input, i) => (input.automated ? mask | (1 << i) : mask),
      0,
    );
    for (let i = 0; i < Number(updates.at(-1)!.frame); i++) {
      const result = runtime.request(
        { op: "step", session, held: [0, 0, 0, 0], automated },
        pixels,
      );
      reference.consume(result.view!, result.soundRequests ?? []);
    }
    const digests = runtime.request({ op: "digests", session });
    if (
      digests.rulesDigest !== updates.at(-1)!.digest ||
      digests.presentationDigest !== updates.at(-1)!.presentationDigest
    )
      throw Error("音效对照输入不一致");
    for (const update of updates) {
      scene.accept(update, []);
      scene.accept(update, []);
    }
    const beforeInvalid = heard.length;
    let rejected = false;
    try {
      scene.accept({ ...trace.views[60], digest: "0".repeat(64) }, []);
    } catch {
      rejected = true;
    }
    return { expected, heard, rejected, beforeInvalid };
  } finally {
    reference.dispose();
    live.dispose();
    runtime.request({ op: "dispose", session });
    scene.dispose();
  }
};
const checkFighterColors = async () => {
  const trace = await (await fetch("/arena-0.json")).json();
  const source: NetworkView = trace.initial.view;
  const runtime = await loadNetworkWasm(
    location.origin + "/yuyuhakusho/v1/runtime",
  );
  const signal = new AbortController().signal;
  const raw = await loadAssets(
    location.origin,
    0,
    source.resourceDescriptorSHA256,
    signal,
    () => {},
  );
  const options = { ...source.options, characters: [10, 10] };
  const sheets = await loadRemaster(options, location.origin, signal, () => {});
  const fighter = sheets.get("fighter-10")!;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const [x, y, w, h] = fighter.frames["C10-002"];
  canvas.width = w;
  canvas.height = h;
  ctx.drawImage(fighter.bitmap, x, y, w, h, 0, 0, w, h);
  const opacity = (left: number, top: number) =>
    ctx.getImageData(left, top, 8, 8).data.filter((_, i) => i % 4 === 3);
  const chest = Math.min(...opacity(62, 43));
  const shoulder = Math.min(...opacity(34, 18));
  const outside = Math.max(...opacity(0, 0));
  const asset = runtime.load(0, raw);
  const painter = remasterPainter(canvas, options, sheets);
  const pixels = new Uint8Array(320 * 224 * 4);
  const plane = new Uint8Array(planeLength);
  const samples = [];
  const shadows = [];
  const letters = [];
  try {
    for (const slots of [
      [0, 3],
      [0, 1, 3],
      [0, 1, 2, 3],
    ]) {
      const auth = {
        ...source,
        options: { ...options, characters: slots.map(() => 10) },
        seatSlots: slots,
        inputs: slots.map(() => source.inputs[0]),
      };
      const { session } = runtime.request({
        op: "prepare",
        asset,
        options: {
          Seed: 42,
          Difficulty: 6,
          Players: slots.map((Slot, i) => ({
            Slot,
            CharacterID: 10,
            Color: i,
            HumanChannel: i,
          })),
        },
      });
      try {
        runtime.request({ op: "ready", session });
        for (let tick = 1; tick <= 291; tick++) {
          const { view } = runtime.request(
            {
              op: tick < 288 ? "advance" : "step",
              session,
              held: [0, 0, 0, 0],
              automated: 0,
            },
            pixels,
            plane,
          );
          if (tick < 288 || !view) continue;
          const anchors = new Int16Array(plane.buffer, plane.byteLength - 32);
          const shade = () =>
            slots.map((slot) => {
              const [x, y] = anchors.subarray(4 * slot);
              return [0, 16, 32, 38].map((offset) => {
                const sampleX = x < 160 ? x + offset : x - offset;
                const data = ctx.getImageData(
                  4 * sampleX,
                  4 * y + 8,
                  2,
                  2,
                ).data;
                return data[2] + data[6] + data[10] + data[14];
              });
            });
          painter.paint(
            pixels,
            plane,
            {
              ...view,
              players: view.players.map((p) => ({ ...p, active: false })),
            },
            auth,
          );
          const bare = shade();
          painter.paint(pixels, plane, view, auth);
          const shaded = shade();
          shadows.push({
            tick,
            count: slots.length,
            darkness: shaded.map((points, i) =>
              points.map((v, k) =>
                Math.round((100 * (bare[i][k] - v)) / Math.max(1, bare[i][k])),
              ),
            ),
          });
          if (slots.length !== 2 || tick !== 288) continue;
          for (const logicFrame of [0, 1, 16, 32, 64]) {
            const sample = {
              ...view,
              logic_frame: logicFrame,
              players: view.players.map((p, i) => ({
                ...p,
                health: i ? 112 : 111,
                energy: i ? 199 : 200,
              })),
            };
            painter.paint(pixels, plane, sample, auth);
            const brightness = (x: number, y: number) => {
              const data = ctx.getImageData(x, y, 26, 24).data;
              let total = 0;
              for (let k = 0; k < data.length; k += 4)
                total += data[k] + data[k + 1] + data[k + 2];
              return total;
            };
            letters.push([
              brightness(524, 66),
              brightness(524, 97),
              brightness(1100, 66),
              brightness(1100, 97),
            ]);
          }
        }
      } finally {
        runtime.request({ op: "dispose", session });
      }
    }
    for (const slots of [
      [0, 3],
      [0, 1, 2, 3],
    ]) {
      const team = slots.length === 4;
      const auth = {
        ...source,
        options: {
          ...options,
          teamBattle: team,
          characters: slots.map(() => 10),
        },
        seatSlots: slots,
        inputs: slots.map(() => source.inputs[0]),
      };
      const sample = async (original: boolean) => {
        const { session } = runtime.request({
          op: "prepare",
          asset,
          options: {
            Seed: 42,
            Difficulty: 6,
            TeamBattle: team,
            Players: slots.map((Slot, i) => ({
              Slot,
              CharacterID: 10,
              Color: original ? 0 : i,
              HumanChannel: i,
            })),
          },
        });
        const frames = [];
        try {
          runtime.request({ op: "ready", session });
          const targets = team ? [288] : [288, 808, 848, 872, 952];
          for (let tick = 1; tick <= targets.at(-1)!; tick++) {
            const input = [2, 4, 2, 66][Math.floor((tick - 818) / 3)] ?? 0;
            const draw = targets.includes(tick);
            const { view } = runtime.request(
              {
                op: draw ? "step" : "advance",
                session,
                held: [0, input, 0, 0],
                automated: !team && tick <= 760 ? 1 : 0,
              },
              pixels,
              plane,
            );
            if (!draw || !view) continue;
            painter.paint(pixels, plane, view, auth);
            const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const hash = await crypto.subtle.digest("SHA-256", image.data);
            frames.push({
              tick,
              action: view.players[1].Action,
              digest: Array.from(new Uint8Array(hash)).join("."),
            });
          }
          return frames;
        } finally {
          runtime.request({ op: "dispose", session });
        }
      };
      const original = await sample(true);
      const actual = await sample(false);
      samples.push({ players: slots.length, original, actual });
    }
    return { chest, shoulder, outside, samples, shadows, letters };
  } finally {
    painter.dispose();
    runtime.request({ op: "disposeAssets", asset });
  }
};
Object.assign(window, {
  probe: {
    state,
    checkFighterColors,
    checkMatchSounds,
    create,
    prepare,
    open,
    start,
    finish,
    advance,
    api,
    verify,
    measure,
    remastered,
    clearMeasure,
    clear: () => mount(null),
  },
});
create();
