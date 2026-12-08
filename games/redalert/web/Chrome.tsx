import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEventHandler, type RefObject } from 'react';
import type { BitmapFont } from './assets';
import type { Scene } from './scene';
import type { WorldBuildable, WorldView } from './runtime';
import { displayName } from './names';
import { buildableDisabled } from './input';

export const Art = memo(function Art({ scene, name, frame = 0, className = '', style }: { scene: Scene; name: string; frame?: number; className?: string; style?: CSSProperties }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const image = scene.image(name, frame), target = canvas.current;
    if (!target) return;
    if (target.width !== image.width || target.height !== image.height) { target.width = image.width; target.height = image.height; }
    const ctx = target.getContext('2d')!;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(image, 0, 0);
  }, [scene, name, frame]);
  return <canvas ref={canvas} className={'ra-art ' + className} style={style} data-original-art={name} data-original-frame={frame} aria-hidden="true" />;
});

function textPixels(font: BitmapFont, text: string, palette: Uint8Array) {
  const width = Math.max(1, [...text].reduce((sum, character) => sum + (font.glyphs.get(character.charCodeAt(0))?.width ?? 0) + 1, 0));
  const pixels = new Uint8ClampedArray(width * font.height * 4);
  let left = 0;
  for (const character of text) {
    const glyph = font.glyphs.get(character.charCodeAt(0));
    if (!glyph) continue;
    for (let y = 0; y < glyph.height; y++) for (let x = 0; x < glyph.width; x++) {
      const value = glyph.pixels[y * glyph.width + x];
      if (value === 0) continue;
      const remap = value === 1 ? 128 : value === 2 ? 12 : value === 3 ? 13 : value === 4 ? 14 : value;
      const offset = ((y + glyph.top) * width + left + x) * 4;
      pixels[offset] = palette[remap * 3] * 4; pixels[offset + 1] = palette[remap * 3 + 1] * 4; pixels[offset + 2] = palette[remap * 3 + 2] * 4; pixels[offset + 3] = 255;
    }
    left += glyph.width + 1;
  }
  return { width, pixels };
}

export const OriginalText = memo(function OriginalText({ scene, text, font = '12METFNT.FNT' }: { scene: Scene; text: string; font?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current, face = scene.assets.fonts.get(font);
    if (!target || !face) return;
    const raster = textPixels(face, text, scene.palette);
    if (target.width !== raster.width || target.height !== face.height) { target.width = raster.width; target.height = face.height; }
    target.getContext('2d')!.putImageData(new ImageData(raster.pixels, raster.width, face.height), 0, 0);
  }, [scene, text, font]);
  return <canvas ref={canvas} className="ra-original-text" data-original-font={font} aria-hidden="true" />;
});

function NativeButton({ scene, name, label, x, y, width, height, disabled, active, onClick }: { scene: Scene; name: string; label: string; x: number; y: number; width: number; height: number; disabled?: boolean; active?: boolean; onClick: () => void }) {
  const [pressed, setPressed] = useState(false);
  return <button type="button" className="ra-native-button" data-redalert-control data-native-button={name} aria-label={label} title={label} aria-pressed={active} disabled={disabled} style={{ '--ra-button-x': `${x}px`, '--ra-button-y': `${y}px`, '--ra-button-width': `${width}px`, '--ra-button-height': `${height}px` } as CSSProperties} onPointerDown={() => setPressed(true)} onPointerUp={() => setPressed(false)} onPointerLeave={() => setPressed(false)} onPointerCancel={() => setPressed(false)} onClick={onClick}><Art scene={scene} name={name} frame={active || pressed ? 1 : 0} /></button>;
}

const Cameo = memo(function Cameo({ scene, name, completed, constructing, hold, busy, clockFrame }: { scene: Scene; name: string; completed: boolean; constructing: boolean; hold: boolean; busy: boolean; clockFrame: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current, image = scene.icon(name);
    if (!target || !image) return;
    if (target.width !== 64 || target.height !== 48) { target.width = 64; target.height = 48; }
    const ctx = target.getContext('2d')!;
    ctx.clearRect(0, 0, 64, 48);
    ctx.drawImage(image, 0, 0);
    if (constructing && !completed || hold && !completed || busy && !constructing && !completed) {
      ctx.globalAlpha = 1 / 2;
      ctx.drawImage(scene.image('CLOCK.SHP', constructing || hold ? clockFrame : 0), 0, 0);
      ctx.globalAlpha = 1;
    }
    if (completed || hold) ctx.drawImage(scene.image('PIPS.SHP', completed ? 3 : 4), 13, 4);
  }, [scene, name, completed, constructing, hold, busy, clockFrame]);
  return <canvas ref={canvas} className="ra-cameo" data-original-cameo={name} aria-hidden="true" />;
});

const Power = memo(function Power({ scene, power, demand }: { scene: Scene; power: number; demand: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    if (target.width !== 20 || target.height !== 224) { target.width = 20; target.height = 224; }
    const ctx = target.getContext('2d')!;
    ctx.clearRect(0, 0, 20, 224);
    ctx.drawImage(scene.image('POWERBAR.SHP', 0), 0, 0); ctx.drawImage(scene.image('POWERBAR.SHP', 1), 0, 112);
    const powerHeight = (value: number) => { let height = 0; for (let index = 0; index < Math.floor(value / 100); index++) height += Math.floor((108 - height) / 5); height += Math.floor(Math.floor((108 - height) / 5) * (value % 100) / 100); return Math.floor(Math.min(108, Math.max(0, height)) * 153 / 107); };
    const height = powerHeight(power), drain = powerHeight(demand);
    const color = demand > power * 2 ? [230, 235] : demand > power ? [211, 214] : [4, 3];
    for (let index = 0; index < 2; index++) { const value = color[index], palette = scene.palette; ctx.fillStyle = `rgb(${palette[value * 3] * 4},${palette[value * 3 + 1] * 4},${palette[value * 3 + 2] * 4})`; if (height > 0) ctx.fillRect(10 + index * 2, 175 - height, 2, height + 1); }
    ctx.drawImage(scene.image('POWER.SHP'), 0, 171 - drain);
  }, [scene, power, demand]);
  return <canvas ref={canvas} className="ra-power" role="img" aria-label={`电力 ${power}，用电 ${demand}`} />;
});

export const OriginalSidebar = memo(function OriginalSidebar({ scene, view, seat, items, enabled, mode, setMode, build, secondary, cancelBuild, mini, minimapMove, radarZoom, readOnly = false }: { scene: Scene; view: WorldView; seat: number; items: WorldBuildable[]; enabled: boolean; mode: string; setMode: (mode: string) => void; build: (item: WorldBuildable) => void; secondary: (item: WorldBuildable) => void; cancelBuild: (item: WorldBuildable) => void; mini: RefObject<HTMLCanvasElement | null>; minimapMove: PointerEventHandler<HTMLCanvasElement>; radarZoom: () => void; readOnly?: boolean }) {
  const [offsets, setOffsets] = useState([0, 0]);
  const holdRef = useRef<{ timer: number; id: number; x: number; y: number; fired: boolean } | undefined>(undefined);
  const clearHold = () => { if (holdRef.current) { window.clearTimeout(holdRef.current.timer); holdRef.current = undefined; } };
  useEffect(() => clearHold, []);
  const soviet = view.faction === 1, side = soviet ? 'US' : 'NA';
  const radar = !readOnly && view.objects.some(object => object.name === 'DOME' && object.owner === seat + 12 && object.sub === 0) && view.power >= view.demand;
  const columns = [items.filter(item => item.type === 15), items.filter(item => item.type !== 15)];
  return <aside className="ra-sidebar" data-fullscreen-protected><div className="ra-sidebar-art">
    <Art scene={scene} name={`SIDE1${side}.SHP`} style={{ left: 0, top: 16 }} />
    <Art scene={scene} name={`SIDE2${side}.SHP`} style={{ left: 0, top: 176 }} />
    <Art scene={scene} name={`SIDE3${side}.SHP`} style={{ left: 0, top: 276 }} />
    <Art scene={scene} name={radar ? soviet ? 'URADRFRM.SHP' : 'NRADRFRM.SHP' : soviet ? 'USSRRADR.SHP' : 'NATORADR.SHP'} frame={radar ? 1 : 0} style={{ left: 0, top: 16 }} />
    <canvas ref={mini} className="ra-minimap" aria-label="战场概览，拖动定位" hidden={!radar} onPointerDown={minimapMove} onPointerMove={minimapMove} />
    <NativeButton scene={scene} name="REPAIR.SHP" label="维修建筑" x={18} y={150} width={34} height={28} active={mode === 'repair'} disabled={!enabled} onClick={() => setMode(mode === 'repair' ? '' : 'repair')} />
    <NativeButton scene={scene} name="SELL.SHP" label="出售建筑" x={63} y={150} width={34} height={28} active={mode === 'sell'} disabled={!enabled} onClick={() => setMode(mode === 'sell' ? '' : 'sell')} />
    <NativeButton scene={scene} name="MAP.SHP" label="缩放雷达地图" x={108} y={150} width={34} height={28} disabled={!radar} onClick={radarZoom} />
    <Power scene={scene} power={view.power} demand={view.demand} />
    {columns.map((column, index) => { const offset = Math.min(offsets[index], Math.max(0, column.length - 4)); return <div key={index}>
      <Art scene={scene} name={`STRIP${side}.SHP`} frame={index} style={{ left: 20 + index * 70, top: 180 }} />
      {column.slice(offset, offset + 4).map((item, row) => <button key={`${item.type}:${item.id}`} type="button" className="ra-build" data-redalert-control aria-label={`${item.completed ? '放置' : item.hold ? '继续生产' : item.constructing ? '暂停生产' : '建造'} ${displayName(item.name)}`} title={`${displayName(item.name)} · ${item.cost}`} disabled={buildableDisabled(item, enabled)} style={{ left: 20 + index * 70, top: 180 + row * 48 }} onPointerDown={event => { if (event.pointerType !== 'touch' || !(item.constructing || item.hold || item.completed && item.type === 15)) return; clearHold(); const state = { timer: 0, id: event.pointerId, x: event.clientX, y: event.clientY, fired: false }; state.timer = window.setTimeout(() => { state.fired = true; cancelBuild(item); }, 450); holdRef.current = state; }} onPointerMove={event => { const state = holdRef.current; if (!state || state.id !== event.pointerId || state.fired) return; const dx = event.clientX - state.x, dy = event.clientY - state.y; if (dx * dx + dy * dy >= 144) clearHold(); }} onPointerUp={() => { const state = holdRef.current; if (!state) return; if (!state.fired) clearHold(); else window.setTimeout(() => { if (holdRef.current === state) holdRef.current = undefined; }, 350); }} onPointerCancel={clearHold} onClick={() => { if (holdRef.current?.fired) { clearHold(); return; } clearHold(); build(item); }} onContextMenu={event => { event.preventDefault(); clearHold(); secondary(item); }}><Cameo scene={scene} name={item.name} completed={item.completed} constructing={item.constructing} hold={item.hold} busy={item.busy} clockFrame={1 + Math.min(53, Math.floor(item.progress * 54 / 1000))} /></button>)}
      <NativeButton scene={scene} name="STRIPUP.SHP" label={index === 0 ? '向上滚动建筑' : '向上滚动部队'} x={20 + index * 70} y={373} width={32} height={27} disabled={offset === 0} onClick={() => setOffsets(offsets.map((value, at) => at === index ? Math.max(0, offset - 1) : value))} />
      <NativeButton scene={scene} name="STRIPDN.SHP" label={index === 0 ? '向下滚动建筑' : '向下滚动部队'} x={52 + index * 70} y={373} width={32} height={27} disabled={offset + 4 >= column.length} onClick={() => setOffsets(offsets.map((value, at) => at === index ? offset + 1 : value))} />
    </div>; })}
  </div></aside>;
});
