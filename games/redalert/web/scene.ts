import { indexedRGBA, type GameAssets, type MapLayout, type Shape } from './assets.ts';
import type { WorldObject, WorldView } from './runtime.ts';
import { radarGeometry, radarPoint } from './radar';
import { decodeCursor } from './cursors';
import { cursorHotspot, placementAnchorPasses, placementCellClear } from './input';
import { DEFAULT_MAP_ID } from './maps';

export type Camera = { x: number; y: number; zoom: number };
export type DragBox = { x: number; y: number; x2: number; y2: number };
export type OrderMarker = { x: number; y: number; until: number };
export type CursorSprite = { canvas: HTMLCanvasElement; width: number; height: number; hotX: number; hotY: number; url: string };
type Surface = HTMLCanvasElement | OffscreenCanvas;
type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const colors = ['#e7c447', '#73a8e6', '#c95955', '#7dbb69', '#df9657', '#83c6c0', '#bd8bca', '#baad96'];
const SHAPE_GHOST = 0x1000;
const SKIP_ASSETS = new Set(['ACK', 'INVISIBLE', 'NONE']);
const ASSET_ALIASES: Record<string, string> = {
  OREMINE: 'MINE',
  C2: 'C1',
  C3: 'C2',
  C4: 'C2',
  C5: 'C2',
  C6: 'C1',
  C7: 'C1',
  C8: 'C1',
  C9: 'C1',
  C10: 'C1',
  FACF: 'FACT',
  WEAF: 'WEAP',
  DOMF: 'DOME',
  SYRF: 'SYRD',
  SPEF: 'SPEN',
  FACFMAKE: 'FACTMAKE',
  WEAFMAKE: 'WEAPMAKE',
  DOMFMAKE: 'DOMEMAKE',
  SYRFMAKE: 'SYRDMAKE',
  SPEFMAKE: 'SPENMAKE',
  AAMISSILE: 'MISSILE',
  TORPEDO: 'MISSILE',
  BALLISTIC: '120MM',
  CANNON: '120MM',
  CATAPULT: 'BOMB',
  LOBBED: 'BOMB',
  FIREBALL: 'FB1',
  FROG: 'V2',
  GPSSATELLITE: 'SPUTNIK',
  HEATSEEKER: 'DRAGON',
  LASERGUIDED: 'DRAGON',
  LEAPDOG: 'DOGBULLT',
  NUKEDOWN: 'ATOMICDN',
  NUKEUP: 'ATOMICUP',
};

function surface(width: number, height: number): Surface {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export class Scene {
  assets: GameAssets;
  layout: MapLayout;
  palette: Uint8Array;
  remaps: Uint8Array;
  theaterExt: '.TEM' | '.SNO';
  map: Surface;
  private images = new Map<string, { canvas: Surface; bytes: number }>();
  private imageBytes = 0;
  private miniFrame = -1;
  private minimapBase: Surface;
  private minimap: Surface;
  private cursorSprites = new Map<number, CursorSprite>();
  private sortedView?: WorldView;
  private sortedObjects: WorldObject[] = [];

  constructor(assets: GameAssets, mapId = DEFAULT_MAP_ID) {
    this.assets = assets;
    const layout = assets.maps.get(mapId) ?? assets.map;
    this.layout = layout;
    const snow = layout.theater === 1;
    this.palette = snow ? assets.snowPalette : assets.palette;
    this.remaps = snow ? assets.snowRemaps : assets.remaps;
    this.theaterExt = snow ? '.SNO' : '.TEM';
    this.map = surface(layout.width * 24, layout.height * 24);
    this.minimapBase = surface(layout.width * 2, layout.height * 2);
    this.minimap = surface(layout.width * 2, layout.height * 2);
    const ctx = this.map.getContext('2d') as Painter;
    if (!ctx) throw new Error('无法创建红警战场画布');
    ctx.imageSmoothingEnabled = false;
    for (let index = 0; index < layout.cells.length; index++) {
      const [label, frame] = layout.cells[index];
      const name = label.toUpperCase().replace(/_I\d+\.TGA$/, this.theaterExt).replace(/\.TGA$/, this.theaterExt);
      ctx.drawImage(this.image(name, frame), index % layout.width * 24, Math.floor(index / layout.width) * 24);
    }
    this.images.clear();
    this.imageBytes = 0;
    const miniCtx = this.minimapBase.getContext('2d') as Painter;
    miniCtx.imageSmoothingEnabled = false;
    miniCtx.drawImage(this.map, 0, 0, this.minimapBase.width, this.minimapBase.height);
  }

  image(name: string, frame = 0, color = -1, shadow = false, shadowAlpha = 0): Surface {
    const key = `${name}:${frame}:${color}:${shadow ? -1 : shadowAlpha}`;
    const cached = this.images.get(key);
    if (cached) {
      if (this.images.size > 2048) { this.images.delete(key); this.images.set(key, cached); }
      return cached.canvas;
    }
    const shape = this.assets.shapes.get(name);
    if (!shape || frame < 0 || frame >= shape.frames) throw new Error(`红警图形不完整：${name} / ${frame}`);
    const canvas = surface(shape.width, shape.height);
    const ctx = canvas.getContext('2d') as Painter;
    const rgba = indexedRGBA(shape, frame, this.palette, this.remaps, color, shadowAlpha);
    if (shadow) for (let index = 0; index < rgba.length; index += 4) { rgba[index] = 0; rgba[index + 1] = 0; rgba[index + 2] = 0; rgba[index + 3] = Math.floor(rgba[index + 3] / 3); }
    ctx.putImageData(new ImageData(rgba, shape.width, shape.height), 0, 0);
    this.images.set(key, { canvas, bytes: rgba.length });
    this.imageBytes += rgba.length;
    while (this.imageBytes > 67108864 || this.images.size > 4096) {
      const oldest = this.images.entries().next().value;
      if (!oldest) break;
      this.images.delete(oldest[0]);
      this.imageBytes -= oldest[1].bytes;
    }
    return canvas;
  }

  private resolveSprite(object: WorldObject): { name: string; shape?: Shape; color: number; shadow: boolean; shadowAlpha: number } | undefined {
    const theater = object.type === 5 || object.type === 8 || object.type === 9;
    const source = object.asset.toUpperCase().replace(/\.(SHP|TEM|SNO|TGA)$/, '');
    if (SKIP_ASSETS.has(source)) return undefined;
    const base = ASSET_ALIASES[source] ?? source;
    const preferred = base + (theater ? this.theaterExt : '.SHP');
    const alternate = base + (theater ? '.SHP' : this.theaterExt);
    const name = this.assets.shapes.has(preferred) ? preferred : alternate;
    const color = object.owner >= 12 && object.owner <= 19 && object.color >= 0 && object.color < 8 ? object.color : -1;
    const shadow = object.sub > 0 && (object.flags & 768) === 768;
    const shadowAlpha = !shadow && (object.flags & SHAPE_GHOST) !== 0 ? (this.layout.theater === 1 ? 75 : 130) : 0;
    return { name, shape: this.assets.shapes.get(name), color, shadow, shadowAlpha };
  }

  sprite(object: WorldObject) {
    const resolved = this.resolveSprite(object);
    if (!resolved) throw new Error(`红警图形不完整：${object.asset} / ${object.frame}`);
    return this.image(resolved.name, object.frame, resolved.color, resolved.shadow, resolved.shadowAlpha);
  }

  cursorFrame(mode: string, valid: boolean, now: number, edgeFrame = 0) {
    if (edgeFrame > 0) return edgeFrame;
    return mode === 'repair' ? valid ? 35 + Math.floor(now / 80) % 24 : 120 : mode === 'sell' ? valid ? 68 + Math.floor(now / 80) % 12 : 119 : 0;
  }

  cursorSprite(frame: number): CursorSprite {
    const saved = this.cursorSprites.get(frame);
    if (saved) return saved;
    const shape = decodeCursor(this.assets.cursors, frame);
    const canvas = document.createElement('canvas');
    canvas.width = shape.width; canvas.height = shape.height;
    canvas.getContext('2d')!.putImageData(new ImageData(indexedRGBA(shape, 0, this.palette, this.remaps), shape.width, shape.height), 0, 0);
    const hot = cursorHotspot(frame, shape.width, shape.height);
    const entry: CursorSprite = { canvas, width: shape.width, height: shape.height, hotX: hot.x, hotY: hot.y, url: `url("${canvas.toDataURL('image/png')}") ${hot.x} ${hot.y}, default` };
    this.cursorSprites.set(frame, entry);
    return entry;
  }

  cursor(mode: string, valid: boolean, now: number) {
    return this.cursorSprite(this.cursorFrame(mode, valid, now)).url;
  }

  icon(name: string) {
    const special: Record<string, string> = { SW_SONARPULSE: 'SONR', SW_NUKE: 'ATOM', SW_CHRONO: 'WARP', SW_CHRONO2: 'WARP', SW_PARABOMB: 'PBMB', SW_PARAINFANTRY: 'PINF', SW_SPYMISSION: 'CAM', SW_IRONCURTAIN: 'INFX', SW_GPS: 'GPSS' };
    const file = (special[name.toUpperCase()] ?? name.toUpperCase()) + 'ICON.SHP';
    return this.assets.shapes.has(file) ? this.image(file) : undefined;
  }

  clamp(camera: Camera, width: number, height: number): Camera {
    const layout = this.layout;
    const visibleWidth = Math.floor(width * 1000 / camera.zoom), visibleHeight = Math.floor(height * 1000 / camera.zoom);
    return { zoom: Math.max(500, Math.min(3000, Math.round(camera.zoom))), x: Math.max(layout.x * 24 - Math.floor(visibleWidth / 4), Math.min((layout.x + layout.width) * 24 - visibleWidth + Math.floor(visibleWidth / 4), Math.round(camera.x))), y: Math.max(layout.y * 24 - Math.floor(visibleHeight / 4), Math.min((layout.y + layout.height) * 24 - visibleHeight + Math.floor(visibleHeight / 4), Math.round(camera.y))) };
  }

  worldPoint(camera: Camera, x: number, y: number) {
    return { x: Math.round(camera.x + Math.round(x) * 1000 / camera.zoom), y: Math.round(camera.y + Math.round(y) * 1000 / camera.zoom) };
  }

  hit(view: WorldView, x: number, y: number, zoom: number) {
    const radius = Math.ceil(18000 / zoom);
    for (let index = view.objects.length - 1; index >= 0; index--) {
      const object = view.objects[index];
      if (object.sub === 0 && object.selectable && x >= object.centerX - Math.max(radius, Math.floor(object.width / 2)) && x <= object.centerX + Math.max(radius, Math.floor(object.width / 2)) && y >= object.centerY - Math.max(radius, Math.floor(object.height / 2)) && y <= object.centerY + Math.max(radius, Math.floor(object.height / 2))) return object;
    }
    return undefined;
  }

  draw(canvas: HTMLCanvasElement, view: WorldView, camera: Camera, now: number, box?: DragBox, marker?: OrderMarker, placement?: { x: number; y: number; cells: number[]; legal: boolean }, stageWidth?: number, stageHeight?: number) {
    const rect = stageWidth !== undefined && stageHeight !== undefined ? undefined : canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(stageWidth ?? rect!.width)), height = Math.max(1, Math.round(stageHeight ?? rect!.height));
    const dpr = Math.min(2, Math.max(1, Math.ceil(devicePixelRatio)));
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) { canvas.width = width * dpr; canvas.height = height * dpr; }
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const scale = camera.zoom / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#10150e';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, -camera.x * dpr * scale, -camera.y * dpr * scale);
    const viewRight = camera.x + Math.ceil(width / scale), viewBottom = camera.y + Math.ceil(height / scale);
    const mapOriginX = view.map.x * 24, mapOriginY = view.map.y * 24;
    const sx = Math.max(0, Math.floor(camera.x) - mapOriginX);
    const sy = Math.max(0, Math.floor(camera.y) - mapOriginY);
    const sx2 = Math.min(this.map.width, Math.ceil(viewRight) - mapOriginX);
    const sy2 = Math.min(this.map.height, Math.ceil(viewBottom) - mapOriginY);
    if (sx2 > sx && sy2 > sy) ctx.drawImage(this.map, sx, sy, sx2 - sx, sy2 - sy, mapOriginX + sx, mapOriginY + sy, sx2 - sx, sy2 - sy);
    if (this.sortedView !== view) {
      this.sortedObjects = [...view.objects].sort((left, right) => left.sort - right.sort);
      this.sortedView = view;
    }
    let warning: string | undefined;
    for (const object of this.sortedObjects) {
      if (!object.asset || object.width === 0 || object.height === 0) continue;
      const resolved = this.resolveSprite(object);
      if (!resolved) continue;
      const shape = resolved.shape;
      if (!shape || object.frame < 0 || object.frame >= shape.frames) {
        const centered = (object.flags & 32) !== 0;
        const fx = object.x - (centered ? object.width / 2 : 0);
        const fy = object.y - (centered ? object.height / 2 : 0);
        if (Math.round(fx + object.width) >= camera.x && Math.round(fy + object.height) >= camera.y && Math.round(fx) <= viewRight && Math.round(fy) <= viewBottom) {
          warning ??= `红警图形不完整：${resolved.name} / ${object.frame}`;
        }
        continue;
      }
      const centered = (object.flags & 32) !== 0;
      const x = object.x - (centered ? shape.width / 2 : 0);
      const y = object.y - (centered ? shape.height / 2 : 0);
      if (Math.round(x + shape.width) < camera.x || Math.round(y + shape.height) < camera.y || Math.round(x) > viewRight || Math.round(y) > viewBottom) continue;
      let image: Surface;
      try { image = this.image(resolved.name, object.frame, resolved.color, resolved.shadow, resolved.shadowAlpha); }
      catch (failure) { warning ??= failure instanceof Error ? failure.message : '红警图像绘制失败'; continue; }
      ctx.drawImage(image, Math.round(x), Math.round(y));
      if (object.sub === 0 && object.maxStrength > 0 && (object.selected || object.strength < object.maxStrength)) {
        const size = Math.max(18, object.width - 4);
        const fraction = Math.max(0, Math.floor(object.strength * 1000 / object.maxStrength));
        ctx.fillStyle = '#101810'; ctx.fillRect(object.centerX - size / 2, object.centerY - object.height / 2 - 7, size, 4);
        ctx.fillStyle = fraction < 300 ? '#df5650' : fraction < 600 ? '#e8c74b' : '#73d378'; ctx.fillRect(object.centerX - size / 2, object.centerY - object.height / 2 - 7, size * fraction / 1000, 3);
      }
      if (object.selected && object.sub === 0) {
        ctx.strokeStyle = '#a8ef9d'; ctx.lineWidth = 1 / scale;
        ctx.strokeRect(object.centerX - Math.max(10, object.width / 2), object.centerY - Math.max(10, object.height / 2), Math.max(20, object.width), Math.max(20, object.height));
      }
    }
    const firstX = Math.max(0, Math.floor(camera.x / 24) - view.map.x), firstY = Math.max(0, Math.floor(camera.y / 24) - view.map.y);
    const lastX = Math.min(view.map.width, firstX + Math.ceil(width / scale / 24) + 2), lastY = Math.min(view.map.height, firstY + Math.ceil(height / scale / 24) + 2);
    for (const [code, fill] of [['0', '#050a05'], ['1', '#070d08a8']] as const) {
      ctx.fillStyle = fill;
      for (let y = firstY; y < lastY; y++) {
        const rowOffset = y * view.map.width;
        let x = firstX;
        while (x < lastX) {
          if (view.fog[rowOffset + x] !== code) { x++; continue; }
          const start = x;
          while (x < lastX && view.fog[rowOffset + x] === code) x++;
          ctx.fillRect((view.map.x + start) * 24, (view.map.y + y) * 24, (x - start) * 24, 24);
        }
      }
    }
    if (placement) {
      const proximity = placementAnchorPasses(view, placement.x, placement.y);
      ctx.lineWidth = 1 / scale;
      for (const cell of new Set(placement.cells)) {
        const x = placement.x + cell % 128, y = placement.y + Math.floor(cell / 128);
        const clear = proximity && placementCellClear(view, x, y);
        ctx.fillStyle = clear ? '#84dc7d77' : '#e4615577';
        ctx.strokeStyle = clear ? '#b9ff9f' : '#ffaca0';
        ctx.fillRect(x * 24, y * 24, 24, 24); ctx.strokeRect(x * 24, y * 24, 24, 24);
      }
    }
    if (marker && Math.floor(now) < marker.until) {
      ctx.strokeStyle = '#f0e4a4'; ctx.lineWidth = 2 / scale;
      ctx.beginPath(); ctx.arc(marker.x, marker.y, 10, 0, Math.PI * 2); ctx.moveTo(marker.x - 15, marker.y); ctx.lineTo(marker.x + 15, marker.y); ctx.moveTo(marker.x, marker.y - 15); ctx.lineTo(marker.x, marker.y + 15); ctx.stroke();
    }
    if (box) { ctx.fillStyle = '#b3ef9b25'; ctx.strokeStyle = '#c0f4ab'; ctx.lineWidth = 1 / scale; ctx.fillRect(box.x, box.y, box.x2 - box.x, box.y2 - box.y); ctx.strokeRect(box.x, box.y, box.x2 - box.x, box.y2 - box.y); }
    return warning;
  }

  minimapGeometry(camera: Camera, width: number, height: number, zoom: number) {
    const layout = this.layout;
    return radarGeometry(layout.width, layout.height, Math.round((camera.x - layout.x * 24 + width * 500 / camera.zoom) / 12), Math.round((camera.y - layout.y * 24 + height * 500 / camera.zoom) / 12), zoom);
  }

  minimapPoint(camera: Camera, width: number, height: number, zoom: number, x: number, y: number) {
    const point = radarPoint(this.minimapGeometry(camera, width, height, zoom), x, y);
    return point ? { x: this.layout.x * 24 + point.x * 12 + 6, y: this.layout.y * 24 + point.y * 12 + 6 } : undefined;
  }

  drawMinimap(canvas: HTMLCanvasElement, view: WorldView, camera: Camera, width: number, height: number, zoom = 1) {
    const layout = this.layout;
    if (this.miniFrame < 0 || view.frame < this.miniFrame || view.frame - this.miniFrame >= 6) {
      const ctx = this.minimap.getContext('2d') as Painter;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.minimapBase, 0, 0);
      for (const [code, fill] of [['0', '#050a05'], ['1', '#050a0599']] as const) {
        ctx.fillStyle = fill;
        for (let y = 0; y < view.map.height; y++) {
          const rowOffset = y * view.map.width;
          let x = 0;
          while (x < view.map.width) {
            if (view.fog[rowOffset + x] !== code) { x++; continue; }
            const start = x;
            while (x < view.map.width && view.fog[rowOffset + x] === code) x++;
            ctx.fillRect((view.map.x + start - layout.x) * 2, (view.map.y + y - layout.y) * 2, (x - start) * 2, 2);
          }
        }
      }
      for (const object of view.objects) if (object.owner >= 12 && object.sub === 0 && object.type <= 4) { ctx.fillStyle = colors[object.color] ?? '#eee8d2'; ctx.fillRect((object.cellX - layout.x) * 2, (object.cellY - layout.y) * 2, 3, 3); }
      this.miniFrame = view.frame;
    }
    const ctx = canvas.getContext('2d')!;
    if (canvas.width !== 146 || canvas.height !== 130) { canvas.width = 146; canvas.height = 130; }
    canvas.dataset.zoom = String(zoom);
    const rect = this.minimapGeometry(camera, width, height, zoom);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 146, 130);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.minimap, rect.sx, rect.sy, rect.sw, rect.sh, rect.x, rect.y, rect.width, rect.height);
    ctx.save(); ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.width, rect.height); ctx.clip();
    ctx.strokeStyle = '#f4f0ce'; ctx.lineWidth = 1;
    ctx.strokeRect(rect.x + ((camera.x / 24 - layout.x) * 2 - rect.sx) * rect.width / rect.sw, rect.y + ((camera.y / 24 - layout.y) * 2 - rect.sy) * rect.height / rect.sh, width * 1000 / camera.zoom / 12 * rect.width / rect.sw, height * 1000 / camera.zoom / 12 * rect.height / rect.sh);
    ctx.restore();
  }
}
