import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { BoardProps } from "../../../web/src/game-api/module";
import { useControllerCancel } from "../../../web/src/controllers/use-controller-cancel";
import { RuneInput } from "./input";
import { mediaEntry, mediaURL, playSound, prepareMedia, RUNE_COLORS, shardImage } from "./media";
import { OriginalMusic, SpiritWarnings, stoneSpriteIds, readAudioPreferences, saveAudioPreferences } from "./media-model";
import { createSequence, EventCursor, feedbackDuration, newSpiritIds } from "./presentation";
import type { PresentationStage, Stone, SwapAction, View } from "./types";
import { BitmapText } from "./BitmapText";
import { elasticProgress } from "./bitmap";
import { fallMoves, swapKeyframes } from "./motion";
import { beginPresentationClock, clearPresentationClock, extendPresentationClock, OperationScope, presentationScopeKey, PresentationTiming, previewSwap, reconcileSwap, resetSettledMotion, setSwapPreview, type OperationToken, type PresentationClock, type SwapPreview } from "./prediction";
import { Menu } from "./Menu";
import { spiritBirthMotion } from "./spirit-motion";

type Display = PresentationStage & { score: number; spirit: number };
type PendingEvent = { view: View };
type Timeline = { running: boolean; timer: ReturnType<typeof setTimeout> | null; queue: PendingEvent[]; generation: number };
type Feedback = { id: string; groups: number; combo: number; scoreDelta: number; spiritDelta: number };

const emptyStage = (data: View): Display => ({ kind: "settled", board: data.board, matched: [], groups: 0, combo: 0, scoreDelta: 0, spiritDelta: 0, durationMs: 0, score: data.score, spirit: data.spirit });
const tupleName = (groups: number) => ["", "", "Double!", "Triple!!", "Quadruple!!!", "Quintuple!!!!", "Sextuple!!!!!"][Math.min(groups, 6)];
const handledKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "PageUp", "End", "PageDown", "Enter", " ", "Escape"]);
const audioStorage: Pick<Storage, "getItem" | "setItem"> = { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) };

function FeedbackWord({ children, index, reduced }: { children: ReactNode; index: number; reduced: boolean }) {
  const element = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (reduced || !element.current) return;
    const frames = Array.from({ length: 61 }, (_, frame) => {
      const progress = elasticProgress(Math.round(frame * 10000 / 60));
      return { offset: frame / 60, transform: `translateX(-50%) translateY(${-50 * progress * 100 / 640}cqw) scale(${progress})` };
    });
    const animation = element.current.animate(frames, { duration: 1000, delay: index * 150, fill: "both" });
    return () => animation.cancel();
  }, [index, reduced]);
  return <span ref={element} className="rm-feedback-word" style={{ top: `${index * 60 * 100 / 640}cqw` }}>{children}</span>;
}

function MatchFeedback({ feedback, reduced }: { feedback: Feedback; reduced: boolean }) {
  const words: ReactNode[] = [];
  if (feedback.groups > 1) words.push(<BitmapText text={tupleName(feedback.groups)} scaleBasisPoints={10000} />);
  if (feedback.scoreDelta > 0) words.push(<BitmapText text={String(feedback.scoreDelta)} font="yellow" scaleBasisPoints={5000} />);
  if (feedback.combo > 1) words.push(<BitmapText text={`${feedback.combo - 1} Combo`} scaleBasisPoints={6500} />);
  if (feedback.spiritDelta > 0) words.push(<BitmapText text={`+${feedback.spiritDelta}`} scaleBasisPoints={5000} />);
  return <div className="rm-match-feedback" aria-live="polite">{words.map((word, index) => <FeedbackWord key={index} index={index} reduced={reduced}>{word}</FeedbackWord>)}</div>;
}

function StoneArt({ stone, index, frame, clearing, entering, newborn, columns, rows, kind, movement, reduced }: { stone: Stone; index: number; frame: number; clearing: boolean; entering: boolean; newborn: boolean; columns: number; rows: number; kind: PresentationStage["kind"]; movement?: { fromRow: number; durationMs: number }; reduced: boolean }) {
  const element = useRef<HTMLDivElement>(null);
  const bodyImage = useRef<HTMLImageElement>(null);
  const glyphImage = useRef<HTMLImageElement>(null);
  const haloImage = useRef<HTMLImageElement>(null);
  const previous = useRef({ column: index % columns, row: entering ? movement?.fromRow ?? -1 : Math.floor(index / columns) });
  const animation = useRef<Animation | null>(null);
  const matchingMotion = clearing && (kind === "match" || kind === "clear");
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const column = index % columns;
    const row = Math.floor(index / columns);
    let fromColumn = previous.current.column;
    let fromRow = previous.current.row;
    previous.current = { column, row };
    if (resetSettledMotion(kind, animation.current, node.dataset)) {
      animation.current = null;
      return;
    }
    if (fromColumn === column && fromRow === row) return;
    if (animation.current) {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(node).transform);
      fromColumn = matrix.m41 / node.getBoundingClientRect().width;
      fromRow = matrix.m42 / node.getBoundingClientRect().height;
      animation.current.cancel();
    } else if (kind === "fall" && movement) fromRow = movement.fromRow;
    const duration = reduced ? 1 : kind === "fall" ? movement?.durationMs ?? 150 : 160;
    const frames = kind === "fall" ? [{ transform: `translate(${fromColumn * 100}%, ${fromRow * 100}%)` }, { transform: `translate(${column * 100}%, ${row * 100}%)` }] : swapKeyframes(fromColumn, fromRow, column, row);
    const active = node.animate(frames, { duration, easing: "linear", fill: "both" });
    animation.current = active;
    node.dataset.runeMotion = kind;
    active.onfinish = () => {
      if (animation.current !== active) return;
      animation.current = null;
      delete node.dataset.runeMotion;
      active.cancel();
    };
  }, [index, columns, kind, reduced, entering, movement?.fromRow, movement?.durationMs]);
  useEffect(() => () => { animation.current?.cancel(); }, []);
  useLayoutEffect(() => {
    if (!matchingMotion || reduced || !bodyImage.current) return;
    const displacement = 2 * 5 * 100 / 640;
    const motion = bodyImage.current.animate([{ transform: "translateY(0)" }, { transform: `translateY(${displacement}cqw)` }, { transform: "translateY(0)" }], { duration: 68, iterations: 10, easing: "linear" });
    return () => motion.cancel();
  }, [matchingMotion, reduced]);
  useLayoutEffect(() => {
    if (!newborn || reduced) return;
    const layers = [["body", bodyImage.current], ["glyph", glyphImage.current], ["halo", haloImage.current]] as const;
    const actions: { node: HTMLImageElement; action: Animation }[] = [];
    for (const [layer, node] of layers) {
      if (!node) continue;
      const motion = spiritBirthMotion(layer);
      if (layer === "halo") node.style.transform = "scale(0.8)";
      const action = node.animate(motion.keyframes, { duration: motion.durationMs, delay: motion.delayMs, easing: "linear", fill: "forwards" });
      action.onfinish = () => { action.cancel(); node.style.transform = ""; };
      actions.push({ node, action });
    }
    return () => { for (const { node, action } of actions) { action.cancel(); node.style.transform = ""; } };
  }, [stone.id, newborn, reduced]);
  const position = {
    "--rm-column": index % columns,
    "--rm-row": Math.floor(index / columns),
    "--rm-columns": columns,
    "--rm-rows": rows,
  } as CSSProperties;
  const sprites = stoneSpriteIds(stone.color, stone.spirit ? stone.spiritLife : 0, stone.frozen, clearing && kind === "clear" ? frame : null);
  const sprite = mediaEntry(sprites.base);
  const halo = sprites.spirit ? `effect_${["y", "b", "g", "r", "m"][stone.color] ?? "y"}` : null;
  const overlayStyle = (id: string): CSSProperties => {
    const entry = mediaEntry(id);
    const width = entry.width ?? 104;
    const height = entry.height ?? 106;
    return { width: `${width * 100 / 104}%`, height: `${height * 100 / 106}%`, left: `${(52 - width / 2) * 100 / 104}%`, top: `${(54 - height / 2) * 100 / 106}%` };
  };
  return (
    <div ref={element} className={`rm-stone${stone.spirit ? " rm-stone-spirit" : ""}${stone.aura ? " rm-stone-aura" : ""}${clearing && kind === "clear" ? " rm-stone-clearing" : ""}${entering ? " rm-stone-entering" : ""}`} style={position} data-rune-id={stone.id}>
      <img ref={bodyImage} className="rm-stone-art" src={mediaURL(sprites.base)} alt="" draggable={false} style={{ width: `${(sprite.width ?? 104) * 100 / 104}%`, height: `${(sprite.height ?? 106) * 100 / 106}%` }} />
      {halo && <img ref={haloImage} className="rm-spirit-halo" src={mediaURL(halo)} style={overlayStyle(halo)} alt="" draggable={false} />}
      {sprites.spirit && <img ref={glyphImage} style={overlayStyle(sprites.spirit)} className={`rm-spirit-glyph${stone.spiritLife === 1 ? " rm-spirit-expiring" : ""}${newborn ? " rm-spirit-newborn" : ""}`} src={mediaURL(sprites.spirit)} alt="" draggable={false} />}
      {clearing && kind === "clear" && <>
        {Array.from({ length: 5 }, (_, shard) => <img key={shard} className="rm-shard" src={shardImage(stone.color, shard)} alt="" draggable={false} style={{ "--rm-shard-x": Math.round(Math.cos(shard * Math.PI * 2 / 5) * 140), "--rm-shard-y": Math.round(Math.sin(shard * Math.PI * 2 / 5) * 140) } as CSSProperties} />)}
      </>}
    </div>
  );
}

export function Board(props: BoardProps<View>) {
  const { room, data, act, command, busy, audio } = props;
  const latest = useRef(props);
  latest.current = props;
  const root = useRef<HTMLElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [input] = useState(() => new RuneInput());
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  const [ready, setReady] = useState(false);
  const [loadingError, setLoadingError] = useState("");
  const [notice, setNotice] = useState("");
  const [animating, setAnimating] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const scopeKey = presentationScopeKey(room, data, props.clock);
  const operations = useRef(new OperationScope(scopeKey));
  const actualDeadline = useRef<PresentationClock | null>(null);
  const [menu, setMenu] = useState(false);
  const [volumes, setVolumes] = useState(() => readAudioPreferences(audioStorage));
  const preview = useRef<SwapPreview | null>(null);
  const [clearFrame, setClearFrame] = useState(0);
  const [display, setDisplay] = useState<Display>(() => emptyStage(data));
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const feedbackTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [newborn, setNewborn] = useState(new Set<number>());
  const generationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warnings = useRef(new SpiritWarnings(data.spirit));
  const previousStones = useRef(new Set(data.board.map(stone => stone.id)));
  const previousBoard = useRef(display.board);
  const reduced = useRef(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const timeline = useRef<Timeline>({ running: false, timer: null, queue: [], generation: 0 });
  const cursor = useRef(new EventCursor(data.session, data.event.id));
  const session = useRef(data.session);
  const previousRevision = useRef(data.revision);
  const previousEvent = useRef(data.event.id);
  const music = useRef(new OriginalMusic());
  const playSerial = useRef(0);
  const canOwnCommand = ready && !busy && !pending && !animating && !room.spectating && room.you === 0 && !room.seats[0]?.autoPlay && !room.seats[0]?.bot && room.status === "playing" && !room.game?.paused;
  const canCommand = canOwnCommand && !menu;
  const manual = canCommand && data.phase === "playing";

  useLayoutEffect(() => { previousStones.current = new Set(display.board.map(stone => stone.id)); previousBoard.current = display.board; }, [display.board]);

  const release = () => {
    input.cancel();
    redraw();
  };
  useControllerCancel(root, release);

  useLayoutEffect(() => {
    input.sync({ session: data.session, revision: data.revision, columns: data.columns, rows: data.rows, playable: manual, frozen: data.board.flatMap((stone, index) => stone.frozen ? [index] : []) });
    redraw();
  }, [input, data.session, data.revision, data.columns, data.rows, manual]);

  useEffect(() => {
    const cancel = () => release();
    const hidden = () => { if (document.hidden) cancel(); };
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [input]);

  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => { reduced.current = preference.matches; redraw(); };
    preference.addEventListener("change", change);
    return () => { preference.removeEventListener("change", change); };
  }, []);

  useEffect(() => {
    setClearFrame(0);
    if (display.kind !== "clear" || reduced.current) return;
    const start = Math.round(performance.now());
    const timer = setInterval(() => setClearFrame(Math.min(10, Math.floor((Math.round(performance.now()) - start) * 11 / 350))), 16);
    return () => clearInterval(timer);
  }, [display.kind, display.combo]);

  useEffect(() => {
    const signal = warnings.current.observe(display.spirit);
    if (ready && signal.sound) playSound(audio, "wavWarningHeart", `${data.session}:${data.event.id}:warning:${display.spirit}`);
  }, [audio, ready, data.session, data.event.id, display.spirit]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoadingError("");
    const prepare = async () => {
      await prepareMedia(audio, (loaded, total) => latest.current.onLoadProgress?.(Math.floor(loaded * 100 / total), "准备初代画面与音效", { loaded, total }), controller.signal);
      if (!active) return;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      if (!active) return;
      setReady(true);
      latest.current.onReady?.();
    };
    void prepare().catch(error => {
      if (!active || controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : "初代资源加载失败";
      setLoadingError(message);
      latest.current.onLoadError?.(message);
    });
    return () => { active = false; controller.abort(); };
  }, [audio]);

  const stopTimeline = () => {
    preview.current = null;
    setSwapPreview(null);
    if (actualDeadline.current) clearPresentationClock(actualDeadline.current);
    actualDeadline.current = null;
    if (timeline.current.timer !== null) clearTimeout(timeline.current.timer);
    timeline.current.timer = null;
    timeline.current.running = false;
    timeline.current.queue = [];
    timeline.current.generation += 1;
    for (const timer of feedbackTimers.current) clearTimeout(timer);
    feedbackTimers.current.clear();
    setFeedback([]);
    if (generationTimer.current !== null) clearTimeout(generationTimer.current);
    generationTimer.current = null;
    setNewborn(new Set());
    setAnimating(false);
  };

  const resetAuthority = (next: View) => {
    stopTimeline();
    pendingRef.current = false;
    setPending(false);
    input.cancel();
    session.current = next.session;
    cursor.current = new EventCursor(next.session, next.event.id);
    warnings.current = new SpiritWarnings(next.spirit);
    previousRevision.current = next.revision;
    previousEvent.current = next.event.id;
    setDisplay(emptyStage(next));
    setMenu(false);
    setNotice("");
  };

  useLayoutEffect(() => {
    if (operations.current.sync(scopeKey)) resetAuthority(data);
  }, [scopeKey]);

  const drain = () => {
    const state = timeline.current;
    if (state.running || !state.queue.length) return;
    state.running = true;
    setAnimating(true);
    release();
    const next = state.queue.shift()!;
    const event = next.view.event;
    const predicted = reconcileSwap(preview.current, next.view, Math.round(performance.now()));
    const stages = createSequence(event, next.view.board, reduced.current);
    if (predicted.accepted) stages.shift();
    preview.current = null;
    setSwapPreview(null);
    const born = newSpiritIds(event, next.view.board);
    const timing = new PresentationTiming(stages.reduce((sum, stage) => sum + stage.durationMs, predicted.waitMs), born.length ? reduced.current ? 1 : 700 : 0, next.view.phase !== "playing");
    const live = beginPresentationClock(scopeKey, timing.beginStage(Math.round(performance.now()), predicted.waitMs));
    actualDeadline.current = live;
    const ownerGeneration = operations.current.generation;
    const run = ++state.generation;
    const current = () => operations.current.generation === ownerGeneration && state.generation === run;
    const defer = (until: number, continuation: () => void) => {
      if (!current()) return;
      const remaining = Math.max(0, until - Math.round(performance.now()));
      if (remaining > 0) state.timer = setTimeout(() => defer(until, continuation), remaining);
      else {
        state.timer = null;
        continuation();
      }
    };
    let currentScore = next.view.score - event.frames.reduce((sum, frame) => sum + frame.scoreDelta, 0);
    let currentSpirit = next.view.spirit - event.frames.reduce((sum, frame) => sum + frame.spiritDelta, 0);
    let index = 0;
    const advance = () => {
      if (!current()) return;
      const stage = stages[index++];
      timing.beginStage(Math.round(performance.now()), stage.durationMs, stage.kind === "clear" ? feedbackDuration(stage) : 0);
      extendPresentationClock(live, timing.deadline);
      currentScore += stage.scoreDelta;
      currentSpirit += stage.spiritDelta;
      setDisplay({ ...stage, score: currentScore, spirit: currentSpirit });
      const identity = `${next.view.session}:${event.id}:${index}`;
      const port = latest.current.audio;
      if (stage.kind === "swap") playSound(port, "wavRuneChange", `${identity}:swap`);
      if (stage.kind === "clear") {
        const message = { id: identity, groups: stage.groups, combo: stage.combo, scoreDelta: stage.scoreDelta, spiritDelta: stage.spiritDelta };
        setFeedback(previous => [...previous, message]);
        const timer = setTimeout(() => {
          feedbackTimers.current.delete(timer);
          if (operations.current.generation !== ownerGeneration) return;
          setFeedback(previous => previous.filter(item => item.id !== identity));
        }, feedbackDuration(stage));
        feedbackTimers.current.add(timer);
        playSound(port, "wavMatched", `${identity}:match`);
        if (stage.combo > 1) playSound(port, `wavCombo_${String(Math.min(stage.combo - 1, 7)).padStart(2, "0")}`, `${identity}:combo`);
        if (stage.groups > 1) playSound(port, `wavCross_${String(Math.min(stage.groups, 6)).padStart(2, "0")}`, `${identity}:tuple`);
        if (stage.spiritDelta > 0) playSound(port, "wavSpiritAdd", `${identity}:spirit`);
      }
      if (stage.kind === "fall") playSound(port, "wavRuneDrop", `${identity}:drop`);
      if (stage.kind === "settled") {
        if (born.length) {
          setNewborn(new Set(born));
          generationTimer.current = setTimeout(() => {
            if (!current()) return;
            generationTimer.current = null;
            playSound(latest.current.audio, "wavGatherSpirit", `${identity}:generate-spirit`);
            generationTimer.current = setTimeout(() => {
              if (!current()) return;
              generationTimer.current = null;
              setNewborn(new Set());
            }, reduced.current ? 0 : 50);
          }, reduced.current ? 1 : 650);
        }
        setDisplay(emptyStage(next.view));
        const finish = () => {
          if (!current()) return;
          if (event.kind === "hint") playSound(port, "wavHint", `${identity}:hint`);
          if (event.kind === "tool") playSound(port, "wavItemUse", `${identity}:tool`);
          if (event.storm) playSound(port, event.frozen.length ? "wavPenaltyIce" : "wavPenaltyBell", `${identity}:storm`);
          if (next.view.phase !== "playing") playSound(port, next.view.phase === "won" ? "wavLevelClear" : "wavLevelFailed", `${identity}:result`);
          if (event.kind === "retry") playSound(port, "wavLevelGo", `${identity}:retry`);
          if (generationTimer.current !== null) clearTimeout(generationTimer.current);
          generationTimer.current = null;
          setNewborn(new Set());
          clearPresentationClock(live);
          if (actualDeadline.current === live) actualDeadline.current = null;
          state.running = false;
          state.timer = null;
          setAnimating(false);
          drain();
        };
        defer(timing.deadline, finish);
      } else defer(timing.stageEndAt, advance);
    };
    if (predicted.waitMs > 0) defer(timing.stageEndAt, advance);
    else advance();
  };

  useEffect(() => {
    if (session.current !== data.session) {
      operations.current.invalidate();
      resetAuthority(data);
      return;
    }
    if (previousEvent.current === data.event.id) {
      if (!preview.current && !timeline.current.running && !timeline.current.queue.length && previousRevision.current !== data.revision) setDisplay(emptyStage(data));
      previousRevision.current = data.revision;
      return;
    }
    previousEvent.current = data.event.id;
    previousRevision.current = data.revision;
    if (!cursor.current.observe(data.session, data.event.id)) {
      operations.current.invalidate();
      resetAuthority(data);
      return;
    }
    timeline.current.queue.push({ view: data });
    drain();
  }, [data.session, data.revision, data.event.id]);

  useEffect(() => {
    if (!ready) return;
    music.current.update({ session: data.session, lives: data.lives, phase: timeline.current.running ? "playing" : data.phase }, audio, mediaURL("Music_02"), volumes.musicVolumeBasisPoints);
  }, [audio, ready, data.session, data.lives, data.phase, animating, volumes.musicVolumeBasisPoints]);

  useEffect(() => {
    audio.volumeGroup("runemaster-effects", volumes.effectVolumeBasisPoints);
    saveAudioPreferences(audioStorage, volumes);
  }, [audio, volumes]);

  useEffect(() => () => {
    operations.current.invalidate();
    preview.current = null;
    setSwapPreview(null);
    if (actualDeadline.current) clearPresentationClock(actualDeadline.current);
    actualDeadline.current = null;
    timeline.current.generation += 1;
    if (timeline.current.timer !== null) clearTimeout(timeline.current.timer);
    timeline.current.queue = [];
    for (const timer of feedbackTimers.current) clearTimeout(timer);
    feedbackTimers.current.clear();
    if (generationTimer.current !== null) clearTimeout(generationTimer.current);
    audio.stop();
  }, [audio]);

  const afterPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

  const rollback = (expected: SwapPreview, message: string, token: OperationToken) => {
    if (!operations.current.owns(token) || preview.current !== expected) return;
    preview.current = null;
    setSwapPreview(null);
    setNotice(message);
    setDisplay({ ...emptyStage(latest.current.data), kind: "swap" });
    const state = timeline.current;
    state.running = true;
    const run = ++state.generation;
    const ownerGeneration = operations.current.generation;
    const until = Math.round(performance.now()) + (reduced.current ? 1 : 160);
    const live = beginPresentationClock(scopeKey, until);
    actualDeadline.current = live;
    const finish = () => {
      if (operations.current.generation !== ownerGeneration || state.generation !== run) return;
      const remaining = Math.max(0, until - Math.round(performance.now()));
      if (remaining > 0) {
        state.timer = setTimeout(finish, remaining);
        return;
      }
      clearPresentationClock(live);
      if (actualDeadline.current === live) actualDeadline.current = null;
      state.running = false;
      state.timer = null;
      setAnimating(false);
      drain();
    };
    state.timer = setTimeout(finish, reduced.current ? 1 : 160);
  };

  const send = (action: SwapAction | Record<string, unknown> | null) => {
    redraw();
    if (!action || pendingRef.current) return;
    const retryCommand = action.type === "retry" || action.type === "giveup";
    if (retryCommand ? !canCommand || data.phase !== "retry" : !manual) return;
    const token = operations.current.begin();
    pendingRef.current = true;
    setPending(true);
    setNotice("");
    release();
    const predicted = action.type === "swap" ? previewSwap(data, action as SwapAction, Math.round(performance.now()), reduced.current) : null;
    if (predicted) {
      preview.current = predicted;
      setSwapPreview(predicted);
      setDisplay({ ...emptyStage(data), kind: "swap", board: predicted.board });
      setAnimating(true);
      playSound(audio, "wavRuneChange", `${data.session}:${data.revision + 1}:preview-swap`);
    }
    void act(action).then(async () => {
      if (!predicted || !operations.current.owns(token)) return;
      await afterPaint();
      if (!operations.current.owns(token)) return;
      rollback(predicted, "交换未被接受，请重试", token);
    }).catch(error => {
      if (!operations.current.owns(token)) return;
      const message = error instanceof Error ? error.message : "操作未能提交";
      if (predicted) rollback(predicted, message, token);
      else setNotice(message);
    }).finally(() => {
      if (!operations.current.finish(token)) return;
      pendingRef.current = false;
      setPending(false);
    });
  };

  const restart = async () => {
    if (!canOwnCommand || !["playing", "retry"].includes(data.phase) || pendingRef.current) return;
    const token = operations.current.begin();
    pendingRef.current = true;
    setPending(true);
    setNotice("");
    try {
      await act({ type: "restart", session: data.session, revision: data.revision });
      if (!operations.current.owns(token)) return;
      await afterPaint();
      if (!operations.current.owns(token)) return;
      if (latest.current.data.session === data.session) throw new Error("未能重新开始，请重试");
    } catch (error) {
      if (operations.current.owns(token)) throw error;
    } finally {
      if (operations.current.finish(token)) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  };

  const save = async () => {
    if (!canOwnCommand || !room.supportsSave || pendingRef.current) return;
    const token = operations.current.begin();
    pendingRef.current = true;
    setPending(true);
    try {
      await command("save");
      if (!operations.current.owns(token)) return;
      await afterPaint();
      if (!operations.current.owns(token)) return;
      if (root.current?.isConnected) throw new Error("未能保存，请重试");
    } catch (error) {
      if (operations.current.owns(token)) throw error;
    } finally {
      if (operations.current.finish(token)) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  };

  const begin = (event: PointerEvent<HTMLButtonElement>, index: number) => {
    if (event.button !== 0 || !manual || pendingRef.current) return;
    if (!input.begin(event.pointerId, index, event.clientX, event.clientY)) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    playSerial.current += 1;
    playSound(audio, "wavRuneSelect", `${data.session}:select:${playSerial.current}`);
    redraw();
  };

  const move = (event: PointerEvent<HTMLDivElement>) => {
    const rect = grid.current?.getBoundingClientRect();
    if (!rect || !manual || pendingRef.current) return;
    const action = input.move(event.pointerId, event.clientX, event.clientY, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    if (action) send(action);
  };

  const end = (event: PointerEvent<HTMLDivElement>) => {
    const rect = grid.current?.getBoundingClientRect();
    if (!rect) { release(); return; }
    const result = input.end(event.pointerId, event.clientX, event.clientY, { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) });
    send(result);
  };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!handledKeys.has(event.key)) return;
    event.preventDefault();
    const action = input.key(event.key);
    grid.current?.querySelector<HTMLButtonElement>(`[data-runemaster-cell="${input.focus}"]`)?.focus({ preventScroll: true });
    send(action);
  };

  const showMenu = (open: boolean) => {
    release();
    setMenu(open);
    setNotice("");
    if (!open) requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-runemaster-cell="${input.focus}"]`)?.focus({ preventScroll: true }));
  };

  const movements = display.kind === "fall" ? fallMoves(previousBoard.current, display.board, data.columns) : new Map<number, { fromRow: number; durationMs: number }>();
  const matched = useMemo(() => new Set(display.matched), [display.matched]);
  const hint = new Set(data.hint);
  const tools = Object.entries(data.tools).filter(([, count]) => count > 0).slice(0, 3);
  const art = (id: string) => ({ backgroundImage: `url("${mediaURL(id)}")` });
  const scorePercent = Math.min(100, Math.floor(display.score * 100 / Math.max(1, data.target)));
  const interactMusic = () => {
    if (!ready) return;
    music.current.update({ session: data.session, lives: data.lives, phase: timeline.current.running ? "playing" : data.phase }, audio, mediaURL("Music_02"), volumes.musicVolumeBasisPoints);
  };
  return (
    <section ref={root} className="runemaster-board" data-runemaster-phase={data.phase} data-runemaster-ready={ready ? "true" : "false"} data-runemaster-animating={animating ? "true" : "false"} data-runemaster-predicting={preview.current ? "true" : "false"} data-game-controls="runemaster" aria-label="RuneMaster Puzzle" onPointerDownCapture={event => { if (event.isTrusted) interactMusic(); }} onKeyDownCapture={event => { if (event.isTrusted) interactMusic(); }}>
      <div className="rm-stage" style={art("in_game_ui_bg")}>
        <header className="rm-hud" style={art("in_game_ui_score")} data-fullscreen-protected>
          <span className={`rm-spirit-number${display.spirit <= 3 && data.phase === "playing" ? " rm-spirit-warning" : ""}`} aria-label={`灵力 ${display.spirit}`} data-runemaster-spirit><BitmapText text={String(display.spirit)} font="spirit" scaleBasisPoints={6500} /></span>
          <div className="rm-score-fill" style={{ width: `${scorePercent * 70 / 100}%`, ...art("in_game_ui_exp_bar") }} />
          <span className="rm-score-number" data-runemaster-score>SCORE {display.score}/{data.target}</span>
          <div className="rm-storm-gauge" aria-label={`冰风暴进度 ${data.moves % 50}/50`}>
            {Array.from({ length: 4 }, (_, index) => <span key={index} className={Math.floor(data.moves % 50 / 10) > index ? "rm-storm-full" : ""} />)}
          </div>
          <span className="rm-stage-number">STAGE I-1</span>
          <img className="rm-mode-label" src={mediaURL(`${data.difficulty ?? "easy"}_font`)} alt={(data.difficulty ?? "easy").toUpperCase()} draggable={false} />
        </header>
        <div className="rm-lives" aria-label={`剩余生命 ${data.lives}`} data-runemaster-lives>
          {Array.from({ length: data.lives }, (_, index) => <img key={index} src={mediaURL("life")} alt="" draggable={false} />)}
        </div>
        <div className={`rm-field${display.kind === "match" ? " rm-field-matching" : ""}${display.kind === "clear" ? " rm-field-clearing" : ""}${display.kind === "fall" ? " rm-field-falling" : ""}`} style={{ "--rm-fall-ms": `${display.kind === "fall" ? display.durationMs : 150}ms` } as CSSProperties}>
          <div className="rm-stones" aria-hidden="true">
            {display.board.map((stone, index) => <StoneArt key={stone.id} stone={stone} index={index} frame={clearFrame} clearing={matched.has(index)} entering={display.kind === "fall" && !previousStones.current.has(stone.id)} newborn={newborn.has(stone.id)} columns={data.columns} rows={data.rows} kind={display.kind} movement={movements.get(stone.id)} reduced={reduced.current} />)}
          </div>
          <div ref={grid} className="rm-grid" role="grid" aria-label="符石棋盘" style={{ gridTemplateColumns: `repeat(${data.columns}, 1fr)`, gridTemplateRows: `repeat(${data.rows}, 1fr)` }} onPointerMove={move} onPointerUp={end} onPointerCancel={event => { input.cancelPointer(event.pointerId); redraw(); }} onLostPointerCapture={event => { input.cancelPointer(event.pointerId); redraw(); }} onKeyDown={key} onContextMenu={event => event.preventDefault()}>
            {display.board.map((stone, index) => <button key={index} type="button" role="gridcell" className={`rm-cell${input.selected === index ? " rm-cell-selected" : ""}${hint.has(index) ? " rm-cell-hint" : ""}${matched.has(index) ? " rm-cell-matched" : ""}`} data-runemaster-cell={index} data-rune-color={stone.color} aria-label={`第${Math.floor(index / data.columns) + 1}行第${index % data.columns + 1}列 ${RUNE_COLORS[stone.color] ?? ""}色符石${stone.spirit ? " 发光灵力" : ""}`} aria-selected={input.selected === index} aria-disabled={!manual} tabIndex={input.focus === index ? 0 : -1} onPointerDown={event => begin(event, index)} onClick={event => { if (event.detail === 0) send(input.select(index)); }}>
              {input.selected === index && <img className="rm-selection" src={mediaURL("select")} alt="" draggable={false} />}
              {hint.has(index) && <img className="rm-hint-point" src={mediaURL("hint_point")} alt="" draggable={false} />}
            </button>)}
          </div>
          {feedback.map(message => <MatchFeedback key={message.id} feedback={message} reduced={reduced.current} />)}
        </div>
        <div className="rm-footer-art" />
        <button type="button" className="rm-game-button rm-hint-button" style={art("in_game_ui_hint")} aria-label="提示" disabled={!manual} onClick={() => send({ type: "hint", session: data.session, revision: data.revision })} />
        <div className="rm-tools" data-fullscreen-protected>
          {Array.from({ length: 3 }, (_, index) => {
            const tool = tools[index];
            return <button key={index} type="button" className="rm-tool-button" disabled={!manual || !tool} aria-label={tool ? `道具 ${tool[0]}，剩余 ${tool[1]}` : "空道具栏"} onClick={() => tool && send({ type: "tool", session: data.session, revision: data.revision, tool: tool[0] })}>
              {tool && <><img src={mediaURL(`citem${index + 1}_on`)} alt="" draggable={false} /><span>{tool[1]}</span></>}
            </button>;
          })}
        </div>
        <button type="button" className="rm-game-button rm-menu-button" style={art("in_game_ui_menu")} aria-label="游戏菜单" disabled={!ready || animating || pending} onClick={() => showMenu(true)}>MENU</button>
        {!ready && !loadingError && <div className="rm-resource-wait" role="status">准备原版资源…</div>}
        {(loadingError || notice && !menu) && <div className="rm-error" role="alert">{loadingError || notice}</div>}
        {!animating && (data.phase === "won" || data.phase === "lost") && <div className="rm-finish" role="status" data-fullscreen-protected>
          <img src={mediaURL(data.phase === "won" ? "result_stage_clear" : "result_game_over")} alt={data.phase === "won" ? "挑战完成" : "灵力耗尽"} draggable={false} />
          <span>{data.score} / {data.target}</span>
        </div>}
        {!animating && data.phase === "retry" && <section className="rm-retry" role="dialog" aria-label="灵力耗尽" data-fullscreen-protected>
          <img className="rm-no-spirit" src={mediaURL("no_spirit")} alt="No Spirit" draggable={false} />
          <button type="button" className="rm-panel-button" aria-label="继续挑战" disabled={!canCommand} onClick={() => send({ type: "retry", session: data.session, revision: data.revision })}>继续（剩余 {data.lives} 次）</button>
          <button type="button" className="rm-panel-button" aria-label="结束挑战" disabled={!canCommand} onClick={() => send({ type: "giveup", session: data.session, revision: data.revision })}>结束挑战</button>
        </section>}
        {menu && <Menu busy={busy || pending || animating} canRestart={canOwnCommand && ["playing", "retry"].includes(data.phase)} canSave={canOwnCommand && !!room.supportsSave} musicVolumeBasisPoints={volumes.musicVolumeBasisPoints} effectVolumeBasisPoints={volumes.effectVolumeBasisPoints} panelImage={mediaURL("common_popup_bg")} buttonImage={mediaURL("ui_button")} notice={notice} onContinue={() => showMenu(false)} onRestart={restart} onSave={save} onMusicVolume={musicVolumeBasisPoints => setVolumes(previous => ({ ...previous, musicVolumeBasisPoints }))} onEffectVolume={effectVolumeBasisPoints => {
          audio.volumeGroup("runemaster-effects", effectVolumeBasisPoints);
          setVolumes(previous => ({ ...previous, effectVolumeBasisPoints }));
          playSerial.current += 1;
          playSound(audio, "wavRuneSelect", `${data.session}:volume:${playSerial.current}`);
        }} rules={<>
          <p>与八方向相邻符石交换，每次消耗一点灵力。横、竖、斜向四颗同色符石成线即可消除，允许提前布局。</p>
          <p>同色多线获得 Double、Triple，下落形成 Combo。消除发光符石恢复灵力，在灵力耗尽前达到本房间的 {data.target} 分目标。</p>
          <p>本局难度 {(data.difficulty ?? "easy").toUpperCase()}，初始灵力 {data.initialSpirit ?? 15}，继续机会 {data.continueLimit ?? 3} 次。重新开始保留目标与难度；保存退出后可在本游戏大厅续玩。</p>
          <p>鼠标、触屏拖动或依次点击。方向键移动，Enter 确认，Home、Page Up、End、Page Down 移向斜角，Escape 取消。HINT 提示免费。</p>
        </>} />}
      </div>
    </section>
  );
}
