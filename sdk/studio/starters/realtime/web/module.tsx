import { useEffect, useRef, useState } from "react";
import type { BoardProps } from "../../../web/src/game-api/module";
import catalog from "./catalog";
import { paintRace } from "./paint";
import { RealtimeScene, type NetworkView, type RaceView } from "./scene";

function Rules() {
  return <p>按住左右方向移动，先到 100 的玩家获胜。</p>;
}

function Board(props: BoardProps<NetworkView>) {
  const latest = useRef(props);
  latest.current = props;
  const sceneRef = useRef<RealtimeScene | undefined>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<RaceView>();
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");
  const keys = useRef(new Set<string>());
  const pointers = useRef(new Map<number, number>());
  const epoch = props.data?.epoch;
  const seat = props.room.spectating ? -1 : props.room.you;
  const reported = useRef("");
  const now = () => Math.round(performance.now());
  const active = () => {
    const { room, inputWindow } = latest.current;
    return room.status === "playing" && !room.loading && !room.game?.paused && !room.spectating && room.you >= 0 && !room.seats[room.you]?.autoPlay && inputWindow !== 0;
  };
  const buttons = () => {
    let value = 0;
    if (keys.current.has("ArrowRight") || keys.current.has("right")) value |= 1;
    if (keys.current.has("ArrowLeft") || keys.current.has("left")) value |= 2;
    for (const pointer of pointers.current.values()) value |= pointer;
    return value;
  };
  const sample = () => {
    if (!active()) return;
    const scene = sceneRef.current;
    scene?.input(buttons(), now());
    if (scene?.view) setPicture(scene.view);
  };
  const cancel = () => {
    keys.current.clear();
    pointers.current.clear();
    sceneRef.current?.release(now());
  };

  useEffect(() => {
    sceneRef.current?.update(props.data, props.room.version, now());
  }, [props.data, props.room.version]);

  useEffect(() => {
    if (!epoch || !props.rules) return;
    let alive = true;
    let frame = 0;
    let painted: RaceView | undefined;
    let shown: RaceView | undefined;
    let shownSync = 0;
    let shownPos0 = -1;
    let shownPos1 = -1;
    let lastVersion = -1;
    let lastData: NetworkView | undefined;
    const labelFor = (view: RaceView) =>
      view.position.map((position, index) => "玩家 " + (index + 1) + " 位置 " + Math.floor(position / 1000)).join("，");
    reported.current = "";
    setError("");
    setEnabled(false);
    keys.current.clear();
    pointers.current.clear();
    const scene = new RealtimeScene({
      epoch,
      seat,
      rules: props.rules,
      now,
      loadSnapshot: () => latest.current.command("sync", {}),
      send: (input) => latest.current.act(input),
      inputWindow: () => latest.current.inputWindow ?? 0,
      onError: (reason) => {
        if (alive) setError(reason instanceof Error ? reason.message : "比赛同步失败");
      },
      onReset: () => {
        if (!alive) return;
        keys.current.clear();
        pointers.current.clear();
        setError("");
      },
    });
    sceneRef.current = scene;
    lastVersion = latest.current.room.version;
    lastData = latest.current.data;
    scene.update(latest.current.data, latest.current.room.version, now());
    const unsubLive = latest.current.onLiveRoom?.((next) => {
      if (!alive) return;
      latest.current = { ...latest.current, ...next };
      lastVersion = next.room.version;
      lastData = next.data;
      scene.update(next.data, next.room.version, now());
    });
    const paintNow = () => {
      if (!alive) return;
      const current = latest.current;
      const time = now();
      if (current.room.version !== lastVersion || current.data !== lastData) {
        lastVersion = current.room.version;
        lastData = current.data;
        scene.update(current.data, current.room.version, time);
      }
      const running = !document.hidden && !current.room.loading && !current.room.game?.paused && !current.clock.paused;
      const view = scene.tick(time, running);
      const syncCode = scene.syncCode || 0;
      if (view && scene.ready && canvas.current && view !== painted) {
        paintRace(canvas.current, view, seat);
        painted = view;
        const pos0 = Math.floor(view.position[0] / 1000);
        const pos1 = Math.floor(view.position[1] / 1000);
        if (
          !shown ||
          shown.epoch !== view.epoch ||
          shown.finished !== view.finished ||
          shownSync !== syncCode
        ) {
          shown = view;
          shownSync = syncCode;
          shownPos0 = pos0;
          shownPos1 = pos1;
          setPicture(view);
        } else if (shownPos0 !== pos0 || shownPos1 !== pos1) {
          shown = view;
          shownPos0 = pos0;
          shownPos1 = pos1;
          canvas.current.setAttribute("aria-label", labelFor(view));
        }
      } else if (shown && shownSync !== syncCode) {
        shownSync = syncCode;
        setPicture({ ...shown });
      }
      setEnabled(running && active() && scene.predicting && !view?.finished);
    };
    const draw = () => {
      if (!alive) return;
      paintNow();
      frame = requestAnimationFrame(draw);
    };
    draw();
    void scene.initialize(now()).then((ready) => {
      if (ready && alive) paintNow();
    });
    const keyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || !active()) return;
      if (event.code !== "ArrowLeft" && event.code !== "ArrowRight") return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return;
      event.preventDefault();
      keys.current.add(event.code);
      sample();
    };
    const keyUp = (event: KeyboardEvent) => {
      if (!keys.current.delete(event.code)) return;
      event.preventDefault();
      sample();
    };
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      alive = false;
      unsubLive?.();
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
      cancel();
      scene.dispose();
      if (sceneRef.current === scene) sceneRef.current = undefined;
    };
  }, [epoch, seat, props.rules]);

  useEffect(() => {
    if (!picture || !epoch || picture.epoch !== epoch || reported.current === epoch) return;
    reported.current = epoch;
    latest.current.onReady?.();
  }, [picture?.epoch, epoch]);

  return (
    <main style={{ maxWidth: 560, margin: "auto", padding: 24, textAlign: "center", touchAction: "none" }}>
      <h2>{catalog.name}</h2>
      <Rules />
      <canvas
        ref={canvas}
        data-studio-sync-code={sceneRef.current?.syncCode || undefined}
        width={512}
        height={200}
        tabIndex={0}
        aria-label={picture ? picture.position.map((position, index) => "玩家 " + (index + 1) + " 位置 " + Math.floor(position / 1000)).join("，") : "正在准备比赛"}
        style={{ display: "block", width: "100%", height: "auto" }}
      />
      {error && <p role="alert">{error}</p>}
      <p>{picture?.finished ? "比赛结束" : seat < 0 ? "观战中" : enabled ? "比赛中" : "等待同步"}</p>
      {seat >= 0 && [2, 1].map((direction) => (
        <button
          key={direction}
          data-direction={direction === 1 ? "right" : "left"}
          disabled={!enabled}
          style={{ minHeight: 48, minWidth: 100, margin: 6, touchAction: "none" }}
          onPointerDown={(event) => {
            if (!enabled) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            pointers.current.set(event.pointerId, direction);
            sample();
          }}
          onPointerUp={(event) => {
            if (pointers.current.delete(event.pointerId)) sample();
          }}
          onPointerCancel={(event) => {
            if (pointers.current.delete(event.pointerId)) sample();
          }}
          onLostPointerCapture={(event) => {
            if (pointers.current.delete(event.pointerId)) sample();
          }}
          onKeyDown={(event) => {
            if (event.code !== "Space" && event.code !== "Enter") return;
            event.preventDefault();
            keys.current.add(direction === 1 ? "right" : "left");
            sample();
          }}
          onKeyUp={(event) => {
            if (event.code !== "Space" && event.code !== "Enter") return;
            event.preventDefault();
            keys.current.delete(direction === 1 ? "right" : "left");
            sample();
          }}
        >
          {direction === 1 ? "向右" : "向左"}
        </button>
      ))}
    </main>
  );
}

export default { ...catalog, asyncBoard: true, Board, Rules };
