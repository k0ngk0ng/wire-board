import type { State, Game } from "./types";

type StreamState = State & { snapshotAt?: number };
export type NetworkPacket = {
  type: "network";
  userId: string;
  serverInstance?: string;
  serverNow: number;
  roomId: string;
  self: import("./network-quality").NetworkInfo;
  players: Record<string, import("./network-quality").NetworkInfo>;
};
export function mergeNetworkState(
  previous: State | undefined,
  packet: NetworkPacket,
): State | undefined {
  if (
    !previous ||
    previous.user.id !== packet.userId ||
    previous.serverInstance !== packet.serverInstance ||
    packet.serverNow < (previous.networkAt ?? 0)
  )
    return previous;
  return {
    ...previous,
    network: packet.self,
    networkAt: packet.serverNow,
    ...(previous.room?.id === packet.roomId
      ? {
          room: {
            ...previous.room,
            seats: previous.room.seats.map((p) => ({
              ...p,
              network: packet.players[p.id],
            })),
          },
        }
      : {}),
  };
}
export type GamePacket = {
  type: "game";
  serverInstance?: string;
  roomId: string;
  setupVersion: number;
  version: number;
  status: string;
  turnDeadline: number;
  loading?: import("./game-api/module").GameRoom["loading"];
  clockOffsetMs?: number;
  serverNow: number;
  game: Game;
};

export function mergeStreamState(
  previous: StreamState | undefined,
  incoming: State,
  receivedAt: number,
): StreamState {
  if (
    previous?.user.id === incoming.user.id &&
    previous?.serverInstance === incoming.serverInstance
  ) {
    if (incoming.serverNow < (previous.snapshotAt ?? 0)) return previous;
    if (incoming.serverNow < (previous.networkAt ?? 0)) {
      incoming = {
        ...incoming,
        network: previous.network,
        networkAt: previous.networkAt,
        ...(incoming.room?.id === previous.room?.id &&
        incoming.room &&
        previous.room
          ? {
              room: {
                ...incoming.room,
                seats: incoming.room.seats.map((p) =>
                  p.bot || p.left
                    ? p
                    : {
                        ...p,
                        network:
                          previous.room!.seats.find((old) => old.id === p.id)
                            ?.network ?? p.network,
                      },
                ),
              },
            }
          : {}),
      };
    }
    const keepRoom =
      incoming.serverNow < previous.serverNow ||
      (incoming.room?.id === previous.room?.id &&
        (incoming.room?.version ?? 0) < (previous.room?.version ?? 0));
    if (keepRoom)
      return {
        ...incoming,
        room: previous.room,
        serverNow: previous.serverNow,
        receivedAt: previous.receivedAt,
        snapshotAt: incoming.serverNow,
        networkAt: incoming.networkAt ?? incoming.serverNow,
      };
  }
  return {
    ...incoming,
    receivedAt,
    snapshotAt: incoming.serverNow,
    networkAt: incoming.networkAt ?? incoming.serverNow,
  };
}

export function mergeStreamGame(
  previous: StreamState | undefined,
  packet: GamePacket,
  receivedAt: number,
): StreamState | undefined {
  const room = previous?.room;
  if (
    !previous ||
    previous.serverInstance !== packet.serverInstance ||
    !room ||
    room.id !== packet.roomId ||
    room.setupVersion !== packet.setupVersion ||
    packet.version <= room.version ||
    room.status !== "playing"
  )
    return previous;
  return {
    ...previous,
    serverNow: packet.serverNow,
    receivedAt,
    room: {
      ...room,
      version: packet.version,
      status: packet.status,
      turnDeadline: packet.turnDeadline,
      ...(packet.loading !== undefined
        ? { loading: packet.loading, clockOffsetMs: packet.clockOffsetMs }
        : {}),
      game: packet.game,
    } as State["room"],
  };
}

export type StreamDataDecoder = (previous: unknown, incoming: unknown) => unknown;
type StreamModule = { mergeStreamData?: StreamDataDecoder; mergeStreamDataOnState?: boolean };

export function prepareStreamState(
  previous: State | undefined,
  incoming: State,
  source: "http" | "socket",
  resolve: (kind: string) => StreamModule | undefined,
): State {
  const before = previous?.room, room = incoming.room;
  if (
    !previous || !before?.game || !room?.game ||
    previous.user.id !== incoming.user.id || previous.serverInstance !== incoming.serverInstance ||
    before.id !== room.id || before.kind !== room.kind || before.matchId !== room.matchId ||
    !Number.isSafeInteger(before.setupVersion) || before.setupVersion !== room.setupVersion || before.you !== room.you ||
    !!before.spectating !== !!room.spectating ||
    room.version < before.version
  ) return incoming;
  const wasPlaying = before.status === "playing" && !before.game.finished;
  const live = wasPlaying && room.status === "playing" && !room.game.finished;
  const finishing = source === "socket" && room.status === "finished" && room.game.finished &&
    (wasPlaying || (before.status === "finished" && before.game.finished));
  if (!live && !finishing) return incoming;
  const module = resolve(room.kind);
  if (!module?.mergeStreamDataOnState || !module.mergeStreamData) return incoming;
  const old = before.game.data as { epoch?: string } | undefined;
  const current = room.game.data as { epoch?: string } | undefined;
  if (!old?.epoch || old.epoch !== current?.epoch) return incoming;
  if (source === "http") {
    return {
      ...incoming,
      serverNow: Math.min(previous.serverNow, incoming.serverNow),
      room: { ...room, version: before.version, game: before.game },
    };
  }
  const data = module.mergeStreamData(old, current);
  return { ...incoming, room: { ...room, game: { ...room.game, data } } };
}

export type StreamDataBaseline = { serverInstance?: string; roomId: string; setupVersion: number; data: unknown };
export function decodeStreamGamePacket(previous: StreamState | undefined, packet: GamePacket, receivedAt: number, resolve: (kind: string) => StreamDataDecoder | undefined, baseline?: StreamDataBaseline): GamePacket | undefined {
  const accepted = mergeStreamGame(previous, packet, receivedAt);
  if (accepted === previous || !accepted?.room) return;
  const decode = resolve(accepted.room.kind);
  if (!decode) return packet;
  const source = baseline === undefined ? previous?.room?.game?.data : baseline.serverInstance === packet.serverInstance && baseline.roomId === packet.roomId && Number.isSafeInteger(baseline.setupVersion) && Number.isSafeInteger(packet.setupVersion) && baseline.setupVersion === packet.setupVersion ? baseline.data : undefined;
  const data = decode(source, packet.game?.data);
  return { ...packet, game: { ...packet.game, data } };
}

type Socket = {
  readyState: number;
  bufferedAmount: number;
  send(data: string): void;
};
type Input = {
  serverInstance?: string;
  roomId: string;
  version: number;
  nonce: string;
  action: Record<string, unknown>;
};
type Ack = {
  durable?: boolean;
  nonce: string;
  status: number;
  version?: number;
  error?: string;
};

// A successful ACK means authoritative acceptance; only durable:true confirms
// persistence. Ordinary movement is checkpointed asynchronously. A closed
// stream rejects outstanding requests; it never resurrects held keys on reconnect.
// Games resync their own sequence/epoch from the next authoritative snapshot.
export class StreamInputs {
  private socket?: Socket;
  private pending = new Map<
    string,
    {
      resolve: () => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  get connected() {
    return this.socket?.readyState === 1;
  }
  attach(socket: Socket) {
    this.close();
    this.socket = socket;
  }
  send(input: Input): Promise<void> {
    if (!this.connected) return Promise.reject(new Error("实时连接尚未就绪"));
    if (this.pending.size >= 32 || this.socket!.bufferedAmount > 64 * 1024)
      return Promise.reject(new Error("实时连接拥塞，正在重新同步"));
    if (this.pending.has(input.nonce))
      return Promise.reject(new Error("实时操作编号重复"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(input.nonce);
        reject(new Error("实时操作确认超时，请等待重新同步"));
      }, 5000);
      this.pending.set(input.nonce, { resolve, reject, timer });
      try {
        this.socket!.send(JSON.stringify({ type: "input", ...input }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(input.nonce);
        reject(error);
      }
    });
  }
  ack(ack: Ack) {
    const pending = this.pending.get(ack.nonce);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(ack.nonce);
    if (ack.status === 200) pending.resolve();
    else
      pending.reject(
        Object.assign(new Error(ack.error || "实时操作未生效"), {
          status: ack.status,
        }),
      );
  }
  close() {
    this.socket = undefined;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("实时连接已断开，正在重新同步"));
    }
    this.pending.clear();
  }
}
