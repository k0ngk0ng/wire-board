import { motionPhase, zoomAfterShot } from "./round-sniper";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardProps } from '../../../web/src/game-api/module';
import { useGameController } from '../../../web/src/controllers/use-game-controller';
import { loadBattleAssets, type LoadedAssets } from './assets';
import { validateRulesIdentity } from './asset-contract';
import { BuyMenu } from './BuyMenu';
import { Scoreboard } from './Scoreboard';
import { inventorySlots, itemName, mapName, mapMode, weapons } from './content';
import { emptyInput, InputChannel } from './input';
import { announcementSound, attackEventInCurrentLife, attackFeedbackBlocked, AttackFeedbackQueue, eventFeedback, grenadeLocalFeedback, isGrenadeWeapon, localFeedback, phaseAllowsFeedback, type FeedbackKind } from './feedback';
import { EventCursor, MotionPrediction } from './prediction';
import { BattleRenderer } from './renderer';
import { BrushCache } from './brush-cache';
import { cycleObserverSeat, matchClock, observerCandidates, viewAngles } from './presentation';
import { useOverlayInsets } from './overlay-insets';
import { WeaponHistory } from './weapon-history';
import { TouchControls, type TouchControlsHandle, type TouchState } from './TouchControls';
import { isAutomaticFirearm, shouldTouchAutoFire } from './touch-input';
import { PointerLockHandoff } from './touch-ownership';
import { classicBuyChoice } from './classic-menu';
import { actionProgress, BombAudioCursor, CueCursor, plantClick, soundCues } from './classic-hud';
import { ClassicStatus, HudNumber, HudSprite } from './ClassicHud';
import { DamageIndicator } from './damage-indicator';
import { DynamicCrosshair } from './crosshair';
import { formatTargetId, TargetIdTracker } from './target-id';
import type { GameEvent, GameInput, InputAction, Player, View } from './types';
import './style.css';
import './mobile-controls.css';
import './clock.css';

type Metrics = { inputs: { at: number; createdAt: number; dispatchedAt: number; type: string; trusted: boolean }[]; responses: { inputAt: number; visibleAt: number; type: string; seq?: number }[]; frames: number[] };
type ObservedCanvas = HTMLCanvasElement & { __cs16Metrics?: Metrics; __cs16Frame?: Record<string, unknown>; __cs16Assets?: Record<string, unknown> };
const angle = (value: number) => (Math.round(value) % 65536 + 65536) % 65536;
const safePitch = (value: number) => Math.max(-16000, Math.min(16000, Math.round(value)));
let keyboardOwner: symbol | undefined;

export function Board(props: BoardProps<View>) {
  const brushCache = useRef(new BrushCache());
  const brushes = brushCache.current.update(props.data.epoch, props.data.mapId, props.data.brushes);
  const latest = useRef(props);
  latest.current = { ...props, data: { ...props.data, brushes } };
  const root = useRef<HTMLDivElement>(null);
  useOverlayInsets(root);
  const canvas = useRef<ObservedCanvas>(null);
  const loaded = useRef<LoadedAssets | undefined>(undefined);
  const renderer = useRef<BattleRenderer | undefined>(undefined);
  const prediction = useRef<MotionPrediction | undefined>(undefined);
  const channel = useRef<InputChannel | undefined>(undefined);
  const cursor = useRef(new EventCursor());
  const initialized = useRef(false);
  const facing = useRef({ yaw: 0, pitch: 0 });
  const mouse = useRef({ fire: false, secondary: false });
  const touch = useRef<TouchState>({ moveX: 0, moveY: 0, actions: new Set() });
  const touchControls = useRef<TouchControlsHandle>(null);
  const touchHandoff = useRef(new PointerLockHandoff());
  const selection = useRef('');
  const buying = useRef(false);
  const buyCategoryRef = useRef(0);
  const restoreMouse = useRef(false);
  const touchPointer = useRef(false);
  const touchMode = useRef(matchMedia('(pointer: coarse)').matches);
  const enemyInCrosshair = useRef(false);
  const blindedRef = useRef(false);
  const autoFiring = useRef(false);
  const clickCursor = useRef(new CueCursor());
  const beepCursor = useRef(new BombAudioCursor());
  const beepActive = useRef(false);
  const actionsBefore = useRef(new Set<string>());
  const lastInput = useRef({ input: emptyInput(), at: 0 });
  const lifeBefore = useRef(0);
  const wasEnabled = useRef(false);
  const wasLive = useRef(false);
  const automatedBefore = useRef(false);
  const cancellation = useRef(0);
  const process = useRef<(force?: boolean) => void>(() => {});
  const draw = useRef<(at: number) => void>(() => {});
  const receivedAt = useRef(performance.now());
  const metrics = useRef<Metrics>({ inputs: [], responses: [], frames: [] });
  const waiting = useRef<{ at: number; type: string; seq?: number } | undefined>(undefined);
  const processedAt = useRef(0);
  const lastVisible = useRef('');
  const drawCount = useRef(0);
  const scopeShot = useRef({ at: -10000, weapon: "" });
  const lastShot = useRef({ at: -10000, weapon: '' });
  const attackFeedbacks = useRef(new AttackFeedbackQueue());
  const preparedWeapon = useRef('');
  const localFlash = useRef(0);
  const localAnimation = useRef(0);
  const lastFeedback = useRef<{ kind: FeedbackKind; at: number } | undefined>(undefined);
  const predictedWeapon = useRef<{ seq: number; life: number; id: string } | undefined>(undefined);
  const grenadePin = useRef<{ weapon: string; at: number } | undefined>(undefined);
  const weaponHistory = useRef(new WeaponHistory());
  const damageIndicator = useRef(new DamageIndicator());
  const damageOverlay = useRef<HTMLDivElement>(null);
  const crosshair = useRef(new DynamicCrosshair());
  const crosshairElement = useRef<HTMLDivElement>(null);
  const targetIdTracker = useRef(new TargetIdTracker());
  const targetIdElement = useRef<HTMLDivElement>(null);
  const targetIdScope = useRef('');
  const lastTouchObserve = useRef(0);
  const [ready, setReady] = useState(false);
  const [, setControlRevision] = useState(0);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [buyOpen, setBuyOpen] = useState(false);
  const [buyCategory, setBuyCategory] = useState(0);
  const [scoreboard, setScoreboard] = useState(false);
  const [now, setNow] = useState(performance.now());
  const [feed, setFeed] = useState<GameEvent[]>([]);
  const [watch, setWatch] = useState(props.room.you);
  const watchRef = useRef(watch);
  watchRef.current = watch;
  const [locked, setLocked] = useState(false);
  const [hitUntil, setHitUntil] = useState(0);
  const [damage, setDamage] = useState<{ group: number; until: number }>();
  const own = props.data.players.find(player => player.seat === props.room.you);
  const identity = `${props.room.id}:${props.data.epoch}:${props.data.mapId}:${props.room.you}`;

  function canControl() {
    const current = latest.current;
    const player = current.data.players.find(player => player.seat === current.room.you);
    return initialized.current && !buying.current && !channel.current?.recovering && !current.busy && !current.clock.paused && !document.hidden && document.hasFocus() && !current.room.spectating && current.room.you >= 0 && !current.room.seats[current.room.you]?.autoPlay && !current.room.seats[current.room.you]?.left && current.data.canAct && !current.data.finished && !!player?.alive && (current.inputWindow ?? 0) > 0;
  }

  const controller = useGameController({ gameId: 'cs16', userId: props.room.seats[props.room.you]?.id ?? props.room.seats[0]?.id ?? '', scope: identity, root,
    enabled: () => initialized.current, menu: () => root.current?.querySelector<HTMLElement>('.cs16-buy-menu') ?? null,
    captureMappedModifiers: () => document.pointerLockElement === canvas.current && canControl(),
    menuActions: { forward: 'up', backward: 'down', left: 'left', right: 'right', use: 'confirm', jump: 'confirm', buy: 'cancel', buyEquipment: 'cancel' },
    changed: () => process.current(true), error: setError,
  });
  if (!channel.current) channel.current = new InputChannel(action => latest.current.act({ ...action }), setError);

  useLayoutEffect(() => {
    controller.current?.sample(performance.now());
  }, [buyOpen, ready, identity]);

  function record(event: Event) {
    const at = performance.now();
    const createdAt = Number.isFinite(event.timeStamp) && event.timeStamp >= 0 && event.timeStamp <= at + 1000 ? event.timeStamp : at;
    metrics.current.inputs.push({ at, createdAt, dispatchedAt: at, type: event.type, trusted: event.isTrusted });
    if (metrics.current.inputs.length > 1024) metrics.current.inputs.shift();
    if (canControl()) waiting.current = { at: createdAt, type: event.type };
  }

  function release(send = true) {
    setScoreboard(false);
    touchHandoff.current.reset();
    wasEnabled.current = false;
    mouse.current = { fire: false, secondary: false };
    touch.current = { moveX: 0, moveY: 0, actions: new Set() };
    enemyInCrosshair.current = false;
    blindedRef.current = false;
    autoFiring.current = false;
    selection.current = '';
    predictedWeapon.current = undefined;
    grenadePin.current = undefined;
    actionsBefore.current.clear();
    controller.current?.clear();
    if (send && (latest.current.inputWindow ?? 0) > 0) channel.current?.release(facing.current.yaw, facing.current.pitch);
    prediction.current?.suspend();
    lastInput.current = { input: emptyInput(facing.current.yaw, facing.current.pitch), at: 0 };
  }

  function beginTouch() {
    touchMode.current = true;
    if (root.current && !root.current.contains(document.activeElement)) root.current.focus({ preventScroll: true });
    touchHandoff.current.begin(!!document.pointerLockElement, () => release(), () => document.exitPointerLock());
  }

  function lockMouse() {
    if (!canControl() || !canvas.current || document.pointerLockElement === canvas.current) return;
    root.current?.focus({ preventScroll: true });
    try { const request = canvas.current.requestPointerLock(); if (request) void request.catch(() => {}); } catch {}
  }

  function closeBuy() {
    buying.current = false;
    setBuyOpen(false);
    controller.current?.clear();
    root.current?.focus({ preventScroll: true });
    prediction.current?.resume(performance.now());
    process.current(true);
    if (restoreMouse.current && !touchPointer.current) lockMouse();
  }

  function openBuy(category = 0) {
    const current = latest.current;
    if (!current.data.players.find(player => player.seat === current.room.you)?.alive || current.room.spectating) return;
    restoreMouse.current = !touchPointer.current && (document.pointerLockElement === canvas.current || !matchMedia('(pointer: coarse)').matches);
    release();
    buying.current = true;
    buyCategoryRef.current = category;
    setBuyCategory(category);
    setBuyOpen(true);
    if (touchPointer.current && document.pointerLockElement === canvas.current) document.exitPointerLock();
  }

  function buyItem(item: string) {
    const current = latest.current;
    const player = current.data.players.find(player => player.seat === current.room.you);
    if (!player?.alive || !current.data.buyAllowed) return;
    void current.act({ type: 'buy', epoch: current.data.epoch, life: player.life, round: current.data.round, item }).catch(() => {});
  }

  function chooseBuy(key: number) {
    const current = latest.current;
    const player = current.data.players.find(player => player.seat === current.room.you);
    if (!player || !buying.current) return;
    const choice = classicBuyChoice(player.team, buyCategoryRef.current, key, mapMode(current.data.mapId) ?? '');
    if (choice.category !== undefined) { buyCategoryRef.current = choice.category; setBuyCategory(choice.category); }
    if (choice.item) buyItem(choice.item);
    if (choice.close) closeBuy();
  }

  function select(id: string) {
    if (!canControl()) return;
    grenadePin.current = undefined;
    selection.current = id;
    process.current(true);
  }

  function stepObserver(direction: 1 | -1) {
    const current = latest.current;
    const player = current.data.players.find(item => item.seat === current.room.you);
    if (!initialized.current || buying.current || current.data.finished || (player?.alive && !current.room.spectating)) return;
    const candidates = observerCandidates(current.data.players, player, !!current.room.spectating);
    const next = cycleObserverSeat(candidates, watchRef.current, direction);
    if (next < 0) return;
    watchRef.current = next;
    targetIdTracker.current.reset();
    setWatch(next);
  }

  function crosshairMotion(target: Player | undefined) {
    const state = target?.inventory?.find(item => item.id === target.weapon);
    const speed = target ? Math.round(Math.hypot(target.vx ?? 0, target.vy ?? 0) / 256) : 0;
    return { grounded: target?.grounded !== false, crouch: !!target?.crouch, speed, silenced: !!state?.silenced, burst: !!state?.burst };
  }

  function soundFor(event: GameEvent) {
    const sounds = loaded.current?.sounds;
    if (!sounds) return;
    if (event.global) { const key = announcementSound(event); return key ? sounds.get(key) : undefined; }
    const cue = soundCues(event);
    const key = cue.files.find(candidate => sounds.has(candidate));
    return key ? sounds.get(key) : undefined;
  }

  function playEvent(event: GameEvent) {
    const current = latest.current;
    if (!current.sound || document.hidden) return;
    const source = soundFor(event);
    if (!source) return;
    if (event.global && event.type === 'bomb_beep') {
      beepActive.current = true;
      void current.audio.effect('cs16:c4-beep', [source], { playbackID: `${current.data.epoch}:${current.data.round}:${event.id}`, reuseLoaded: true });
      return;
    }
    if (event.global) { void current.audio.playWithFallback([source]); return; }
    const cue = soundCues(event);
    if (cue.local) { void current.audio.playWithFallback([source]); return; }
    const player = current.data.players.find(player => player.seat === current.room.you);
    const candidates = observerCandidates(current.data.players, player, !!current.room.spectating);
    const listener = player?.alive ? player : candidates.find(player => player.seat === watch) ?? candidates[0] ?? player;
    if (!listener || !Number.isFinite(listener.x)) return;
    const layers = [{ source, volumeMilli: cue.volumeMilli ?? 1000 }, ...cue.layers?.flatMap(layer => {
      const key = layer.files.find(key => loaded.current?.sounds.has(key));
      const source = key && loaded.current?.sounds.get(key);
      return source ? [{ source, volumeMilli: layer.volumeMilli }] : [];
    }) ?? []];
    for (const [index, layer] of layers.entries()) {
      const suffix = index === 0 ? '' : `:${index}`;
      void current.audio.spatial(`cs16:${event.type}:${event.seat}${suffix}`, [layer.source], { playbackID: `${current.data.epoch}:${event.life ?? 0}:${event.id}${suffix}`, source: { x: (event.x ?? listener.x) / 256, y: (event.y ?? listener.y) / 256, z: (event.z ?? listener.z) / 256 }, listener: { x: listener.x / 256, y: listener.y / 256, z: listener.z / 256, yaw: facing.current.yaw * Math.PI * 2 / 65536 }, maxDistance: cue.range, volume: layer.volumeMilli / 1000 });
    }
  }

  process.current = (force = false) => {
    const current = latest.current;
    const player = current.data.players.find(player => player.seat === current.room.you);
    const at = performance.now();
    const enabled = canControl();
    const renderedFrame = renderer.current?.displayedFrame;
    const viewFrame = renderedFrame !== undefined ? Math.max(Math.max(0, current.data.frame - 8), Math.min(current.data.frame, Math.round(renderedFrame))) : current.data.frame;
    channel.current!.update({ identity, epoch: current.data.epoch, life: player?.life ?? 0, receivedSeq: player?.receivedSeq ?? 0, enabled, window: current.inputWindow ?? 0, frame: current.data.frame, viewFrame });
    const control = controller.current;
    if (enabled && !wasEnabled.current) control?.clear();
    const actions = control?.sample(at) ?? new Set<string>();
    const cancelled = control?.cancelVersion ?? 0;
    if (cancelled !== cancellation.current) { cancellation.current = cancelled; if (!actions.has('fire') && !touch.current.actions.has('fire') && !mouse.current.fire && !autoFiring.current) channel.current!.release(facing.current.yaw, facing.current.pitch); }
    if (actions.has('buy') && !actionsBefore.current.has('buy')) { if (buying.current) closeBuy(); else openBuy(); }
    if (actions.has('buyEquipment') && !actionsBefore.current.has('buyEquipment')) { if (buying.current) closeBuy(); else openBuy(8); }
    if (actions.has('scoreboard') !== actionsBefore.current.has('scoreboard')) setScoreboard(actions.has('scoreboard'));
    if (!enabled || !player) {
      if (wasEnabled.current) { release(); wasEnabled.current = false; }
      actionsBefore.current = actions;
      return;
    }
    if (!wasEnabled.current) prediction.current?.resume(at);
    wasEnabled.current = true;
    if (actions.has('lastWeapon') && !actionsBefore.current.has('lastWeapon') && player.inventory?.some(item => item.id === weaponHistory.current.previous)) selection.current = weaponHistory.current.previous;
    for (const [action, item] of [['buyPrimaryAmmo', 'primammo'], ['buySecondaryAmmo', 'secammo']]) if (actions.has(action) && !actionsBefore.current.has(action)) {
      buyItem(item);
    }
    const strength = (id: string) => Math.round((control?.values.get(id) ?? (actions.has(id) ? 1 : 0)) * 1000);
    const dt = Math.max(1, Math.min(40, at - processedAt.current));
    processedAt.current = at;
    facing.current.yaw = angle(facing.current.yaw + (strength('lookLeft') - strength('lookRight')) * dt * 3 / 100);
    facing.current.pitch = safePitch(facing.current.pitch + (strength('lookDown') - strength('lookUp')) * dt * 3 / 100);
    prediction.current?.face(facing.current.yaw, facing.current.pitch);
    const activeWeapon = predictedWeapon.current?.id ?? player.weapon;
    for (const slot of [1, 2, 3, 4, 5]) if (actions.has(`slot${slot}`) && !actionsBefore.current.has(`slot${slot}`)) {
      const items = player.inventory?.filter(item => slot === 3 ? item.id === 'knife' : slot === 4 ? isGrenadeWeapon(item.id) : slot === 5 ? item.id === 'c4' : weapons.find(weapon => weapon.id === item.id)?.slot === slot) ?? [];
      if (items.length) selection.current = items[(items.findIndex(item => item.id === activeWeapon) + 1) % items.length].id;
    }
    if (selection.current && selection.current !== player.weapon) grenadePin.current = undefined;
    const held = (id: string) => actions.has(id) || touch.current.actions.has(id);
    const weapon = loaded.current?.weapons.find(weapon => weapon.id === player.weapon);
    const feedbackFrame = current.data.frame + Math.max(0, Math.min(15, Math.floor((Math.round(at) - Math.round(receivedAt.current)) / 10)));
    const weaponState = player.inventory?.find(item => item.id === player.weapon);
    const manualFire = held('fire') || mouse.current.fire;
    const automatic = isAutomaticFirearm(player.weapon, typeof weapon?.automatic === 'boolean' ? weapon.automatic : undefined);
    const weaponCooldown = Number(weapon?.cycle ?? 10) * 10;
    const readyToFire = !predictedWeapon.current && (player.nextAttack ?? 0) <= feedbackFrame && at - lastShot.current.at >= weaponCooldown;
    const nextAutoFire = !manualFire && shouldTouchAutoFire({ touchMode: touchMode.current, enabled, blinded: blindedRef.current, enemyInCrosshair: enemyInCrosshair.current, phase: current.data.phase, weapon: player.weapon, ammo: player.ammo, reloading: (weaponState?.reloadUntil ?? 0) > feedbackFrame, automatic, readyToFire, previousAutoFire: autoFiring.current });
    autoFiring.current = nextAutoFire;
    const input: GameInput = {
      moveX: Math.max(-1000, Math.min(1000, strength('right') - strength('left') + touch.current.moveX)),
      moveY: Math.max(-1000, Math.min(1000, strength('forward') - strength('backward') + touch.current.moveY)),
      yaw: facing.current.yaw, pitch: facing.current.pitch, fire: manualFire || nextAutoFire, secondary: held('secondary') || mouse.current.secondary,
      jump: held('jump'), crouch: held('crouch'), walk: held('walk'), reload: held('reload'), use: held('use'), drop: held('drop'), ...(held('flashlight') ? { flashlight: true } : {}), ...(held('nightVision') ? { nightVision: true } : {}), select: selection.current,
    };
    const previousInput = lastInput.current.input;
    const changed = [...new Set([...Object.keys(input), ...Object.keys(previousInput)])].some(key => input[key as keyof GameInput] !== previousInput[key as keyof GameInput]);
    if (force || changed || at - lastInput.current.at >= 60) {
      const sent = channel.current!.push(input, action => {
        if (motionPhase(current.data.phase)) prediction.current?.input(action, at);
        if (action.select && weaponHistory.current.select(action.select, action.seq, player.inventory)) predictedWeapon.current = { seq: action.seq, life: player.life, id: action.select };
        if (waiting.current) waiting.current.seq = action.seq;
      });
      if (sent) { lastInput.current = { input: { ...input }, at }; selection.current = ''; }
    }
    if (grenadePin.current && grenadePin.current.weapon !== player.weapon) grenadePin.current = undefined;
    const previousFire = actionsBefore.current.has('__fire');
    const grenadeMode = isGrenadeWeapon(player.weapon);
    const serverPrimed = grenadeMode && player.action === `grenade:${player.weapon}`;
    const primed = serverPrimed || grenadePin.current?.weapon === player.weapon;
    const pinElapsedMS = grenadePin.current?.weapon === player.weapon ? Math.round(at - grenadePin.current.at) : serverPrimed ? Math.max(0, (feedbackFrame - (player.actionSince ?? feedbackFrame)) * 10) : 0;
    const feedback = grenadeMode ? grenadeLocalFeedback({ weapon: player.weapon, ammo: player.ammo, fire: input.fire, primed, blocked: (player.nextAttack ?? 0) > feedbackFrame || !!predictedWeapon.current, pinElapsedMS }) : localFeedback(player.weapon, input, previousInput, player.ammo);
    const attackFeedback = feedback === 'shot' || feedback === 'slash' || feedback === 'stab';
    const cooldown = feedback === 'slash' ? 350 : feedback === 'stab' ? 1000 : Number(weapon?.cycle ?? 10) * 10;
    const blocked = feedback && !grenadeMode && attackFeedbackBlocked({ kind: feedback, heldBefore: previousFire, nextAttack: player.nextAttack ?? 0, frame: feedbackFrame, reloadUntil: player.inventory?.find(item => item.id === player.weapon)?.reloadUntil ?? 0 });
    const reloadAllowed = feedback !== 'reload' || player.reserve > 0 && player.ammo < Number(weapon?.ammo ?? 0);
    if (feedback && !blocked && reloadAllowed && phaseAllowsFeedback(current.data.phase, feedback, !!current.data.plantZone) && (!attackFeedback || (weapon?.automatic !== false || !previousFire || player.weapon === 'knife') && at - lastShot.current.at >= cooldown)) {
      lastShot.current = { ...lastShot.current, at, weapon: player.weapon };
      lastFeedback.current = { kind: feedback, at };
      localAnimation.current++;
      if (feedback === 'pin') grenadePin.current = { weapon: player.weapon, at };
      if (feedback === 'throw') grenadePin.current = undefined;
      if (feedback === 'shot') {
        localFlash.current = at + 70;
        scopeShot.current = { at, weapon: player.weapon };
        crosshair.current.shot(player.weapon, crosshairMotion(prediction.current?.sample(at) ?? player), at);
      }
      renderer.current?.feedback(feedback, at);
      if (attackFeedback) {
        const serial = attackFeedbacks.current.predict(feedback, player.weapon, player.life, at, channel.current!.seq);
        if (player.weapon !== 'knife') playEvent({ id: -serial, type: 'shot', frame: current.data.frame, seat: player.seat, weapon: player.weapon, life: player.life, x: player.x, y: player.y, z: player.z, value: player.inventory?.find(item => item.id === player.weapon)?.silenced ? 1 : 0 });
      }
    }
    const nextActions = new Set(actions);
    if (input.fire) nextActions.add('__fire');
    actionsBefore.current = nextActions;
  };

  function stopBombBeep() {
    if (!beepActive.current) return;
    beepActive.current = false;
    latest.current.audio.stopEffect('cs16:c4-beep');
  }

  useLayoutEffect(() => { beepCursor.current.suspend(); stopBombBeep(); }, [props.sound, props.audioEnabled, props.clock.paused, identity]);

  useLayoutEffect(() => {
    const current = latest.current;
    const enabled = initialized.current && current.sound && current.audioEnabled !== false && !document.hidden && !current.clock.paused && current.data.phase === 'live' && !current.data.finished;
    const stage = beepCursor.current.consume(`${identity}:${current.data.round}`, current.data.bomb?.planted ? current.data.bombCue : 0, enabled, !!current.data.recover);
    if (!enabled || !current.data.bomb?.planted) stopBombBeep();
    if (stage) playEvent({ id: -(current.data.bombCue ?? 0), frame: current.data.frame, type: 'bomb_beep', seat: -1, value: stage, global: true });
  }, [props.data, identity]);

  useEffect(() => {
    const suspend = () => { beepCursor.current.suspend(); stopBombBeep(); };
    document.addEventListener('visibilitychange', suspend);
    return () => { document.removeEventListener('visibilitychange', suspend); stopBombBeep(); };
  }, [identity]);

  useLayoutEffect(() => {
    receivedAt.current = performance.now();
    if ((props.data.finished || props.room.seats[props.room.you]?.autoPlay) && document.pointerLockElement === canvas.current) document.exitPointerLock();
    if (!initialized.current || !loaded.current || !prediction.current) return;
    try { validateRulesIdentity(loaded.current.manifest.maps[props.data.mapId]?.rules, props.data.rulesSHA256); }
    catch (error) { release(); initialized.current = false; setError(error instanceof Error ? error.message : '地图规则版本不一致'); return; }
    const player = props.data.players.find(player => player.seat === props.room.you);
    loaded.current.dynamics(brushes, props.data.players);
    renderer.current?.update(latest.current.data, receivedAt.current);
    if (player && Number.isFinite(player.x)) {
      const automated = !!props.room.seats[props.room.you]?.autoPlay;
      facing.current = viewAngles(player, facing.current, automated || automatedBefore.current);
      automatedBefore.current = automated;
      if (automated || props.data.recover) { scopeShot.current = { at: -10000, weapon: "" }; grenadePin.current = undefined; lastFeedback.current = undefined; attackFeedbacks.current.reset(); damageIndicator.current.reset(); crosshair.current.reset(); targetIdTracker.current.reset(); enemyInCrosshair.current = false; autoFiring.current = false; }
      if (!player.alive) { damageIndicator.current.reset(); grenadePin.current = undefined; enemyInCrosshair.current = false; autoFiring.current = false; }
      if (lifeBefore.current !== player.life) {
        attackFeedbacks.current.reset();
        damageIndicator.current.reset();
        crosshair.current.reset();
        targetIdTracker.current.reset();
        enemyInCrosshair.current = false;
        autoFiring.current = false;
        grenadePin.current = undefined;
        lifeBefore.current = player.life;
        scopeShot.current = { at: -10000, weapon: "" };
        facing.current = { yaw: player.yaw, pitch: player.pitch };
        mouse.current = { fire: false, secondary: false };
        touch.current = { moveX: 0, moveY: 0, actions: new Set() };
        controller.current?.clear();
      }
      if (preparedWeapon.current !== player.weapon) {
        preparedWeapon.current = player.weapon;
        if (grenadePin.current && grenadePin.current.weapon !== player.weapon) grenadePin.current = undefined;
        const source = soundFor({ id: 0, type: 'shot', frame: props.data.frame, seat: player.seat, weapon: player.weapon });
        if (source) void props.audio.prepare([source]).catch(() => {});
      }
      weaponHistory.current.confirm(player, identity, !!props.data.recover);
      prediction.current.confirm(player, props.data.frame, receivedAt.current, identity, !!props.data.recover);
      if (predictedWeapon.current && (props.data.recover || player.life !== predictedWeapon.current.life || player.appliedSeq >= predictedWeapon.current.seq)) predictedWeapon.current = undefined;
      if (!motionPhase(props.data.phase)) prediction.current.suspend();
      else if (!wasLive.current) prediction.current.resume(receivedAt.current);
      wasLive.current = motionPhase(props.data.phase);
    }
    const events = cursor.current.consume(props.data.epoch, props.data.eventId, props.data.events ?? []);
    for (const event of events) {
      if (event.type === 'hit' && event.seat === props.room.you) setHitUntil(performance.now() + 180);
      if (event.type === 'hit' && event.target === props.room.you) {
        setDamage({ group: event.hitgroup ?? 0, until: performance.now() + 900 });
        damageIndicator.current.hit(event.dir ?? 0, facing.current.yaw, event.value ?? 20, receivedAt.current);
      }
      const feedback = lastFeedback.current;
      const kind = eventFeedback(event);
      const ownAttack = event.seat === props.room.you && (kind === 'shot' || kind === 'slash' || kind === 'stab');
      if (ownAttack && !attackEventInCurrentLife(event, props.room.you, player?.life ?? 0)) continue;
      const predictedAttack = ownAttack && attackFeedbacks.current.confirm(kind, event.weapon ?? '', event.life ?? player?.life ?? 0, receivedAt.current);
      const predicted = predictedAttack || !ownAttack && feedback && event.seat === props.room.you && feedback.kind === kind && receivedAt.current - feedback.at < 350;
      if (event.seat === props.room.you && event.type === 'grenade_pin' && event.weapon) grenadePin.current = { weapon: event.weapon, at: receivedAt.current };
      if (event.seat === props.room.you && event.type === 'throw') grenadePin.current = undefined;
      if (!predicted) renderer.current?.event(event, receivedAt.current, props.room.seats[props.room.you]?.autoPlay ? -1 : props.room.you);
      if (ownAttack && !predictedAttack && kind === 'shot') {
        lastShot.current = { at: receivedAt.current, weapon: event.weapon ?? '' };
        if (event.weapon) crosshair.current.shot(event.weapon, crosshairMotion(player), receivedAt.current);
      }
      if (!ownAttack && kind === 'shot' && event.weapon && (!player?.alive || props.room.spectating)) {
        const candidates = observerCandidates(props.data.players, player, !!props.room.spectating);
        const watched = candidates.find(item => item.seat === watchRef.current) ?? candidates[0];
        if (watched && event.seat === watched.seat) crosshair.current.shot(event.weapon, crosshairMotion(watched), receivedAt.current);
      }
      if (!predictedAttack) playEvent(event);
    }
    if (events.some(event => event.type === 'kill')) setFeed(previous => [...previous, ...events.filter(event => event.type === 'kill')].slice(-5));
    process.current();
  }, [props.data, props.inputWindow, props.clock.paused, props.busy, identity]);

  useEffect(() => {
    const abort = new AbortController();
    let active = true;
    initialized.current = false;
    attackFeedbacks.current.reset();
    damageIndicator.current.reset();
    crosshair.current.reset();
    targetIdTracker.current.reset();
    grenadePin.current = undefined;
    preparedWeapon.current = '';
    channel.current?.dispose();
    const ownedChannel = new InputChannel(action => {
      const current = latest.current;
      const scope = `${current.room.id}:${current.data.epoch}:${current.data.mapId}:${current.room.you}`;
      if (!active || scope !== identity) return Promise.resolve();
      return current.act({ ...action }).catch(error => {
        if (active) attackFeedbacks.current.reject(action.seq, action.life);
        const owner = latest.current.data.players.find(player => player.seat === latest.current.room.you);
        if (active && action.select && owner && weaponHistory.current.reject(action.seq, owner, identity)) predictedWeapon.current = undefined;
        throw error;
      });
    }, message => { if (active) { setError(message); setControlRevision(value => value + 1); } }, undefined, () => { prediction.current?.suspend(); wasEnabled.current = false; mouse.current = { fire: false, secondary: false }; touch.current = { moveX: 0, moveY: 0, actions: new Set() }; controller.current?.clear(); });
    channel.current = ownedChannel;
    setReady(false);
    setError('');
    let bytes = { loaded: 0, total: 0 };
    void loadBattleAssets(props.assets, props.data.mapId, [...new Set(props.data.options.characters)], abort.signal, (percent, label, value) => {
      if (value) bytes = value;
      if (active) latest.current.onLoadProgress?.(percent, label, value);
    }, props.data.rulesSHA256).then(async assets => {
      if (!active || !canvas.current) return;
      loaded.current = assets;
      canvas.current.__cs16Assets = assets.audit;
      renderer.current = new BattleRenderer(canvas.current, assets);
      prediction.current = new MotionPrediction(assets.motion, assets.canSmooth);
      const current = latest.current;
      assets.dynamics(current.data.brushes ?? [], current.data.players);
      const player = current.data.players.find(player => player.seat === current.room.you);
      if (player && Number.isFinite(player.x)) {
        facing.current = { yaw: player.yaw, pitch: player.pitch };
        lifeBefore.current = player.life;
        weaponHistory.current.confirm(player, identity, true);
        prediction.current.confirm(player, current.data.frame, performance.now(), identity);
        if (!motionPhase(current.data.phase)) prediction.current.suspend();
      }
      cursor.current.consume(current.data.epoch, current.data.eventId, current.data.events ?? []);
      renderer.current.update(current.data, performance.now());
      renderer.current.draw(current.data, player?.alive ? player : undefined, current.room.you, performance.now(), player && !current.room.spectating ? player.team : undefined);
      await renderer.current.prepare();
      if (!active) return;
      const preparedSound = soundFor({ id: 0, type: 'shot', frame: current.data.frame, seat: current.room.you, weapon: player?.weapon ?? 'glock18' });
      if (preparedSound) await current.audio.prepare([preparedSound], { signal: abort.signal });
      if (!active) return;
      initialized.current = true;
      setReady(true);
      current.onLoadProgress?.(100, '战场已就绪', bytes);
      current.onReady?.();
      process.current(true);
    }).catch(error => {
      if (!active || abort.signal.aborted) return;
      const message = error instanceof Error ? error.message : '战场加载失败';
      setError(message);
      latest.current.onLoadError?.(message);
    });
    return () => { active = false; abort.abort(); initialized.current = false; ownedChannel.dispose(); release(false); if (channel.current === ownedChannel) channel.current = undefined; renderer.current?.dispose(); renderer.current = undefined; prediction.current = undefined; loaded.current = undefined; props.audio.stopSpatial(); };
  }, [identity, props.assets, attempt]);

  useEffect(() => {
    let animation = 0;
    const tick = (at: number) => { draw.current(at); animation = requestAnimationFrame(tick); };
    animation = requestAnimationFrame(tick);
    const interval = window.setInterval(() => setNow(performance.now()), 100);
    return () => { cancelAnimationFrame(animation); clearInterval(interval); };
  }, []);

  draw.current = at => {
    if (!initialized.current || !renderer.current) return;
    try {
      process.current();
      const current = latest.current;
      const player = current.data.players.find(player => player.seat === current.room.you);
      const automated = !!current.room.seats[current.room.you]?.autoPlay;
      const local = player?.alive && !automated ? motionPhase(current.data.phase) && canControl() && prediction.current ? prediction.current.sample(at) : { ...player, yaw: facing.current.yaw, pitch: facing.current.pitch } : undefined;
      const selectedWeapon = predictedWeapon.current && local?.inventory?.find(item => item.id === predictedWeapon.current?.id);
      if (local && selectedWeapon) { local.weapon = selectedWeapon.id; local.ammo = selectedWeapon.ammo; local.reserve = selectedWeapon.reserve; }
      const presented = local && motionPhase(current.data.phase) && canControl() ? prediction.current?.present(local, at) ?? local : local;
      const candidates = observerCandidates(current.data.players, player, !!current.room.spectating);
      const candidate = presented ?? candidates.find(player => player.seat === watchRef.current) ?? candidates[0] ?? player;
      const seat = player?.alive ? current.room.you : candidate?.seat ?? -1;
      const viewPlayer = renderer.current.draw(current.data, presented, seat, at, player && !current.room.spectating ? player.team : undefined) ?? candidate;
      const crosshairSample = viewPlayer ? crosshair.current.sample(viewPlayer.weapon, crosshairMotion(viewPlayer), at) : undefined;
      const crosshairNode = crosshairElement.current;
      if (crosshairNode && crosshairSample) {
        crosshairNode.dataset.gap = String(crosshairSample.gap);
        crosshairNode.dataset.len = String(crosshairSample.barLength);
        crosshairNode.dataset.alpha = String(crosshairSample.alpha);
        crosshairNode.dataset.weapon = viewPlayer?.weapon ?? '';
        crosshairNode.style.setProperty('--cs16-xhair-gap', `${crosshairSample.gap}px`);
        crosshairNode.style.setProperty('--cs16-xhair-len', `${crosshairSample.barLength}px`);
        crosshairNode.style.setProperty('--cs16-xhair-alpha', String(crosshairSample.alpha / 255));
      }
      const cueFrame = current.data.frame + (current.clock.paused ? 0 : Math.max(0, Math.min(15, Math.floor((at - receivedAt.current) / 10))));
      const nextTargetScope = `${current.data.epoch}:${current.data.round}:${viewPlayer?.seat ?? -1}:${viewPlayer?.life ?? 0}`;
      if (targetIdScope.current !== nextTargetScope) {
        targetIdScope.current = nextTargetScope;
        targetIdTracker.current.reset();
      }
      const aliveIds = new Set<string>();
      for (const entry of current.data.players) if (entry.alive && entry.visible !== false) aliveIds.add(`player:${entry.seat}`);
      for (const hostage of current.data.hostages ?? []) if (!hostage.rescued && hostage.health > 0) aliveIds.add(`hostage:${hostage.id}`);
      const blinded = !viewPlayer || !viewPlayer.alive || (viewPlayer.flashUntil ?? 0) > cueFrame && (viewPlayer.flashStrength ?? 0) > 0;
      const liveTarget = renderer.current.crosshairTarget;
      const trackedTarget = targetIdTracker.current.update(liveTarget, at, { blinded, aliveIds });
      const livePlayer = !blinded && liveTarget?.kind === 'player' && aliveIds.has(`player:${liveTarget.seat}`) ? current.data.players.find(entry => entry.seat === liveTarget.seat) : undefined;
      const nextEnemy = !!player?.alive && !current.room.spectating && !automated && !!livePlayer && livePlayer.seat !== player.seat && livePlayer.team !== player.team;
      const targetChanged = nextEnemy !== enemyInCrosshair.current || blinded !== blindedRef.current;
      enemyInCrosshair.current = nextEnemy;
      blindedRef.current = blinded;
      if (targetChanged && touchMode.current && canControl()) process.current(true);
      const targetDisplay = formatTargetId(trackedTarget, current.data.players, current.data.hostages ?? [], player && !current.room.spectating ? player.team : undefined, !!current.room.spectating, current.room.seats.map(item => item?.name));
      const targetNode = targetIdElement.current;
      if (targetNode) {
        const nextText = targetDisplay?.text ?? '';
        const nextTone = targetDisplay?.tone ?? '';
        if (targetNode.textContent !== nextText) targetNode.textContent = nextText;
        if (targetNode.dataset.tone !== nextTone) targetNode.dataset.tone = nextTone;
      }
      const overlay = damageOverlay.current;
      if (overlay) {
        const sides = damageIndicator.current.sample(at);
        overlay.dataset.front = String(sides.front);
        overlay.dataset.rear = String(sides.rear);
        overlay.dataset.left = String(sides.left);
        overlay.dataset.right = String(sides.right);
        overlay.dataset.flash = String(sides.flash);
        overlay.style.setProperty('--cs16-dmg-front', String(sides.front / 1000));
        overlay.style.setProperty('--cs16-dmg-rear', String(sides.rear / 1000));
        overlay.style.setProperty('--cs16-dmg-left', String(sides.left / 1000));
        overlay.style.setProperty('--cs16-dmg-right', String(sides.right / 1000));
        overlay.style.setProperty('--cs16-dmg-flash', String(sides.flash / 1000));
      }
      const click = player?.alive && player.action === 'plant' ? plantClick(cueFrame, player.actionSince ?? cueFrame) : undefined;
      if (clickCursor.current.consume(`${identity}:${current.data.round}:${player?.actionSince ?? 0}`, click === undefined ? '' : String(click))) playEvent({ id: -cueFrame, frame: cueFrame, type: 'bomb_click', seat: current.room.you, x: player?.x, y: player?.y, z: player?.z });
      if (viewPlayer && current.sound) current.audio.spatialListener({ x: viewPlayer.x / 256, y: viewPlayer.y / 256, z: viewPlayer.z / 256, yaw: viewPlayer.yaw * Math.PI * 2 / 65536 });
      const visible = `${viewPlayer?.x}:${viewPlayer?.y}:${viewPlayer?.z}:${viewPlayer?.yaw}:${viewPlayer?.pitch}:${viewPlayer?.weapon}:${at < localFlash.current}:${localAnimation.current}`;
      if (waiting.current && lastVisible.current && visible !== lastVisible.current) {
        metrics.current.responses.push({ inputAt: waiting.current.at, visibleAt: performance.now(), type: waiting.current.type, seq: waiting.current.seq });
        if (metrics.current.responses.length > 1024) metrics.current.responses.shift();
        waiting.current = undefined;
      }
      lastVisible.current = visible;
      metrics.current.frames.push(at);
      if (metrics.current.frames.length > 8192) metrics.current.frames.shift();
      drawCount.current++;
      if (canvas.current) {
        canvas.current.__cs16Metrics = metrics.current;
        canvas.current.__cs16Frame = { at, drawCount: drawCount.current, x: viewPlayer?.x, y: viewPlayer?.y, z: viewPlayer?.z, yaw: viewPlayer?.yaw, pitch: viewPlayer?.pitch, serverFrame: current.data.frame, predictedFrame: prediction.current?.predictedFrame ?? current.data.frame, receivedSeq: player?.receivedSeq ?? 0, appliedSeq: player?.appliedSeq ?? 0, inputWindow: current.inputWindow ?? 0, pending: prediction.current?.pendingCount ?? 0, inputEnabled: canControl(), weapon: viewPlayer?.weapon, life: player?.life, phase: current.data.phase, mapId: current.data.mapId, previousWeapon: weaponHistory.current.previous, currentWeapon: weaponHistory.current.current, controllerActions: [...actionsBefore.current], touch: { moveX: touch.current.moveX, moveY: touch.current.moveY, actions: [...touch.current.actions], autoFire: autoFiring.current }, effects: renderer.current.visualStats, crosshair: crosshairSample, targetId: targetDisplay?.text ?? '', observedSeat: seat };
      }
    } catch (error) {
      initialized.current = false;
      release();
      setError(error instanceof Error ? error.message : '画面暂时无法继续，请重试');
    }
  };

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const keyboard = (navigator as Navigator & { keyboard?: { lock: (keys: string[]) => Promise<void>; unlock: () => void } }).keyboard;
    const owner = Symbol('cs16-keyboard');
    let disposed = false;
    const unlockKeyboard = () => { if (keyboard && keyboardOwner === owner) { keyboard.unlock(); keyboardOwner = undefined; } };
    const keyboardActive = () => !disposed && document.pointerLockElement === element && !!document.fullscreenElement?.contains(element) && canControl();
    const syncKeyboard = () => {
      if (!keyboard || !keyboardActive()) { unlockKeyboard(); return; }
      keyboardOwner = owner;
      void keyboard.lock(['ControlLeft', 'ControlRight', 'KeyW', 'KeyR']).then(() => {
        if (!keyboardActive() && (keyboardOwner === owner || keyboardOwner === undefined)) { keyboard.unlock(); if (keyboardOwner === owner) keyboardOwner = undefined; }
      }).catch(() => { if (keyboardOwner === owner) keyboardOwner = undefined; });
    };
    const key = (event: KeyboardEvent) => {
      if (!root.current?.contains(document.activeElement) && document.pointerLockElement !== element) return;
      touchControls.current?.clear();
      record(event);
      touchPointer.current = false;
      touchMode.current = false;
      if (autoFiring.current) { autoFiring.current = false; process.current(true); }
      if (!buying.current) return;
      const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code);
      if (!digit && !['Escape', 'KeyB', 'KeyO'].includes(event.code)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) { if (digit) chooseBuy(Number(digit[1])); else closeBuy(); }
    };
    const mouseMove = (event: MouseEvent) => {
      if (touchHandoff.current.pending || document.pointerLockElement !== element || !canControl()) return;
      touchMode.current = false;
      record(event);
      facing.current.yaw = angle(facing.current.yaw - event.movementX * 10);
      facing.current.pitch = safePitch(facing.current.pitch + event.movementY * 10);
      prediction.current?.face(facing.current.yaw, facing.current.pitch);
    };
    const down = (event: MouseEvent) => {
      touchControls.current?.clear();
      if (!touchPointer.current) {
        touchMode.current = false;
        if (autoFiring.current) { autoFiring.current = false; process.current(true); }
      }
      if (touchHandoff.current.pending || event.button > 2 || event.button === 1) return;
      const current = latest.current;
      const player = current.data.players.find(item => item.seat === current.room.you);
      if (initialized.current && !buying.current && !current.data.finished && (!player?.alive || current.room.spectating)) {
        event.preventDefault();
        if (Math.round(performance.now() - lastTouchObserve.current) > 400) stepObserver(event.button === 2 ? -1 : 1);
        return;
      }
      if (!canControl()) return;
      record(event);
      root.current?.focus({ preventScroll: true });
      if (document.pointerLockElement !== element) {
        if (event.button === 0) lockMouse();
        event.preventDefault();
        return;
      }
      if (event.button === 0) mouse.current.fire = true;
      if (event.button === 2) mouse.current.secondary = true;
      event.preventDefault();
      process.current(true);
    };
    const touchObserve = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      const current = latest.current;
      const player = current.data.players.find(item => item.seat === current.room.you);
      if (!initialized.current || buying.current || current.data.finished || (player?.alive && !current.room.spectating)) return;
      lastTouchObserve.current = performance.now();
      const rect = element.getBoundingClientRect();
      stepObserver(Math.round(event.clientX * 2) < Math.round(rect.left * 2 + rect.width) ? -1 : 1);
    };
    const preventContext = (event: MouseEvent) => { event.preventDefault(); };
    const up = (event: MouseEvent) => {
      if (event.button === 0) mouse.current.fire = false;
      if (event.button === 2) mouse.current.secondary = false;
      process.current(true);
    };
    const lock = () => { const enabled = document.pointerLockElement === element; setLocked(enabled); if (touchHandoff.current.lockChanged(enabled)) release(); syncKeyboard(); };
    const clear = () => { release(); unlockKeyboard(); };
    const surface = root.current?.closest('[data-game-fullscreen-surface]');
    const fullscreen = () => { release(); syncKeyboard(); };
    const tab = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.code !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey || !(target instanceof Element) || !surface?.hasAttribute('data-room-fullscreen') || !surface.contains(target)) return;
      event.preventDefault();
    };
    const fullscreenChanges = new MutationObserver(fullscreen);
    if (surface) fullscreenChanges.observe(surface, { attributes: true, attributeFilter: ['data-room-fullscreen'] });
    const hidden = () => { if (document.hidden) clear(); };
    const wheel = (event: WheelEvent) => {
      if (!canControl()) return;
      event.preventDefault();
      const player = latest.current.data.players.find(player => player.seat === latest.current.room.you);
      const inventory = player?.inventory ?? [];
      if (!inventory.length) return;
      const activeWeapon = predictedWeapon.current?.id ?? player?.weapon;
      const index = inventory.findIndex(item => item.id === activeWeapon);
      select(inventory[(index + (event.deltaY > 0 ? 1 : inventory.length - 1)) % inventory.length].id);
    };
    const coarseQuery = matchMedia('(pointer: coarse)');
    const syncTouchMode = () => {
      touchMode.current = coarseQuery.matches;
      if (!touchMode.current && autoFiring.current) { autoFiring.current = false; process.current(true); }
    };
    coarseQuery.addEventListener('change', syncTouchMode);
    window.addEventListener('keydown', key, true);
    window.addEventListener('keydown', tab);
    document.addEventListener('mousemove', mouseMove);
    element.addEventListener('mousedown', down);
    element.addEventListener('pointerdown', touchObserve);
    element.addEventListener('contextmenu', preventContext);
    window.addEventListener('mouseup', up);
    document.addEventListener('pointerlockchange', lock);
    document.addEventListener('fullscreenchange', fullscreen);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', hidden);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => { disposed = true; coarseQuery.removeEventListener('change', syncTouchMode); fullscreenChanges.disconnect(); unlockKeyboard(); window.removeEventListener('keydown', key, true); window.removeEventListener('keydown', tab); document.removeEventListener('mousemove', mouseMove); element.removeEventListener('mousedown', down); element.removeEventListener('pointerdown', touchObserve); element.removeEventListener('contextmenu', preventContext); window.removeEventListener('mouseup', up); document.removeEventListener('pointerlockchange', lock); document.removeEventListener('fullscreenchange', fullscreen); window.removeEventListener('blur', clear); document.removeEventListener('visibilitychange', hidden); element.removeEventListener('wheel', wheel); };
  }, [identity]);

  const frame = props.data.frame + (props.clock.paused ? 0 : Math.max(0, Math.min(15, Math.floor((now - receivedAt.current) / 10))));
  const zoom = zoomAfterShot(own?.weapon ?? '', own?.inventory?.find(item => item.id === own.weapon)?.zoom ?? 0, scopeShot.current, now);
  const flash = own && (own.flashUntil ?? 0) > frame ? Math.max(0, Math.min(1, (own.flashStrength ?? 1000) / 1000)) : 0;
  const phaseLabel = props.data.finished ? '比赛结束' : props.clock.paused ? '已暂停' : props.data.phase === 'freeze' ? '准备开战' : props.data.phase === 'round_end' ? '回合结束' : props.data.bomb?.planted ? '炸弹已安装' : '';
  const mode = mapMode(props.data.mapId) ?? '';
  const clock = matchClock(mode, props.data.phase, props.data.phaseEndsAt - frame, !!props.data.bomb?.planted);
  const hud = loaded.current?.manifest.hud;
  const progress = own ? actionProgress(own, props.data.bomb, frame) : undefined;
  const scoped = !!zoom && ['scout', 'awp', 'g3sg1', 'sg550'].includes(own?.weapon ?? '');
  const observing = !own?.alive || !!props.room.spectating;
  const candidates = observing ? observerCandidates(props.data.players, own, !!props.room.spectating) : [];
  const observed = observing ? candidates.find(player => player.seat === watch) ?? candidates[0] : undefined;
  const observedName = observed ? props.room.seats[observed.seat]?.name ?? '玩家' : '';
  return <div className={`cs16-board${buyOpen ? ' cs16-buying' : ''}${scoreboard ? ' cs16-scoring' : ''}`} data-cs16-board data-ready={ready ? 'true' : 'false'} ref={root} tabIndex={-1} aria-label="反恐精英战场" onPointerDownCapture={event => { const isTouch = event.pointerType === 'touch'; touchPointer.current = isTouch; if (isTouch) { touchMode.current = true; if (document.pointerLockElement === canvas.current) { try { beginTouch(); } catch {} } } else if (event.pointerType === 'mouse') { touchMode.current = false; if (autoFiring.current) { autoFiring.current = false; process.current(true); } } }}>
    <canvas ref={canvas} data-cs16-canvas aria-label={`${mapName(props.data.mapId)}第一人称战场`} />
    {ready && <>
      {clock && <div data-chat-protected className="cs16-match-hud"><HudSprite hud={hud} base={props.assets} name="stopwatch" /><strong>{clock}</strong></div>}
      {phaseLabel && <div className="cs16-round-message">{phaseLabel}</div>}
      <div className="cs16-damage-overlay" ref={damageOverlay} data-cs16-damage data-front="0" data-rear="0" data-left="0" data-right="0" data-flash="0" aria-hidden="true"><span className="cs16-damage-flash" /><span className="cs16-damage-edge cs16-damage-front" /><span className="cs16-damage-edge cs16-damage-rear" /><span className="cs16-damage-edge cs16-damage-left" /><span className="cs16-damage-edge cs16-damage-right" /><span className="cs16-damage-arc cs16-damage-arc-front" /><span className="cs16-damage-arc cs16-damage-arc-rear" /><span className="cs16-damage-arc cs16-damage-arc-left" /><span className="cs16-damage-arc cs16-damage-arc-right" /></div>
      <div ref={crosshairElement} className={`cs16-crosshair${scoped ? ' cs16-scoped' : ''}${now < hitUntil ? ' cs16-hit-confirmed' : ''}`} data-cs16-crosshair data-gap="4" data-len="5" data-alpha="255" aria-hidden="true"><i /><b /></div>
      <div ref={targetIdElement} className="cs16-target-id" data-cs16-target-id data-tone="" aria-live="off" />
      {!!flash && <div className="cs16-flash" style={{ opacity: flash }} aria-hidden="true" />}
      <div className="cs16-kill-feed">{feed.filter(event => event.frame > frame - 700).map(event => <div key={event.id} aria-label={`${props.room.seats[event.seat]?.name ?? '玩家'}使用${itemName(event.weapon ?? '')}${event.value === 1 ? '爆头' : '击杀'}${props.room.seats[event.target ?? -1]?.name ?? '玩家'}`}><span className={`cs16-name-${props.data.players[event.seat]?.team}`}>{props.room.seats[event.seat]?.name ?? '玩家'}</span><HudSprite hud={hud} base={props.assets} name={hud?.killIcons[event.weapon === 'hegrenade' ? 'grenade' : event.weapon ?? ''] ?? 'd_skull'} label={itemName(event.weapon ?? '')} />{event.value === 1 && <HudSprite hud={hud} base={props.assets} name="d_headshot" label="爆头" />}<span className={`cs16-name-${props.data.players[event.target ?? -1]?.team}`}>{props.room.seats[event.target ?? -1]?.name ?? '玩家'}</span></div>)}</div>
      {own && <>
        <ClassicStatus hud={hud} base={props.assets} player={own} view={props.data} frame={frame} />
        <div data-chat-protected className="cs16-vitals"><span><HudSprite hud={hud} base={props.assets} name="cross" /><HudNumber hud={hud} base={props.assets} value={own.health ?? 0} label={`生命 ${own.health ?? 0}`} /></span><span><HudSprite hud={hud} base={props.assets} name={own.helmet ? 'suithelmet_full' : 'suit_full'} /><HudNumber hud={hud} base={props.assets} value={own.armor ?? 0} label={`护甲 ${own.armor ?? 0}`} /></span></div>
        <div data-chat-protected className="cs16-money"><HudSprite hud={hud} base={props.assets} name="dollar" /><HudNumber hud={hud} base={props.assets} value={own.money ?? 0} label={`金钱 ${own.money ?? 0}`} /></div>
        <div data-chat-protected className="cs16-ammo" aria-label={`${itemName(own.weapon)}，弹匣 ${own.ammo ?? 0}，备弹 ${own.reserve ?? 0}`}><HudNumber hud={hud} base={props.assets} value={own.ammo ?? 0} /><span className="cs16-ammo-divider" /><HudNumber hud={hud} base={props.assets} value={own.reserve ?? 0} /><HudSprite hud={hud} base={props.assets} name={hud?.weapons[own.weapon]?.ammo ?? ''} /></div>
        {own.flashlight && <div className="cs16-flashlight-status" aria-label={`手电筒，电量 ${own.flashlightCharge ?? 0}`}><HudSprite hud={hud} base={props.assets} name="flash_full" /></div>}
        {damage && now < damage.until && <div className="cs16-damage-info">{damage.group === 1 ? '头部中弹' : damage.group === 6 || damage.group === 7 ? '腿部中弹' : '身体中弹'}</div>}
        {progress && <div className="cs16-action-progress" role="progressbar" aria-label={progress.kind === 'plant' ? '安装 C4' : '拆除 C4'} aria-valuemin={0} aria-valuemax={1000} aria-valuenow={progress.value}><span style={{ width: `${progress.value / 10}%` }} /></div>}
        {own.alive && <div className="cs16-inventory" aria-label="携带装备">{inventorySlots(own.inventory ?? [], own.weapon).map(item => <button type="button" key={item.id} data-touch-control data-cs16-select={item.id} data-cs16-slot={weapons.find(weapon => weapon.id === item.id)?.slot ?? (item.id === 'knife' ? 3 : 4)} aria-label={`切换${item.label === '投掷物' ? `${item.label}：${itemName(item.next)}` : item.label}`} aria-pressed={own.weapon === item.id} disabled={!canControl()} onClick={() => select(item.next)}>{item.label}</button>)}</div>}
        <div className="cs16-battle-tools"><button type="button" data-cs16-open-buy disabled={!own.alive || props.room.spectating} onClick={() => openBuy()}>购买</button><button type="button" data-cs16-open-score aria-pressed={scoreboard} onClick={() => setScoreboard(value => !value)}>战绩</button></div>
      </>}
      {observing && <div className="cs16-spectator" data-cs16-observer-seat={observed?.seat ?? -1} aria-label={observed ? `观看 ${observedName}` : '等待下一回合'}>{observed ? <span className={`cs16-name-${observed.team}`}>{observedName}</span> : <span>等待下一回合</span>}</div>}
      {!locked && own?.alive && !buyOpen && !props.room.seats[props.room.you]?.autoPlay && <button type="button" className="cs16-lock-hint" onClick={lockMouse}>点击战场锁定鼠标</button>}
      {own?.alive && <TouchControls ref={touchControls} nightVisionOwned={!!own.nightVisionOwned} nightVision={!!own.nightVision} flashlight={!!own.flashlight} disabled={!canControl()} weapon={own.weapon} weaponState={own.inventory?.find(item => item.id === own.weapon)} useLabel={props.data.bomb?.planted && own.team === 'ct' ? '拆弹' : mode === 'hostage' && own.team === 'ct' ? '营救' : '使用'} buy={props.data.buyZone && props.data.buyAllowed ? openBuy : undefined} native={record} begin={beginTouch} error={setError} interrupted={() => channel.current?.release(facing.current.yaw, facing.current.pitch)} changed={value => { touch.current = value; process.current(true); }} look={(x, y) => { if (!canControl()) return; facing.current.yaw = angle(facing.current.yaw - x * 144); facing.current.pitch = safePitch(facing.current.pitch + y * 96); prediction.current?.face(facing.current.yaw, facing.current.pitch); }} />}
    </>}
    {scoreboard && <Scoreboard room={props.room} view={props.data} close={() => setScoreboard(false)} />}
    {buyOpen && own && <BuyMenu player={own} prices={loaded.current?.weapons ?? []} mode={mode} allowed={!!props.data.buyAllowed} close={closeBuy} error="" buy={buyItem} category={buyCategory} choose={chooseBuy} />}
    {error && !buyOpen && !initialized.current && <button type="button" className="cs16-retry" onClick={() => setAttempt(value => value + 1)}>重新加载</button>}
  </div>;
}
