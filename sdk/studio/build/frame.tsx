import React from "react";
import { createRoot } from "react-dom/client";
import game from "./games/SOURCE_ID/web/module";
import catalog from "./games/SOURCE_ID/web/catalog";
import "./web/src/ui/theme.css";
import { StudioAudio, type TransientOptions } from "./web/src/studio/audio";
import type { GameClientRules } from "./web/src/game-api/module";

type BrowserRuntime = {
  Go?: new () => {
    importObject: WebAssembly.Imports;
    run: (instance: WebAssembly.Instance) => Promise<void>;
  };
  studioClientRules?: (request: string) => string;
  studioClientRulesBuf?: (written: number) => number;
  studioClientBuf?: Uint8Array;
};

let rules: GameClientRules | undefined;
let ruleFailure: unknown;

function decodeRuntimeProgram(runtime: unknown): Uint8Array | null {
  if (runtime === null || runtime === undefined) return null;
  if (typeof runtime !== "object" || Array.isArray(runtime))
    throw Error("浏览器规则内容无效");
  const raw = (runtime as { program?: unknown }).program;
  if (raw instanceof Uint8Array) {
    if (raw.byteLength === 0 || raw.byteLength > 16 << 20)
      throw Error("浏览器规则内容无效");
    return raw;
  }
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 22369624)
    throw Error("浏览器规则内容无效");
  const fast = (
    Uint8Array as unknown as {
      fromBase64?: (
        value: string,
        options?: { alphabet?: string; lastChunkHandling?: string },
      ) => Uint8Array;
    }
  ).fromBase64;
  let program: Uint8Array;
  try {
    if (typeof fast === "function") {
      if (
        raw.includes(" ") ||
        raw.includes("\n") ||
        raw.includes("\r") ||
        raw.includes("\t") ||
        raw.includes("\f")
      )
        throw Error("浏览器规则内容无效");
      program = fast(raw, { alphabet: "base64", lastChunkHandling: "strict" });
    } else {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw))
        throw Error("浏览器规则内容无效");
      const binary = atob(raw);
      program = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) program[i] = binary.charCodeAt(i);
    }
  } catch {
    throw Error("浏览器规则内容无效");
  }
  if (program.byteLength === 0 || program.byteLength > 16 << 20)
    throw Error("浏览器规则内容无效");
  return program;
}

const hostGlobal = globalThis as unknown as BrowserRuntime & {
  __studioRuntime?: unknown;
};
const hasRuntime = Object.hasOwn(hostGlobal, "__studioRuntime");
const initialRuntime = hasRuntime ? hostGlobal.__studioRuntime : undefined;
if (hasRuntime) delete hostGlobal.__studioRuntime;
const ruleReady = (async () => {
  const runtime = hasRuntime
    ? initialRuntime
    : JSON.parse(document.getElementById("runtime")?.textContent || "null");
  const program = decodeRuntimeProgram(runtime);
  if (!program) return;
  const browser = globalThis as unknown as BrowserRuntime;
  if (!browser.Go) throw Error("浏览器规则支持程序缺失");
  const go = new browser.Go();
  const module = await WebAssembly.instantiate(program, go.importObject);
  void go.run(module.instance).then(
    () => {
      ruleFailure = Error("浏览器规则程序已停止");
    },
    (error: unknown) => {
      ruleFailure = error;
    },
  );
  const call = browser.studioClientRules;
  const callBuf = browser.studioClientRulesBuf;
  const ioBuf = browser.studioClientBuf;
  delete browser.studioClientRulesBuf;
  delete browser.studioClientBuf;
  if (ruleFailure || typeof call !== "function")
    throw Error("浏览器规则未能初始化");
  const encoder = typeof callBuf === "function" && ioBuf instanceof Uint8Array ? new TextEncoder() : undefined;
  const decoder = encoder ? new TextDecoder() : undefined;
  const registered: GameClientRules = {
    request<T>(command: Readonly<Record<string, unknown>>): T {
      if (ruleFailure) throw Error("浏览器规则程序已停止");
      const request = JSON.stringify(command);
      if (!request || request.length > 2 << 20)
        throw Error("浏览器规则请求过大");
      let result: string | undefined;
      if (encoder && decoder && callBuf && ioBuf && request.length <= ioBuf.byteLength) {
        const encoded = encoder.encodeInto(request, ioBuf);
        if (encoded.read === request.length && encoded.written > 0 && encoded.written <= ioBuf.byteLength) {
          const outLen = callBuf(encoded.written);
          if (outLen > 0 && outLen <= ioBuf.byteLength)
            result = decoder.decode(ioBuf.subarray(0, outLen));
        }
      }
      if (result === undefined) result = call(request);
      if (typeof result !== "string" || result.length > 2 << 20)
        throw Error("浏览器规则响应无效");
      const reply = JSON.parse(result) as { data: T; error: string };
      if (!reply || typeof reply.error !== "string")
        throw Error("浏览器规则响应无效");
      if (reply.error) throw Error(reply.error);
      return reply.data;
    },
  };
  const handshake = registered.request<{ protocol?: unknown } | null>({
    op: "__studio_handshake__",
  });
  if (!handshake || handshake.protocol !== 1)
    throw Error("浏览器规则协议不兼容");
  rules = registered;
})();

const root = createRoot(document.getElementById("board")!);
const files = JSON.parse(document.getElementById("files")!.textContent!);
const local = (src: string) => files[src] ?? src;
const attr = Element.prototype.setAttribute;
Element.prototype.setAttribute = function (name, value) {
  attr.call(
    this,
    name,
    name === "src" || name === "poster" || name === "href"
      ? local(value)
      : value,
  );
};
const attrNS = Element.prototype.setAttributeNS;
Element.prototype.setAttributeNS = function (ns, name, value) {
  attrNS.call(
    this,
    ns,
    name,
    name === "xlink:href" || name === "href" ? local(value) : value,
  );
};
const image = Object.getOwnPropertyDescriptor(
  HTMLImageElement.prototype,
  "src",
)!;
Object.defineProperty(HTMLImageElement.prototype, "src", {
  ...image,
  set(value) {
    image.set!.call(this, local(value));
  },
});
const assetStyle = Object.getOwnPropertyDescriptor(
  CSSStyleDeclaration.prototype,
  "backgroundImage",
);
if (assetStyle?.set)
  Object.defineProperty(CSSStyleDeclaration.prototype, "backgroundImage", {
    ...assetStyle,
    set(value) {
      assetStyle.set!.call(
        this,
        String(value).replace(
          /url\(["']?([^"')]+)["']?\)/g,
          (_, name) => "url(" + local(name) + ")",
        ),
      );
    },
  });
const pass = (message: object) => parent.postMessage(message, "*");
const notify = (reason: unknown) =>
  pass({ type: "error", message: String(reason).slice(0, 200) });
window.addEventListener("error", (event) => notify(event.message));
window.addEventListener("unhandledrejection", (event) => notify(event.reason));
let muted = true;
let paused = false;
let disposed = false;
const assets = new Map<string, string>();
const played = new Set<string>();
const active = new Map<string, string>();
type Channel = ReturnType<StudioAudio["channel"]>;
type Music = NonNullable<Parameters<Channel["music"]>[1]>;
type Track = NonNullable<Parameters<Channel["track"]>[2]>;
let currentMusic:
  | { signature: string; finite: boolean; starting?: Promise<boolean> }
  | undefined;
let engine: StudioAudio | undefined;
let channel: Channel | undefined;
function ensureChannel(): Channel {
  if (!channel) {
    engine = new StudioAudio(() => {
      const media = new Audio();
      media.addEventListener("ended", () => {
        if (
          media.hasAttribute("data-platform-music") &&
          media.ended &&
          currentMusic?.finite
        ) {
          currentMusic = undefined;
          active.delete("music");
        }
      });
      return media;
    });
    channel = engine.channel("studio");
    engine.setEnabled(!muted);
  }
  return channel;
}
function validWave(bytes: Uint8Array, short: boolean) {
  if (bytes.length <= 44) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number) => view.getUint16(at, true);
  const number = (at: number) => view.getUint32(at, true);
  const rate = number(24),
    channels = word(22),
    bits = word(34),
    stride = (channels * bits) / 8;
  return (
    view.getUint32(0) === 0x52494646 &&
    view.getUint32(8) === 0x57415645 &&
    view.getUint32(12) === 0x666d7420 &&
    view.getUint32(36) === 0x64617461 &&
    number(4) === bytes.length - 8 &&
    number(16) === 16 &&
    word(20) === 1 &&
    [1, 2].includes(channels) &&
    [8, 16].includes(bits) &&
    rate >= 8000 &&
    rate <= 96000 &&
    number(28) === rate * stride &&
    word(32) === stride &&
    number(40) === bytes.length - 44 &&
    number(40) % stride === 0 &&
    (!short || number(40) <= 5 * rate * stride)
  );
}
function validFlac(bytes: Uint8Array) {
  if (bytes.length < 46) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0) !== 0x664c6143 ||
    (view.getUint32(4) & 0x7fffffff) !== 34 ||
    view.getUint16(8) < 16 ||
    view.getUint16(8) > view.getUint16(10)
  )
    return false;
  const rate = view.getUint32(18) >>> 12;
  const channels = ((bytes[20] >>> 1) & 7) + 1;
  const bits = ((view.getUint16(20) >>> 4) & 31) + 1;
  const samples = (bytes[21] & 15) * 4294967296 + view.getUint32(22);
  if (
    rate < 8000 ||
    rate > 96000 ||
    channels > 2 ||
    bits < 4 ||
    bits > 32 ||
    !samples
  )
    return false;
  let offset = 4;
  for (let n = 0; n < 1024 && offset + 4 <= bytes.length; n++) {
    const flags = bytes[offset];
    if ((flags & 127) === 127 || (n && !(flags & 127))) return false;
    offset += 4 + (view.getUint32(offset) & 0xffffff);
    if (flags & 128)
      return (
        offset + 4 <= bytes.length &&
        bytes[offset] === 0xff &&
        (bytes[offset + 1] & 0xfe) === 0xf8
      );
  }
  return false;
}
function source(name: string, transient = false) {
  if (disposed || typeof name !== "string") return;
  const inline = transient && name.startsWith("data:audio/wav;base64,");
  if (
    !inline &&
    (name.length > 1024 ||
      !name.startsWith("/") ||
      name.startsWith("//") ||
      name.includes("..") ||
      !Object.hasOwn(files, name))
  )
    return;
  if (!inline && !transient && assets.has(name)) return assets.get(name);
  const url = inline ? name : files[name];
  if (typeof url !== "string" || url.length > (transient ? 2800000 : 11184864))
    return;
  const header = /^data:audio\/(wav|flac|mpeg|ogg);base64,/i.exec(url);
  if (!header) return;
  const type = header[1].toLowerCase();
  try {
    const encoded = url.slice(header[0].length);
    if (!/^[0-9a-z+/]+={0,2}$/i.test(encoded)) return;
    const raw = atob(encoded);
    if (!raw.length || raw.length > (transient ? 2097152 : 8388608)) return;
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
    if (type === "wav" && !validWave(bytes, transient)) return;
    if (type === "flac" && !validFlac(bytes)) return;
    if (transient) return url;
    const localURL = URL.createObjectURL(
      new Blob([bytes], { type: "audio/" + type }),
    );
    assets.set(name, localURL);
    return localURL;
  } catch {
    return;
  }
}
function sources(names: readonly string[], short = false): string[] {
  return !Array.isArray(names) || names.length > 8
    ? []
    : names
        .map((name) => source(name, short))
        .filter((src): src is string => !!src);
}
function available() {
  return !disposed && !muted && !paused && !document.hidden;
}
function admit(lane: string, id?: string) {
  if (id === undefined) {
    if (!available()) return false;
    active.delete(lane);
    return true;
  }
  if (typeof id !== "string" || !id.trim() || id.length > 256) return false;
  const signature = JSON.stringify([lane, id]);
  if (active.get(lane) === signature) return available();
  if (played.has(signature)) return false;
  if (played.size >= 256) played.delete(played.values().next().value!);
  played.add(signature);
  if (!available()) return false;
  if (!active.has(lane) && active.size >= 96) return false;
  active.set(lane, signature);
  return true;
}
async function music(names: readonly string[], options: Music = {}) {
  if (
    !options ||
    (options.volume !== undefined && !Number.isFinite(options.volume))
  )
    return false;
  const clips = sources(names);
  if (!clips.length) return false;
  const signature = JSON.stringify([
    clips,
    options.loop ?? true,
    options.loopStartSeconds ?? 0,
    options.playbackID,
  ]);
  if (
    options.playbackID !== undefined &&
    currentMusic &&
    active.get("music") === JSON.stringify(["music", options.playbackID]) &&
    currentMusic.signature !== signature
  )
    return false;
  if (!admit("music", options.playbackID)) return false;
  if (currentMusic?.signature === signature && currentMusic.starting)
    return currentMusic.starting;
  const song = {
    signature,
    finite: options.loop === false,
    starting: ensureChannel().music(clips, options),
  };
  currentMusic = song;
  const ok = await song.starting;
  if (currentMusic !== song) return false;
  currentMusic.starting = undefined;
  if (!ok) {
    currentMusic = undefined;
    active.delete("music");
  }
  return ok;
}
function track(key: string, names: readonly string[], options: Track = {}) {
  if (!options || typeof key !== "string" || !key || key.length > 128)
    return Promise.resolve(false);
  const clips = sources(names);
  if (!clips.length || !admit("track:" + key, options.playbackID))
    return Promise.resolve(false);
  return ensureChannel().track(key, clips, options);
}
function stop() {
  active.clear();
  currentMusic = undefined;
  channel?.stop();
}
const audio = new Proxy(
  {
    music,
    track,
    play: (paths: readonly string[], options?: { volume?: number }) => {
      if (muted) return Promise.resolve(false);
      return ensureChannel().play(sources(paths), options);
    },
    transient: (
      key: string,
      paths: readonly string[],
      options: TransientOptions,
    ) => {
      if (muted) return Promise.resolve(false);
      return ensureChannel().transient(key, sources(paths, true), options);
    },
    playWithFallback: (paths: readonly string[]) => {
      if (muted) return Promise.resolve(false);
      return ensureChannel().playWithFallback(sources(paths));
    },
    prepare: (paths: readonly string[], options?: { signal?: AbortSignal }) => {
      const clips = sources(paths);
      if (!clips.length) return Promise.resolve(false);
      return ensureChannel().prepare(clips, options);
    },
    stopMusic: () => {
      active.delete("music");
      currentMusic = undefined;
      channel?.stopMusic();
    },
    stopTrack: (key: string) => {
      active.delete("track:" + key);
      channel?.stopTrack(key);
    },
    muteTrack: (key: string, value: boolean) => channel?.muteTrack(key, value),
    pauseTrack: (key: string) => channel?.pauseTrack(key),
    resumeTrack: (key: string) =>
      channel ? channel.resumeTrack(key) : Promise.resolve(false),
    seekTrack: (key: string, offsetSeconds: number) =>
      channel ? channel.seekTrack(key, offsetSeconds) : false,
    restoreTrack: (
      key: string,
      playbackID: string,
      options: { startOffset: number; muted?: boolean; paused?: boolean },
    ) =>
      channel
        ? channel.restoreTrack(key, playbackID, options)
        : Promise.resolve(false),
    pause: () => channel?.pause(),
    resume: () =>
      paused || !channel ? Promise.resolve(false) : channel.resume(),
    stop,
  },
  {
    get(target, key) {
      return Reflect.get(target, key) ?? (() => false);
    },
  },
);
function syncSound(enabled: boolean, freeze: boolean) {
  if (muted === enabled) {
    muted = !enabled;
    if (muted) {
      stop();
      engine?.setEnabled(false);
    } else {
      ensureChannel();
      engine?.setEnabled(true);
    }
    paused = false;
  }
  if (muted || paused === freeze) return;
  paused = freeze;
  if (paused) channel?.pause();
  else void channel?.resume();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
window.addEventListener("pagehide", () => {
  stop();
  engine?.dispose();
  for (const value of assets.values()) URL.revokeObjectURL(value);
  assets.clear();
  disposed = true;
});
const Board = game.Board;
const Rules = game.Rules;
const Preparation =
  game.Preparation ??
  (typeof game.WaitingSeats === "function" ? game.WaitingSeats : undefined);
let current = 0;
let reports = false;
let serial = 0;
let inputWindow = 0;
const pending = new Map<number, (accepted: boolean) => void>();
const synchronizing = new Map<
  number,
  (accepted: boolean, value?: unknown) => void
>();
function command(
  type: "sync",
  extra?: Record<string, unknown>,
): Promise<unknown>;
function command(type: string, extra?: Record<string, unknown>): Promise<void>;
function command(type: string, extra: Record<string, unknown> = {}) {
  if (
    type !== "sync" ||
    !rules ||
    !reports ||
    phase !== "board" ||
    !extra ||
    Array.isArray(extra) ||
    Object.keys(extra).length
  )
    return Promise.reject(Error("不支持此操作"));
  if (synchronizing.size) return Promise.reject(Error("同步请求尚未完成"));
  const request = ++serial;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => synchronizing.get(request)?.(false), 5000);
    synchronizing.set(request, (accepted, value) => {
      clearTimeout(timer);
      synchronizing.delete(request);
      if (accepted) resolve(value);
      else reject(Error("无法恢复同步状态"));
    });
    pass({ type: "sync", request, version: current });
  });
}
function act(action: unknown): Promise<void> {
  if (!reports) {
    pass({ type: "action", version: current, action });
    return Promise.resolve();
  }
  const request = ++serial;
  const work = new Promise<void>((resolve, reject) => {
    if (pending.size >= inputWindow) {
      reject(Error("输入未就绪"));
      return;
    }
    const timer = setTimeout(() => pending.get(request)?.(false), 3000);
    pending.set(request, (accepted) => {
      clearTimeout(timer);
      pending.delete(request);
      if (accepted) resolve();
      else reject(Error("操作未确认"));
    });
    pass({ type: "action", version: current, request, action });
  });
  void work.catch(() => {});
  return work;
}
const prepare = (action: unknown) =>
  pass({ type: "prepare", version: current, action });
const renderSeat = (seat: number, choices: React.ReactNode) => (
  <React.Fragment key={seat}>{choices}</React.Fragment>
);
const board = document.getElementById("board")!;
let phase = "";
let reported = false;
let capabilityNotified = false;
let lastStructure = "";
let lastBindings: unknown;
type LiveRoomUpdate = {
  room: unknown;
  data: unknown;
  clock: { paused?: boolean; serverNow: number; receivedAt: number; epoch?: number };
  inputWindow: number;
  busy: boolean;
};
const liveListeners = new Set<(next: LiveRoomUpdate) => void>();
const onLiveRoom = (listener: (next: LiveRoomUpdate) => void) => {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
};
function ready() {
  if (reported) return;
  reported = true;
  pass({ type: "drawn" });
}
function Mounted({ mode }: { mode: string }) {
  React.useLayoutEffect(() => {
    const preparing = mode === "prepare";
    board.style.minHeight = preparing ? "0" : "100vh";
    if (preparing) {
      const observer = new ResizeObserver(() =>
        pass({
          type: "height",
          height: Math.ceil(board.getBoundingClientRect().height),
        }),
      );
      observer.observe(board);
      return () => observer.disconnect();
    }
    if (mode === "board" && game.realtime) window.focus();
  }, [mode]);
  React.useLayoutEffect(() => {
    if (
      reported ||
      !board.firstElementChild ||
      (mode === "board" && game.asyncBoard)
    )
      return;
    let active = true;
    void Promise.all(
      Array.from(board.querySelectorAll("img"))
        .filter((img) => img.src)
        .map((img) => img.decode()),
    ).then(
      () => {
        if (active) ready();
      },
      (reason) => {
        if (active) notify(reason);
      },
    );
    return () => {
      active = false;
    };
  }, [mode, reported]);
  return null;
}
function connect() {
  if (window === parent) return;
  window.addEventListener("message", ({ source, data }) => {
    if (source !== parent) return;
    if (data?.type === "ack") {
      pending.get(data.request)?.(data.ok === true);
      return;
    }
    if (data?.type === "synced") {
      synchronizing.get(data.request)?.(data.ok === true, data.value);
      return;
    }
    if (data?.type !== "room" || !data.room) return;
    const mode =
      data.rules && Rules ? "rules" : data.preparation ? "prepare" : "board";
    if (mode === "board" && rules && data.clientRules !== true) {
      if (!capabilityNotified) {
        capabilityNotified = true;
        notify("当前页面版本过旧，请刷新页面后重新进入");
      }
      return;
    }
    if (phase !== mode) {
      phase = mode;
      reported = false;
      lastStructure = "";
      lastBindings = undefined;
      for (const finish of pending.values()) finish(false);
      for (const finish of synchronizing.values()) finish(false);
    }
    current = data.room.version;
    syncSound(
      !!data.sound && mode === "board",
      !!data.room.game?.paused || !!data.clock?.paused,
    );
    reports = !!data.feedback;
    inputWindow = data.inputWindow ?? (data.busy ? 0 : 8);
    if (mode === "prepare") {
      lastStructure = "";
      lastBindings = undefined;
      if (!Preparation) {
        notify("游戏缺少准备界面");
        return;
      }
      root.render(
        <>
          <Preparation
            room={data.room}
            busy={!!data.busy}
            options={data.room.options ?? {}}
            prepare={prepare}
            host={!!data.host}
            assets=""
            renderSeat={game.Preparation ? undefined : renderSeat}
          />
          <Mounted mode={mode} />
        </>,
      );
      return;
    }
    const clock = { ...data.clock, receivedAt: performance.now() };
    const seatState = data.room.seats?.[data.room.you];
    const gameData = data.room.game?.data;
    const epoch =
      gameData && typeof gameData === "object" && "epoch" in gameData
        ? String((gameData as { epoch?: unknown }).epoch ?? "")
        : "";
    const structure =
      mode +
      "\0" +
      (data.rules ? "1" : "0") +
      "\0" +
      (data.room.id ?? "") +
      "\0" +
      (data.room.matchId ?? "") +
      "\0" +
      (data.room.status ?? "") +
      "\0" +
      data.room.you +
      "\0" +
      (data.room.spectating ? "1" : "0") +
      (data.room.loading ? "1" : "0") +
      (data.room.game?.paused ? "1" : "0") +
      (data.room.game?.finished ? "1" : "0") +
      (seatState?.autoPlay ? "1" : "0") +
      (seatState?.bot ? "1" : "0") +
      (seatState?.left ? "1" : "0") +
      (data.busy ? "1" : "0") +
      (!muted ? "1" : "0") +
      "\0" +
      (data.room.seats?.length ?? 0) +
      "\0" +
      inputWindow +
      "\0" +
      epoch;
    if (
      mode === "board" &&
      !data.rules &&
      liveListeners.size > 0 &&
      structure === lastStructure &&
      data.controllerBindings === lastBindings
    ) {
      const update: LiveRoomUpdate = {
        room: data.room,
        data: gameData,
        clock,
        inputWindow,
        busy: !!data.busy,
      };
      for (const listener of liveListeners) listener(update);
      return;
    }
    lastStructure = structure;
    lastBindings = data.controllerBindings;
    const props = {
      room: data.room,
      data: gameData,
      act,
      inputWindow,
      controllerBindings: data.controllerBindings,
      busy: !!data.busy,
      command,
      rules,
      assets: "",
      sound: !muted,
      audioEnabled: !muted,
      audio,
      clock,
      onReady: ready,
      onLoadError: notify,
      onLiveRoom,
    };
    root.render(
      <>
        {data.rules && Rules ? <Rules {...props} /> : <Board {...props} />}
        <Mounted mode={mode} />
      </>,
    );
  });
  pass({
    type: "ready",
    module: {
      id: game.id,
      name: game.name,
      min: game.minPlayers,
      max: game.maxPlayers,
      catalog: catalog.id,
      hasBoard: !!Board,
      hasRules: !!Rules,
      bots: !!game.supportsBots,
      realtime: !!game.realtime,
      preparation: !!Preparation,
      prediction: !!rules,
    },
  });
}
void ruleReady.then(connect, notify);
