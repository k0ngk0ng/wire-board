import { requiresLibrary } from "../game-api/library-session";
import type {
  BoardProps,
  GameClock,
  GameRoom,
  PreparationProps,
} from "../game-api/module";
import { objectKey } from "../../../sdk/game-version";
import { readObject, storeObject } from "../game-api/desktop-store";

export type StudioFrameState = {
  frameHash?: string;
  frameSize?: number;
  digest: string;
  room: GameRoom;
  busy: boolean;
  sound: boolean;
  clock: GameClock;
  act?: BoardProps["act"];
  preparation?: Pick<PreparationProps, "host" | "options" | "prepare">;
  realtime?: boolean;
  prediction?: boolean;
  inputWindow?: number;
  controllerBindings?: BoardProps["controllerBindings"];
  onReady?: BoardProps["onReady"];
  onLoadError?: BoardProps["onLoadError"];
  onHeight?: (height: number) => void;
};

export function decodeBase64Program(raw: string): Uint8Array | undefined {
  if (raw.length === 0 || raw.length > 22369624) return undefined;
  const fast = (
    Uint8Array as unknown as {
      fromBase64?: (
        value: string,
        options?: { alphabet?: string; lastChunkHandling?: string },
      ) => Uint8Array;
    }
  ).fromBase64;
  try {
    let program: Uint8Array;
    if (typeof fast === "function") {
      if (
        raw.includes(" ") ||
        raw.includes("\n") ||
        raw.includes("\r") ||
        raw.includes("\t") ||
        raw.includes("\f")
      )
        return undefined;
      program = fast(raw, { alphabet: "base64", lastChunkHandling: "strict" });
    } else {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return undefined;
      const binary = atob(raw);
      program = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) program[i] = binary.charCodeAt(i);
    }
    return program.byteLength > 0 && program.byteLength <= 16 << 20
      ? program
      : undefined;
  } catch {
    return undefined;
  }
}

export async function readPublication(
  digest: string,
  sha256: string,
  bytes: number,
  signal: AbortSignal,
) {
  if (
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > 96 * 1024 * 1024
  )
    throw Error("游戏内容清单无效");
  const path =
    "/studio-games/" + digest + "/" + sha256 + "/" + bytes + "/game.json";
  const file = {
    path,
    url: path,
    sha256,
    bytes,
    encoding: "" as const,
    mime: "application/json",
    owned: true,
  };
  const valid = async (buffer?: ArrayBuffer) => {
    if (!buffer || buffer.byteLength !== bytes) return false;
    const sum = await crypto.subtle.digest("SHA-256", buffer);
    return (
      Array.from(new Uint8Array(sum), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("") === sha256
    );
  };
  let buffer: ArrayBuffer | undefined;
  const cached = await readObject(objectKey(file)).catch(() => undefined);
  if (cached && cached.type === file.mime && cached.size === bytes) {
    const candidate = await cached.arrayBuffer().catch(() => undefined);
    if (await valid(candidate)) buffer = candidate;
  }
  if (!buffer) {
    if (requiresLibrary()) throw Error("请在游戏库修复或更新游戏");
    const res = await fetch(path, {
      signal,
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
    });
    if (!res.ok || res.headers.get("Content-Type") !== file.mime)
      throw Error("未收到对局指定的版本");
    const candidate = await res.arrayBuffer();
    if (!(await valid(candidate))) throw Error("游戏文件校验失败");
    buffer = candidate;
    if (!signal.aborted) {
      const cachedBody = new Blob([buffer], { type: file.mime });
      const cacheTimer = setTimeout(() => {
        if (!signal.aborted) void storeObject(file, cachedBody).catch(() => {});
      }, 1500);
      signal.addEventListener("abort", () => clearTimeout(cacheTimer), {
        once: true,
      });
    }
  }
  return JSON.parse(new TextDecoder().decode(buffer));
}

export function canPlayFrame(p: StudioFrameState) {
  const { room } = p;
  const seat = room.seats[room.you];
  return (
    !!seat &&
    !room.spectating &&
    !seat.left &&
    !seat.autoPlay &&
    !p.busy &&
    room.status === "playing" &&
    !room.game?.finished &&
    !room.game?.paused &&
    !room.loading
  );
}

function frameWindowSize(p: StudioFrameState) {
  if (!canPlayFrame(p)) return 0;
  if (!p.realtime) return 1;
  const n = p.inputWindow ?? 0;
  return Number.isSafeInteger(n) ? Math.max(0, Math.min(n, 8)) : 0;
}

function actorIdentity(room: GameRoom) {
  return (
    room.id +
    "\0" +
    (room.matchId ?? "") +
    "\0" +
    room.you +
    "\0" +
    (room.seats[room.you]?.id ?? "")
  );
}

export type StudioFrameController = {
  update: (next: StudioFrameState) => void;
  destroy: () => void;
};

export function attachStudioFrame(
  frame: HTMLIFrameElement,
  initial: StudioFrameState,
): StudioFrameController {
  let latest = initial;
  let ready = false;
  let submitted = -1;
  let pending = 0;
  let drawn = false;
  let connecting = false;
  let synchronizing = false;
  let activeSeat = "";
  let focusedKey = "";
  let cachedSeatsRef: GameRoom["seats"] | undefined;
  let cachedHostId = "";
  let cachedHostIndex = -1;
  let cachedSeats:
    | {
        id: string;
        name: string;
        ready: boolean;
        autoPlay?: boolean;
        bot?: boolean;
        left?: boolean;
      }[]
    | undefined;
  const versions = new Map<number, number>();
  const controller = new AbortController();
  const encoder = new TextEncoder();

  const fail = (reason: string) => {
    latest.onLoadError?.(reason);
  };

  const sync = () => {
    const current = latest;
    const { room, busy, sound, clock, preparation, controllerBindings } =
      current;
    const inputWindow = frameWindowSize(current);
    const actor = actorIdentity(room);
    if (activeSeat !== actor || !inputWindow) versions.clear();
    activeSeat = actor;
    if (current.realtime && inputWindow) {
      versions.set(room.version, Math.round(performance.now()));
      if (versions.size > 8) versions.delete(versions.keys().next().value!);
    }
    const {
      kind,
      capacity,
      you,
      status,
      options,
      game,
      turnDeadline,
      version,
      spectating,
    } = room;
    let host = cachedHostIndex;
    let seats = cachedSeats;
    if (room.seats !== cachedSeatsRef || room.host !== cachedHostId || !seats) {
      cachedSeatsRef = room.seats;
      cachedHostId = room.host;
      host = room.seats.findIndex((s) => s.id === room.host);
      cachedHostIndex = host;
      seats = room.seats.map(({ ready: seatReady, autoPlay, bot, left }, i) => ({
        id: String(i + 1),
        name: "玩家 " + (i + 1),
        ready: seatReady,
        autoPlay,
        bot,
        left,
      }));
      cachedSeats = seats;
    }
    const view = {
      id: "session",
      name: "游戏房间",
      kind,
      host: String(host + 1),
      seats,
      capacity,
      you,
      status,
      options: preparation?.options ?? options,
      game: preparation ? undefined : game,
      turnDeadline,
      version,
      spectating,
    };
    frame.contentWindow?.postMessage(
      {
        type: "room",
        room: view,
        busy,
        sound,
        clock,
        inputWindow,
        preparation: !!preparation,
        host: !!preparation?.host && host === you && you >= 0 && !spectating,
        feedback: !!current.realtime && !preparation,
        clientRules: current.prediction === true,
        controllerBindings:
          !preparation &&
          !spectating &&
          you >= 0 &&
          seats[you] &&
          !seats[you].left
            ? controllerBindings
            : undefined,
      },
      "*",
    );
  };

  const maybeFocus = (current: StudioFrameState) => {
    const active =
      !!current.realtime &&
      !current.preparation &&
      canPlayFrame(current) &&
      !!current.inputWindow;
    const key = active ? "1" : "0";
    if (key === focusedKey) return;
    focusedKey = key;
    if (active && document.activeElement === document.body)
      frame.focus({ preventScroll: true });
  };

  if (!/^[a-f0-9]{64}$/.test(initial.digest)) {
    return { update: () => {}, destroy: () => {} };
  }

  const timer = window.setTimeout(
    () => fail("游戏窗口未就绪，请重试"),
    20000,
  );
  const publication =
    initial.frameHash && initial.frameSize
      ? readPublication(
          initial.digest,
          initial.frameHash,
          initial.frameSize,
          controller.signal,
        )
      : undefined;
  void publication?.catch(() => {});

  const receive = (event: MessageEvent) => {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== "null" ||
      !event.data
    )
      return;
    const data = event.data;
    if (data.type === "receive-project" && publication && !connecting) {
      connecting = true;
      const binary = data.binary === true;
      void publication
        .then((content) => {
          if (controller.signal.aborted) return;
          const transfer: Transferable[] = [];
          if (binary) {
            if (
              content?.runtime &&
              typeof content.runtime.program === "string"
            ) {
              const program = decodeBase64Program(content.runtime.program);
              if (program) {
                content.runtime.program = program;
                if (
                  program.buffer instanceof ArrayBuffer &&
                  program.byteOffset === 0 &&
                  program.byteLength === program.buffer.byteLength
                )
                  transfer.push(program.buffer);
              }
            }
            if (typeof content?.board === "string") {
              const boardBytes = encoder.encode(content.board);
              content.board = boardBytes;
              if (
                boardBytes.buffer instanceof ArrayBuffer &&
                boardBytes.byteOffset === 0 &&
                boardBytes.byteLength === boardBytes.buffer.byteLength
              )
                transfer.push(boardBytes.buffer);
            }
          }
          frame.contentWindow?.postMessage(
            { type: "project", content },
            "*",
            transfer,
          );
        })
        .catch((e) => {
          if (!controller.signal.aborted) fail(String(e.message));
        });
      return;
    }
    if (data.type === "ready" && !ready) {
      ready = true;
      sync();
      return;
    }
    if (data.type === "error") {
      clearTimeout(timer);
      fail(String(data.message).slice(0, 180));
      return;
    }
    if (!ready) return;
    const current = latest;
    const { room, preparation, realtime } = current;
    if (data.type === "sync") {
      const reply = (ok: boolean, value?: unknown) => {
        if (
          !controller.signal.aborted &&
          Number.isSafeInteger(data.request) &&
          data.request > 0
        )
          frame.contentWindow?.postMessage(
            { type: "synced", request: data.request, ok, value },
            "*",
          );
      };
      if (
        !current.prediction ||
        !realtime ||
        preparation ||
        !room.game ||
        (room.status !== "playing" && room.status !== "finished") ||
        !Number.isSafeInteger(data.request) ||
        data.request <= 0 ||
        !Number.isSafeInteger(data.version) ||
        Object.keys(data).length !== 3 ||
        data.version < 0 ||
        data.version > room.version ||
        synchronizing
      ) {
        reply(false);
        return;
      }
      synchronizing = true;
      const actor = actorIdentity(room);
      const packageIdentity = [
        current.digest,
        current.frameHash,
        current.frameSize,
      ];
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(4500),
      ]);
      void (async () => {
        try {
          const response = await fetch(
            "/api/rooms/" + encodeURIComponent(room.id) + "/sync",
            {
              signal,
              cache: "no-store",
              redirect: "error",
              credentials: "same-origin",
            },
          );
          if (!response.ok) throw Error("无法读取同步状态");
          const raw = await response.text();
          if (raw.length > 2 << 20) throw Error("同步状态过大");
          const checkpoint = JSON.parse(raw) as {
            roomId: string;
            version: number;
            serverNow: number;
            data: {
              digest: string;
              frameHash: string;
              frameSize: number;
              view: unknown;
            };
          };
          const updated = latest;
          if (
            actorIdentity(updated.room) !== actor ||
            updated.preparation ||
            !updated.prediction ||
            !packageIdentity.every(
              (value, i) =>
                value ===
                [updated.digest, updated.frameHash, updated.frameSize][i],
            ) ||
            checkpoint.roomId !== room.id ||
            !Number.isSafeInteger(checkpoint.version) ||
            checkpoint.version < room.version ||
            !Number.isSafeInteger(checkpoint.serverNow) ||
            !checkpoint.data ||
            checkpoint.data.digest !== current.digest ||
            checkpoint.data.frameHash !== current.frameHash ||
            checkpoint.data.frameSize !== current.frameSize ||
            checkpoint.data.view === undefined
          )
            throw Error("同步状态不属于当前对局");
          reply(true, {
            version: checkpoint.version,
            serverNow: checkpoint.serverNow,
            data: checkpoint.data.view,
          });
        } catch {
          reply(false);
        } finally {
          synchronizing = false;
        }
      })();
      return;
    }
    if (data.type === "drawn") {
      if (!drawn) {
        drawn = true;
        clearTimeout(timer);
        current.onReady?.();
      }
      return;
    }
    if (
      preparation &&
      data.type === "height" &&
      Number.isSafeInteger(data.height)
    ) {
      current.onHeight?.(Math.max(260, Math.min(800, data.height)));
      return;
    }
    if (data.type !== "action" && data.type !== "prepare") return;
    const streaming = realtime && !preparation;
    const acknowledge = (ok: boolean) => {
      if (
        streaming &&
        Number.isSafeInteger(data.request) &&
        !controller.signal.aborted
      ) {
        frame.contentWindow?.postMessage(
          { type: "ack", request: data.request, ok },
          "*",
        );
      }
    };
    const seat = room.seats[room.you];
    const at = versions.get(data.version);
    const acceptedVersion =
      data.version === room.version ||
      (streaming &&
        activeSeat === actorIdentity(room) &&
        at !== undefined &&
        Math.round(performance.now()) - at < 200);
    if (
      !drawn ||
      room.spectating ||
      !seat ||
      seat.left ||
      seat.autoPlay ||
      current.busy ||
      !acceptedVersion ||
      (preparation
        ? data.type !== "prepare" || room.status !== "waiting" || pending > 0
        : data.type !== "action" ||
          !current.act ||
          room.status !== "playing" ||
          room.game?.finished ||
          room.game?.paused ||
          room.loading ||
          (streaming
            ? pending >= frameWindowSize(current) ||
              !Number.isSafeInteger(data.request) ||
              data.request <= 0
            : pending > 0 || submitted === data.version))
    ) {
      acknowledge(false);
      return;
    }
    try {
      if (
        !data.action ||
        typeof data.action !== "object" ||
        Array.isArray(data.action) ||
        JSON.stringify(data.action).length > 16000
      ) {
        acknowledge(false);
        return;
      }
      if (!streaming) submitted = data.version;
      const request = preparation
        ? Promise.resolve(preparation.prepare(data.action))
        : current.act!(data.action);
      pending++;
      void request
        .then(
          () => acknowledge(true),
          () => acknowledge(false),
        )
        .finally(() => {
          pending--;
          if (submitted === data.version) submitted = -1;
        });
    } catch {
      submitted = -1;
      acknowledge(false);
    }
  };

  window.addEventListener("message", receive);
  frame.src =
    (initial.frameHash ? "/api/studio/shell/" : "/api/studio/frame/") +
    initial.digest;
  maybeFocus(initial);

  return {
    update(next: StudioFrameState) {
      latest = next;
      if (ready) sync();
      maybeFocus(next);
    },
    destroy() {
      controller.abort();
      clearTimeout(timer);
      ready = false;
      versions.clear();
      window.removeEventListener("message", receive);
    },
  };
}
