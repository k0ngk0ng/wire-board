import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { BoardProps, GameClock } from "../../../web/src/game-api/module";
import { asset } from "./media";
import type { BallView, NineballView } from "./types";

type Point = { x: number; y: number };
const portrait = "(max-width: 960px) and (orientation: portrait)";
const center = { x: 45000, y: 45000 };
const pockets = [
  [10000, 10000, 3400],
  [150000, 10000, 3400],
  [10000, 80000, 3400],
  [150000, 80000, 3400],
  [80000, 8800, 3200],
  [80000, 81200, 3200],
];
const imageName = (num: number) => (num ? String(num).padStart(2, "0") : "cue");
const position = ({ x, y }: Point) => ({
  left: x / 1600 + "%",
  top: y / 900 + "%",
});
const wrap = (angle: number) => (Math.round(angle) + 3600) % 3600;

function placeable({ x, y }: Point, balls: BallView[]) {
  if (
    !Number.isSafeInteger(x) ||
    !Number.isSafeInteger(y) ||
    x < 11600 ||
    x > 148400 ||
    y < 11600 ||
    y > 78400
  )
    return false;
  const clear = (bx: number, by: number, r: number) => {
    const dx = Math.round(x - bx),
      dy = Math.round(y - by),
      radius = Math.round(r);
    return dx * dx + dy * dy > radius * radius;
  };
  return (
    pockets.every(([px, py, r]) => clear(px, py, r)) &&
    balls.every((b) => !b.alive || !b.num || clear(b.x, b.y, 3200))
  );
}

function usePositions({ balls, motion }: NineballView, clock: GameClock) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!motion) return;
    let frame = 0;
    const advance = () => {
      const t = Math.round(
        clock.serverNow + performance.now() - clock.receivedAt,
      );
      setNow(t);
      if (
        t <
        Math.round(motion.start + (motion.frames.length - 1) * motion.interval)
      )
        frame = requestAnimationFrame(advance);
    };
    advance();
    return () => cancelAnimationFrame(frame);
  }, [motion, clock]);
  if (!motion) return balls;
  const elapsed = Math.max(0, Math.round(now - motion.start));
  const frame = Math.min(
    Math.floor(elapsed / motion.interval),
    Math.trunc(motion.frames.length - 1),
  );
  const at = motion.frames[frame],
    next = motion.frames[frame + 1] ?? at;
  const fraction = (elapsed % motion.interval) / motion.interval;
  return balls.map((ball) => {
    const [x, y] = at[ball.num],
      [nx, ny] = next[ball.num];
    return {
      ...ball,
      alive: !!x,
      x: nx ? x + (nx - x) * fraction : x,
      y: ny ? y + (ny - y) * fraction : y,
    };
  });
}

function Guide({
  cue,
  balls,
  angle,
}: {
  cue: Point;
  balls: BallView[];
  angle: number;
}) {
  const rad = (angle * Math.PI) / 1800,
    dx = Math.cos(rad),
    dy = Math.sin(rad);
  const x = cue.x / 100,
    y = cue.y / 100;
  let length = 1750;
  for (const ball of balls) {
    if (!ball.num || !ball.alive) continue;
    const bx = ball.x / 100 - x,
      by = ball.y / 100 - y;
    const along = Math.round((bx * dx + by * dy) * 100);
    const offset = Math.round((bx * dy - by * dx) * 100);
    if (along > 0 && Math.abs(offset) <= 3200) {
      const contact = Math.round(along - Math.sqrt(3200 ** 2 - offset ** 2));
      length = Math.min(Math.round(length * 100), contact) / 100;
    }
  }
  const endX = x + dx * length,
    endY = y + dy * length;
  return (
    <svg className="nineball-guide" viewBox="0 0 1600 900" aria-hidden="true">
      <defs>
        <clipPath id="nineball-cloth">
          <rect x="100" y="100" width="1400" height="700" />
        </clipPath>
      </defs>
      <g
        clipPath="url(#nineball-cloth)"
        fill="none"
        stroke="white"
        strokeWidth="2.5"
      >
        <line
          x1={x}
          y1={y}
          x2={endX}
          y2={endY}
          strokeDasharray="10 8"
          opacity=".85"
        />
        <circle cx={endX} cy={endY} r="16" />
      </g>
    </svg>
  );
}

export function Board({
  data,
  room,
  act,
  busy,
  clock,
}: BoardProps<NineballView>) {
  const table = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const sending = useRef(false);
  const [angle, setAngle] = useState(0);
  const [power, setPower] = useState(85);
  const [spot, setSpot] = useState<Point>(center);
  const balls = usePositions(data, clock);
  const { phase, ply, turn, target } = data;
  const mine = room.seats[room.you];
  const enabled =
    !busy &&
    !room.loading &&
    room.status === "playing" &&
    !room.spectating &&
    !!mine &&
    !mine.left &&
    !mine.autoPlay &&
    !room.game?.paused &&
    !room.game?.finished &&
    room.game?.actors?.includes(room.you) &&
    data.canAct;
  const placing = phase === "place";
  const aiming = phase === "aim";
  const valid = !placing || placeable(spot, balls);
  const cue = balls[0];
  const icon = (num: number, dim = false) =>
    asset(
      "hud_ball_icons/ball_icon_" +
        imageName(num) +
        (dim ? "_dim.png" : "_active.png"),
    );

  useEffect(() => {
    pointer.current = null;
    setSpot(center);
    setAngle(0);
  }, [room.matchId, ply, room.you]);

  useEffect(() => {
    const cancel = () => {
      pointer.current = null;
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("resize", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("resize", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, []);

  useEffect(() => {
    const el = table.current;
    const root = el?.closest<HTMLElement>("[data-game-fullscreen-surface]");
    if (!enabled || !el || !root) {
      pointer.current = null;
      return;
    }
    const handle = (event: Event) => {
      const { direction, action } = (event as CustomEvent).detail;
      if (action === "fineLeft" || action === "fineRight") {
        if (aiming)
          setAngle((a) => wrap(a + (action === "fineRight" ? 1 : -1)));
        return;
      }
      if (
        event.target !== el &&
        !(
          event.target instanceof Element &&
          event.target.matches(".nineball-shoot")
        )
      )
        return;
      event.preventDefault();
      const horizontal =
        direction === "navRight" ? 1 : direction === "navLeft" ? -1 : 0;
      const vertical =
        direction === "navDown" ? 1 : direction === "navUp" ? -1 : 0;
      if (placing) {
        const [dx, dy] = matchMedia(portrait).matches
          ? [vertical, -horizontal]
          : [horizontal, vertical];
        setSpot((p) => ({
          x: Math.max(11600, Math.min(148400, Math.round(p.x + dx * 1600))),
          y: Math.max(11600, Math.min(78400, Math.round(p.y + dy * 1600))),
        }));
      } else if (aiming) {
        setAngle((a) => wrap(a + 10 * horizontal));
        setPower((p) =>
          Math.max(1, Math.min(100, Math.round(p - vertical * 2))),
        );
      }
    };
    root.addEventListener("controller-direction", handle);
    root.addEventListener("controller-action", handle);
    return () => {
      root.removeEventListener("controller-direction", handle);
      root.removeEventListener("controller-action", handle);
    };
  }, [enabled, aiming, placing]);

  const submit = async () => {
    if (
      !enabled ||
      !valid ||
      sending.current ||
      (!placing && !aiming) ||
      pointer.current !== null
    )
      return;
    sending.current = true;
    try {
      await act(
        placing
          ? { type: "place", ...spot, ply }
          : { type: "shoot", angle, power, ply },
      );
    } finally {
      sending.current = false;
    }
  };
  const aim = (event: PointerEvent<HTMLDivElement>) => {
    if (!enabled || event.pointerId !== pointer.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const u = (event.clientX - rect.left) / rect.width,
      v = (event.clientY - rect.top) / rect.height;
    const rotated = matchMedia(portrait).matches;
    const x = Math.round((rotated ? v : u) * 160000),
      y = Math.round((rotated ? 1 - u : v) * 90000);
    if (placing) {
      setSpot({ x, y });
      return;
    }
    const dx = Math.round(x - cue.x),
      dy = Math.round(y - cue.y);
    if (dx * dx + dy * dy >= 1000000)
      setAngle(wrap((Math.atan2(dy, dx) * 1800) / Math.PI));
  };
  const player = (seat: number) => (
    <span
      className={
        "nineball-player" +
        (Math.trunc(turn) === Math.trunc(seat) && phase !== "done"
          ? " is-active"
          : "")
      }
    >
      {room.seats[seat]?.name}
    </span>
  );
  const hint =
    phase === "done"
      ? data.reason
      : phase === "rolling"
        ? ""
        : placing && enabled
          ? valid
            ? "选择空位放置母球"
            : "此处不能放置母球"
          : data.log.at(-1);
  return (
    <section
      className="nineball-board"
      data-phase={phase}
      data-ply={ply}
      style={{
        backgroundImage:
          'linear-gradient(#04101bd9,#05101be8),url("' +
          asset("table/bg_arena.webp") +
          '")',
      }}
    >
      <header className="nineball-hud">
        {player(0)}
        <div className="nineball-target">
          {target ? (
            <>
              <span>目标</span>
              <img src={icon(target)} alt={target + " 号球"} />
            </>
          ) : (
            "终局"
          )}
        </div>
        {player(1)}
      </header>
      <div className="nineball-surface">
        <div
          ref={table}
          className="nineball-table"
          data-angle={angle}
          data-game-focus
          data-controller-group="board"
          role="button"
          tabIndex={enabled ? 0 : -1}
          aria-label={placing ? "选择母球位置" : "瞄准球桌"}
          aria-disabled={!enabled}
          onClick={(e) => {
            if (!e.detail) void submit();
          }}
          onPointerDown={(e) => {
            if (
              !enabled ||
              !e.isPrimary ||
              e.button ||
              pointer.current !== null
            )
              return;
            pointer.current = e.pointerId;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            aim(e);
          }}
          onPointerMove={aim}
          onPointerUp={(e) => {
            if (e.pointerId === pointer.current) {
              aim(e);
              pointer.current = null;
            }
          }}
          onLostPointerCapture={(e) => {
            if (e.pointerId === pointer.current) pointer.current = null;
          }}
          onPointerCancel={(e) => {
            if (e.pointerId === pointer.current) pointer.current = null;
          }}
        >
          <img
            className="nineball-felt"
            src={asset("table/table_base.webp")}
            alt=""
            draggable={false}
          />
          {enabled && aiming && <Guide cue={cue} balls={balls} angle={angle} />}
          {balls.map(
            (b) =>
              b.alive && (
                <img
                  key={b.num}
                  className="nineball-ball"
                  src={asset("balls/ball_" + imageName(b.num) + ".png")}
                  style={position(b)}
                  alt={b.num ? b.num + " 号球" : "母球"}
                  draggable={false}
                />
              ),
          )}
          {enabled && placing && (
            <img
              className={
                "nineball-ball nineball-ghost" + (valid ? "" : " is-invalid")
              }
              src={asset("balls/ball_cue.png")}
              alt="摆球预览"
              style={position(spot)}
            />
          )}
          <img
            className="nineball-pockets"
            src={asset("table/table_pockets_overlay.png")}
            alt=""
          />
          {aiming && enabled && (
            <img
              className="nineball-cue"
              src={asset("cue/cue_stick.png")}
              alt=""
              style={{
                ...position(cue),
                transform:
                  "translateY(-50%) rotate(" +
                  (180 + angle / 10) +
                  "deg) translateX(" +
                  (4 + power / 32) +
                  "%)",
              }}
            />
          )}
        </div>
      </div>
      <div className="nineball-controls">
        <div className="nineball-ball-tray">
          {balls.slice(1).map((b) => (
            <img
              className={
                "nineball-tray-ball" + (b.num === target ? " is-active" : "")
              }
              key={b.num}
              src={icon(b.num, !b.alive)}
              alt={b.num + " 号" + (b.alive ? "" : "已进袋")}
            />
          ))}
        </div>
        <label className="nineball-power">
          力度
          <input
            type="range"
            min="1"
            max="100"
            value={power}
            disabled={!enabled || !aiming}
            onChange={(e) => setPower(e.target.valueAsNumber)}
            aria-label="击球力度"
          />
          <output>{power}</output>
        </label>
        <button
          type="button"
          className="nineball-shoot"
          disabled={!enabled || !valid}
          onClick={() => void submit()}
        >
          {placing ? "放置母球" : "出杆"}
        </button>
      </div>
      <div className="nineball-log" aria-live="polite">
        {hint}
      </div>
    </section>
  );
}
