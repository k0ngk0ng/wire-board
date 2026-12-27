import { useEffect, useState, useRef } from "react";
import { Copy } from "lucide-react";
import { StudioFrame } from "../game-api/studio-frame";
import type { GameRoom } from "../game-api/module";
import { response } from "./project";

export type Trial = {
  code: string;
  digest: string;
  room: GameRoom;
  owner: boolean;
  count: number;
  myTurn: boolean;
};
export function Playtest({
  initial,
  exit,
}: {
  initial: Trial;
  exit: (message: string) => void;
}) {
  const [trial, set] = useState(initial);
  const [busy, wait] = useState(false);
  const [error, show] = useState("");
  const [copied, copy] = useState(false);
  const running = useRef(false);
  const room = trial.room;
  const ready = trial.count === room.capacity;
  const sync = (next: Trial) =>
    set((prev) =>
      next.digest === prev.digest &&
      next.room.version >= prev.room.version &&
      next.count >= prev.count
        ? next
        : prev,
    );
  useEffect(() => {
    let alive = true;
    let refreshing = false;
    const poll = window.setInterval(async () => {
      if (refreshing || running.current) return;
      refreshing = true;
      try {
        const state = await response<Trial>("playtest", {
          mode: "state",
          code: initial.code,
        });
        if (alive) sync(state);
      } catch (e) {
        const msg = (e as Error).message;
        if (alive && msg.includes("结束")) exit(msg);
        else if (alive) show(msg);
      } finally {
        refreshing = false;
      }
    }, 1100);
    return () => {
      alive = false;
      clearInterval(poll);
    };
  }, [initial.code]);
  const send = async (mode: string, action?: unknown) => {
    if (running.current) return;
    running.current = true;
    wait(true);
    show("");
    try {
      const next = await response<Trial>("playtest", {
        mode,
        code: trial.code,
        action,
        version: room.version,
      });
      if (mode === "stop") exit("");
      else sync(next);
    } catch (e) {
      show((e as Error).message);
    } finally {
      running.current = false;
      wait(false);
    }
  };
  return (
    <div className="st-preview">
      <div className="st-toolbar">
        <div data-my-turn={trial.myTurn} data-playtest-count={trial.count}>
          <h2>
            {room.name} · 内测 {trial.count}/{room.capacity}
          </h2>
          <p>
            {!ready
              ? "等待玩家加入"
              : room.status === "finished"
                ? "对局结束"
                : trial.myTurn
                  ? "轮到你操作"
                  : "等待其他玩家"}{" "}
            · 席位 {room.you + 1}
          </p>
        </div>
        <div className="st-actions">
          <code data-invite-code>{trial.code}</code>
          <button
            className="jv-secondary"
            onClick={() =>
              void navigator.clipboard
                .writeText(trial.code)
                .then(() => copy(true))
                .catch(() => show("请手动复制邀请码"))
            }
          >
            <Copy />
            {copied ? "已复制" : "复制邀请码"}
          </button>
          <button
            className="jv-secondary"
            data-studio="end-test"
            disabled={busy}
            onClick={() => (trial.owner ? void send("stop") : exit(""))}
          >
            {trial.owner ? "结束内测" : "离开内测"}
          </button>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <StudioFrame
        digest={trial.digest}
        room={room}
        busy={busy || !ready}
        sound={false}
        clock={{ serverNow: Date.now(), receivedAt: performance.now() }}
        act={(action) => send("action", action)}
      />
    </div>
  );
}
