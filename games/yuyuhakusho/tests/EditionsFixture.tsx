import game from "../web/module";
import {
  beginResidentResources,
  sealResidentResources,
  releaseResidentResources,
} from "../../../web/src/game-api/resident-assets";
import { GameAudio } from "../../../web/src/audio";
import { NetworkScene } from "../web/network-scene";
import { MatchAudio } from "../web/audio";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CreateRoom } from "../../../web/src/ui/create-room";
import { loadNetworkWasm } from "../web/wasm";
import { loadAssets } from "../web/assets";
import { Cover } from "../web/Cover";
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
const prepare = (restored: boolean, host: boolean, returned = false) =>
  mount(
    <Preparation
      assets={returned ? location.origin + "/return" : location.origin}
      room={room}
      options={{
        characters: returned ? [11, 5] : [3, 1],
        arena: 0,
        teamBattle: false,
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
const advance = (from: number, to: number) => {
  for (let i = from; i < to; i++) show(frames[i]);
};
const open = async (traceName: string) => {
  state.loaded = false;
  const trace = await (await fetch("/" + traceName + ".json")).json();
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
const controls = {
  ring: [2, 0, 2, 66],
  quick: [2, 0, 2, 18],
  seal: [2, 10, 8, 24],
  eclipse: [2, 0, 2, 8, 72],
  listen: [80],
  fall: [1, 0, 2, 10, 8, 24],
  sweep: [82],
  winner: [2, 10, 8, 72],
};
const technique = async (move: keyof typeof controls) => {
  document.querySelector("[data-probe-screen]")?.remove();
  const trace = await (await fetch("/yomi.json")).json();
  const auth: NetworkView = trace.initial.view;
  const runtime = await loadNetworkWasm(
    location.origin + "/yuyuhakusho/v1/runtime",
  );
  const signal = new AbortController().signal;
  const raw = await loadAssets(
    location.origin,
    0,
    auth.resourceDescriptorSHA256,
    signal,
    () => {},
  );
  const asset = runtime.load(0, raw);
  const roster = { ...auth.options, characters: [11, 11] };
  const sheets = await loadRemaster(roster, location.origin, signal, () => {});
  const canvas = document.createElement("canvas");
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#111";
  canvas.dataset.probeScreen = "true";
  document.body.append(canvas);
  const painter = remasterPainter(canvas, roster, sheets);
  const { session } = runtime.request({
    op: "prepare",
    asset,
    options: {
      Seed: 42,
      Difficulty: 6,
      Players: [0, 3].map((Slot, i) => ({
        Slot,
        CharacterID: 11,
        Color: i,
        HumanChannel: i,
      })),
    },
  });
  const rgba = new Uint8Array(320 * 224 * 4),
    plane = new Uint8Array(planeLength);
  try {
    runtime.request({ op: "ready", session });
    let active = session;
    const cues: number[] = [];
    for (let i = 0; i < 2400; i++) {
      if (i === 390 && move === "eclipse") {
        const cp = runtime.request({
          op: "checkpoint",
          session,
          epoch: "0123456789abcdef01234567",
        }).checkpoint!;
        active = runtime.request({
          op: "restoreCheckpoint",
          asset,
          checkpoint: cp.replace('"health":223', '"health":111'),
        }).session;
        runtime.request({ op: "dispose", session });
      }
      const buttons =
        controls[move][
          Math.floor((move === "winner" ? (i - 390) % 64 : i - 390) / 3)
        ] ?? 0;
      const { view, soundRequests } = runtime.request(
        {
          op: "step",
          session: active,
          held: [buttons, move === "seal" && i >= 390 ? 32 : 0, 0, 0],
          automated: 0,
        },
        rgba,
        plane,
      );
      if (!view || view.players.some((p) => p.character_id !== 11))
        throw Error("角色身份不一致");
      cues.push(...(soundRequests ?? []));
      const meta = new Uint16Array(plane.buffer, 320 * 224 * 5);
      const winner = Array.from(
        { length: meta[960] },
        (_, k) => 962 + 10 * k,
      ).some(
        (start) =>
          meta[start + 7] === 0x8340 &&
          meta[start + 9] === 1 &&
          meta[start + 6] === 256,
      );
      if (
        move === "winner"
          ? !winner
          : i !==
            {
              ring: 415,
              quick: 408,
              seal: 411,
              eclipse: 441,
              listen: 395,
              fall: 415,
              sweep: 400,
            }[move]
      )
        continue;
      painter.paint(rgba, plane, view, { ...auth, options: roster });
      if (active !== session)
        runtime.request({ op: "dispose", session: active });
      return {
        frame: view.frame,
        ids: view.players.map((p) => p.character_id),
        move,
        cues,
        action: view.players[0].Action,
      };
    }
    throw Error("未显示黄泉招式或胜利字图 " + move);
  } finally {
    painter.dispose();
    if (move !== "eclipse") runtime.request({ op: "dispose", session });
    runtime.request({ op: "disposeAssets", asset });
  }
};
const residentRound = async (lease: string) => {
  const media = await (await fetch("/api/test-media")).json();
  const options = {
    edition: "remastered",
    characters: [11, 5],
    arena: 0,
    teamBattle: false,
  };
  const battle = { ...room, options, game: { data: { options } } } as GameRoom;
  const paths = game.resources!(battle, media);
  const urlRoot = location.origin + "/return";
  const resources = paths.map((path) => ({
    url: urlRoot + path,
    bytes: media[path],
  }));
  const signal = new AbortController().signal;
  await beginResidentResources(
    "/resident-worker.js",
    lease,
    "yomi-v2",
    resources,
    [location.origin],
    signal,
  );
  await Promise.all(
    resources.map(async (file) => {
      const reply = await fetch(file.url);
      if (!reply.ok || (await reply.arrayBuffer()).byteLength !== file.bytes)
        throw Error(file.url);
    }),
  );
  await sealResidentResources(lease, signal);
  return paths;
};
const backToRoom = async (lease: string) => {
  if (lease !== "duel-1100") await releaseResidentResources(lease);
  room.status = "waiting";
  prepare(true, true, true);
  await new Promise((done) => requestAnimationFrame(done));
  const decoded = async () => {
    const images = [
      ...document.querySelectorAll<HTMLImageElement>(
        ".yuyu-preparation img,.yuyu-choice-grid img",
      ),
    ];
    await Promise.all(images.map((image) => image.decode()));
    return images.map((image) => image.naturalWidth);
  };
  const initial = await decoded();
  document
    .querySelector<HTMLElement>("[data-character-seat='0'] summary")!
    .click();
  await new Promise((done) => requestAnimationFrame(done));
  const roster = await decoded();
  if (lease === "duel-1100") await releaseResidentResources(lease);
  return { initial, roster };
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
    technique,
    residentRound,
    backToRoom,
    last: () => frames.at(-1)?.frame,
    clear: () => mount(null),
  },
});
create();
