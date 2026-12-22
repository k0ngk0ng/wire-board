import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { BoardProps } from "../../../web/src/game-api/module";
import { useControllerCancel } from "../../../web/src/controllers/use-controller-cancel";
import { RuneInput } from "./input";
import { availableImage, mediaEntry, mediaURL, playSound, prepareMedia, RUNE_COLORS, shardImage } from "./media";
import { OriginalMusic, SpiritWarnings, stoneSpriteIds } from "./media-model";
import { createSequence, EventCursor, feedbackDuration, newSpiritIds, presentationDuration } from "./presentation";
import type { PresentationStage, Stone, SwapAction, View } from "./types";
import { BitmapText } from "./BitmapText";
import { elasticProgress } from "./bitmap";

type Display = PresentationStage & { score: number; spirit: number };
type PendingEvent = { view: View };
type Timeline = { running: boolean; timer: ReturnType<typeof setTimeout> | null; queue: PendingEvent[] };
type Feedback = { id: string; groups: number; combo: number; scoreDelta: number; spiritDelta: number };

const emptyStage = (data: View): Display => ({ kind: "settled", board: data.board, matched: [], groups: 0, combo: 0, scoreDelta: 0, spiritDelta: 0, durationMs: 0, score: data.score, spirit: data.spirit });
const tupleName = (groups: number) => ["", "", "Double!", "Triple!!", "Quadruple!!!", "Quintuple!!!!", "Sextuple!!!!!"][Math.min(groups, 6)];
const handledKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "PageUp", "End", "PageDown", "Enter", " ", "Escape"]);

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

function StoneArt({ stone, index, frame, clearing, entering, newborn, columns, rows }: { stone: Stone; index: number; frame: number; clearing: boolean; entering: boolean; newborn: boolean; columns: number; rows: number }) {
  const position = {
    "--rm-column": index % columns,
    "--rm-row": Math.floor(index / columns),
    "--rm-columns": columns,
    "--rm-rows": rows,
  } as CSSProperties;
  const sprites = stoneSpriteIds(stone.color, stone.spirit ? stone.spiritLife : 0, stone.frozen, clearing ? frame : null);
  const sprite = mediaEntry(sprites.base);
  return (
    <div className={`rm-stone${stone.spirit ? " rm-stone-spirit" : ""}${stone.aura ? " rm-stone-aura" : ""}${clearing ? " rm-stone-clearing" : ""}${entering ? " rm-stone-entering" : ""}`} style={position} data-rune-id={stone.id}>
      <img className="rm-stone-art" src={mediaURL(sprites.base)} alt="" draggable={false} style={{ width: `${(sprite.width ?? 104) * 100 / 104}%`, height: `${(sprite.height ?? 106) * 100 / 106}%` }} />
      {sprites.spirit && <img className={`rm-spirit-glyph${stone.spiritLife === 1 ? " rm-spirit-expiring" : ""}${newborn ? " rm-spirit-newborn" : ""}`} src={mediaURL(sprites.spirit)} alt="" draggable={false} />}
      {clearing && <>
        {Array.from({ length: 5 }, (_, shard) => <img key={shard} className="rm-shard" src={shardImage(stone.color, shard)} alt="" draggable={false} style={{ "--rm-shard-x": Math.round(Math.cos(shard * Math.PI * 2 / 5) * 140), "--rm-shard-y": Math.round(Math.sin(shard * Math.PI * 2 / 5) * 140) } as CSSProperties} />)}
      </>}
    </div>
  );
}

export function Board(props: BoardProps<View>) {
  const { room, data, act, busy, audio } = props;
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
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [clearFrame, setClearFrame] = useState(0);
  const [display, setDisplay] = useState<Display>(() => emptyStage(data));
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const feedbackTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [newborn, setNewborn] = useState(new Set<number>());
  const generationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warnings = useRef(new SpiritWarnings(data.spirit));
  const previousStones = useRef(new Set(data.board.map(stone => stone.id)));
  const reduced = useRef(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const timeline = useRef<Timeline>({ running: false, timer: null, queue: [] });
  const cursor = useRef(new EventCursor(data.session, data.event.id));
  const session = useRef(data.session);
  const previousRevision = useRef(data.revision);
  const previousEvent = useRef(data.event.id);
  const music = useRef(new OriginalMusic());
  const playSerial = useRef(0);
  const canCommand = ready && !busy && !pending && !animating && !menu && !room.spectating && room.you === 0 && !room.seats[0]?.autoPlay && !room.seats[0]?.bot && room.status === "playing" && !room.game?.paused;
  const manual = canCommand && data.phase === "playing";

  useLayoutEffect(() => { previousStones.current = new Set(display.board.map(stone => stone.id)); }, [display.board]);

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
    const change = () => { reduced.current = preference.matches; };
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
    if (timeline.current.timer !== null) clearTimeout(timeline.current.timer);
    timeline.current.timer = null;
    timeline.current.running = false;
    timeline.current.queue = [];
    for (const timer of feedbackTimers.current) clearTimeout(timer);
    feedbackTimers.current.clear();
    setFeedback([]);
    if (generationTimer.current !== null) clearTimeout(generationTimer.current);
    generationTimer.current = null;
    setNewborn(new Set());
    setAnimating(false);
  };

  const drain = () => {
    const state = timeline.current;
    if (state.running || !state.queue.length) return;
    state.running = true;
    setAnimating(true);
    release();
    const next = state.queue.shift()!;
    const event = next.view.event;
    const stages = createSequence(event, next.view.board, reduced.current);
    const finishAt = Math.round(performance.now()) + presentationDuration(event, next.view.board, reduced.current, next.view.phase !== "playing");
    let currentScore = next.view.score - event.frames.reduce((sum, frame) => sum + frame.scoreDelta, 0);
    let currentSpirit = next.view.spirit - event.frames.reduce((sum, frame) => sum + frame.spiritDelta, 0);
    let index = 0;
    const advance = () => {
      const stage = stages[index++];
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
        const born = newSpiritIds(event, next.view.board);
        if (born.length) {
          setNewborn(new Set(born));
          generationTimer.current = setTimeout(() => {
            generationTimer.current = null;
            setNewborn(new Set());
            playSound(latest.current.audio, "wavGatherSpirit", `${identity}:generate-spirit`);
          }, reduced.current ? 1 : 650);
        }
        setDisplay(emptyStage(next.view));
        const finish = () => {
          if (event.kind === "hint") playSound(port, "wavHint", `${identity}:hint`);
          if (event.kind === "tool") playSound(port, "wavItemUse", `${identity}:tool`);
          if (event.storm) playSound(port, event.frozen.length ? "wavPenaltyIce" : "wavPenaltyBell", `${identity}:storm`);
          if (next.view.phase !== "playing") playSound(port, next.view.phase === "won" ? "wavLevelClear" : "wavLevelFailed", `${identity}:result`);
          if (event.kind === "retry") playSound(port, "wavLevelGo", `${identity}:retry`);
          state.running = false;
          state.timer = null;
          setAnimating(false);
          drain();
        };
        const remaining = Math.max(0, finishAt - Math.round(performance.now()));
        if (remaining > 0) state.timer = setTimeout(finish, remaining);
        else finish();
      } else state.timer = setTimeout(advance, stage.durationMs);
    };
    advance();
  };

  useEffect(() => {
    if (session.current !== data.session) {
      stopTimeline();
      session.current = data.session;
      cursor.current = new EventCursor(data.session, data.event.id);
      warnings.current = new SpiritWarnings(data.spirit);
      setDisplay(emptyStage(data));
      previousRevision.current = data.revision;
      previousEvent.current = data.event.id;
      setMenu(false);
      setHelp(false);
      return;
    }
    if (previousEvent.current === data.event.id) {
      if (!timeline.current.running && !timeline.current.queue.length && previousRevision.current !== data.revision) setDisplay(emptyStage(data));
      previousRevision.current = data.revision;
      return;
    }
    previousEvent.current = data.event.id;
    previousRevision.current = data.revision;
    if (!cursor.current.observe(data.session, data.event.id)) {
      stopTimeline();
      setDisplay(emptyStage(data));
      return;
    }
    timeline.current.queue.push({ view: data });
    drain();
  }, [data.session, data.revision, data.event.id]);

  useEffect(() => {
    if (!ready) return;
    music.current.update({ session: data.session, lives: data.lives, phase: timeline.current.running ? "playing" : data.phase }, audio, mediaURL("Music_02"));
  }, [audio, ready, data.session, data.lives, data.phase, animating]);

  useEffect(() => () => {
    if (timeline.current.timer !== null) clearTimeout(timeline.current.timer);
    timeline.current.queue = [];
    for (const timer of feedbackTimers.current) clearTimeout(timer);
    feedbackTimers.current.clear();
    if (generationTimer.current !== null) clearTimeout(generationTimer.current);
    audio.stop();
  }, [audio]);

  const send = (action: SwapAction | Record<string, unknown> | null) => {
    redraw();
    if (!action || pendingRef.current) return;
    const retryCommand = action.type === "retry" || action.type === "giveup";
    if (retryCommand ? !canCommand || data.phase !== "retry" : !manual) return;
    pendingRef.current = true;
    setPending(true);
    setNotice("");
    release();
    void act(action).catch(error => setNotice(error instanceof Error ? error.message : "操作未能提交")).finally(() => {
      pendingRef.current = false;
      setPending(false);
    });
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
    setHelp(false);
    if (open) audio.pause();
    else {
      void audio.resume();
      requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-runemaster-cell="${input.focus}"]`)?.focus({ preventScroll: true }));
    }
  };

  const matched = useMemo(() => new Set(display.matched), [display.matched]);
  const hint = new Set(data.hint);
  const tools = Object.entries(data.tools).filter(([, count]) => count > 0).slice(0, 3);
  const art = (id: string) => ({ backgroundImage: `url("${mediaURL(id)}")` });
  const scorePercent = Math.min(100, Math.floor(display.score * 100 / Math.max(1, data.target)));
  return (
    <section ref={root} className="runemaster-board" data-runemaster-phase={data.phase} data-runemaster-ready={ready ? "true" : "false"} data-runemaster-animating={animating ? "true" : "false"} data-game-controls="runemaster" aria-label="RuneMaster Puzzle">
      <div className="rm-stage" style={art("in_game_ui_bg")}>
        <header className="rm-hud" style={art("in_game_ui_score")} data-fullscreen-protected>
          <span className={`rm-spirit-number${display.spirit <= 3 && data.phase === "playing" ? " rm-spirit-warning" : ""}`} aria-label={`灵力 ${display.spirit}`} data-runemaster-spirit><BitmapText text={String(display.spirit)} font="spirit" scaleBasisPoints={6500} /></span>
          <div className="rm-score-fill" style={{ width: `${scorePercent * 70 / 100}%`, ...art("in_game_ui_exp_bar") }} />
          <span className="rm-score-number" data-runemaster-score>SCORE {display.score}/{data.target}</span>
          <div className="rm-storm-gauge" aria-label={`冰风暴进度 ${data.moves % 50}/50`}>
            {Array.from({ length: 4 }, (_, index) => <span key={index} className={Math.floor(data.moves % 50 / 10) > index ? "rm-storm-full" : ""} />)}
          </div>
          <span className="rm-stage-number">STAGE I-1</span>
          <img className="rm-mode-label" src={mediaURL("easy_font")} alt="EASY" draggable={false} />
        </header>
        <div className="rm-lives" aria-label={`剩余生命 ${data.lives}`} data-runemaster-lives>
          {Array.from({ length: data.lives }, (_, index) => <img key={index} src={mediaURL("life")} alt="" draggable={false} />)}
        </div>
        <div className={`rm-field${display.kind === "clear" ? " rm-field-clearing" : ""}${display.kind === "fall" ? " rm-field-falling" : ""}`} style={{ "--rm-fall-ms": `${display.kind === "fall" ? display.durationMs : 150}ms` } as CSSProperties}>
          <div className="rm-stones" aria-hidden="true">
            {display.board.map((stone, index) => <StoneArt key={stone.id} stone={stone} index={index} frame={clearFrame} clearing={matched.has(index)} entering={display.kind === "fall" && !previousStones.current.has(stone.id)} newborn={newborn.has(stone.id)} columns={data.columns} rows={data.rows} />)}
          </div>
          <div ref={grid} className="rm-grid" role="grid" aria-label="符石棋盘" style={{ gridTemplateColumns: `repeat(${data.columns}, 1fr)`, gridTemplateRows: `repeat(${data.rows}, 1fr)` }} onPointerUp={end} onPointerCancel={event => { input.cancelPointer(event.pointerId); redraw(); }} onLostPointerCapture={event => { input.cancelPointer(event.pointerId); redraw(); }} onKeyDown={key} onContextMenu={event => event.preventDefault()}>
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
        {(loadingError || notice) && <div className="rm-error" role="alert">{loadingError || notice}</div>}
        {!animating && (data.phase === "won" || data.phase === "lost") && <div className="rm-finish" role="status" data-fullscreen-protected>
          <img src={mediaURL(data.phase === "won" ? "result_stage_clear" : "result_game_over")} alt={data.phase === "won" ? "挑战完成" : "灵力耗尽"} draggable={false} />
          <span>{data.score} / {data.target}</span>
        </div>}
        {!animating && data.phase === "retry" && <section className="rm-retry" role="dialog" aria-label="灵力耗尽" data-fullscreen-protected>
          <img className="rm-no-spirit" src={mediaURL("no_spirit")} alt="No Spirit" draggable={false} />
          <button type="button" className="rm-panel-button" aria-label="继续挑战" disabled={!canCommand} onClick={() => send({ type: "retry", session: data.session, revision: data.revision })}>继续（剩余 {data.lives} 次）</button>
          <button type="button" className="rm-panel-button" aria-label="结束挑战" disabled={!canCommand} onClick={() => send({ type: "giveup", session: data.session, revision: data.revision })}>结束挑战</button>
        </section>}
        {menu && <div className="rm-menu-scrim" onKeyDown={event => { if (event.key === "Escape") showMenu(false); }}>
          <section className="rm-menu-panel" role="dialog" aria-modal="true" aria-label="RuneMaster 游戏菜单" style={{ backgroundImage: availableImage("common_popup_bg") ? `url("${availableImage("common_popup_bg")}")` : undefined }}>
            <h2>RuneMaster</h2>
            {help && <div className="rm-menu-rules"><p>与八方向相邻符石交换，每次消耗一点灵力。横、竖、斜向四颗同色符石成线即可消除，也可以提前移动布局。</p><p>消除发光符石恢复灵力。同色符石同时组成多条消除线会获得 Double、Triple 奖励，下落再次消除形成 Combo。在灵力耗尽前达到目标分数。</p><p>鼠标或触屏拖动，也可依次点击两颗符石。方向键移动焦点，Enter 选择或交换。Home、Page Up、End、Page Down 移向四个斜角，Escape 取消选择。</p></div>}
            <button type="button" className="rm-panel-button" autoFocus onClick={() => showMenu(false)}>继续游戏</button>
            <button type="button" className="rm-panel-button" onClick={() => setHelp(value => !value)}>玩法速查</button>
          </section>
        </div>}
      </div>
    </section>
  );
}
