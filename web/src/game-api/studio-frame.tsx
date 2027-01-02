import { requiresLibrary } from "./library-session";
import { useEffect, useMemo, useRef, useState } from "react";
import { gamepadKey, readGamepads } from "../controllers/gamepad";
import type { ControllerProfile } from "../controllers/input";
import type {
  BoardProps,
  GameClock,
  GameRoom,
  PreparationProps,
} from "./module";
import { objectKey } from "../../../sdk/game-version";
import { readObject, storeObject } from "./desktop-store";

function decodeBase64Program(raw: string): Uint8Array | undefined {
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

async function readPublication(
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

export type PublishedGame = {
  original?: boolean;
  realtime?: boolean;
  prediction?: boolean;
  preparation?: boolean;
  frameHash?: string;
  frameSize?: number;
  coverDigest?: string;
  kind: string;
  digest: string;
  meta: {
    id: string;
    source: string;
    title: string;
    description: string;
    cover?: string;
    version: string;
    players: number[];
    guide: string;
    options: Record<string, unknown>;
  };
};

type FrameProps = {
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
};

type StudioBindings = NonNullable<BoardProps["controllerBindings"]> &
  Partial<Pick<ControllerProfile, "turboHz" | "gamepadDevice" | "gamepads">>;

function visibleBindings(
  profile: StudioBindings | undefined,
  realtime: boolean,
) {
  if (!profile) return undefined;
  const { keyboard, keyboardAlt, gamepads, gamepadDevice, turboHz } = profile;
  const bindings: StudioBindings = { keyboard, keyboardAlt };
  if (!realtime) return bindings;
  if (turboHz !== undefined) bindings.turboHz = turboHz;
  if (!gamepads && !gamepadDevice) return bindings;
  if (gamepadDevice) bindings.gamepadDevice = "none";
  if (gamepadDevice === "none") return bindings;
  for (const pad of readGamepads().pads) {
    const key = gamepadKey(pad);
    if (gamepadDevice && key !== gamepadDevice) continue;
    if (gamepadDevice) bindings.gamepadDevice = key;
    if (gamepads?.[key]) (bindings.gamepads ??= {})[key] = gamepads[key];
  }
  return bindings;
}

export function StudioFrame(props: FrameProps) {
  const node = useRef<HTMLIFrameElement>(null);
  const [deviceChange, updateDevices] = useState(0);
  const physical =
    !!props.realtime && !props.preparation && !!props.controllerBindings;
  useEffect(() => {
    if (!physical) return;
    const changed = () => updateDevices((n) => n + 1);
    window.addEventListener("gamepadconnected", changed);
    window.addEventListener("gamepaddisconnected", changed);
    return () => {
      window.removeEventListener("gamepadconnected", changed);
      window.removeEventListener("gamepaddisconnected", changed);
    };
  }, [physical]);
  const profile = useMemo(
    () => visibleBindings(props.controllerBindings, physical),
    [props.controllerBindings, physical, deviceChange],
  );
  const latest = useRef({ ...props, controllerBindings: profile });
  latest.current = { ...props, controllerBindings: profile };
  const [error, show] = useState("");
  const ready = useRef(false);
  const [height, setHeight] = useState(320);
  const versions = useRef(new Map<number, number>());
  const activeSeat = useRef("");
  const canPlay = (p: FrameProps) => {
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
  };
  const windowSize = (p: FrameProps) => {
    if (!canPlay(p)) return 0;
    if (!p.realtime) return 1;
    const n = p.inputWindow ?? 0;
    return Number.isSafeInteger(n) ? Math.max(0, Math.min(n, 8)) : 0;
  };
  const identity = (room: GameRoom) =>
    JSON.stringify([room.id, room.matchId, room.you, room.seats[room.you]?.id]);
  const sync = () => {
    const current = latest.current;
    const { room, busy, sound, clock, preparation, controllerBindings } =
      current;
    const inputWindow = windowSize(current);
    const actor = identity(room);
    const known = versions.current;
    if (activeSeat.current !== actor || !inputWindow) known.clear();
    activeSeat.current = actor;
    if (current.realtime && inputWindow) {
      known.set(room.version, Math.round(performance.now()));
      if (known.size > 8) known.delete(known.keys().next().value!);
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
    const host = room.seats.findIndex((s) => s.id === room.host);
    const seats = room.seats.map(({ ready, autoPlay, bot, left }, i) => ({
      id: String(i + 1),
      name: "玩家 " + (i + 1),
      ready,
      autoPlay,
      bot,
      left,
    }));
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
    node.current?.contentWindow?.postMessage(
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
  useEffect(() => {
    const frame = node.current;
    if (!frame || !/^[a-f0-9]{64}$/.test(props.digest)) return;
    let submitted = -1;
    let pending = 0;
    let drawn = false;
    let connecting = false;
    let synchronizing = false;
    const controller = new AbortController();
    const fail = (reason: string) => {
      show(reason);
      latest.current.onLoadError?.(reason);
    };
    const timer = window.setTimeout(
      () => fail("游戏窗口未就绪，请重试"),
      20000,
    );
    const publication =
      props.frameHash && props.frameSize
        ? readPublication(
            props.digest,
            props.frameHash,
            props.frameSize,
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
      if (
        data.type === "receive-project" &&
        publication &&
        !connecting
      ) {
        connecting = true;
        const binary = data.binary === true;
        void publication
          .then((content) => {
            if (controller.signal.aborted) return;
            const transfer: Transferable[] = [];
            if (
              binary &&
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
      if (data.type === "ready" && !ready.current) {
        ready.current = true;
        sync();
        return;
      }
      if (data.type === "error") {
        clearTimeout(timer);
        fail(String(data.message).slice(0, 180));
        return;
      }
      if (!ready.current) return;
      const current = latest.current;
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
        const actor = identity(room);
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
            const updated = latest.current;
            if (
              identity(updated.room) !== actor ||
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
        setHeight(Math.max(260, Math.min(800, data.height)));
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
      const at = versions.current.get(data.version);
      const acceptedVersion =
        data.version === room.version ||
        (streaming &&
          activeSeat.current === identity(room) &&
          at !== undefined &&
          Math.round(performance.now()) - at < 200);
      if (
        !drawn ||
        room.spectating ||
        !seat ||
        seat.left ||
        current.busy ||
        !acceptedVersion ||
        (preparation
          ? data.type !== "prepare" || room.status !== "waiting"
          : data.type !== "action" ||
            !current.act ||
            pending >= windowSize(current)) ||
        (!streaming && submitted === data.version)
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
      (props.frameHash ? "/api/studio/shell/" : "/api/studio/frame/") +
      props.digest;
    return () => {
      controller.abort();
      clearTimeout(timer);
      ready.current = false;
      versions.current.clear();
      window.removeEventListener("message", receive);
    };
  }, [props.digest, props.frameHash, props.frameSize]);
  useEffect(() => {
    if (ready.current) sync();
  }, [
    props.room,
    props.busy,
    props.sound,
    props.clock,
    props.inputWindow,
    profile,
    props.preparation,
  ]);
  useEffect(() => {
    if (
      !props.realtime ||
      props.preparation ||
      !canPlay(props) ||
      !props.inputWindow
    )
      return;
    if (document.activeElement === document.body)
      node.current?.focus({ preventScroll: true });
  }, [
    props.realtime,
    !!props.preparation,
    !!props.inputWindow,
    canPlay(props),
  ]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <iframe
        ref={node}
        data-studio-frame
        data-game-focus={(props.realtime && !props.preparation) || undefined}
        data-studio-realtime={
          (props.realtime && !props.preparation) || undefined
        }
        title={props.preparation ? "游戏准备选项" : "游戏运行窗口"}
        allow={props.realtime && !props.preparation ? "gamepad *" : undefined}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{
          width: "100%",
          height: props.preparation
            ? height
            : props.realtime
              ? "var(--game-viewport-height, 82dvh)"
              : "min(82dvh,940px)",
          minHeight: props.preparation
            ? 0
            : props.realtime
              ? "var(--studio-play-minimum, 0px)"
              : "320px",
          border: 0,
          display: "block",
        }}
      />
    </>
  );
}

export function studioPreparation(publication: PublishedGame) {
  return function StudioPreparation(props: PreparationProps) {
    return (
      <StudioFrame
        digest={publication.digest}
        frameHash={publication.frameHash}
        frameSize={publication.frameSize}
        room={props.room}
        preparation={props}
        busy={props.busy}
        sound={false}
        clock={{ serverNow: Date.now(), receivedAt: performance.now() }}
      />
    );
  };
}

export function StudioRealtimeBoard(props: BoardProps) {
  return <StudioBoard {...props} realtime />;
}

export function StudioBoard(props: BoardProps & { realtime?: boolean }) {
  const data = props.room.game?.data as
    | {
        digest: string;
        view: unknown;
        frameHash: string;
        frameSize: number;
        prediction?: boolean;
      }
    | undefined;
  if (!data) return null;
  const room = {
    ...props.room,
    game: { ...props.room.game!, data: data.view },
  };
  return (
    <StudioFrame
      key={data.digest}
      {...props}
      digest={data.digest}
      frameSize={data.frameSize}
      frameHash={data.frameHash}
      prediction={data.prediction}
      room={room}
    />
  );
}
