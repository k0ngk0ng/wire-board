import { GameAudio } from "../../../web/src/audio";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CreateRoom } from "../../../web/src/ui/create-room";
import { loadNetworkWasm } from "../web/wasm";
import { BattleRecord } from "../web/battle-record";
import { BattlePlayback } from "../web/battle-playback";
import { loadAssets } from "../web/assets";
import { Cover } from "../web/Cover";
import { createPainter } from "../web/modern-painter";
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
Object.assign(window, {
  probe: {
    state,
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
