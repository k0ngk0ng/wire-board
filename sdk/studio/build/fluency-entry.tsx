import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { StudioRealtimeBoard } from "../../../web/src/game-api/studio-frame";
import { loadingClientID } from "../../../web/src/game-api/loading-session";
import { api } from "../../../web/src/ui/board-host";
import type { GameAudioPort } from "../../../web/src/game-api/module";
import {
  decodeStreamGamePacket,
  mergeNetworkState,
  mergeStreamGame,
  mergeStreamState,
  prepareStreamState,
  StreamInputs,
  type GamePacket,
  type NetworkPacket,
  type StreamDataBaseline,
} from "../../../web/src/realtime-stream";
import type { State } from "../../../web/src/types";

type Receipt = { type: string; version: number; at: number };
type Acknowledgement = { nonce: string; status: number; at: number };
type Packet =
  | GamePacket
  | NetworkPacket
  | { type: "state"; state: State }
  | ({ type: "ack" } & Parameters<StreamInputs["ack"]>[0]);
const received: Receipt[] = [];
const acknowledgements: Acknowledgement[] = [];
const inputs = new StreamInputs();
const silentFalse = () => Promise.resolve(false);
const silentVoid = () => {};
const channel: GameAudioPort = {
  prepare: silentFalse,
  play: silentFalse,
  playWithFallback: silentFalse,
  effect: silentFalse,
  stopEffect: silentVoid,
  transient: silentFalse,
  spatial: silentFalse,
  spatialListener: silentVoid,
  volumeGroup: () => false,
  stopSpatial: silentVoid,
  openStream: () => undefined,
  openPCMStream: () => undefined,
  stop: silentVoid,
  pause: silentVoid,
  resume: silentFalse,
  music: silentFalse,
  stopMusic: silentVoid,
  loop: silentFalse,
  stopLoop: silentVoid,
  track: silentFalse,
  stopTrack: silentVoid,
  muteTrack: silentVoid,
  pauseTrack: silentVoid,
  resumeTrack: silentFalse,
  seekTrack: () => false,
  restoreTrack: silentFalse,
};
type SocketPacket = "state" | "game" | "network" | "ack" | "unknown";
let socketDiagnostic: {
  opened: number;
  closed: number;
  atMS?: number;
  code?: number;
  reason?: "message" | "onerror" | "remote-close";
  packet?: SocketPacket;
} = { opened: 0, closed: 0 };
let diagnostic = {
  connected: false,
  inputWindow: 0,
  roomID: "",
  roomVersion: 0,
  status: "initial",
  ready: false,
  loading: true,
  error: "",
};
Object.defineProperty(window, "studioFluency", {
  get: () =>
    Object.freeze({
      ...diagnostic,
      socket: Object.freeze({ ...socketDiagnostic }),
      received: Object.freeze(
        received.map((value) => Object.freeze({ ...value })),
      ),
      acks: Object.freeze(
        acknowledgements.map((value) => Object.freeze({ ...value })),
      ),
    }),
});
function retain<T>(values: T[], value: T) {
  values.push(value);
  if (values.length > 1024) values.splice(0, values.length - 1024);
}
function roomIdentity(state: State | undefined) {
  const room = state?.room;
  const data = room?.game?.data as { digest?: string } | undefined;
  return room
    ? JSON.stringify([
        state?.user.id,
        state?.serverInstance,
        room.id,
        room.matchId,
        room.setupVersion,
        room.you,
        data?.digest,
      ])
    : "";
}
function FluencyEntry() {
  const [state, setState] = useState<State>();
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [readyIdentity, setReadyIdentity] = useState("");
  const latest = useRef<State | undefined>(undefined);
  const loadGeneration = useRef({ base: "", token: "" });
  const boardReady = useRef({ base: "", ready: false });
  const complete = useRef<() => void>(() => {});
  const fail = useCallback((reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    setError(message.slice(0, 300));
  }, []);
  const accept = useCallback(
    (incoming: State, source: "http" | "socket" | "initial") => {
      const prepared =
        source === "initial"
          ? incoming
          : prepareStreamState(
              latest.current,
              incoming,
              source,
              () => undefined,
            );
      const next = mergeStreamState(
        latest.current,
        prepared,
        performance.now(),
      );
      latest.current = next;
      setState(next);
      retain(received, {
        type: source === "http" ? "http-state" : "state",
        version: next.room?.version ?? 0,
        at: Math.round(performance.now()),
      });
    },
    [],
  );
  useEffect(() => {
    let alive = true;
    if (new URLSearchParams(location.search).has("room")) {
      fail("流畅度入口只使用当前账号房间");
      return;
    }
    void api("/state").then((value: State) => {
      if (alive) accept(value, "http");
    }, fail);
    return () => {
      alive = false;
    };
  }, [accept, fail]);
  useEffect(() => {
    if (new URLSearchParams(location.search).has("room")) return;
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry = 250;
    const connect = () => {
      const connection = new WebSocket(
        `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws?stream=1`,
      );
      socket = connection;
      let baseline: StreamDataBaseline | undefined;
      let closeReason: "message" | "onerror" | undefined;
      let failedPacket: SocketPacket | undefined;
      connection.onopen = () => {
        retry = 250;
        if (!stopped && socket === connection)
          socketDiagnostic = { ...socketDiagnostic, opened: Math.min(2147483647, socketDiagnostic.opened + 1) };
      };
      connection.onmessage = (event) => {
        if (stopped || socket !== connection) return;
        let packetKind: SocketPacket = "unknown";
        try {
          const packet = JSON.parse(event.data) as Packet;
          if (["state", "game", "network", "ack"].includes(packet?.type))
            packetKind = packet.type;
          const at = performance.now();
          if (packet.type === "state") {
            if (!inputs.connected) inputs.attach(connection);
            accept(packet.state, baseline ? "socket" : "initial");
            setConnected(true);
            const current = latest.current;
            const room = current?.room;
            baseline =
              room?.game && typeof room.setupVersion === "number"
                ? {
                    serverInstance: current?.serverInstance,
                    roomId: room.id,
                    setupVersion: room.setupVersion,
                    data: room.game.data,
                  }
                : undefined;
          } else if (packet.type === "game") {
            const decoded = decodeStreamGamePacket(
              latest.current,
              packet as GamePacket,
              at,
              () => undefined,
              baseline,
            );
            if (!decoded) return;
            baseline = {
              serverInstance: decoded.serverInstance,
              roomId: decoded.roomId,
              setupVersion: decoded.setupVersion,
              data: decoded.game.data,
            };
            const next = mergeStreamGame(latest.current, decoded, at);
            latest.current = next;
            setState(next);
            retain(received, {
              type: "game",
              version: decoded.version,
              at: Math.round(at),
            });
          } else if (packet.type === "network") {
            const next = mergeNetworkState(latest.current, packet);
            latest.current = next;
            setState(next);
          } else if (packet.type === "ack") {
            retain(acknowledgements, {
              nonce: String(packet.nonce),
              status: packet.status,
              at: Math.round(at),
            });
            inputs.ack(packet);
          } else {
            void api("/state").then(
              (value: State) => accept(value, "http"),
              fail,
            );
          }
        } catch (reason) {
          closeReason ??= "message";
          failedPacket ??= packetKind;
          fail(reason);
          connection.close();
        }
      };
      connection.onclose = (event) => {
        if (stopped || socket !== connection) return;
        socketDiagnostic = {
          opened: socketDiagnostic.opened,
          closed: Math.min(2147483647, socketDiagnostic.closed + 1),
          atMS: Math.round(performance.now()),
          ...(Number.isSafeInteger(event.code) && event.code >= 0 && event.code <= 4999 ? { code: event.code } : {}),
          reason: closeReason ?? "remote-close",
          ...(closeReason === "message" ? { packet: failedPacket ?? "unknown" } : {}),
        };
        inputs.close();
        setConnected(false);
        timer = setTimeout(connect, retry);
        retry = Math.min(2000, retry * 2);
      };
      connection.onerror = () => {
        closeReason ??= "onerror";
        connection.close();
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      inputs.close();
      socket?.close();
    };
  }, [accept, fail]);
  const room = state?.room;
  const base = roomIdentity(state);
  if (loadGeneration.current.base !== base)
    loadGeneration.current = { base, token: room?.loading?.token ?? "" };
  else if (room?.loading?.token)
    loadGeneration.current.token = room.loading.token;
  if (boardReady.current.base !== base)
    boardReady.current = { base, ready: false };
  const identity = base + ":" + loadGeneration.current.token;
  useEffect(() => {
    if (!room || !base) return;
    let cancelled = false;
    let done = false;
    const gate = room.loading;
    const client = loadingClientID();
    const send = async (type: "load_begin" | "load_ready") => {
      const current = latest.current;
      if (roomIdentity(current) !== base || !current?.room || cancelled)
        throw Error("加载会话已变化");
      await api("/rooms/" + encodeURIComponent(current.room.id), {
        type,
        version: current.room.version,
        nonce: crypto.randomUUID(),
        loadToken: gate?.token,
        loadBuild: gate?.build,
        loadClient: client,
      });
    };
    const active = gate && !room.spectating && room.you >= 0;
    const beginning = active ? send("load_begin") : Promise.resolve();
    void beginning.catch((reason) => {
      if (!cancelled) fail(reason);
    });
    complete.current = () => {
      if (done || cancelled) return;
      done = true;
      void (async () => {
        await beginning;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (cancelled) return;
        if (active) await send("load_ready");
        if (!cancelled) setReadyIdentity(identity);
      })().catch((reason) => {
        if (!cancelled) fail(reason);
      });
    };
    if (boardReady.current.ready) complete.current();
    return () => {
      cancelled = true;
      complete.current = () => {};
    };
  }, [identity, base, fail]);
  const ready = readyIdentity === identity;
  const seat = room?.seats[room.you];
  const eligible =
    room?.status === "playing" &&
    !room.spectating &&
    !!seat &&
    !seat.left &&
    !seat.bot &&
    !seat.autoPlay &&
    !room.game?.paused &&
    !room.game?.finished;
  const windowSize =
    connected &&
    inputs.connected &&
    ready &&
    !error &&
    eligible &&
    !room?.loading
      ? 8
      : 0;
  diagnostic = {
    connected,
    inputWindow: windowSize,
    roomID: room?.id ?? "",
    roomVersion: room?.version ?? 0,
    status: room?.status ?? "initial",
    ready,
    loading: !!room?.loading || !ready,
    error,
  };
  const act = useCallback(async (action: Record<string, unknown>) => {
    const current = latest.current;
    const active = current?.room;
    if (
      !inputs.connected ||
      !active ||
      active.status !== "playing" ||
      active.spectating ||
      active.you < 0 ||
      active.loading ||
      active.seats[active.you]?.autoPlay ||
      active.seats[active.you]?.left
    )
      throw Error("实时输入尚未就绪");
    await inputs.send({
      serverInstance: current.serverInstance,
      roomId: active.id,
      version: active.version,
      nonce: crypto.randomUUID(),
      action,
    });
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!state || !room?.game) return <p role="status">等待当前账号的对局</p>;
  return (
    <StudioRealtimeBoard
      key={base}
      room={room}
      data={room.game.data}
      act={act}
      inputWindow={windowSize}
      busy={false}
      sound={false}
      audioEnabled={false}
      audio={channel}
      assets=""
      command={async () => {
        throw Error("流畅度入口不提供房间操作");
      }}
      clock={{
        serverNow: state.serverNow,
        receivedAt: state.receivedAt,
        paused: !!room.game.paused || !!room.loading,
      }}
      onReady={() => {
        if (roomIdentity(latest.current) !== base) return;
        boardReady.current = { base, ready: true };
        complete.current();
      }}
      onLoadError={fail}
    />
  );
}
const root = document.getElementById("root");
if (!root) throw Error("可信入口缺少挂载位置");
document.documentElement.style.setProperty("--game-viewport-height", "100dvh");
document.body.style.margin = "0";
createRoot(root).render(<FluencyEntry />);
