import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardProps } from "../../../web/src/game-api/module";
import { useGameController } from "../../../web/src/controllers/use-game-controller";
import { FootballAudio } from "./audio";
import {
  BTN_LOFT,
  BTN_PASS,
  BTN_SHOOT,
  BTN_SPRINT,
  BTN_SWITCH,
  BTN_THROUGH,
  InputChannel,
  NEUTRAL_INPUT,
} from "./input";
import { EventCursor, FootballPredictor } from "./prediction";
import { Radar } from "./Radar";
import { FootballRenderer } from "./renderer";
import { TouchControls } from "./TouchControls";
import { EVENT_BANNER, EVENT_FEED, type GameInput, type View } from "./types";
import "./style.css";

type Metrics = {
  inputs: { at: number; type: string; trusted: boolean }[];
  responses: { inputAt: number; visibleAt: number; type: string }[];
  frames: number[];
};

type FootballCanvas = HTMLCanvasElement & {
  __footballFrame?: Record<string, unknown>;
  __footballMetrics?: Metrics;
};

const ACTION_BITS: Record<string, number> = {
  pass: BTN_PASS,
  through: BTN_THROUGH,
  loft: BTN_LOFT,
  shoot: BTN_SHOOT,
  sprint: BTN_SPRINT,
  switch: BTN_SWITCH,
};

function formatClock(view: View): string {
  const speed = view.options?.gameSpeed ?? 50;
  const effFPS = Math.max(1, Math.trunc((60 * speed) / 100));
  const totalSeconds = Math.floor(view.matchClockFrame / effFPS);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function halfLabel(view: View): string {
  if (view.phase === "countdown") return "准备开球";
  if (view.phase === "halftime") return "中场休息";
  if (view.phase === "foul") return "裁判判罚";
  if (view.phase === "offside") return "越位违例";
  if (view.phase === "backpass") return "回传违例";
  if (view.finished) return "终场";
  if (view.half === 4 || view.phase.startsWith("shootout")) return "点球大战";
  if (view.half === 3) return "金球加时";
  return view.half === 1 ? "上半场" : "下半场";
}

function setPieceHint(view: View, seat: number): string {
  const sideName = view.setPieceSide === 0 ? "蓝队" : "红队";
  if (view.phase === "shootout_aim" || view.phase === "shootout_live" || view.phase === "shootout_pause") {
    const so = view.shootout;
    if (!so) return "点球大战";
    const kickerTeam = so.kickerSide === 0 ? "蓝队" : "红队";
    if (view.phase === "shootout_pause") {
      const outcome = so.lastOutcome === "goal" ? "罚进！" : so.lastOutcome === "saved" ? "门将扑出！" : "偏出球门！";
      return `第 ${so.round} 轮 · ${kickerTeam}${outcome}`;
    }
    if (seat === so.kickerSide) return `点球大战第 ${so.round} 轮 · ${kickerTeam}主罚（上下瞄角蓄力射门）`;
    if (seat >= 0 && seat < 2) return `点球大战第 ${so.round} 轮 · 防守扑救（上下移动并飞扑）`;
    return `点球大战第 ${so.round} 轮 · ${kickerTeam}主罚`;
  }
  if (view.phase === "offside") {
    const offTeam = view.setPieceSide === 0 ? "红队" : "蓝队";
    return `${offTeam}越位 · 间接任意球`;
  }
  if (view.phase === "backpass") {
    return "门将手接回传违例 · 间接任意球";
  }
  if (view.phase === "foul") {
    const cardLabel =
      view.foulCard === "second_yellow"
        ? " · 两黄变一红，红牌罚下！"
        : view.foulCard === "red"
          ? " · 红牌罚下！"
          : view.foulCard === "yellow"
            ? " · 黄牌警告"
            : "";
    const kindLabel = view.foulIsPenalty ? "禁区犯规 · 点球" : "犯规 · 任意球";
    return `${kindLabel}${cardLabel}`;
  }
  if (view.phase === "penalty") {
    if (seat === view.setPieceSide) return `${sideName}点球（上下瞄角蓄力射门）`;
    if (seat >= 0 && seat < 2) return "防守点球（上下移动并飞扑）";
    return `${sideName}点球`;
  }
  if (view.phase === "free_kick") {
    const yours = seat === view.setPieceSide ? "（方向瞄准 · 蓄力射门 / 蓄力长传 / 短传）" : "";
    return `${sideName}任意球${yours}`;
  }
  if (view.phase === "throw_in") {
    if (!view.setPieceReady) return `${sideName}界外球 · 球员跑向边线`;
    const yours = seat === view.setPieceSide ? "（方向瞄准 · 传球手抛）" : "";
    return `${sideName}手抛界外球${yours}`;
  }
  if (view.phase === "corner") {
    if (!view.setPieceReady) return `${sideName}角球 · 球员跑向角旗`;
    const yours = seat === view.setPieceSide ? "（方向瞄准 · 蓄力长传 / 短传）" : "";
    return `${sideName}角球${yours}`;
  }
  if (view.phase === "kickoff") {
    const yours = seat === view.setPieceSide ? "（传球给开球队友）" : "";
    return `${sideName}中圈开球${yours}`;
  }
  if (view.phase === "goal_kick") {
    const yours = seat === view.setPieceSide ? "（蓄力大脚开球 / 短传）" : "";
    return `${sideName}球门球${yours}`;
  }
  return "";
}

export function Board(props: BoardProps<View>) {
  const latest = useRef(props);
  latest.current = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<FootballCanvas>(null);
  const rendererRef = useRef<FootballRenderer | null>(null);
  const audioRef = useRef<FootballAudio | null>(null);
  const predictorRef = useRef(new FootballPredictor());
  const eventCursorRef = useRef(new EventCursor());
  const channelRef = useRef<InputChannel | null>(null);
  const touchMoveRef = useRef({ x: 0, y: 0 });
  const touchButtonsRef = useRef(0);
  const touchCancelRef = useRef(false);
  const lastCancelVer = useRef(0);
  const wasEnabled = useRef(false);
  const readySent = useRef(false);
  const metricsRef = useRef<Metrics>({ inputs: [], responses: [], frames: [] });
  const pendingResponse = useRef<{ at: number; type: string; x: number; y: number; charge: number } | undefined>(undefined);
  const sampleInputRef = useRef<(forceCancel?: boolean) => void>(() => {});

  const [hud, setHud] = useState({
    charge: 0,
    chargeKind: "",
    stamina: 1000,
    feed: "11v11 标准全场",
    banner: "",
    bannerUntil: 0,
  });
  const [notice, setNotice] = useState("");

  const { room, data } = props;
  const seat = room.you;
  const identity = `${room.id}:${data.epoch}:${seat}:${room.seats[seat]?.id ?? "watch"}`;

  function canControl(): boolean {
    const cur = latest.current;
    return (
      readySent.current &&
      !cur.busy &&
      !cur.clock.paused &&
      !document.hidden &&
      !cur.room.spectating &&
      cur.room.you >= 0 &&
      cur.room.you < 2 &&
      !cur.room.seats[cur.room.you]?.autoPlay &&
      !cur.room.seats[cur.room.you]?.left &&
      !cur.data.finished &&
      cur.data.canAct &&
      (cur.inputWindow ?? 0) > 0
    );
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      audioRef.current?.startAmbience();
      const at = performance.now();
      metricsRef.current.inputs.push({ at, type: event.code, trusted: event.isTrusted });
      if (metricsRef.current.inputs.length > 256) metricsRef.current.inputs.shift();
      if (canControl()) {
        const cur = predictorRef.current.sample(at, latest.current.room.you);
        const me = cur.players.find(p => p.id === cur.controlled[latest.current.room.you]);
        if (me) pendingResponse.current = { at, type: event.code, x: me.x, y: me.y, charge: me.charge };
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  const controller = useGameController({
    gameId: "football",
    userId: room.seats[seat]?.id ?? room.seats[0]?.id ?? "",
    scope: identity,
    root: rootRef,
    enabled: canControl,
    changed: () => sampleInputRef.current(false),
    error: setNotice,
  });

  if (!channelRef.current) {
    channelRef.current = new InputChannel(
      action => latest.current.act({ ...action }),
      setNotice,
    );
  }

  useEffect(() => {
    const now = performance.now();
    predictorRef.current.sync(data, now);
    const fresh = eventCursorRef.current.consume(data.epoch, data.events ?? [], Boolean(data.recover));
    if (data.finished) {
      audioRef.current?.stopAmbience();
    }
    if (fresh.length > 0) {
      let lastFeed = "";
      let banner = "";
      for (const ev of fresh) {
        audioRef.current?.play(ev.kind, `${data.epoch}:${ev.id}`);
        if (EVENT_FEED[ev.kind]) lastFeed = EVENT_FEED[ev.kind];
        if (EVENT_BANNER[ev.kind]) {
          banner =
            ev.kind === "goal" || ev.kind === "yellow_card" || ev.kind === "red_card"
              ? `${ev.side === 0 ? "蓝队" : "红队"}${EVENT_BANNER[ev.kind]}`
              : EVENT_BANNER[ev.kind];
        }
      }
      if (lastFeed || banner) {
        setHud(prev => ({
          ...prev,
          feed: lastFeed || prev.feed,
          banner: banner || prev.banner,
          bannerUntil: banner ? performance.now() + 2100 : prev.bannerUntil,
        }));
      }
    }
  }, [data]);

  useEffect(() => {
    let alive = true;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const soundEngine = new FootballAudio(latest.current.audio);
    audioRef.current = soundEngine;

    let renderer: FootballRenderer;
    try {
      renderer = new FootballRenderer(canvas, latest.current.data.options.stadium);
    } catch {
      latest.current.onLoadError?.("WebGL 赛场渲染器初始化失败，请刷新重试");
      soundEngine.dispose();
      audioRef.current = null;
      return;
    }
    rendererRef.current = renderer;
    const rect = stage.getBoundingClientRect();
    renderer.resize(rect.width, rect.height);
    predictorRef.current.sync(latest.current.data, performance.now());
    renderer.render(latest.current.data, latest.current.room.you);

    const observer = new ResizeObserver(() => {
      const box = stage.getBoundingClientRect();
      renderer.resize(box.width, box.height);
    });
    observer.observe(stage);

    void soundEngine.prepare().finally(() => {
      if (!alive) return;
      readySent.current = true;
      latest.current.onReady?.();
    });

    const onBlur = () => {
      touchMoveRef.current = { x: 0, y: 0 };
      touchButtonsRef.current = 0;
      touchCancelRef.current = true;
      sampleInputRef.current(true);
    };
    const onVisibility = () => {
      if (document.hidden) {
        audioRef.current?.stop();
        onBlur();
      }
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);

    let rafId = 0;
    let lastHudAt = 0;
    const loop = () => {
      if (!alive) return;
      const now = performance.now();
      sampleInputRef.current(false);
      const curSeat = latest.current.room.you;
      const frameView = predictorRef.current.sample(now, curSeat);
      renderer.render(frameView, curSeat);
      metricsRef.current.frames.push(now);
      if (metricsRef.current.frames.length > 240) metricsRef.current.frames.shift();
      const me = curSeat >= 0 && curSeat < 2 ? frameView.players.find(p => p.id === frameView.controlled[curSeat]) : undefined;
      if (pendingResponse.current && me && (me.x !== pendingResponse.current.x || me.y !== pendingResponse.current.y || me.charge !== pendingResponse.current.charge)) {
        metricsRef.current.responses.push({
          inputAt: pendingResponse.current.at,
          visibleAt: now,
          type: pendingResponse.current.type,
        });
        if (metricsRef.current.responses.length > 128) metricsRef.current.responses.shift();
        pendingResponse.current = undefined;
      }
      canvas.__footballFrame = {
        frame: frameView.frame,
        phase: frameView.phase,
        score: frameView.score,
        playerCount: frameView.players.length,
        staminaBarCount: renderer.getStaminaBarCount(),
        yellowCardBadgeCount: renderer.getYellowCardBadgeCount(),
        refereeCloseUp: renderer.isRefereeCloseUp(),
        hasReferee: Boolean(frameView.referee),
        ball: frameView.ball,
        controlled: frameView.controlled,
        localPlayer: me ?? null,
        enabled: canControl(),
        inputWindow: latest.current.inputWindow ?? 0,
        controllerReady: Boolean(controller.current),
        appliedSeq: curSeat >= 0 && curSeat < 2 ? latest.current.data.appliedSeq[curSeat] : 0,
      };
      canvas.__footballMetrics = metricsRef.current;

      if (now - lastHudAt > 50) {
        lastHudAt = now;
        const charge = me && me.actionTick < 0 ? me.charge : 0;
        const chargeKind = charge > 0 ? (me?.action ?? "") : "";
        const stamina = me?.stamina ?? 1000;
        setHud(prev => {
          const nextBanner = prev.bannerUntil > now ? prev.banner : "";
          if (prev.charge === charge && prev.chargeKind === chargeKind && prev.stamina === stamina && prev.banner === nextBanner) return prev;
          return { ...prev, charge, chargeKind, stamina, banner: nextBanner };
        });
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      alive = false;
      readySent.current = false;
      cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      renderer.dispose();
      rendererRef.current = null;
      soundEngine.dispose();
      audioRef.current = null;
    };
  }, [data.options.stadium]);

  sampleInputRef.current = (forceCancel = false) => {
    const now = performance.now();
    const cur = latest.current;
    const enabled = canControl();
    const curSeat = cur.room.you;
    channelRef.current?.update({
      identity: `${cur.room.id}:${cur.data.epoch}:${curSeat}:${cur.room.seats[curSeat]?.id ?? "watch"}`,
      epoch: cur.data.epoch,
      receivedSeq: curSeat >= 0 && curSeat < 2 ? cur.data.receivedSeq[curSeat] : 0,
      enabled,
      window: cur.inputWindow ?? 0,
    });
    if (wasEnabled.current && !enabled) {
      touchMoveRef.current = { x: 0, y: 0 };
      touchButtonsRef.current = 0;
      controller.current?.clear();
      const rel = channelRef.current?.release();
      if (rel) predictorRef.current.push(rel, now);
    }
    wasEnabled.current = enabled;

    const sampled = controller.current?.sample(now) ?? new Set<string>();
    let cancelled = forceCancel || touchCancelRef.current;
    touchCancelRef.current = false;
    if (controller.current && controller.current.cancelVersion !== lastCancelVer.current) {
      lastCancelVer.current = controller.current.cancelVersion;
      cancelled = true;
    }

    if (!enabled) return;

    if (cancelled) {
      const rel = channelRef.current?.release();
      if (rel) predictorRef.current.push(rel, now);
      return;
    }

    const values = controller.current?.values;
    const axisLevel = (id: string) =>
      sampled.has(id) ? Math.round((values?.get(id) ?? 1) * 1000) : 0;
    const moveX = Math.max(-1000, Math.min(1000, axisLevel("right") - axisLevel("left") + touchMoveRef.current.x));
    const moveY = Math.max(-1000, Math.min(1000, axisLevel("down") - axisLevel("up") + touchMoveRef.current.y));
    let buttons = touchButtonsRef.current;
    for (const [id, bit] of Object.entries(ACTION_BITS)) {
      if (sampled.has(id)) buttons |= bit;
    }
    const nextInput: GameInput = { moveX, moveY, buttons, cancel: false };
    const sent = channelRef.current?.push(nextInput);
    if (sent) {
      predictorRef.current.push(sent, now);
    } else if (
      nextInput.moveX === NEUTRAL_INPUT.moveX &&
      nextInput.moveY === NEUTRAL_INPUT.moveY &&
      nextInput.buttons === NEUTRAL_INPUT.buttons
    ) {
      return;
    }
  };

  const handleTouchMove = useCallback((x: number, y: number) => {
    audioRef.current?.startAmbience();
    touchMoveRef.current = { x, y };
    sampleInputRef.current(false);
  }, []);

  const handleTouchButtons = useCallback((mask: number, cancel: boolean) => {
    audioRef.current?.startAmbience();
    touchButtonsRef.current = mask;
    touchCancelRef.current = cancel;
    sampleInputRef.current(cancel);
  }, []);

  const localPlayer = seat >= 0 && seat < 2 ? data.players.find(p => p.id === data.controlled[seat]) : undefined;
  const keeperHolding = Boolean(
    localPlayer && localPlayer.role === "keeper" && data.ball.owner === localPlayer.id && localPlayer.keeperHold > 0 && data.phase === "play",
  );
  const keeperFootControl = Boolean(
    localPlayer && localPlayer.role === "keeper" && data.ball.owner === localPlayer.id && localPlayer.keeperHold === 0 && data.phase === "play",
  );
  const hint =
    setPieceHint(data, seat) ||
    (keeperHolding ? "门将持球：走位瞄准 · 短传 / 抛球 / 蓄力大脚开球" : keeperFootControl ? "门将脚下控球（不可手接脚踢回传）" : "");
  const chargePercent = Math.min(100, Math.round((hud.charge / 60) * 100));
  const isLoftCharge = hud.chargeKind === "loft";
  const staminaPercent = Math.max(0, Math.min(100, Math.round(hud.stamina / 10)));
  const attackArrow = seat >= 0 && seat < 2 ? (data.attackDir[seat] > 0 ? "进攻方向 →" : "← 进攻方向") : "";
  const ownerPlayer = data.ball.owner >= 0 ? data.players.find(p => p.id === data.ball.owner) : undefined;
  const defending = seat >= 0 && seat < 2 && Boolean(ownerPlayer && ownerPlayer.side !== seat);
  const controlsDisabled = !canControl();
  const hasLiveBanner = Boolean(hud.banner || hint);
  const mobileTickerText = hud.banner || hint || notice || hud.feed;

  const staminaFillClass =
    localPlayer?.exhausted || staminaPercent < 20
      ? "fb-stamina-fill low"
      : staminaPercent < 50
        ? "fb-stamina-fill mid"
        : "fb-stamina-fill";
  const shootout = data.shootout;
  const shootoutSlots = shootout ? Math.max(5, shootout.history[0].length, shootout.history[1].length) : 0;

  return (
    <div ref={rootRef} className="fb-board">
      <div ref={stageRef} className="fb-stage">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          data-game-focus="true"
          className="fb-canvas"
          aria-label="绿茵足球赛场"
          onPointerDown={() => {
            audioRef.current?.startAmbience();
            canvasRef.current?.focus({ preventScroll: true });
          }}
        />

        <div className="fb-hud-layer">
          <div className="fb-scoreboard" data-fullscreen-protected="true" aria-live="polite">
            <span className="fb-team fb-team-home">
              {room.seats[0]?.name ? `蓝 · ${room.seats[0].name}` : "蓝队"}
            </span>
            <strong className="fb-score-digits" data-football-score>
              {data.score[0]} — {data.score[1]}
            </strong>
            <span className="fb-team fb-team-away">
              {room.seats[1]?.name ? `红 · ${room.seats[1].name}` : "红队"}
            </span>
            <span className="fb-clock">
              <em>{halfLabel(data)}</em>
              <time>{formatClock(data)}</time>
            </span>
          </div>

          {shootout && (
            <div className="fb-shootout-bar" aria-label="点球大战比分">
              <div className="fb-shootout-dots">
                {Array.from({ length: shootoutSlots }).map((_, idx) => {
                  const res = shootout.history[0][idx];
                  return <span key={`h-${idx}`} className={`fb-so-dot${res ? ` ${res}` : ""}`} />;
                })}
              </div>
              <strong className="fb-shootout-score">
                点球 {shootout.goals[0]} : {shootout.goals[1]}
              </strong>
              <div className="fb-shootout-dots">
                {Array.from({ length: shootoutSlots }).map((_, idx) => {
                  const res = shootout.history[1][idx];
                  return <span key={`a-${idx}`} className={`fb-so-dot${res ? ` ${res}` : ""}`} />;
                })}
              </div>
            </div>
          )}

          {(hud.banner || hint) && (
            <div className="fb-banner" role="status">
              {hud.banner || hint}
            </div>
          )}

          <Radar view={data} seat={seat} />
        </div>

        {data.phase === "foul" && (data.foulCard === "yellow" || data.foulCard === "red" || data.foulCard === "second_yellow") && (
          <div
            className={`fb-card-callout ${data.referee?.card === "red" || data.foulCard === "red" ? "is-red" : "is-yellow"}`}
            role="status"
          >
            <span className="fb-card-chip" aria-hidden="true" />
            <span>
              {data.foulCard === "second_yellow"
                ? data.referee?.card === "red"
                  ? "两黄变一红 · 直接罚下"
                  : "第二张黄牌"
                : data.foulCard === "red"
                  ? "直接红牌 · 罚下离场"
                  : "黄牌警告"}
            </span>
          </div>
        )}

        {hud.charge > 0 && (
          <div className={`fb-charge${isLoftCharge ? " is-loft" : ""}`} role="status" aria-label={isLoftCharge ? "长传蓄力" : "射门蓄力"}>
            <span>{isLoftCharge ? "长传力度" : "射门力度"}</span>
            <div className="fb-charge-track">
              <div
                className={`fb-charge-fill${isLoftCharge ? " loft" : ""}${chargePercent >= 75 ? " high" : chargePercent >= 45 ? " mid" : ""}`}
                style={{ width: `${chargePercent}%` }}
              />
            </div>
          </div>
        )}

        {seat >= 0 && seat < 2 && !room.spectating && (
          <div className="fb-status-pill" data-fullscreen-protected="true">
            <span className="fb-attack-dir">{attackArrow}</span>
            <div className="fb-stamina" aria-label="体力">
              <span>{localPlayer?.exhausted ? "疲惫" : "体力"}</span>
              <div className="fb-stamina-track">
                <div className={staminaFillClass} style={{ width: `${staminaPercent}%` }} />
              </div>
            </div>
          </div>
        )}

        <TouchControls
          disabled={controlsDisabled}
          defending={defending}
          keeperHolding={keeperHolding}
          onMove={handleTouchMove}
          onButtons={handleTouchButtons}
        />
      </div>

      <div
        className={`fb-mobile-ticker${hasLiveBanner ? " is-live" : ""}`}
        role="status"
        aria-live="polite"
      >
        {mobileTickerText}
      </div>

      <footer className="fb-footer">
        <span className="fb-event-hint">{notice || hud.feed}</span>
      </footer>
    </div>
  );
}
