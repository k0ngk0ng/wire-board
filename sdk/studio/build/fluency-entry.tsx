import {
  attachStudioFrame,
  type StudioFrameController,
} from "../../../web/src/studio/frame-host";
import { loadingClientID } from "../../../web/src/game-api/loading-session";
import { api } from "../../../web/src/ui/board-host";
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
    ? (state?.user.id ?? "") +
        "\0" +
        (state?.serverInstance ?? "") +
        "\0" +
        room.id +
        "\0" +
        (room.matchId ?? "") +
        "\0" +
        (room.setupVersion ?? "") +
        "\0" +
        room.you +
        "\0" +
        (data?.digest ?? "")
    : "";
}
type PublishedData = {
  digest: string;
  view: unknown;
  frameHash: string;
  frameSize: number;
  prediction?: boolean;
};
function FluencyEntry(root: HTMLElement) {
  let latest: State | undefined;
  let connected = false;
  let error = "";
  let readyIdentity = "";
  let loadGeneration = { base: "", token: "" };
  let boardReady = { base: "", ready: false };
  let activeLoadIdentity = "";
  let cancelLoad: () => void = () => {};
  let completeLoad: () => void = () => {};
  let mountedKey = "";
  let host: StudioFrameController | undefined;
  let iframe: HTMLIFrameElement | undefined;
  let alertNode: HTMLElement | undefined;

  const unmountFrame = () => {
    host?.destroy();
    host = undefined;
    iframe?.remove();
    iframe = undefined;
    mountedKey = "";
  };

  const act = async (action: Record<string, unknown>) => {
    const current = latest;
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
  };

  const render = () => {
    const room = latest?.room;
    const base = roomIdentity(latest);
    if (loadGeneration.base !== base)
      loadGeneration = { base, token: room?.loading?.token ?? "" };
    else if (room?.loading?.token)
      loadGeneration.token = room.loading.token;
    if (boardReady.base !== base) boardReady = { base, ready: false };
    const identity = base ? base + ":" + loadGeneration.token : "";

    if (identity !== activeLoadIdentity) {
      cancelLoad();
      activeLoadIdentity = identity;
      completeLoad = () => {};
      if (room && base) {
        let cancelled = false;
        let done = false;
        const gate = room.loading;
        const client = loadingClientID();
        const send = async (type: "load_begin" | "load_ready") => {
          const current = latest;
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
        completeLoad = () => {
          if (done || cancelled) return;
          done = true;
          void (async () => {
            await beginning;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
            if (cancelled) return;
            if (active) await send("load_ready");
            if (!cancelled) {
              readyIdentity = identity;
              render();
            }
          })().catch((reason) => {
            if (!cancelled) fail(reason);
          });
        };
        cancelLoad = () => {
          cancelled = true;
          completeLoad = () => {};
        };
        if (boardReady.ready) completeLoad();
      } else {
        cancelLoad = () => {};
      }
    }

    const ready = !!identity && readyIdentity === identity;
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

    if (error) {
      unmountFrame();
      if (!alertNode) {
        alertNode = document.createElement("p");
        alertNode.setAttribute("role", "alert");
        root.appendChild(alertNode);
      }
      alertNode.textContent = error;
      return;
    }
    if (alertNode) {
      alertNode.remove();
      alertNode = undefined;
    }
    const data = room?.game?.data as PublishedData | undefined;
    if (!latest || !room?.game || !data) {
      unmountFrame();
      return;
    }
    const frameRoom = {
      ...room,
      game: { ...room.game, data: data.view },
    };
    const frameState = {
      digest: data.digest,
      frameSize: data.frameSize,
      frameHash: data.frameHash,
      prediction: data.prediction,
      realtime: true,
      room: frameRoom,
      act,
      inputWindow: windowSize,
      busy: false,
      sound: false,
      clock: {
        serverNow: latest.serverNow,
        receivedAt: latest.receivedAt,
        paused: !!room.game.paused || !!room.loading,
      },
      onReady: () => {
        if (roomIdentity(latest) !== base) return;
        boardReady = { base, ready: true };
        completeLoad();
      },
      onLoadError: fail,
    };
    const nextKey = [base, data.digest, data.frameHash, data.frameSize].join("|");
    if (host && mountedKey === nextKey) {
      host.update(frameState);
      return;
    }
    unmountFrame();
    const node = document.createElement("iframe");
    node.setAttribute("data-studio-frame", "");
    node.setAttribute("data-game-focus", "true");
    node.setAttribute("data-studio-realtime", "true");
    node.title = "游戏运行窗口";
    node.allow = "gamepad *";
    node.setAttribute("sandbox", "allow-scripts");
    node.referrerPolicy = "no-referrer";
    node.style.width = "100%";
    node.style.height = "var(--game-viewport-height, 82dvh)";
    node.style.minHeight = "var(--studio-play-minimum, 0px)";
    node.style.border = "0";
    node.style.display = "block";
    root.appendChild(node);
    iframe = node;
    mountedKey = nextKey;
    host = attachStudioFrame(node, frameState);
  };

  const fail = (reason: unknown) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    error = message.slice(0, 300);
    render();
  };

  const accept = (
    incoming: State,
    source: "http" | "socket" | "initial",
  ) => {
    const prepared =
      source === "initial"
        ? incoming
        : prepareStreamState(latest, incoming, source, () => undefined);
    const next = mergeStreamState(latest, prepared, performance.now());
    latest = next;
    retain(received, {
      type: source === "http" ? "http-state" : "state",
      version: next.room?.version ?? 0,
      at: Math.round(performance.now()),
    });
    render();
  };

  if (new URLSearchParams(location.search).has("room")) {
    fail("流畅度入口只使用当前账号房间");
    return () => {
      cancelLoad();
      unmountFrame();
    };
  }

  let alive = true;
  void api("/state").then((value: State) => {
    if (alive) accept(value, "http");
  }, fail);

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
        socketDiagnostic = {
          ...socketDiagnostic,
          opened: Math.min(2147483647, socketDiagnostic.opened + 1),
        };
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
          connected = true;
          accept(packet.state, baseline ? "socket" : "initial");
          const current = latest;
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
            latest,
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
          const next = mergeStreamGame(latest, decoded, at);
          latest = next;
          retain(received, {
            type: "game",
            version: decoded.version,
            at: Math.round(at),
          });
          render();
        } else if (packet.type === "network") {
          const next = mergeNetworkState(latest, packet);
          latest = next;
          render();
        } else if (packet.type === "ack") {
          retain(acknowledgements, {
            nonce: String(packet.nonce),
            status: packet.status,
            at: Math.round(at),
          });
          inputs.ack(packet);
        } else {
          void api("/state").then(
            (value: State) => {
              if (alive) accept(value, "http");
            },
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
        ...(Number.isSafeInteger(event.code) &&
        event.code >= 0 &&
        event.code <= 4999
          ? { code: event.code }
          : {}),
        reason: closeReason ?? "remote-close",
        ...(closeReason === "message"
          ? { packet: failedPacket ?? "unknown" }
          : {}),
      };
      inputs.close();
      connected = false;
      render();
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
    alive = false;
    stopped = true;
    clearTimeout(timer);
    cancelLoad();
    inputs.close();
    socket?.close();
    unmountFrame();
  };
}
const root = document.getElementById("root");
if (!root) throw Error("可信入口缺少挂载位置");
document.documentElement.style.setProperty("--game-viewport-height", "100dvh");
document.body.style.margin = "0";
const stopFluencyEntry = FluencyEntry(root);
