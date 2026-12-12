import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { BoardProps } from '../../../web/src/game-api/module';
import { loadGameAssets } from './assets';
import { NativeWorld, type WorldAction, type WorldBuildable, type WorldView } from './runtime';
import { LocalClient, ResyncRequired, readObservation, type NetworkView } from './client';
import { Scene, type Camera, type DragBox, type OrderMarker } from './scene';
import { Art, OriginalSidebar, OriginalText } from './Chrome';
import { OriginalAudio } from './audio';
import { canPlaceFootprint, classifyWheel, dragGestureMode, edgeScroll, edgeScrollStep, shouldCommandFriendly, stepCursor, wheelZoomTarget } from './input';
import { DEFAULT_MAP_ID } from './maps';
import { useGameController } from '../../../web/src/controllers/use-game-controller';
import { keyLabel, type ControllerProfile, type ControllerSettingsData } from '../../../web/src/controllers/input';
import './style.css';

const DEFAULT_KEYS: Record<string, string> = {
  stop: 'KeyS',
  guard: 'KeyG',
  scatter: 'KeyX',
  repair: 'KeyR',
  sell: 'KeyY',
  home: 'Space',
  sidebar: 'Tab',
  production: 'KeyB',
  zoomIn: 'Equal',
  zoomOut: 'Minus',
  forceAttack: 'ControlLeft',
  forceMove: 'AltLeft',
  append: 'ShiftLeft',
  confirm: 'Enter',
  cancel: 'Backspace',
};

function uiFingerprint(value: WorldView, authoritative: WorldView | undefined, seat: number) {
  let selected = 0, factories = 0, dome = 0;
  const owner = seat + 12;
  for (const object of value.objects) {
    if (object.owner !== owner || object.sub !== 0) continue;
    if (object.selected) selected++;
    if (object.name === 'FACT') factories++;
    if (object.name === 'DOME') dome = 1;
  }
  const confirmed = authoritative?.buildables;
  let build = '';
  for (const item of value.buildables) {
    const auth = confirmed?.find(entry => entry.buildableType === item.buildableType && entry.id === item.id);
    if (confirmed && !auth) continue;
    const completed = item.completed && (!confirmed || !!auth?.completed);
    const constructing = item.constructing || item.completed && !completed;
    const clock = completed ? 55 : constructing || item.hold ? 1 + Math.min(53, Math.floor((item.completed && !completed ? 999 : item.progress) * 54 / 1000)) : 0;
    build += `${item.type}:${item.id}:${completed ? 1 : 0}${constructing ? 1 : 0}${item.hold ? 1 : 0}${item.busy ? 1 : 0}:${clock};`;
  }
  return `${value.faction}|${value.credits}|${value.power}|${value.demand}|${authoritative?.power ?? value.power}|${value.chronoTarget ? 1 : 0}|${selected}|${factories}|${dome}|${build}`;
}

type Drag = { id: number; x: number; y: number; worldX: number; worldY: number; camera: Camera; moved: boolean; selecting: boolean; allowDrag: boolean; thresholdSquared: number; button: number; started: number; touch: boolean; locked: boolean; target?: [number, number] };
type Pinch = { distance: number; camera: Camera; worldX: number; worldY: number; x: number; y: number; started: number; moved: boolean };
type GestureZoomEvent = Event & { scale?: number; clientX?: number; clientY?: number };

export function Board(props: BoardProps<NetworkView>) {
  const latest = useRef(props); latest.current = props;
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), mini = useRef<HTMLCanvasElement>(null), cursorCanvas = useRef<HTMLCanvasElement>(null);
  const client = useRef<LocalClient | undefined>(undefined), scene = useRef<Scene | undefined>(undefined);
  const sounds = useRef<OriginalAudio | undefined>(undefined);
  const observation = useRef<WorldView | undefined>(undefined);
  const perspective = () => latest.current.room.spectating ? latest.current.data.p ?? 0 : latest.current.room.you;
  const radarZoom = useRef(1);
  const camera = useRef<Camera>({ x: 0, y: 744, zoom: 1500 });
  const current = useRef<WorldView | undefined>(undefined), placing = useRef<WorldBuildable | undefined>(undefined);
  const chronoPending = useRef(false), chronoDismissed = useRef(false);
  const deployment = useRef<{ type: number; id: number; frame: number } | undefined>(undefined);
  const special = useRef<WorldBuildable | undefined>(undefined), groups = useRef(new Map<number, [number, number][]>());
  const drag = useRef<Drag | undefined>(undefined), pinch = useRef<Pinch | undefined>(undefined), box = useRef<DragBox | undefined>(undefined), marker = useRef<OrderMarker | undefined>(undefined);
  const pointers = useRef(new Map<number, { x: number; y: number }>()), keys = useRef(new Set<string>());
  const inputAt = useRef<number | undefined>(undefined), readyRef = useRef(false), recoverRef = useRef<() => void>(() => {});
  const [view, setView] = useState<WorldView>(), [activeScene, setScene] = useState<Scene>(), [ready, setReady] = useState(false);
  const rejected = useRef(0);
  const [touchInput, setTouchInput] = useState(() => matchMedia('(pointer: coarse)').matches);
  const touchInputRef = useRef(touchInput); touchInputRef.current = touchInput;
  const [touchAction, setTouchAction] = useState<'' | 'forceAttack' | 'forceMove'>('');
  const touchActionRef = useRef(touchAction); touchActionRef.current = touchAction;
  const [touchBoxMode, setTouchBoxMode] = useState(false);
  const touchBoxModeRef = useRef(touchBoxMode); touchBoxModeRef.current = touchBoxMode;
  const [touchAppend, setTouchAppend] = useState(false);
  const touchAppendRef = useRef(touchAppend); touchAppendRef.current = touchAppend;
  const [placingActive, setPlacingActive] = useState(false);
  const [specialActive, setSpecialActive] = useState(false);
  const [groupMask, setGroupMask] = useState(0);
  const placementSnap = useRef(false);
  const stageHold = useRef<number | undefined>(undefined);
  const groupHold = useRef<{ timer: number; id: number; group: number; fired: boolean } | undefined>(undefined);
  const [error, setError] = useState(''), [mode, setMode] = useState(''), [sidebar, setSidebar] = useState(true), [dimensions, setDimensions] = useState({ width: 640, height: 400 }), [helpOpen, setHelpOpen] = useState(false), [keyBindings, setKeyBindings] = useState<Record<string, string>>(DEFAULT_KEYS);
  const modeRef = useRef(mode); modeRef.current = mode;
  const helpOpenRef = useRef(helpOpen); helpOpenRef.current = helpOpen;
  const uiSig = useRef('');
  const hover = useRef({ x: 0, y: 0 });
  const cursor = useRef({ x: 320, y: 200 });
  const cursorFrameRef = useRef(-1);
  const pointerLocked = useRef(false);
  const lastTick = useRef(0);
  const trackpadUntil = useRef(0);
  const gestureZoom = useRef<number | undefined>(undefined);
  const miniDragging = useRef(false);
  const pressedControl = useRef<{ element: HTMLButtonElement; button: number } | undefined>(undefined);
  const hoveredControl = useRef<HTMLButtonElement | undefined>(undefined);
  const viewport = useRef({ width: 0, height: 0 });
  const painted = useRef<{ view: WorldView; camera: Camera; width: number; height: number } | undefined>(undefined);
  const enabled = () => readyRef.current && !helpOpenRef.current && !client.current?.error && !latest.current.room.loading && !latest.current.room.game?.finished && !latest.current.room.spectating && !latest.current.room.seats[latest.current.room.you]?.autoPlay && (latest.current.inputWindow ?? 1) > 0;
  const controllerProcess = useRef<() => void>(() => {}), controllerPrevious = useRef(new Set<string>()), productionNavigation = useRef(false);
  const activate = useRef<(world: { x: number; y: number }, target?: [number, number]) => void>(() => {});
  const keyboardAim = useRef(false);
  const controller = useGameController({ gameId: 'redalert', userId: props.room.seats[props.room.you]?.id ?? '', scope: `${props.room.id}:${props.data.e}:${props.room.you}`, root, enabled, menu: () => productionNavigation.current ? root.current?.querySelector<HTMLElement>('.ra-sidebar') ?? null : null, menuActions: { production: 'cancel', up: 'navUp', down: 'navDown', left: 'navLeft', right: 'navRight' }, captureMappedModifiers: enabled, changed: () => controllerProcess.current(), error: setError });

  const clamp = () => { const rect = canvas.current?.getBoundingClientRect(); if (rect && scene.current) camera.current = scene.current.clamp(camera.current, Math.round(rect.width), Math.round(rect.height)); };
  const clearHoveredControl = () => { if (hoveredControl.current) { delete hoveredControl.current.dataset.virtualHover; hoveredControl.current = undefined; } };
  const unlockPointer = () => { if (root.current && document.pointerLockElement === root.current) { try { document.exitPointerLock(); } catch {} } };
  const clearStageHold = () => { if (stageHold.current !== undefined) { window.clearTimeout(stageHold.current); stageHold.current = undefined; } };
  const clearGroupHold = () => { if (groupHold.current) { window.clearTimeout(groupHold.current.timer); groupHold.current = undefined; } };
  const setPlacing = (item?: WorldBuildable) => { placing.current = item; setPlacingActive(!!item); if (!item) placementSnap.current = false; };
  const setSpecialWeapon = (item?: WorldBuildable) => { special.current = item; setSpecialActive(!!item); };
  const syncGroupMask = () => { let mask = 0; for (let g = 1; g <= 4; g++) if (groups.current.get(g)?.length) mask |= 1 << g; setGroupMask(mask); };
  const saveGroup = (group: number) => { if (!client.current) return; groups.current.set(group, client.current.selectedUnits); syncGroupMask(); };
  const recallGroup = (group: number, append: boolean) => { if (!client.current) return; const owned = current.current?.objects ?? []; const stored = (groups.current.get(group) ?? []).filter(([type, id]) => owned.some(object => object.type === type && object.id === id && object.owner === perspective() + 12 && object.sub === 0)); const units = append ? [...client.current.selectedUnits, ...stored] : stored; inputAt.current = performance.now(); client.current.select([...new Map(units.map(unit => [unit.join(':'), unit])).values()].slice(0, 64)); };
  const releaseGestures = () => { clearStageHold(); clearGroupHold(); keys.current.clear(); pointers.current.clear(); drag.current = undefined; pinch.current = undefined; box.current = undefined; miniDragging.current = false; pressedControl.current = undefined; gestureZoom.current = undefined; clearHoveredControl(); };
  const lockPointer = (clientX: number, clientY: number) => {
    const board = root.current;
    if (!board || !enabled() || document.pointerLockElement === board || typeof board.requestPointerLock !== 'function') return;
    const rect = board.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width)), height = Math.max(1, Math.round(rect.height));
    cursor.current = { x: Math.max(0, Math.min(width - 1, Math.round(clientX - rect.left))), y: Math.max(0, Math.min(height - 1, Math.round(clientY - rect.top))) };
    try { const request = board.requestPointerLock() as unknown as Promise<void> | undefined; if (request && typeof request.catch === 'function') void request.catch(() => {}); } catch {}
  };
  const stageCoordsFromBoard = (bx: number, by: number) => {
    const board = root.current?.getBoundingClientRect(), stage = canvas.current?.getBoundingClientRect();
    if (!board || !stage) return { x: bx, y: by, inside: false, width: 0, height: 0 };
    const x = Math.round(bx - (stage.left - board.left)), y = Math.round(by - (stage.top - board.top));
    const width = Math.round(stage.width), height = Math.round(stage.height);
    return { x, y, inside: x >= 0 && y >= 0 && x < width && y < height, width, height };
  };
  const moveMinimapAt = (clientX: number, clientY: number) => {
    if (!mini.current || !scene.current || !canvas.current) return false;
    const rect = mini.current.getBoundingClientRect(), stage = canvas.current.getBoundingClientRect();
    if (Math.round(rect.width) <= 0 || Math.round(rect.height) <= 0) return false;
    const target = scene.current.minimapPoint(camera.current, Math.round(stage.width), Math.round(stage.height), radarZoom.current, Math.floor((clientX - rect.left) * 146 / rect.width), Math.floor((clientY - rect.top) * 130 / rect.height));
    if (!target) return false;
    camera.current.x = target.x - Math.floor(stage.width * 500 / camera.current.zoom); camera.current.y = target.y - Math.floor(stage.height * 500 / camera.current.zoom); clamp();
    return true;
  };
  const home = () => { const state = current.current, rect = canvas.current?.getBoundingClientRect(); if (!state || !rect) return; const base = state.objects.find(object => object.owner === perspective() + 12 && (object.name === 'FACT' || object.name === 'MCV')); if (!base) return; camera.current.x = base.centerX - Math.floor(rect.width * 500 / camera.current.zoom); camera.current.y = base.centerY - Math.floor(rect.height * 500 / camera.current.zoom); clamp(); };
  const changeZoom = (value: number, x?: number, y?: number) => { const rect = canvas.current?.getBoundingClientRect(); if (!rect || !scene.current) return; const sx = x ?? Math.round(rect.width / 2), sy = y ?? Math.round(rect.height / 2); const point = scene.current.worldPoint(camera.current, sx, sy); const next = Math.max(500, Math.min(3000, Math.round(value))); camera.current = { zoom: next, x: point.x - Math.round(sx * 1000 / next), y: point.y - Math.round(sy * 1000 / next) }; clamp(); };
  const submit = (action: WorldAction) => { if (!enabled() || !client.current) return false; deployment.current = undefined; try { inputAt.current = performance.now(); client.current.submit(action); setError(''); return true; } catch (failure) { setError(failure instanceof Error ? failure.message : '操作未能执行'); return false; } };
  const dismiss = () => { if (placing.current || special.current || current.current?.chronoTarget) submit({ kind: 'dismiss' }); chronoPending.current = false; chronoDismissed.current = true; setSpecialWeapon(undefined); setMode(''); setPlacing(undefined); setTouchAction(''); setTouchBoxMode(false); box.current = undefined; client.current?.select([]); };
  const changeMode = (value: string) => { dismiss(); setMode(value); };

  const beginStageGesture = (id: number, at: { x: number; y: number }, button: number, touch: boolean, lockedGesture: boolean) => {
    if (!scene.current || !canvas.current) return;
    const displayed = painted.current;
    const rect = canvas.current.getBoundingClientRect();
    const displayedCamera = displayed?.camera ?? camera.current;
    const x = displayed && Math.round(rect.width) > 0 ? Math.round(at.x * displayed.width / rect.width) : at.x;
    const y = displayed && Math.round(rect.height) > 0 ? Math.round(at.y * displayed.height / rect.height) : at.y;
    const world = scene.current.worldPoint(displayedCamera, x, y);
    const displayedView = displayed?.view ?? current.current;
    const target = displayedView ? scene.current.hit(displayedView, world.x, world.y, displayedCamera.zoom) : undefined;
    const specialMode = !!placing.current || !!special.current || !!modeRef.current;
    const gestureMode = dragGestureMode(touch, button, false, touchBoxModeRef.current);
    const allowDrag = touch || button !== 0 || !specialMode;
    clearStageHold();
    drag.current = { id, x: at.x, y: at.y, worldX: world.x, worldY: world.y, camera: { ...camera.current }, moved: false, selecting: gestureMode.mode === 'box' && !specialMode, allowDrag, thresholdSquared: gestureMode.thresholdSquared, button, started: Math.floor(performance.now()), touch, locked: lockedGesture, target: target && target.type <= 4 ? [target.type, target.id] : undefined };
    if (touch && !specialMode && !touchBoxModeRef.current) {
      stageHold.current = window.setTimeout(() => {
        stageHold.current = undefined;
        const activeGesture = drag.current;
        if (!activeGesture || activeGesture.id !== id || activeGesture.moved) return;
        activeGesture.selecting = true;
        box.current = { x: activeGesture.worldX, y: activeGesture.worldY, x2: activeGesture.worldX, y2: activeGesture.worldY };
      }, 400);
    }
  };
  const moveStageGesture = (at: { x: number; y: number }, pointerId?: number) => {
    keyboardAim.current = false;
    if (!scene.current) return;
    const world = scene.current.worldPoint(camera.current, at.x, at.y);
    hover.current = { x: Math.floor(world.x / 24), y: Math.floor(world.y / 24) };
    const gesture = drag.current;
    if (!gesture || pointerId !== undefined && gesture.id !== pointerId) return;
    const dx = at.x - gesture.x, dy = at.y - gesture.y;
    if (gesture.touch && Math.floor(performance.now()) - gesture.started >= 400 && !gesture.moved) gesture.selecting = true;
    if (dx * dx + dy * dy >= gesture.thresholdSquared) { gesture.moved = true; clearStageHold(); }
    if (!gesture.moved || !gesture.allowDrag) return;
    if (gesture.selecting) box.current = { x: gesture.worldX, y: gesture.worldY, x2: world.x, y2: world.y };
    else {
      camera.current = { ...gesture.camera, x: gesture.camera.x - Math.round(dx * 1000 / gesture.camera.zoom), y: gesture.camera.y - Math.round(dy * 1000 / gesture.camera.zoom) };
      clamp();
      if (gesture.touch && placing.current && canvas.current) {
        const stageRect = canvas.current.getBoundingClientRect();
        const center = scene.current.worldPoint(camera.current, Math.round(stageRect.width / 2), Math.round(stageRect.height / 2));
        hover.current = { x: Math.floor(center.x / 24), y: Math.floor(center.y / 24) };
      }
    }
  };
  const finishStageGesture = (at: { x: number; y: number }, pointerId?: number) => {
    clearStageHold();
    const gesture = drag.current;
    if (!gesture || pointerId !== undefined && gesture.id !== pointerId) return;
    drag.current = undefined;
    if (!current.current || !client.current || !scene.current) return;
    const world = gesture.touch && !gesture.moved ? { x: gesture.worldX, y: gesture.worldY } : scene.current.worldPoint(camera.current, at.x, at.y);
    try {
      if (box.current) {
        const rect = box.current; box.current = undefined;
        if (touchBoxModeRef.current) setTouchBoxMode(false);
        if (enabled()) {
          inputAt.current = performance.now();
          const boxed = current.current.objects.filter(object => object.owner === perspective() + 12 && object.selectable && object.sub === 0 && object.centerX >= Math.min(rect.x, rect.x2) && object.centerX <= Math.max(rect.x, rect.x2) && object.centerY >= Math.min(rect.y, rect.y2) && object.centerY <= Math.max(rect.y, rect.y2)).map(object => [object.type, object.id] as [number, number]);
          const combined = keys.current.has('append') || touchAppendRef.current ? [...client.current.selectedUnits, ...boxed] : boxed;
          client.current.select([...new Map(combined.map(unit => [unit.join(':'), unit])).values()].slice(0, 64));
        }
        return;
      }
      if (gesture.moved && gesture.allowDrag || !enabled()) return;
      if (gesture.button === 2) { dismiss(); return; }
      if (gesture.button === 1) return;
      activate.current(world, gesture.target);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法执行该操作'); }
  };

  useEffect(() => { setPlacing(undefined); setSpecialWeapon(undefined); deployment.current = undefined; chronoPending.current = false; chronoDismissed.current = false; groups.current.clear(); setGroupMask(0); setMode(''); setTouchAction(''); setTouchBoxMode(false); setTouchAppend(false); setHelpOpen(false); uiSig.current = ''; }, [props.room.id, props.data.e]);

  useEffect(() => {
    const userId = props.room.seats[props.room.you]?.id ?? '';
    if (!userId) return;
    let alive = true;
    const applyProfile = (profile?: ControllerProfile) => { if (alive && profile?.keyboard) setKeyBindings({ ...DEFAULT_KEYS, ...profile.keyboard }); };
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string; model?: string; profile?: ControllerProfile }>).detail;
      if (detail?.userId === userId && detail?.model === 'game:redalert') applyProfile(detail.profile);
    };
    window.addEventListener('controller-settings-changed', onChanged);
    void fetch('/api/controllers?game=redalert').then(response => response.ok ? response.json() as Promise<ControllerSettingsData> : undefined).then(settings => applyProfile(settings?.profiles?.['game:redalert'])).catch(() => {});
    return () => { alive = false; window.removeEventListener('controller-settings-changed', onChanged); };
  }, [props.room.seats[props.room.you]?.id]);

  useEffect(() => { const element = root.current; if (!element) return; const observer = new ResizeObserver(entries => { const rect = entries[0].contentRect; const width = Math.round(rect.width), height = Math.round(rect.height); setDimensions({ width, height }); cursor.current = stepCursor(cursor.current, 0, 0, width, height); }); observer.observe(element); return () => observer.disconnect(); }, []);

  useEffect(() => {
    const query = matchMedia('(pointer: coarse)');
    const sync = () => setTouchInput(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (props.room.game?.finished || props.room.spectating || props.room.seats[props.room.you]?.autoPlay || props.room.loading || (props.inputWindow ?? 1) === 0) {
      releaseGestures();
      unlockPointer();
    }
  }, [props.room.game?.finished, props.room.spectating, props.room.seats[props.room.you]?.autoPlay, props.room.loading, props.inputWindow]);

  useEffect(() => {
    const abort = new AbortController(); let active = true, recovering = false, frame = 0, audioFrame = -1, audioCursor = 0, audioRollbacks = -1, retryAt = 0;
    let bytes = { loaded: 0, total: 0 };
    readyRef.current = false; setReady(false); setError(''); uiSig.current = '';
    const commitUI = (value: WorldView, authoritative?: WorldView) => {
      const sig = uiFingerprint(value, authoritative, perspective());
      if (sig !== uiSig.current) { uiSig.current = sig; setView(value); }
    };
    const restore = async (initial: boolean) => {
      if (recovering || !initial && Math.floor(performance.now()) < retryAt) return;
      recovering = true;
      try {
        const assets = await loadGameAssets(latest.current.assets, progress => { bytes = { loaded: progress.loaded, total: progress.total }; if (initial) latest.current.onLoadProgress?.(Math.floor(progress.percent * 85 / 100), progress.label, bytes); }, abort.signal);
        if (!active) return;
        if (!latest.current.room.spectating && !sounds.current) { latest.current.onLoadProgress?.(85, '准备原版音效', bytes); const audio = await OriginalAudio.create(assets.sounds, latest.current.audio, latest.current.data.e, abort.signal); if (!active) { audio.close(); return; } sounds.current = audio; }
        const response = await fetch(`/api/rooms/${encodeURIComponent(latest.current.room.id)}/sync`, { signal: abort.signal });
        if (!response.ok) throw new Error('无法读取当前战场，请重新连接');
        const body = new Uint8Array(await response.arrayBuffer());
        const sync = JSON.parse(new TextDecoder().decode(body)).data as { view: NetworkView; checkpoint?: string };
        if (!scene.current) { scene.current = new Scene(assets, sync.view.m ?? latest.current.data.m ?? DEFAULT_MAP_ID); setScene(scene.current); }
        if (latest.current.room.spectating) {
          const visible = await readObservation(sync.view);
          if (!active) return;
          if (!visible || sync.view.e !== latest.current.data.e) throw new Error('无法读取观战画面');
          observation.current = visible; current.current = visible; uiSig.current = ''; setView(visible);
        } else {
        if (!sync.checkpoint || sync.view.e !== latest.current.data.e || sync.view.a !== latest.current.room.you) throw new Error('当前账号无法读取此战场');
        if (initial) latest.current.onLoadProgress?.(90, '初始化本地规则', { loaded: bytes.loaded + body.length, total: bytes.total + body.length });
        const encoded = Uint8Array.from(atob(sync.checkpoint), value => value.charCodeAt(0));
        const world = await NativeWorld.create(assets.core, assets.rules, encoded);
        if (!active) return;
        const initialFeed = world.audio(latest.current.room.you, 0);
        sounds.current?.sync(initialFeed, world.frame); audioFrame = -1; audioCursor = initialFeed.cursor; audioRollbacks = 0;
        const selection = client.current?.selectedUnits ?? [];
        client.current = new LocalClient(world, latest.current.room.you, sync.view.e, value => { if (!active) return; current.current = value; commitUI(value, client.current?.authoritativeView); }, input => latest.current.act(input as unknown as Record<string, unknown>));
        client.current.accept(sync.view);
        client.current.resetClock();
        client.current.accept(latest.current.data);
        const owned = client.current.getView().objects;
        client.current.select(selection.filter(([type, id]) => owned.some(object => object.type === type && object.id === id && object.owner === latest.current.room.you + 12 && object.sub === 0)));
        current.current = client.current.getView(); uiSig.current = ''; commitUI(current.current, client.current.authoritativeView);
        const syncedFeed = world.audio(latest.current.room.you, 0);
        sounds.current?.sync(syncedFeed, world.frame); audioCursor = syncedFeed.cursor; audioRollbacks = client.current.rollbackCount;
        if (placing.current && (!current.current.placement.length || !current.current.buildables.some(item => item.buildableType === placing.current!.buildableType && item.id === placing.current!.id && item.completed))) setPlacing(undefined);
        if (special.current && (special.current.id === 8 ? !current.current.chronoTarget : !current.current.buildables.some(item => item.buildableType === special.current!.buildableType && item.id === special.current!.id && item.completed))) setSpecialWeapon(undefined);
        if (initial) { camera.current.zoom = 1500; home(); latest.current.onLoadProgress?.(98, '绘制战场', { loaded: bytes.loaded + body.length, total: bytes.total + body.length }); }
        }
        if (initial && latest.current.room.spectating) { camera.current.zoom = 1500; home(); latest.current.onLoadProgress?.(98, '绘制观战画面', { loaded: bytes.loaded + body.length, total: bytes.total + body.length }); }
        setError('');
      } catch (failure) {
        retryAt = Math.floor(performance.now()) + 1000;
        if (active && !abort.signal.aborted) { const message = failure instanceof Error ? failure.message : '战场准备失败'; setError(message); if (initial) latest.current.onLoadError?.(message); }
      } finally { recovering = false; }
    };
    recoverRef.current = () => { void restore(false); };
    void restore(true);
    const release = () => { releaseGestures(); unlockPointer(); };
    const paintCursor = (edgeFrame: number, validModeTarget: boolean, now: number) => {
      const overlay = cursorCanvas.current, painter = scene.current;
      if (!overlay) return;
      if (!pointerLocked.current || !painter) { overlay.style.display = 'none'; return; }
      const at = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
      const frameIndex = painter.cursorFrame(at.inside && enabled() ? modeRef.current : '', validModeTarget, now, edgeFrame);
      const sprite = painter.cursorSprite(frameIndex);
      if (cursorFrameRef.current !== frameIndex) {
        overlay.width = sprite.width; overlay.height = sprite.height;
        overlay.getContext('2d')!.clearRect(0, 0, sprite.width, sprite.height);
        overlay.getContext('2d')!.drawImage(sprite.canvas, 0, 0);
        cursorFrameRef.current = frameIndex;
      }
      overlay.style.display = 'block';
      overlay.style.transform = `translate(${cursor.current.x - sprite.hotX}px, ${cursor.current.y - sprite.hotY}px)`;
      overlay.dataset.x = String(cursor.current.x);
      overlay.dataset.y = String(cursor.current.y);
      overlay.dataset.frame = String(frameIndex);
    };
    const onPointerLockChange = () => {
      const board = root.current;
      const activeLock = !!board && document.pointerLockElement === board;
      const wasLocked = pointerLocked.current;
      pointerLocked.current = activeLock;
      if (board) board.dataset.pointerLocked = activeLock ? 'true' : 'false';
      if (activeLock) {
        if (drag.current && !drag.current.touch) drag.current.locked = true;
        clearHoveredControl();
        paintCursor(0, false, performance.now());
      } else if (wasLocked) {
        paintCursor(0, false, performance.now());
        clearHoveredControl();
        miniDragging.current = false;
        pressedControl.current = undefined;
        if (drag.current?.locked) { drag.current = undefined; box.current = undefined; }
      }
    };
    const updateVirtualHover = () => {
      const board = root.current;
      if (!board) return;
      const rect = board.getBoundingClientRect();
      const target = document.elementFromPoint(rect.left + cursor.current.x, rect.top + cursor.current.y);
      const button = target?.closest<HTMLButtonElement>('button[data-redalert-control]');
      const next = button && board.contains(button) && !button.disabled ? button : undefined;
      if (hoveredControl.current !== next) {
        clearHoveredControl();
        if (next) { next.dataset.virtualHover = 'true'; hoveredControl.current = next; }
      }
    };
    const lockedMove = (event: MouseEvent) => {
      const board = root.current;
      if (!pointerLocked.current || !board || document.pointerLockElement !== board) return;
      const rect = board.getBoundingClientRect();
      cursor.current = stepCursor(cursor.current, event.movementX, event.movementY, Math.round(rect.width), Math.round(rect.height));
      const overlay = cursorCanvas.current;
      if (overlay && scene.current) {
        const frameIndex = cursorFrameRef.current >= 0 ? cursorFrameRef.current : 0;
        const sprite = scene.current.cursorSprite(frameIndex);
        overlay.style.transform = `translate(${cursor.current.x - sprite.hotX}px, ${cursor.current.y - sprite.hotY}px)`;
        overlay.dataset.x = String(cursor.current.x);
        overlay.dataset.y = String(cursor.current.y);
      }
      if (miniDragging.current) { moveMinimapAt(rect.left + cursor.current.x, rect.top + cursor.current.y); return; }
      const at = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
      if (at.inside) clearHoveredControl();
      else updateVirtualHover();
      if (drag.current?.locked || at.inside) moveStageGesture({ x: at.x, y: at.y });
    };
    const lockedDown = (event: MouseEvent) => {
      const board = root.current;
      if (!pointerLocked.current || !board || document.pointerLockElement !== board || event.button > 2 || drag.current) return;
      productionNavigation.current = false;
      keyboardAim.current = false;
      const rect = board.getBoundingClientRect();
      const clientX = rect.left + cursor.current.x, clientY = rect.top + cursor.current.y;
      const target = document.elementFromPoint(clientX, clientY);
      if (target === mini.current && mini.current && !mini.current.hidden && event.button === 0) {
        miniDragging.current = true;
        moveMinimapAt(clientX, clientY);
        event.preventDefault();
        return;
      }
      const button = target?.closest<HTMLButtonElement>('button[data-redalert-control]');
      if (button && board.contains(button)) {
        const directTarget = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button[data-redalert-control]') : null;
        if (!button.disabled && directTarget !== button) pressedControl.current = { element: button, button: event.button };
        event.preventDefault();
        return;
      }
      const at = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
      if (at.inside) {
        beginStageGesture(-1, { x: at.x, y: at.y }, event.button, false, true);
        event.preventDefault();
      }
    };
    const lockedUp = () => {
      if (miniDragging.current) { miniDragging.current = false; return; }
      if (pressedControl.current) {
        const { element, button } = pressedControl.current;
        pressedControl.current = undefined;
        if (!element.disabled && element.isConnected) {
          if (button === 0) element.click();
          else if (button === 2) element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
        }
        return;
      }
      if (drag.current?.locked) {
        const at = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
        finishStageGesture({ x: at.x, y: at.y });
      }
    };
    const wheel = (event: WheelEvent) => {
      const stage = canvas.current;
      if (!stage || !scene.current) return;
      const stagePoint = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
      const overStage = pointerLocked.current ? stagePoint.inside : event.target === stage;
      if (!overStage) return;
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const ax = pointerLocked.current ? stagePoint.x : Math.round(event.clientX - rect.left);
      const ay = pointerLocked.current ? stagePoint.y : Math.round(event.clientY - rect.top);
      const now = performance.now();
      const kind = classifyWheel(event as WheelEvent & { wheelDeltaY?: number }, trackpadUntil.current, now);
      if (kind === 'pan') {
        trackpadUntil.current = Math.floor(now) + 260;
        camera.current.x += Math.round(event.deltaX * 1000 / camera.current.zoom);
        camera.current.y += Math.round(event.deltaY * 1000 / camera.current.zoom);
        clamp();
        const world = scene.current.worldPoint(camera.current, ax, ay);
        hover.current = { x: Math.floor(world.x / 24), y: Math.floor(world.y / 24) };
        if (box.current) box.current = { ...box.current, x2: world.x, y2: world.y };
        return;
      }
      trackpadUntil.current = 0;
      changeZoom(wheelZoomTarget(camera.current.zoom, event.deltaY, event.ctrlKey), ax, ay);
    };
    const gestureAnchor = (event: GestureZoomEvent) => {
      const stage = canvas.current;
      if (!stage) return undefined;
      const stagePoint = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
      if (pointerLocked.current) return stagePoint.inside ? { x: stagePoint.x, y: stagePoint.y } : undefined;
      if (event.target !== stage) return undefined;
      const rect = stage.getBoundingClientRect();
      return { x: typeof event.clientX === 'number' ? Math.round(event.clientX - rect.left) : Math.round(rect.width / 2), y: typeof event.clientY === 'number' ? Math.round(event.clientY - rect.top) : Math.round(rect.height / 2) };
    };
    const gestureStart = (event: Event) => {
      const zoomEvent = event as GestureZoomEvent;
      if (!gestureAnchor(zoomEvent)) return;
      event.preventDefault();
      gestureZoom.current = camera.current.zoom;
    };
    const gestureChange = (event: Event) => {
      const zoomEvent = event as GestureZoomEvent;
      const anchor = gestureAnchor(zoomEvent);
      if (!anchor || gestureZoom.current === undefined || typeof zoomEvent.scale !== 'number') return;
      event.preventDefault();
      changeZoom(Math.round(gestureZoom.current * zoomEvent.scale), anchor.x, anchor.y);
    };
    const gestureEnd = () => { gestureZoom.current = undefined; };
    const boardElement = root.current;
    boardElement?.addEventListener('wheel', wheel, { passive: false });
    boardElement?.addEventListener('gesturestart', gestureStart, { passive: false });
    boardElement?.addEventListener('gesturechange', gestureChange, { passive: false });
    boardElement?.addEventListener('gestureend', gestureEnd);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    document.addEventListener('mousemove', lockedMove);
    document.addEventListener('mousedown', lockedDown);
    window.addEventListener('mouseup', lockedUp);
    window.addEventListener('blur', release); document.addEventListener('visibilitychange', release);
    const tick = (now: number) => {
      if (!active) return;
      try {
        const dt = lastTick.current > 0 ? Math.min(50, Math.max(1, Math.round(now - lastTick.current))) : 16;
        lastTick.current = now;
        controllerProcess.current();
        const state = client.current, painter = scene.current, stage = canvas.current, board = root.current;
        if (state) { if (latest.current.room.loading) state.resetClock(now); else if (!latest.current.room.game?.finished && !document.hidden) state.step(now); }
        const data = state?.getView() ?? observation.current;
        if (data && painter && stage) {
          current.current = data;
          if (deployment.current) {
            const pending = deployment.current;
            const vehicle = data.objects.find(object => object.type === pending.type && object.id === pending.id && object.owner === perspective() + 12 && object.sub === 0);
            if (!vehicle || !enabled()) deployment.current = undefined;
            else if (data.frame >= pending.frame) { deployment.current = undefined; setError('这里无法展开基地车，请移到开阔的平地后再试'); }
          }
          if (!data.chronoTarget && !state?.authoritativeView.chronoTarget) { chronoPending.current = false; chronoDismissed.current = false; }
          if (data.chronoTarget && state?.authoritativeView.chronoTarget && !chronoPending.current && !chronoDismissed.current && !special.current) { const weapon = data.buildables.find(item => item.type === 11 && item.id === 2 && item.completed); if (weapon) setSpecialWeapon({ ...weapon, id: 8, name: 'SW_Chrono2' }); }
          const keyStep = Math.max(4, Math.round(dt * 720 / camera.current.zoom));
          if (keys.current.has('left')) camera.current.x -= keyStep;
          if (keys.current.has('right')) camera.current.x += keyStep;
          if (keys.current.has('up')) camera.current.y -= keyStep;
          if (keys.current.has('down')) camera.current.y += keyStep;
          let edgeFrame = 0;
          if (pointerLocked.current && enabled() && !productionNavigation.current && board) {
            const boardRect = board.getBoundingClientRect();
            const edge = edgeScroll(cursor.current.x, cursor.current.y, Math.round(boardRect.width), Math.round(boardRect.height), 4);
            if (edge.dx !== 0 || edge.dy !== 0) {
              const step = edgeScrollStep(dt, camera.current.zoom);
              const beforeX = camera.current.x, beforeY = camera.current.y;
              camera.current.x += edge.dx * step;
              camera.current.y += edge.dy * step;
              clamp();
              edgeFrame = camera.current.x !== beforeX || camera.current.y !== beforeY ? edge.frame : edge.blockedFrame;
              const at = stageCoordsFromBoard(cursor.current.x, cursor.current.y);
              const world = painter.worldPoint(camera.current, at.x, at.y);
              hover.current = { x: Math.floor(world.x / 24), y: Math.floor(world.y / 24) };
              if (box.current) box.current = { ...box.current, x2: world.x, y2: world.y };
            }
          }
          const size = stage.getBoundingClientRect();
          const width = Math.round(size.width), height = Math.round(size.height);
          if (viewport.current.width > 0 && (width !== viewport.current.width || height !== viewport.current.height)) {
            camera.current.x += Math.round((viewport.current.width - width) * 500 / camera.current.zoom);
            camera.current.y += Math.round((viewport.current.height - height) * 500 / camera.current.zoom);
            const focus = data.objects.find(object => object.selected && object.owner === perspective() + 12 && object.sub === 0) ?? data.objects.find(object => object.name === 'FACT' && object.owner === perspective() + 12);
            if (focus) {
              const x = Math.round((focus.centerX - camera.current.x) * camera.current.zoom / 1000), y = Math.round((focus.centerY - camera.current.y) * camera.current.zoom / 1000);
              if (x < 60 || x > width - 60 || y < 60 || y > height - 60) { camera.current.x = focus.centerX - Math.round(width * 500 / camera.current.zoom); camera.current.y = focus.centerY - Math.round(height * 500 / camera.current.zoom); }
            }
          }
          viewport.current = { width, height };
          clamp();
          if (['up', 'down', 'left', 'right'].some(action => keys.current.has(action))) keyboardAim.current = true;
          if (keyboardAim.current) { const focus = painter.worldPoint(camera.current, Math.round(width / 2), Math.round(height / 2)); hover.current = { x: Math.floor(focus.x / 24), y: Math.floor(focus.y / 24) }; marker.current = { ...focus, until: Math.floor(now) + 1000 }; }
          const place = placing.current ? { ...hover.current, cells: placing.current.cells, legal: canPlaceFootprint(data, placing.current, hover.current.x, hover.current.y) } : undefined;
          const target = painter.hit(data, hover.current.x * 24 + 12, hover.current.y * 24 + 12, camera.current.zoom);
          const validModeTarget = !!target && target.owner === perspective() + 12 && target.type === 4 && (modeRef.current !== 'repair' || target.strength < target.maxStrength);
          const nextCursor = painter.cursor(enabled() ? modeRef.current : '', validModeTarget, now);
          if (stage.style.cursor !== nextCursor) stage.style.cursor = nextCursor;
          paintCursor(edgeFrame, validModeTarget, now);
          const warning = painter.draw(stage, data, camera.current, now, box.current, marker.current, place, width, height);
          painted.current = { view: data, camera: { ...camera.current }, width, height };
          if (warning) setError(warning);
          if (state && (audioFrame !== data.frame || inputAt.current !== undefined || document.hidden || latest.current.room.loading)) {
            const after = state.rollbackCount !== audioRollbacks ? 0 : audioCursor;
            const feed = state.displayWorld.audio(latest.current.room.you, after);
            audioCursor = feed.cursor;
            audioRollbacks = state.rollbackCount;
            sounds.current?.update(feed, data.frame, !document.hidden && !latest.current.room.loading && !latest.current.room.game?.finished, event => event.x < 0 || event.y < 0 || event.x >= camera.current.x && event.y >= camera.current.y && event.x <= camera.current.x + Math.ceil(width * 1000 / camera.current.zoom) && event.y <= camera.current.y + Math.ceil(height * 1000 / camera.current.zoom));
            audioFrame = data.frame;
          }
          if (mini.current) painter.drawMinimap(mini.current, data, camera.current, width, height, radarZoom.current);
          const own = data.objects.find(object => {
            if (object.owner !== perspective() + 12 || object.sub !== 0 || !object.selectable) return false;
            const ox = Math.round((object.centerX - camera.current.x) * camera.current.zoom / 1000);
            const oy = Math.round((object.centerY - camera.current.y) * camera.current.zoom / 1000);
            return ox >= 0 && ox <= width && oy >= 0 && oy <= height;
          }) ?? data.objects.find(object => object.owner === perspective() + 12 && object.sub === 0 && object.selectable);
          if (own) { stage.dataset.ownX = String(Math.round((own.centerX - camera.current.x) * camera.current.zoom / 1000)); stage.dataset.ownY = String(Math.round((own.centerY - camera.current.y) * camera.current.zoom / 1000)); }

          if (placing.current) {
            let best = -1, distance = 2147483647, shroudBest = -1, shroudMax = 0;
            const base = data.objects.find(object => object.name === 'FACT' && object.owner === perspective() + 12);
            for (let index = 0; index < data.placement.length; index++) {
              if (data.placement[index] !== '2' && data.placement[index] !== '3') continue;
              const x = data.map.x + index % data.map.width, y = data.map.y + Math.floor(index / data.map.width);
              const screenX = Math.round(((x * 24 + 12) - camera.current.x) * camera.current.zoom / 1000), screenY = Math.round(((y * 24 + 12) - camera.current.y) * camera.current.zoom / 1000);
              if (screenX < 30 || screenY < 30 || screenX > width - 30 || screenY > height - 30 || !canPlaceFootprint(data, placing.current, x, y)) continue;
              const dx = x - (base?.cellX ?? 0), dy = y - (base?.cellY ?? 0), value = dx * dx + dy * dy;
              if (value < distance) { best = index; distance = value; }
              let hidden = 0;
              for (const offset of placing.current.cells) {
                const fx = x - data.map.x + offset % 128, fy = y - data.map.y + Math.floor(offset / 128);
                if (data.fog[fy * data.map.width + fx] === '0') hidden++;
              }
              if (hidden > shroudMax) { shroudMax = hidden; shroudBest = index; }
            }
            if (best >= 0) {
              const legalCellX = data.map.x + best % data.map.width, legalCellY = data.map.y + Math.floor(best / data.map.width);
              stage.dataset.legalX = String(Math.round((legalCellX * 24 + 12 - camera.current.x) * camera.current.zoom / 1000));
              stage.dataset.legalY = String(Math.round((legalCellY * 24 + 12 - camera.current.y) * camera.current.zoom / 1000));
              if (placementSnap.current) { hover.current = { x: legalCellX, y: legalCellY }; placementSnap.current = false; }
            }
            if (shroudBest >= 0) { stage.dataset.shroudLegalX = String(Math.round(((data.map.x + shroudBest % data.map.width) * 24 + 12 - camera.current.x) * camera.current.zoom / 1000)); stage.dataset.shroudLegalY = String(Math.round(((data.map.y + Math.floor(shroudBest / data.map.width)) * 24 + 12 - camera.current.y) * camera.current.zoom / 1000)); }
            else { delete stage.dataset.shroudLegalX; delete stage.dataset.shroudLegalY; }
          } else {
            delete stage.dataset.legalX; delete stage.dataset.legalY; delete stage.dataset.shroudLegalX; delete stage.dataset.shroudLegalY;
          }
          stage.dataset.frame = String(data.frame); stage.dataset.zoom = String(camera.current.zoom); stage.dataset.cameraX = String(camera.current.x); stage.dataset.cameraY = String(camera.current.y);
          if (inputAt.current !== undefined) { performance.measure('redalert-input-to-pixel', { start: inputAt.current, end: performance.now() }); inputAt.current = undefined; }
          if (!readyRef.current && width > 0 && height > 0) { readyRef.current = true; setReady(true); latest.current.onReady?.(); }
        }
      } catch (failure) { if (failure instanceof ResyncRequired) recoverRef.current(); const message = failure instanceof Error ? failure.message : '战场绘制失败'; setError(message); if (!readyRef.current) latest.current.onLoadError?.(message); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { active = false; abort.abort(); cancelAnimationFrame(frame); boardElement?.removeEventListener('wheel', wheel); boardElement?.removeEventListener('gesturestart', gestureStart); boardElement?.removeEventListener('gesturechange', gestureChange); boardElement?.removeEventListener('gestureend', gestureEnd); document.removeEventListener('pointerlockchange', onPointerLockChange); document.removeEventListener('mousemove', lockedMove); document.removeEventListener('mousedown', lockedDown); window.removeEventListener('mouseup', lockedUp); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', release); release(); sounds.current?.close(); sounds.current = undefined; client.current = undefined; observation.current = undefined; scene.current = undefined; readyRef.current = false; cursorFrameRef.current = -1; lastTick.current = 0; };
  }, [props.room.id, props.data.e, props.assets, props.room.you]);

  useEffect(() => {
    let active = true;
    if (props.room.spectating) {
      void readObservation(props.data).then(visible => { if (!active || !visible || visible.frame < (observation.current?.frame ?? -1)) return; observation.current = visible; current.current = visible; setView(visible); }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : '观战同步失败'); });
    } else {
      try { client.current?.accept(props.data, props.clock.receivedAt); if ((props.data.x ?? 0) > rejected.current) { rejected.current = props.data.x ?? 0; chronoPending.current = false; chronoDismissed.current = false; setError('操作未执行，已恢复当前战场'); } } catch (failure) { if (failure instanceof ResyncRequired) recoverRef.current(); else setError(failure instanceof Error ? failure.message : '战场同步失败'); }
    }
    return () => { active = false; };
  }, [props.data, props.room.spectating]);

  useEffect(() => { if ((props.inputWindow ?? 1) !== 0) return; releaseGestures(); unlockPointer(); inputAt.current = undefined; }, [props.inputWindow]);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => { const rect = event.currentTarget.getBoundingClientRect(); return { x: Math.round(event.clientX - rect.left), y: Math.round(event.clientY - rect.top) }; };
  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pointerLocked.current && event.pointerType !== 'touch') return;
    productionNavigation.current = false;
    keyboardAim.current = false;
    if (!scene.current) return;
    const isTouch = event.pointerType === 'touch';
    if (isTouch) setTouchInput(true);
    if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    const at = point(event); pointers.current.set(event.pointerId, at);
    if (pointers.current.size === 2) { clearStageHold(); const [left, right] = [...pointers.current.values()]; const distance = Math.max(1, Math.round(Math.hypot(left.x - right.x, left.y - right.y))); const x = Math.round((left.x + right.x) / 2), y = Math.round((left.y + right.y) / 2); const center = scene.current.worldPoint(camera.current, x, y); pinch.current = { distance, camera: { ...camera.current }, worldX: center.x, worldY: center.y, x, y, started: Math.floor(performance.now()), moved: false }; if (drag.current) drag.current.moved = true; box.current = undefined; return; }
    if (pointers.current.size > 2) { if (pinch.current) pinch.current.moved = true; return; }
    beginStageGesture(event.pointerId, at, event.button, isTouch, false);
  };
  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pointerLocked.current && event.pointerType !== 'touch') return;
    if (!scene.current) return;
    const at = point(event);
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, at);
    if (pinch.current && pointers.current.size >= 2) { const [left, right] = [...pointers.current.values()]; const distance = Math.max(1, Math.round(Math.hypot(left.x - right.x, left.y - right.y))); const x = Math.round((left.x + right.x) / 2), y = Math.round((left.y + right.y) / 2); if (Math.abs(distance - pinch.current.distance) >= 12 || (x - pinch.current.x) ** 2 + (y - pinch.current.y) ** 2 >= 144) pinch.current.moved = true; if (!pinch.current.moved) return; const next = Math.max(500, Math.min(3000, Math.round(pinch.current.camera.zoom * distance / pinch.current.distance))); camera.current = { zoom: next, x: pinch.current.worldX - Math.round((left.x + right.x) * 500 / next), y: pinch.current.worldY - Math.round((left.y + right.y) * 500 / next) }; clamp(); return; }
    moveStageGesture(at, event.pointerId);
  };
  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(event.pointerId);
    if ((pointerLocked.current || drag.current?.locked) && event.pointerType !== 'touch') return;
    if (pinch.current) { if (pointers.current.size === 0) { const cancel = !pinch.current.moved && Math.floor(performance.now()) - pinch.current.started < 400; pinch.current = undefined; drag.current = undefined; box.current = undefined; if (cancel && enabled()) dismiss(); } return; }
    const hadDrag = drag.current?.id === event.pointerId;
    const shouldLock = hadDrag && event.pointerType !== 'touch' && event.button === 0 && enabled();
    finishStageGesture(point(event), event.pointerId);
    if (shouldLock) lockPointer(event.clientX, event.clientY);
  };
  activate.current = (world, target) => {
    if (!enabled() || !current.current || !client.current || !scene.current) return;
    const ctrl = keys.current.has('forceAttack') || touchActionRef.current === 'forceAttack', alt = keys.current.has('forceMove') || touchActionRef.current === 'forceMove', shift = keys.current.has('append') || touchAppendRef.current;
    try {
      if (special.current) { const weapon = special.current; if (weapon.id === 8) chronoPending.current = true; submit({ kind: 'special', objectType: weapon.buildableType, id: weapon.id, x: world.x, y: world.y }); setSpecialWeapon(undefined); return; }
      if (placing.current) { const x = Math.floor(world.x / 24), y = Math.floor(world.y / 24); hover.current = { x, y }; if (!canPlaceFootprint(current.current, placing.current, x, y)) { setError('此处不能建造'); return; } submit({ kind: 'place', objectType: placing.current.buildableType, id: placing.current.id, x, y }); setPlacing(undefined); return; }
      const object = target ? current.current.objects.find(object => object.type === target[0] && object.id === target[1] && object.sub === 0 && object.selectable) : scene.current.hit(current.current, world.x, world.y, camera.current.zoom);
      if (target && !object) return;
      if (!ctrl && !alt && modeRef.current) { if (object && object.owner === perspective() + 12 && object.type === 4) submit({ kind: modeRef.current, objectType: 4, id: object.id }); return; }
      if (!ctrl && !alt && object && object.owner === perspective() + 12 && (object.name === 'MCV' || object.deployable) && client.current.selectedUnits.some(([type, id]) => type === object.type && id === object.id)) { if (submit({ kind: 'command', units: [[object.type, object.id]], objectType: object.type + 1, id: object.id }) && object.name === 'MCV') deployment.current = { type: object.type, id: object.id, frame: (current.current?.frame ?? 0) + 90 }; return; }
      const picked = new Set(client.current.selectedUnits.map(([type, id]) => type * 65536 + id));
      const selectedObjects = current.current.objects.filter(entry => entry.owner === perspective() + 12 && entry.sub === 0 && picked.has(entry.type * 65536 + entry.id));
      const friendlyCommand = !ctrl && !alt && !shift && !!object && object.owner === perspective() + 12 && shouldCommandFriendly(selectedObjects, object);
      if (!ctrl && !alt && !friendlyCommand && object && object.owner === perspective() + 12) { inputAt.current = performance.now(); const selected = shift ? client.current.selectedUnits : []; const exists = selected.some(([type, id]) => type === object.type && id === object.id); client.current.select(exists ? selected.filter(([type, id]) => type !== object.type || id !== object.id) : [...selected, [object.type, object.id]]); }
      else if (client.current.selectedUnits.length) { marker.current = { ...world, until: Math.floor(performance.now()) + 600 }; const commandTarget = object && object.type <= 4 && !alt ? { objectType: object.type + 1, id: object.id } : { x: world.x, y: world.y }; submit({ kind: ctrl ? 'forceAttack' : alt ? 'forceMove' : 'command', ...commandTarget }); if (touchActionRef.current) setTouchAction(''); }
      else { if (touchActionRef.current) setTouchAction(''); client.current.select([]); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法执行该操作'); }
  };
  const pointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => { clearStageHold(); if (!pointers.current.delete(event.pointerId)) return; if (pinch.current) pinch.current.moved = true; if (drag.current?.id === event.pointerId) drag.current = undefined; box.current = undefined; if (pointers.current.size === 0) pinch.current = undefined; };
  const build = (item: WorldBuildable) => { if (!enabled()) return; setMode(''); if (item.type === 11) { if (item.completed) { chronoDismissed.current = false; chronoPending.current = false; setSpecialWeapon(item); setPlacing(undefined); setMode(''); } return; } if (item.completed && item.type === 15) { setPlacing(item); placementSnap.current = touchInputRef.current; submit({ kind: 'placement', objectType: item.buildableType, id: item.id }); if (touchInputRef.current && dimensions.width < 640) setSidebar(false); } else submit({ kind: item.constructing && !item.hold ? 'hold' : 'build', objectType: item.buildableType, id: item.id }); };
  const cancelBuild = (item: WorldBuildable) => { if (!enabled()) return; if (placing.current && placing.current.buildableType === item.buildableType && placing.current.id === item.id) setPlacing(undefined); submit({ kind: 'cancel', objectType: item.buildableType, id: item.id }); };
  const confirmPlacement = () => { if (!placing.current) return; activate.current({ x: hover.current.x * 24 + 12, y: hover.current.y * 24 + 12 }); };
  const minimapMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.type === 'pointermove' && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (!moveMinimapAt(event.clientX, event.clientY)) return;
    if (event.type === 'pointerdown') { try { event.currentTarget.setPointerCapture(event.pointerId); } catch {} }
  };
  useEffect(() => {
    const element = root.current;
    const cancel = (event: Event) => { if (!productionNavigation.current) return; event.preventDefault(); productionNavigation.current = false; controller.current?.clear(); canvas.current?.focus({ preventScroll: true }); };
    element?.addEventListener('controller-cancel', cancel);
    return () => element?.removeEventListener('controller-cancel', cancel);
  }, []);
  controllerProcess.current = () => {
    const held = controller.current?.sample(performance.now()) ?? new Set<string>();
    keys.current = held;
    const pressed = [...held].filter(action => !controllerPrevious.current.has(action));
    controllerPrevious.current = held;
    if (!enabled()) return;
    for (const action of pressed) {
      if (action === 'confirm' || action === 'home' || action === 'production') keyboardAim.current = true;
      if (action === 'stop' || action === 'guard' || action === 'scatter') submit({ kind: action });
      if (action === 'repair' || action === 'sell') changeMode(modeRef.current === action ? '' : action);
      if (action === 'cancel') dismiss();
      if (action === 'home') home();
      if (action === 'sidebar') setSidebar(value => !value);
      if (action === 'zoomIn' || action === 'zoomOut') changeZoom(camera.current.zoom + (action === 'zoomIn' ? 200 : -200));
      if (action === 'confirm' && scene.current && canvas.current) { const rect = canvas.current.getBoundingClientRect(); activate.current(scene.current.worldPoint(camera.current, Math.round(rect.width / 2), Math.round(rect.height / 2))); }
      if (action === 'production') { setSidebar(true); productionNavigation.current = true; requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.ra-build:not(:disabled)')?.focus({ preventScroll: true })); }
      if (action.startsWith('group') && client.current) {
        const group = Number(action.slice(5));
        if (held.has('forceAttack')) saveGroup(group);
        else recallGroup(group, held.has('append'));
      }
    }
  };
  const selected = view?.objects.filter(object => object.owner === props.room.you + 12 && object.selected && object.sub === 0) ?? [];
  const items = view?.buildables.flatMap(item => { const confirmed = client.current?.authoritativeView.buildables.find(value => value.buildableType === item.buildableType && value.id === item.id); if (!confirmed) return []; return [item.completed && !confirmed.completed ? { ...item, completed: false, constructing: true, progress: 999 } : item]; }) ?? [];
  const uiScale = touchInput || dimensions.width < 640 ? 1000 : Math.max(1000, Math.min(2000, Math.floor((dimensions.height - 20) * 1000 / 400), Math.floor((dimensions.width - 160) * 1000 / 480)));
  const compactTouch = dimensions.width < 640;
  const boardStyle = { '--ra-ui-scale': uiScale / 1000, '--ra-sidebar-width': sidebar && !compactTouch ? `${160 * uiScale / 1000}px` : '0px', '--ra-tab-height': `${(touchInput ? 44 : 16) * uiScale / 1000}px` } as CSSProperties;

  const hotkey = (action: string) => keyLabel(keyBindings[action] ?? DEFAULT_KEYS[action] ?? '');
  const closeHelp = (event?: { preventDefault: () => void; stopPropagation: () => void }) => { event?.preventDefault(); event?.stopPropagation(); setHelpOpen(false); canvas.current?.focus({ preventScroll: true }); };
  const toggleHelp = () => { releaseGestures(); unlockPointer(); setHelpOpen(value => !value); };
  const secondaryBuild = (item: WorldBuildable) => {
    const kind = item.constructing && !item.hold ? 'hold' : 'cancel';
    if (kind === 'cancel' && placing.current && placing.current.buildableType === item.buildableType && placing.current.id === item.id) setPlacing(undefined);
    submit({ kind, objectType: item.buildableType, id: item.id });
  };
  const showHelpTab = dimensions.width >= 480;
  const showTouchBar = touchInput && !props.room.spectating && !!activeScene && !!view;
  const groupButtonProps = (group: number) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.pointerType !== 'touch') return;
      clearGroupHold();
      const state = { timer: 0, id: event.pointerId, group, fired: false };
      state.timer = window.setTimeout(() => { state.fired = true; saveGroup(group); }, 450);
      groupHold.current = state;
    },
    onPointerUp: () => { const state = groupHold.current; if (!state) return; if (!state.fired) clearGroupHold(); else window.setTimeout(() => { if (groupHold.current === state) groupHold.current = undefined; }, 350); },
    onPointerCancel: clearGroupHold,
    onPointerLeave: () => { const state = groupHold.current; if (state && !state.fired) clearGroupHold(); },
    onClick: () => {
      if (groupHold.current?.fired) { clearGroupHold(); return; }
      clearGroupHold();
      recallGroup(group, touchAppendRef.current);
    },
  });

  return <div ref={root} className="ra-board" style={boardStyle} data-redalert-board data-pointer-locked={pointerLocked.current ? 'true' : 'false'} data-touch-input={touchInput ? 'true' : 'false'} data-touch-compact={compactTouch ? 'true' : 'false'} data-placement-active={placing.current ? 'true' : 'false'} data-spectating={props.room.spectating ? 'true' : 'false'} data-input-enabled={enabled() ? 'true' : 'false'} data-redalert-ready={ready ? 'true' : undefined} data-selected-count={selected.length} data-own-factories={view?.objects.filter(object => object.name === 'FACT' && object.owner === props.room.you + 12 && object.sub === 0).length ?? 0} data-power={view?.power ?? 0} data-authoritative-power={client.current?.authoritativeView.power ?? 0} data-game-focus tabIndex={-1} onContextMenu={event => event.preventDefault()} onPointerDownCapture={event => { if (event.pointerType === 'touch' && pointerLocked.current) { releaseGestures(); unlockPointer(); } }} onKeyDown={event => { if (event.key === 'Escape') { if (helpOpenRef.current) { event.preventDefault(); setHelpOpen(false); return; } productionNavigation.current = false; dismiss(); } }}>
    <div className="ra-topbar" data-fullscreen-protected>{activeScene && <>
      <div className="ra-credits-tab" style={{ right: 160 * uiScale / 1000 }} aria-label={props.room.spectating ? '观战' : `资金 ${view?.credits ?? 0}`}><Art scene={activeScene} name="TABS.SHP" frame={2} /><OriginalText scene={activeScene} text={props.room.spectating ? '---' : String(view?.credits ?? 0)} /></div>
      <button type="button" className="ra-sidebar-tab" data-redalert-control aria-label={sidebar ? '收起生产面板' : '展开生产面板'} aria-expanded={sidebar} onPointerDown={event => { if (event.pointerType === 'touch') setTouchInput(true); }} onClick={() => setSidebar(!sidebar)}><Art scene={activeScene} name="TABS.SHP" frame={6} /><span className="ra-panel-label">生产面板</span></button>
      {showHelpTab && <button type="button" className="ra-help-tab" data-redalert-control aria-label="快捷键" aria-expanded={helpOpen} onPointerDown={event => { if (event.pointerType === 'touch') setTouchInput(true); }} onClick={toggleHelp}><Art scene={activeScene} name="TABS.SHP" frame={0} /><span className="ra-panel-label">快捷键</span></button>}
    </>}</div>
    <div className="ra-stage-wrap"><canvas ref={canvas} className="ra-stage" data-redalert-stage tabIndex={0} aria-label="红警战场；点击锁定鼠标，左键拖动框选，移至边缘或触摸板双指滑动滚屏，右键拖动平移，滚轮或双指捏合缩放，手机单指拖动平移、长按拖动框选、双指轻点取消" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel} onLostPointerCapture={event => { if (drag.current && !drag.current.touch && !drag.current.locked) pointerCancel(event); }} onContextMenu={event => event.preventDefault()} />{showTouchBar && <div className="ra-touch-bar" data-fullscreen-protected data-game-controls>{placingActive && placing.current ? <>
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="确认放置建筑" disabled={!enabled()} onClick={confirmPlacement}>放置</button>
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="取消当前操作" disabled={!enabled()} onClick={dismiss}>取消</button>
      <button type="button" className="ra-touch-btn" data-redalert-control data-danger="true" aria-label="取消生产并退费" disabled={!enabled()} onClick={() => { if (placing.current) cancelBuild(placing.current); }}>退费</button>
    </> : specialActive || mode ? <>
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="取消当前操作" disabled={!enabled()} onClick={dismiss}>取消</button>
    </> : <>
      {selected.length > 0 && <>
        <button type="button" className="ra-touch-btn" data-redalert-control data-danger="true" aria-label="触控强制攻击" aria-pressed={touchAction === 'forceAttack'} disabled={!enabled()} onClick={() => setTouchAction(value => value === 'forceAttack' ? '' : 'forceAttack')}>强攻</button>
        <button type="button" className="ra-touch-btn" data-redalert-control aria-label="触控强制移动" aria-pressed={touchAction === 'forceMove'} disabled={!enabled()} onClick={() => setTouchAction(value => value === 'forceMove' ? '' : 'forceMove')}>强移</button>
        <button type="button" className="ra-touch-btn" data-redalert-control aria-label="停止" disabled={!enabled()} onClick={() => submit({ kind: 'stop' })}>停</button>
        <button type="button" className="ra-touch-btn" data-redalert-control aria-label="区域警戒" disabled={!enabled()} onClick={() => submit({ kind: 'guard' })}>警</button>
        <button type="button" className="ra-touch-btn" data-redalert-control aria-label="散开" disabled={!enabled()} onClick={() => submit({ kind: 'scatter' })}>散</button>
      </>}
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="触控框选" aria-pressed={touchBoxMode} disabled={!enabled()} onClick={() => setTouchBoxMode(value => !value)}>框选</button>
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="触控追加选择" aria-pressed={touchAppend} disabled={!enabled()} onClick={() => setTouchAppend(value => !value)}>追加</button>
      {selected.length > 0 && <button type="button" className="ra-touch-btn" data-redalert-control aria-label="取消当前操作" disabled={!enabled()} onClick={dismiss}>取消</button>}
      <button type="button" className="ra-touch-btn" data-redalert-control aria-label="返回基地" onClick={home}>基地</button>
      {[1, 2, 3, 4].map(group => <button key={group} type="button" className="ra-touch-btn" data-redalert-control data-has-group={groupMask & 1 << group ? 'true' : undefined} aria-label={`编组 ${group}`} disabled={!enabled()} {...groupButtonProps(group)}>{group}</button>)}
      {!showHelpTab && <button type="button" className="ra-touch-btn" data-redalert-control aria-label="触控操作说明" aria-expanded={helpOpen} onClick={toggleHelp}>?</button>}
    </>}</div>}</div>
    {activeScene && view && sidebar && <OriginalSidebar scene={activeScene} view={view} seat={perspective()} readOnly={!!props.room.spectating} items={items} enabled={enabled()} mode={mode} setMode={changeMode} build={build} secondary={secondaryBuild} cancelBuild={cancelBuild} mini={mini} minimapMove={minimapMove} radarZoom={() => { radarZoom.current = radarZoom.current === 1 ? 2 : 1; }} />}
    {helpOpen && <div className="ra-help-backdrop" role="dialog" aria-label="快捷键说明" onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }} onPointerUp={event => { if (event.button === 0) closeHelp(event); else { event.preventDefault(); event.stopPropagation(); } }} onClick={event => { event.preventDefault(); event.stopPropagation(); }} onContextMenu={closeHelp}><div className="ra-help-panel">
      <div className="ra-help-title"><span>操作与快捷键</span><span className="ra-help-close-hint">点击任意处或按 Esc 关闭</span></div>
      <div className="ra-help-grid">
        <div className="ra-help-section">
          <div className="ra-help-heading">鼠标与镜头</div>
          <div className="ra-help-row"><kbd>左键点击 / 拖动</kbd><span>锁定鼠标、点选、框选、下令</span></div>
          <div className="ra-help-row"><kbd>右键点击 / 拖动</kbd><span>取消选择或模式 / 平移地图</span></div>
          <div className="ra-help-row"><kbd>屏幕边缘 / 方向键</kbd><span>滚动战场视角</span></div>
          <div className="ra-help-row"><kbd>触摸板双指</kbd><span>滑动平移 / 捏合缩放</span></div>
          <div className="ra-help-row"><kbd>滚轮 / {hotkey('zoomIn')} {hotkey('zoomOut')}</kbd><span>缩放战场</span></div>
          <div className="ra-help-row"><kbd>Esc</kbd><span>解锁鼠标或取消操作</span></div>
        </div>
        <div className="ra-help-section">
          <div className="ra-help-heading">指令与生产</div>
          <div className="ra-help-row"><kbd>{hotkey('stop')} / {hotkey('guard')} / {hotkey('scatter')}</kbd><span>停止 / 区域警戒 / 散开</span></div>
          <div className="ra-help-row"><kbd>{hotkey('forceAttack')} / {hotkey('forceMove')} + 点击</kbd><span>强制攻击 / 强制移动</span></div>
          <div className="ra-help-row"><kbd>{hotkey('append')} + 框选或编组</kbd><span>追加选择</span></div>
          <div className="ra-help-row"><kbd>{hotkey('forceAttack')} + 0~9 / 0~9</kbd><span>保存 / 选中编组</span></div>
          <div className="ra-help-row"><kbd>{hotkey('repair')} / {hotkey('sell')}</kbd><span>维修 / 出售建筑</span></div>
          <div className="ra-help-row"><kbd>{hotkey('home')} / {hotkey('sidebar')} / {hotkey('production')}</kbd><span>返回基地 / 侧栏 / 生产导航</span></div>
          <div className="ra-help-row"><kbd>图标右键 / 左键</kbd><span>暂停(HOLD) / 恢复 / 再次右键取消</span></div>
        </div>
        <div className="ra-help-section">
          <div className="ra-help-heading">触屏手势与战术栏</div>
          <div className="ra-help-row"><kbd>单指拖动 / 双指捏合</kbd><span>平移地图 / 缩放战场</span></div>
          <div className="ra-help-row"><kbd>长按拖动 / 框选键</kbd><span>框选部队（配合追加键合并）</span></div>
          <div className="ra-help-row"><kbd>双指轻点 / 取消键</kbd><span>取消选择、模式或放置</span></div>
          <div className="ra-help-row"><kbd>强攻 / 强移 + 点目标</kbd><span>强制攻击 / 强制移动碾压</span></div>
          <div className="ra-help-row"><kbd>长按建造图标</kbd><span>取消生产并全额退费</span></div>
          <div className="ra-help-row"><kbd>编组 1~4 长按 / 轻点</kbd><span>保存编组 / 选中编组</span></div>
        </div>
      </div>
    </div></div>}
    <canvas ref={cursorCanvas} className="ra-cursor" data-redalert-cursor aria-hidden="true" />
    <output className="ra-error" role="status" aria-live="polite">{error}</output>
  </div>;
}
