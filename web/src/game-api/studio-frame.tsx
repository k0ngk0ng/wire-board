import { requiresLibrary } from "./library-session";
import { useEffect, useRef, useState } from "react";
import type { BoardProps, GameClock, GameRoom } from "./module";
import { objectKey } from "../../../sdk/game-version";
import { readObject, storeObject } from "./desktop-store";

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
  const valid = async (blob?: Blob) => {
    if (!blob || blob.type !== file.mime || blob.size !== bytes) return false;
    const sum = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return (
      Array.from(new Uint8Array(sum), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("") === sha256
    );
  };
  let blob = await readObject(objectKey(file)).catch(() => undefined);
  if (!blob || !(await valid(blob))) {
    if (requiresLibrary()) throw Error("请在游戏库修复或更新游戏");
    const res = await fetch(path, {
      signal,
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
    });
    if (!res.ok || res.headers.get("Content-Type") !== file.mime)
      throw Error("未收到对局指定的版本");
    blob = await res.blob();
    if (!(await valid(blob))) throw Error("游戏文件校验失败");
    await storeObject(file, blob).catch(() => {});
  }
  return JSON.parse(await blob.text());
}

export type PublishedGame = {
  original?: boolean;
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
  act: BoardProps["act"];
  onReady?: BoardProps["onReady"];
  onLoadError?: BoardProps["onLoadError"];
};

export function StudioFrame(props: FrameProps) {
  const node = useRef<HTMLIFrameElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [error, show] = useState("");
  const ready = useRef(false);
  const sync = () => {
    const { room, busy, sound, clock } = latest.current;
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
      options,
      game,
      turnDeadline,
      version,
      spectating,
    };
    node.current?.contentWindow?.postMessage(
      { type: "room", room: view, busy, sound, clock },
      "*",
    );
  };
  useEffect(() => {
    const frame = node.current;
    if (!frame || !/^[a-f0-9]{64}$/.test(props.digest)) return;
    let submitted = -1;
    let connecting = false;
    const controller = new AbortController();
    const fail = (reason: string) => {
      show(reason);
      latest.current.onLoadError?.(reason);
    };
    const timer = window.setTimeout(
      () => fail("游戏窗口未就绪，请重试"),
      20000,
    );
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
        props.frameHash &&
        props.frameSize &&
        !connecting
      ) {
        connecting = true;
        void readPublication(
          props.digest,
          props.frameHash,
          props.frameSize,
          controller.signal,
        )
          .then((content) => {
            if (!controller.signal.aborted)
              frame.contentWindow?.postMessage(
                { type: "project", content },
                "*",
              );
          })
          .catch((e) => {
            if (!controller.signal.aborted) fail(String(e.message));
          });
        return;
      }
      if (data.type === "ready") {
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
      if (data.type === "drawn") {
        clearTimeout(timer);
        latest.current.onReady?.();
        return;
      }
      const current = latest.current;
      if (
        data.type !== "action" ||
        current.room.spectating ||
        current.room.you < 0 ||
        current.busy ||
        data.version !== current.room.version ||
        submitted === data.version
      )
        return;
      try {
        if (
          !data.action ||
          typeof data.action !== "object" ||
          Array.isArray(data.action) ||
          JSON.stringify(data.action).length > 16000
        )
          return;
        submitted = data.version;
        void current
          .act(data.action)
          .catch(() => {
            submitted = -1;
          })
          .finally(() => {
            if (latest.current.room.version === data.version) submitted = -1;
          });
      } catch {
        submitted = -1;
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
      window.removeEventListener("message", receive);
    };
  }, [props.digest, props.frameHash, props.frameSize]);
  useEffect(() => {
    if (ready.current) sync();
  }, [props.room, props.busy, props.sound, props.clock]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <iframe
        ref={node}
        data-studio-frame
        title="游戏运行窗口"
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{
          width: "100%",
          height: "min(82dvh,940px)",
          minHeight: "320px",
          border: 0,
          display: "block",
        }}
      />
    </>
  );
}

export function StudioBoard(props: BoardProps) {
  const data = props.room.game?.data as
    | { digest: string; view: unknown; frameHash: string; frameSize: number }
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
      room={room}
    />
  );
}
