import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { BoardProps } from '../../../web/src/game-api/module';
import { loadGameAssets } from './assets';
import { NativeWorld, type WorldAction, type WorldBuildable, type WorldView } from './runtime';
import { LocalClient, ResyncRequired, readObservation, type NetworkView } from './client';
import { Scene, type Camera, type DragBox, type OrderMarker } from './scene';
import { Art, OriginalSidebar, OriginalText } from './Chrome';
import { OriginalAudio } from './audio';
import { useGameController } from '../../../web/src/controllers/use-game-controller';
import './style.css';

type Drag = { id: number; x: number; y: number; worldX: number; worldY: number; camera: Camera; moved: boolean; selecting: boolean; button: number; started: number; touch: boolean; target?: [number, number] };
type Pinch = { distance: number; camera: Camera; worldX: number; worldY: number; x: number; y: number; started: number; moved: boolean };

function canPlace(view: WorldView, item: WorldBuildable, x: number, y: number) {
  const left = x - view.map.x, top = y - view.map.y;
  if (left < 0 || top < 0 || left >= view.map.width || top >= view.map.height || view.placement.length !== view.map.width * view.map.height || item.cells.length === 0 || view.placement[top * view.map.width + left] !== '2') return false;
  return item.cells.every(offset => { const dx = left + offset % 128, dy = top + Math.floor(offset / 128); return dx >= 0 && dy >= 0 && dx < view.map.width && dy < view.map.height && view.placement[dy * view.map.width + dx] !== '0'; });
}

export function Board(props: BoardProps<NetworkView>) {
  const latest = useRef(props); latest.current = props;
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), mini = useRef<HTMLCanvasElement>(null);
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
  const [touchInput, setTouchInput] = useState(() => navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches);
  const [error, setError] = useState(''), [mode, setMode] = useState(''), [sidebar, setSidebar] = useState(() => !touchInput), [dimensions, setDimensions] = useState({ width: 640, height: 400 });
  const modeRef = useRef(mode); modeRef.current = mode;
  const hover = useRef({ x: 0, y: 0 });
  const viewport = useRef({ width: 0, height: 0 });
  const painted = useRef<{ view: WorldView; camera: Camera; width: number; height: number } | undefined>(undefined);
  const enabled = () => readyRef.current && !client.current?.error && !latest.current.room.loading && !latest.current.room.game?.finished && !latest.current.room.spectating && !latest.current.room.seats[latest.current.room.you]?.autoPlay && (latest.current.inputWindow ?? 1) > 0;
  const controllerProcess = useRef<() => void>(() => {}), controllerPrevious = useRef(new Set<string>()), productionNavigation = useRef(false);
  const activate = useRef<(world: {x: number; y: number}, target?: [number, number]) => void>(() => {});
  const keyboardAim = useRef(false);
  const controller = useGameController({ gameId: 'redalert', userId: props.room.seats[props.room.you]?.id ?? '', scope: `${props.room.id}:${props.data.e}:${props.room.you}`, root, enabled, menu: () => productionNavigation.current ? root.current?.querySelector<HTMLElement>('.ra-sidebar') ?? null : null, menuActions: { production: 'cancel', up: 'navUp', down: 'navDown', left: 'navLeft', right: 'navRight' }, captureMappedModifiers: enabled, changed: () => controllerProcess.current(), error: setError });

  const clamp = () => { const rect = canvas.current?.getBoundingClientRect(); if (rect && scene.current) camera.current = scene.current.clamp(camera.current, Math.round(rect.width), Math.round(rect.height)); };
  const home = () => { const state = current.current, rect = canvas.current?.getBoundingClientRect(); if (!state || !rect) return; const base = state.objects.find(object => object.owner === perspective() + 12 && (object.name === 'FACT' || object.name === 'MCV')); if (!base) return; camera.current.x = base.centerX - Math.floor(rect.width * 500 / camera.current.zoom); camera.current.y = base.centerY - Math.floor(rect.height * 500 / camera.current.zoom); clamp(); };
  const changeZoom = (value: number, x?: number, y?: number) => { const rect = canvas.current?.getBoundingClientRect(); if (!rect || !scene.current) return; const sx = x ?? Math.round(rect.width / 2), sy = y ?? Math.round(rect.height / 2); const point = scene.current.worldPoint(camera.current, sx, sy); const next = Math.max(500, Math.min(3000, Math.round(value))); camera.current = { zoom: next, x: point.x - Math.round(sx * 1000 / next), y: point.y - Math.round(sy * 1000 / next) }; clamp(); };
  const submit = (action: WorldAction) => { if (!enabled() || !client.current) return false; deployment.current = undefined; try { inputAt.current = performance.now(); client.current.submit(action); setError(''); return true; } catch (failure) { setError(failure instanceof Error ? failure.message : '操作未能执行'); return false; } };
  const dismiss = () => { if (placing.current || special.current || current.current?.chronoTarget) submit({ kind: 'dismiss' }); chronoPending.current = false; chronoDismissed.current = true; special.current = undefined; setMode(''); placing.current = undefined; box.current = undefined; client.current?.select([]); };
  const changeMode = (value: string) => { dismiss(); setMode(value); };

  useEffect(() => { placing.current = undefined; special.current = undefined; deployment.current = undefined; chronoPending.current = false; chronoDismissed.current = false; groups.current.clear(); setMode(''); }, [props.room.id, props.data.e]);

  useEffect(() => { const element = root.current; if (!element) return; const observer = new ResizeObserver(entries => { const rect = entries[0].contentRect; setDimensions({ width: Math.round(rect.width), height: Math.round(rect.height) }); }); observer.observe(element); return () => observer.disconnect(); }, []);

  useEffect(() => {
    const abort = new AbortController(); let active = true, recovering = false, frame = 0, audioFrame = -1, retryAt = 0;
    let bytes = { loaded: 0, total: 0 };
    readyRef.current = false; setReady(false); setError('');
    const restore = async (initial: boolean) => {
      if (recovering || !initial && Math.floor(performance.now()) < retryAt) return;
      recovering = true;
      try {
        const assets = await loadGameAssets(latest.current.assets, progress => { bytes = { loaded: progress.loaded, total: progress.total }; if (initial) latest.current.onLoadProgress?.(Math.floor(progress.percent * 85 / 100), progress.label, bytes); }, abort.signal);
        if (!active) return;
        if (!scene.current) { scene.current = new Scene(assets); setScene(scene.current); }
        if (!latest.current.room.spectating && !sounds.current) { latest.current.onLoadProgress?.(85, '准备原版音效', bytes); const audio = await OriginalAudio.create(assets.sounds, latest.current.audio, latest.current.data.e, abort.signal); if (!active) { audio.close(); return; } sounds.current = audio; }
        const response = await fetch(`/api/rooms/${encodeURIComponent(latest.current.room.id)}/sync`, { signal: abort.signal });
        if (!response.ok) throw new Error('无法读取当前战场，请重新连接');
        const body = new Uint8Array(await response.arrayBuffer());
        const sync = JSON.parse(new TextDecoder().decode(body)).data as { view: NetworkView; checkpoint?: string };
        if (latest.current.room.spectating) {
          const visible = await readObservation(sync.view);
          if (!active) return;
          if (!visible || sync.view.e !== latest.current.data.e) throw new Error('无法读取观战画面');
          observation.current = visible; current.current = visible; setView(visible);
        } else {
        if (!sync.checkpoint || sync.view.e !== latest.current.data.e || sync.view.a !== latest.current.room.you) throw new Error('当前账号无法读取此战场');
        if (initial) latest.current.onLoadProgress?.(90, '初始化本地规则', { loaded: bytes.loaded + body.length, total: bytes.total + body.length });
        const encoded = Uint8Array.from(atob(sync.checkpoint), value => value.charCodeAt(0));
        const world = await NativeWorld.create(assets.core, assets.rules, encoded);
        if (!active) return;
        sounds.current?.sync(world.audio(latest.current.room.you), world.frame); audioFrame = -1;
        const selection = client.current?.selectedUnits ?? [];
        client.current = new LocalClient(world, latest.current.room.you, sync.view.e, value => { if (!active) return; current.current = value; setView(value); }, input => latest.current.act(input as unknown as Record<string, unknown>));
        client.current.accept(sync.view);
        client.current.accept(latest.current.data);
        const owned = client.current.getView().objects;
        client.current.select(selection.filter(([type, id]) => owned.some(object => object.type === type && object.id === id && object.owner === latest.current.room.you + 12 && object.sub === 0)));
        current.current = client.current.getView(); setView(current.current);
        sounds.current?.sync(world.audio(latest.current.room.you), world.frame);
        if (placing.current && (!current.current.placement.length || !current.current.buildables.some(item => item.buildableType === placing.current!.buildableType && item.id === placing.current!.id && item.completed))) placing.current = undefined;
        if (special.current && (special.current.id === 8 ? !current.current.chronoTarget : !current.current.buildables.some(item => item.buildableType === special.current!.buildableType && item.id === special.current!.id && item.completed))) special.current = undefined;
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
    const release = () => { keys.current.clear(); pointers.current.clear(); drag.current = undefined; pinch.current = undefined; box.current = undefined; };
    const wheel = (event: WheelEvent) => { event.preventDefault(); const rect = canvas.current!.getBoundingClientRect(); changeZoom(camera.current.zoom + (Math.round(event.deltaY) < 0 ? 100 : -100), Math.round(event.clientX - rect.left), Math.round(event.clientY - rect.top)); };
    canvas.current?.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('blur', release); document.addEventListener('visibilitychange', release);
    const tick = (now: number) => {
      if (!active) return;
      try {
        controllerProcess.current();
        const state = client.current, painter = scene.current, stage = canvas.current;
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
          if (data.chronoTarget && state?.authoritativeView.chronoTarget && !chronoPending.current && !chronoDismissed.current && !special.current) { const weapon = data.buildables.find(item => item.type === 11 && item.id === 2 && item.completed); if (weapon) special.current = { ...weapon, id: 8, name: 'SW_Chrono2' }; }
          if (keys.current.has('left')) camera.current.x -= 4;
          if (keys.current.has('right')) camera.current.x += 4;
          if (keys.current.has('up')) camera.current.y -= 4;
          if (keys.current.has('down')) camera.current.y += 4;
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
          if (['up','down','left','right'].some(action => keys.current.has(action))) keyboardAim.current = true;
          if (keyboardAim.current) { const focus = painter.worldPoint(camera.current, Math.round(width / 2), Math.round(height / 2)); hover.current = {x: Math.floor(focus.x / 24), y: Math.floor(focus.y / 24)}; marker.current = {...focus,until: Math.floor(now)+1000}; }
          const place = placing.current ? { ...hover.current, cells: placing.current.cells, legal: canPlace(data, placing.current, hover.current.x, hover.current.y) } : undefined;
          const target = painter.hit(data, hover.current.x * 24 + 12, hover.current.y * 24 + 12, camera.current.zoom);
          const validModeTarget = !!target && target.owner === perspective() + 12 && target.type === 4 && (modeRef.current !== 'repair' || target.strength < target.maxStrength);
          stage.style.cursor = painter.cursor(enabled() ? modeRef.current : '', validModeTarget, now);
          const warning = painter.draw(stage, data, camera.current, now, box.current, marker.current, place);
          painted.current = { view: data, camera: { ...camera.current }, width, height };
          if (warning) setError(warning);
          if (state && (audioFrame !== data.frame || inputAt.current !== undefined || document.hidden || latest.current.room.loading)) { sounds.current?.update(state.world.audio(latest.current.room.you), data.frame, !document.hidden && !latest.current.room.loading && !latest.current.room.game?.finished, event => event.x < 0 || event.y < 0 || event.x >= camera.current.x && event.y >= camera.current.y && event.x <= camera.current.x + Math.ceil(width * 1000 / camera.current.zoom) && event.y <= camera.current.y + Math.ceil(height * 1000 / camera.current.zoom)); audioFrame = data.frame; }
          const rect = stage.getBoundingClientRect();
          if (mini.current) painter.drawMinimap(mini.current, data, camera.current, Math.round(rect.width), Math.round(rect.height), radarZoom.current);
          const own = data.objects.find(object => object.owner === perspective() + 12 && object.sub === 0 && object.selectable);
          if (own) { stage.dataset.ownX = String(Math.round((own.centerX - camera.current.x) * camera.current.zoom / 1000)); stage.dataset.ownY = String(Math.round((own.centerY - camera.current.y) * camera.current.zoom / 1000)); }

          if (placing.current) {
            let best = -1, distance = 2147483647;
            const base = data.objects.find(object => object.name === 'FACT' && object.owner === perspective() + 12);
            for (let index = 0; index < data.placement.length; index++) {
              if (data.placement[index] !== '2') continue;
              const x = data.map.x + index % data.map.width, y = data.map.y + Math.floor(index / data.map.width);
              const screenX = Math.round(((x * 24 + 12) - camera.current.x) * camera.current.zoom / 1000), screenY = Math.round(((y * 24 + 12) - camera.current.y) * camera.current.zoom / 1000);
              if (screenX < 30 || screenY < 30 || screenX > width - 30 || screenY > height - 30 || !canPlace(data, placing.current, x, y)) continue;
              const dx = x - (base?.cellX ?? 0), dy = y - (base?.cellY ?? 0), value = dx * dx + dy * dy;
              if (value < distance) { best = index; distance = value; }
            }
            if (best >= 0) { stage.dataset.legalX = String(Math.round(((data.map.x + best % data.map.width) * 24 + 12 - camera.current.x) * camera.current.zoom / 1000)); stage.dataset.legalY = String(Math.round(((data.map.y + Math.floor(best / data.map.width)) * 24 + 12 - camera.current.y) * camera.current.zoom / 1000)); }
          }
          stage.dataset.frame = String(data.frame); stage.dataset.zoom = String(camera.current.zoom); stage.dataset.cameraX = String(camera.current.x); stage.dataset.cameraY = String(camera.current.y);
          if (inputAt.current !== undefined) { performance.measure('redalert-input-to-pixel', { start: inputAt.current, end: performance.now() }); inputAt.current = undefined; }
          if (!readyRef.current && Math.round(rect.width) > 0 && Math.round(rect.height) > 0) { readyRef.current = true; setReady(true); latest.current.onReady?.(); }
        }
      } catch (failure) { if (failure instanceof ResyncRequired) recoverRef.current(); const message = failure instanceof Error ? failure.message : '战场绘制失败'; setError(message); if (!readyRef.current) latest.current.onLoadError?.(message); }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { active = false; abort.abort(); cancelAnimationFrame(frame); canvas.current?.removeEventListener('wheel', wheel); window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', release); release(); sounds.current?.close(); sounds.current = undefined; client.current = undefined; observation.current = undefined; scene.current = undefined; readyRef.current = false; };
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

  useEffect(() => { if ((props.inputWindow ?? 1) !== 0) return; keys.current.clear(); pointers.current.clear(); drag.current = undefined; pinch.current = undefined; box.current = undefined; inputAt.current = undefined; }, [props.inputWindow]);

  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => { const rect = event.currentTarget.getBoundingClientRect(); return { x: Math.round(event.clientX - rect.left), y: Math.round(event.clientY - rect.top) }; };
  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    productionNavigation.current = false;
    keyboardAim.current = false;
    if (!scene.current) return;
    if (event.pointerType === 'touch') setTouchInput(true);
    if (document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = point(event); pointers.current.set(event.pointerId, at);
    if (pointers.current.size === 2) { const [left, right] = [...pointers.current.values()]; const distance = Math.max(1, Math.round(Math.hypot(left.x - right.x, left.y - right.y))); const x = Math.round((left.x + right.x) / 2), y = Math.round((left.y + right.y) / 2); const center = scene.current.worldPoint(camera.current, x, y); pinch.current = { distance, camera: { ...camera.current }, worldX: center.x, worldY: center.y, x, y, started: Math.floor(performance.now()), moved: false }; if (drag.current) drag.current.moved = true; box.current = undefined; return; }
    if (pointers.current.size > 2) { if (pinch.current) pinch.current.moved = true; return; }
    const displayed = painted.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const displayedCamera = displayed?.camera ?? camera.current;
    const x = displayed && Math.round(rect.width) > 0 ? Math.round(at.x * displayed.width / rect.width) : at.x;
    const y = displayed && Math.round(rect.height) > 0 ? Math.round(at.y * displayed.height / rect.height) : at.y;
    const world = scene.current.worldPoint(displayedCamera, x, y);
    const displayedView = displayed?.view ?? current.current;
    const target = displayedView ? scene.current.hit(displayedView, world.x, world.y, displayedCamera.zoom) : undefined;
    drag.current = { id: event.pointerId, ...at, worldX: world.x, worldY: world.y, camera: { ...camera.current }, moved: false, selecting: keys.current.has('append'), button: event.button, started: Math.floor(performance.now()), touch: event.pointerType === 'touch', target: target && target.type <= 4 ? [target.type, target.id] : undefined };
  };
  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    keyboardAim.current = false;
    if (!scene.current) return;
    const at = point(event), world = scene.current.worldPoint(camera.current, at.x, at.y);
    hover.current = { x: Math.floor(world.x / 24), y: Math.floor(world.y / 24) };
    if (pointers.current.has(event.pointerId)) pointers.current.set(event.pointerId, at);
    if (pinch.current && pointers.current.size >= 2) { const [left, right] = [...pointers.current.values()]; const distance = Math.max(1, Math.round(Math.hypot(left.x - right.x, left.y - right.y))); const x = Math.round((left.x + right.x) / 2), y = Math.round((left.y + right.y) / 2); if (Math.abs(distance - pinch.current.distance) >= 12 || (x - pinch.current.x) ** 2 + (y - pinch.current.y) ** 2 >= 144) pinch.current.moved = true; if (!pinch.current.moved) return; const next = Math.max(500, Math.min(3000, Math.round(pinch.current.camera.zoom * distance / pinch.current.distance))); camera.current = { zoom: next, x: pinch.current.worldX - Math.round((left.x + right.x) * 500 / next), y: pinch.current.worldY - Math.round((left.y + right.y) * 500 / next) }; clamp(); return; }
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = at.x - gesture.x, dy = at.y - gesture.y;
    if (gesture.touch && Math.floor(performance.now()) - gesture.started >= 400 && !gesture.moved) gesture.selecting = true;
    if (dx * dx + dy * dy >= (gesture.touch ? 144 : 36)) gesture.moved = true;
    if (!gesture.moved) return;
    if (gesture.selecting) box.current = { x: gesture.worldX, y: gesture.worldY, x2: world.x, y2: world.y };
    else { camera.current = { ...gesture.camera, x: gesture.camera.x - Math.round(dx * 1000 / gesture.camera.zoom), y: gesture.camera.y - Math.round(dy * 1000 / gesture.camera.zoom) }; clamp(); }
  };
  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const gesture = drag.current; pointers.current.delete(event.pointerId);
    if (pinch.current) { if (pointers.current.size === 0) { const cancel = !pinch.current.moved && Math.floor(performance.now()) - pinch.current.started < 400; pinch.current = undefined; drag.current = undefined; box.current = undefined; if (cancel && enabled()) dismiss(); } return; }
    if (!gesture || gesture.id !== event.pointerId) return;
    drag.current = undefined;
    if (!gesture || !current.current || !client.current || !scene.current) return;
    const at = point(event), world = gesture.touch && !gesture.moved ? { x: gesture.worldX, y: gesture.worldY } : scene.current.worldPoint(camera.current, at.x, at.y);
    try {
      if (box.current) { const rect = box.current; box.current = undefined; if (enabled()) { inputAt.current = performance.now(); client.current.select(current.current.objects.filter(object => object.owner === perspective() + 12 && object.selectable && object.sub === 0 && object.centerX >= Math.min(rect.x, rect.x2) && object.centerX <= Math.max(rect.x, rect.x2) && object.centerY >= Math.min(rect.y, rect.y2) && object.centerY <= Math.max(rect.y, rect.y2)).slice(0, 64).map(object => [object.type, object.id])); } return; }
      if (gesture.moved || !enabled()) return;
      if (gesture.button === 2) { dismiss(); return; }
      activate.current(world, gesture.target);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法执行该操作'); }
  };
  activate.current = (world, target) => {
    if (!enabled() || !current.current || !client.current || !scene.current) return;
    const ctrl = keys.current.has('forceAttack'), alt = keys.current.has('forceMove'), shift = keys.current.has('append');
    try {
      if (special.current) { const weapon = special.current; if (weapon.id === 8) chronoPending.current = true; submit({ kind: 'special', objectType: weapon.buildableType, id: weapon.id, x: world.x, y: world.y }); special.current = undefined; return; }
      if (placing.current) { const x = Math.floor(world.x / 24), y = Math.floor(world.y / 24); if (!canPlace(current.current, placing.current, x, y)) { setError('此处不能建造'); return; } submit({ kind: 'place', objectType: placing.current.buildableType, id: placing.current.id, x, y }); placing.current = undefined; return; }
      const object = target ? current.current.objects.find(object => object.type === target[0] && object.id === target[1] && object.sub === 0 && object.selectable) : scene.current.hit(current.current, world.x, world.y, camera.current.zoom);
      if (target && !object) return;
      if (!ctrl && !alt && modeRef.current) { if (object && object.owner === perspective() + 12 && object.type === 4) submit({ kind: modeRef.current, objectType: 4, id: object.id }); return; }
      if (!ctrl && !alt && object && object.owner === perspective() + 12 && (object.name === 'MCV' || object.deployable) && client.current.selectedUnits.some(([type, id]) => type === object.type && id === object.id)) { if (submit({ kind: 'command', units: [[object.type, object.id]], objectType: object.type + 1, id: object.id }) && object.name === 'MCV') deployment.current = { type: object.type, id: object.id, frame: (current.current?.frame ?? 0) + 90 }; return; }
      if (!ctrl && !alt && object && object.owner === perspective() + 12) { inputAt.current = performance.now(); const selected = shift ? client.current.selectedUnits : []; const exists = selected.some(([type, id]) => type === object.type && id === object.id); client.current.select(exists ? selected.filter(([type, id]) => type !== object.type || id !== object.id) : [...selected, [object.type, object.id]]); }
      else if (client.current.selectedUnits.length) { marker.current = { ...world, until: Math.floor(performance.now()) + 600 }; const target = object && object.type <= 4 && !alt ? { objectType: object.type + 1, id: object.id } : { x: world.x, y: world.y }; submit({ kind: ctrl ? 'forceAttack' : alt ? 'forceMove' : 'command', ...target }); }
      else client.current.select([]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : '无法执行该操作'); }
  };
  const pointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => { if (!pointers.current.delete(event.pointerId)) return; if (pinch.current) pinch.current.moved = true; if (drag.current?.id === event.pointerId) drag.current = undefined; box.current = undefined; if (pointers.current.size === 0) pinch.current = undefined; };
  const build = (item: WorldBuildable) => { if (!enabled()) return; setMode(''); if (item.type === 11) { if (item.completed) { chronoDismissed.current = false; chronoPending.current = false; special.current = item; placing.current = undefined; setMode(''); } return; } if (item.completed && item.type === 15) { placing.current = item; submit({ kind: 'placement', objectType: item.buildableType, id: item.id }); if (touchInput && dimensions.width < 640) setSidebar(false); } else submit({ kind: item.constructing && !item.hold ? 'hold' : 'build', objectType: item.buildableType, id: item.id }); };
  const minimapMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.type === 'pointermove' && !event.currentTarget.hasPointerCapture(event.pointerId) || !scene.current || !canvas.current) return;
    const rect = event.currentTarget.getBoundingClientRect(), stage = canvas.current.getBoundingClientRect();
    const point = scene.current.minimapPoint(camera.current, Math.round(stage.width), Math.round(stage.height), radarZoom.current, Math.floor((event.clientX - rect.left) * 146 / rect.width), Math.floor((event.clientY - rect.top) * 130 / rect.height));
    if (!point) return;
    if (event.type === 'pointerdown') event.currentTarget.setPointerCapture(event.pointerId);
    camera.current.x = point.x - Math.floor(stage.width * 500 / camera.current.zoom); camera.current.y = point.y - Math.floor(stage.height * 500 / camera.current.zoom); clamp();
  };
  useEffect(() => {
    const element = root.current;
    const cancel = (event: Event) => { if (!productionNavigation.current) return; event.preventDefault(); productionNavigation.current = false; controller.current?.clear(); canvas.current?.focus({preventScroll:true}); };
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
      if (action === 'stop' || action === 'guard' || action === 'scatter') submit({kind:action});
      if (action === 'repair' || action === 'sell') changeMode(modeRef.current === action ? '' : action);
      if (action === 'cancel') dismiss();
      if (action === 'home') home();
      if (action === 'sidebar') setSidebar(value => !value);
      if (action === 'zoomIn' || action === 'zoomOut') changeZoom(camera.current.zoom + (action === 'zoomIn' ? 200 : -200));
      if (action === 'confirm' && scene.current && canvas.current) { const rect = canvas.current.getBoundingClientRect(); activate.current(scene.current.worldPoint(camera.current, Math.round(rect.width / 2), Math.round(rect.height / 2))); }
      if (action === 'production') { setSidebar(true); productionNavigation.current = true; requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.ra-build:not(:disabled)')?.focus({preventScroll:true})); }
      if (action.startsWith('group') && client.current) {
        const group = Number(action.slice(5));
        if (held.has('forceAttack')) groups.current.set(group, client.current.selectedUnits);
        else { const owned = current.current?.objects ?? []; const stored = (groups.current.get(group) ?? []).filter(([type,id]) => owned.some(object => object.type === type && object.id === id && object.owner === perspective()+12 && object.sub === 0)); const units = held.has('append') ? [...client.current.selectedUnits,...stored] : stored; inputAt.current = performance.now(); client.current.select([...new Map(units.map(unit => [unit.join(':'),unit])).values()].slice(0,64)); }
      }
    }
  };
  const selected = view?.objects.filter(object => object.owner === props.room.you + 12 && object.selected && object.sub === 0) ?? [];
  const items = view?.buildables.flatMap(item => { const confirmed = client.current?.authoritativeView.buildables.find(value => value.buildableType === item.buildableType && value.id === item.id); if (!confirmed) return []; return [item.completed && !confirmed.completed ? { ...item, completed: false, constructing: true, progress: 999 } : item]; }) ?? [];
  const uiScale = touchInput || dimensions.width < 640 ? 1000 : Math.max(1000, Math.min(2000, Math.floor((dimensions.height - 20) * 1000 / 400), Math.floor((dimensions.width - 160) * 1000 / 480)));
  const compactTouch = touchInput && dimensions.width < 640;
  const boardStyle = { '--ra-ui-scale': uiScale / 1000, '--ra-sidebar-width': sidebar && !compactTouch ? `${160 * uiScale / 1000}px` : '0px', '--ra-tab-height': `${(touchInput ? 44 : 16) * uiScale / 1000}px` } as CSSProperties;

  return <div ref={root} className="ra-board" style={boardStyle} data-redalert-board data-touch-input={touchInput ? 'true' : 'false'} data-touch-compact={compactTouch ? 'true' : 'false'} data-placement-active={placing.current ? 'true' : 'false'} data-spectating={props.room.spectating ? 'true' : 'false'} data-input-enabled={enabled() ? 'true' : 'false'} data-redalert-ready={ready ? 'true' : undefined} data-selected-count={selected.length} data-own-factories={view?.objects.filter(object => object.name === "FACT" && object.owner === props.room.you + 12 && object.sub === 0).length ?? 0} data-power={view?.power ?? 0} data-authoritative-power={client.current?.authoritativeView.power ?? 0} data-game-focus tabIndex={-1} onKeyDown={event => { if (event.key === 'Escape') { productionNavigation.current = false; dismiss(); } }}>
    <div className="ra-topbar" data-fullscreen-protected>{activeScene && <>
      <div className="ra-credits-tab" style={{ right: 160 * uiScale / 1000 }} aria-label={props.room.spectating ? '观战' : `资金 ${view?.credits ?? 0}`}><Art scene={activeScene} name="TABS.SHP" frame={2} /><OriginalText scene={activeScene} text={props.room.spectating ? '---' : String(view?.credits ?? 0)} /></div>
      <button type="button" className="ra-sidebar-tab" data-redalert-control aria-label={sidebar ? '收起生产面板' : '展开生产面板'} aria-expanded={sidebar} onPointerDown={event => { if (event.pointerType === 'touch') setTouchInput(true); }} onClick={() => setSidebar(!sidebar)}><Art scene={activeScene} name="TABS.SHP" frame={6} /><span className="ra-panel-label">生产面板</span></button>
    </>}</div>
    <div className="ra-stage-wrap"><canvas ref={canvas} className="ra-stage" data-redalert-stage tabIndex={0} aria-label="红警战场；拖动平移，滚轮或双指缩放，Shift 或触屏长按后拖动框选；双指轻点取消" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerCancel} onLostPointerCapture={pointerCancel} onContextMenu={event => event.preventDefault()} /></div>
    {activeScene && view && sidebar && <OriginalSidebar scene={activeScene} view={view} seat={perspective()} readOnly={!!props.room.spectating} items={items} enabled={enabled()} mode={mode} setMode={changeMode} build={build} secondary={item => submit({ kind: item.constructing && !item.hold ? 'hold' : 'cancel', objectType: item.buildableType, id: item.id })} mini={mini} minimapMove={minimapMove} radarZoom={() => { radarZoom.current = radarZoom.current === 1 ? 2 : 1; }} />}
    <output className="ra-error" role="status" aria-live="polite">{error}</output>
  </div>;
}
