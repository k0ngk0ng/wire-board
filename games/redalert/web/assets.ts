import { unzipSync } from 'fflate';
import manifest from '../build/runtime-manifest.json' with { type: 'json' };
import { resourceURL, type Resource } from './publication';
import { MAP_OPTIONS } from './maps';

export type AssetProgress = { percent: number; label: string; loaded: number; total: number };
export type Shape = { width: number; height: number; frames: number; pixels: Uint8Array };
export type BitmapGlyph = { width: number; top: number; height: number; pixels: Uint8Array };
export type BitmapFont = { height: number; glyphs: Map<number, BitmapGlyph> };
export type SoundClip = { bytes: Uint8Array; durationMS: number };
export type MapLayout = { x: number; y: number; width: number; height: number; theater: number; cells: [string, number][] };
export type GameAssets = { core: Uint8Array; rules: Map<string, Uint8Array>; shapes: Map<string, Shape>; cursors: Uint8Array; fonts: Map<string, BitmapFont>; sounds: Map<string, SoundClip>; palette: Uint8Array; remaps: Uint8Array; snowPalette: Uint8Array; snowRemaps: Uint8Array; map: MapLayout; maps: Map<string, MapLayout> };

type Codec = WebAssembly.Exports & { memory: WebAssembly.Memory; raImageReset: () => void; raImageAlloc: (length: number) => number; raImageDecode: (pointer: number, length: number, frame: number) => number; raImageWidth: () => number; raImageHeight: () => number; raImageFrames: () => number };

const cached = new Map<string, Promise<GameAssets>>();
const roleNames = Object.keys(manifest.files) as (keyof typeof manifest.files)[];
const totalBytes = roleNames.reduce((sum, role) => sum + manifest.files[role].bytes, 0);

function bitmapFont(bytes: Uint8Array): BitmapFont {
  if (bytes.length < 20) throw new Error('红警字体数据不完整');
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsets = data.getUint16(6, true), widths = data.getUint16(8, true), lines = data.getUint16(12, true);
  const count = bytes[17] + 1, height = bytes[18];
  if (height < 1 || height > 64 || offsets + count * 2 > bytes.length || widths + count > bytes.length || lines + count * 2 > bytes.length) throw new Error('红警字体索引无效');
  const glyphs = new Map<number, BitmapGlyph>();
  for (let code = 0; code < count; code++) {
    const width = bytes[widths + code], top = bytes[lines + code * 2], rows = bytes[lines + code * 2 + 1], start = data.getUint16(offsets + code * 2, true), stride = Math.ceil(width / 2);
    if (width > 64 || top + rows > height || start + stride * rows > bytes.length) throw new Error('红警字形数据无效');
    const pixels = new Uint8Array(width * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) pixels[y * width + x] = bytes[start + y * stride + Math.floor(x / 2)] >> (x % 2 * 4) & 15;
    glyphs.set(code, { width, top, height: rows, pixels });
  }
  return { height, glyphs };
}

async function verify(bytes: Uint8Array, resource: Resource) {
  if (bytes.length !== resource.bytes) throw new Error(`红警资源大小不符：${resource.file}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice().buffer));
  const actual = [...digest].map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual !== resource.sha256) throw new Error(`红警资源校验失败：${resource.file}`);
}

async function readResource(base: string, resource: Resource, signal: AbortSignal, progress: (loaded: number) => void) {
  const response = await fetch(resourceURL(base, resource), { signal });
  if (!response.ok) throw new Error(`红警资源读取失败：${response.status}`);
  const reader = response.body?.getReader();
  const bytes = new Uint8Array(resource.bytes);
  let offset = 0;
  if (reader) {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      if (offset + result.value.length > bytes.length) { await reader.cancel(); throw new Error('红警资源正文超出清单大小'); }
      bytes.set(result.value, offset);
      offset += result.value.length;
      progress(offset);
    }
  } else {
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.length !== bytes.length) throw new Error('红警资源正文大小不符');
    bytes.set(body);
    offset = body.length;
    progress(offset);
  }
  if (offset !== bytes.length) throw new Error('红警资源正文不完整');
  await verify(bytes, resource);
  return bytes;
}

export async function loadGameAssets(base: string, progress: (value: AssetProgress) => void, signal: AbortSignal): Promise<GameAssets> {
  signal.throwIfAborted();
  const key = roleNames.map(role => manifest.files[role].sha256).join(':');
  const existing = cached.get(key);
  if (existing) {
    const assets = await existing;
    signal.throwIfAborted();
    progress({ percent: 100, label: '使用本地资源', loaded: totalBytes, total: totalBytes });
    return assets;
  }
  const pending = (async () => {
    const sizes = new Map<string, number>();
    const loaded = new Map<string, Uint8Array>();
    let next = 0;
    const report = (percent?: number, label = '准备单位与战场') => {
      const loaded = [...sizes.values()].reduce((sum, value) => sum + value, 0);
      progress({ percent: percent ?? Math.floor(loaded * 75 / totalBytes), label, loaded, total: totalBytes });
    };
    report();
    const worker = async () => {
      while (next < roleNames.length) {
        const role = roleNames[next++];
        const bytes = await readResource(base, manifest.files[role], signal, count => { sizes.set(role, count); report(); });
        loaded.set(role, bytes);
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
    signal.throwIfAborted();
    const source = unzipSync(loaded.get('art')!);
    const metadata = JSON.parse(new TextDecoder().decode(source['metadata.json'])) as Record<string, { width: number; height: number; frames: number }>;
    const module = await WebAssembly.compile(loaded.get('codec')!.slice().buffer);
    if (WebAssembly.Module.imports(module).length !== 0) throw new Error('红警图片解码器包含未知接口');
    const instance = await WebAssembly.instantiate(module, {});
    const api = instance.exports as Codec;
    const shapes = new Map<string, Shape>();
    const entries = Object.entries(metadata);
    for (let index = 0; index < entries.length; index++) {
      signal.throwIfAborted();
      const [name, info] = entries[index];
      if (!/^[A-Z0-9_-]{1,16}\.(SHP|TEM|SNO)$/.test(name) || !Number.isInteger(info.width) || !Number.isInteger(info.height) || !Number.isInteger(info.frames) || info.width < 1 || info.width > 512 || info.height < 1 || info.height > 512 || info.frames < 1 || info.frames > 4096) throw new Error('红警图片元数据无效');
      const bytes = source['shapes/' + name];
      if (!bytes) throw new Error(`缺少红警图像：${name}`);
      api.raImageReset();
      const pointer = api.raImageAlloc(bytes.length);
      if (!pointer) throw new Error('红警图片解码内存不足');
      new Uint8Array(api.memory.buffer, pointer, bytes.length).set(bytes);
      const pixels = new Uint8Array(info.width * info.height * info.frames);
      for (let frame = 0; frame < info.frames; frame++) {
        const output = api.raImageDecode(pointer, bytes.length, frame);
        if (!output || api.raImageWidth() !== info.width || api.raImageHeight() !== info.height || api.raImageFrames() !== info.frames) throw new Error(`红警图像解码失败：${name}`);
        pixels.set(new Uint8Array(api.memory.buffer, output, info.width * info.height), frame * info.width * info.height);
      }
      shapes.set(name, { ...info, pixels });
      if (index % 16 === 0) { report(75 + Math.floor((index + 1) * 24 / entries.length), '解码单位与地形'); await new Promise(resolve => setTimeout(resolve, 0)); }
    }
    const map = JSON.parse(new TextDecoder().decode(source['map.json'])) as MapLayout;
    const maps = new Map<string, MapLayout>();
    for (const option of MAP_OPTIONS) {
      const entry = source['maps/' + option.id + '.json'];
      if (!entry) throw new Error('红警地图布局不完整');
      const layout = JSON.parse(new TextDecoder().decode(entry)) as MapLayout;
      if (layout.cells.length !== layout.width * layout.height) throw new Error('红警地图布局无效');
      maps.set(option.id, layout);
    }
    const snowPalette = source['palettes/snow.bin'], snowRemaps = source['palettes/snow-remaps.bin'];
    if (map.cells.length !== map.width * map.height || source['palette.bin']?.length !== 768 || source['remaps.bin']?.length !== 2048 || snowPalette?.length !== 768 || snowRemaps?.length !== 2048) throw new Error('红警战场资源不完整');
    const rules = new Map(Object.entries(unzipSync(loaded.get('rules')!)));
    if (rules.size !== MAP_OPTIONS.length + 1 || !rules.has('LOCAL.MIX') || MAP_OPTIONS.some(option => !rules.has(option.id + '.MPR'))) throw new Error('红警规则资源清单无效');
    const fonts = new Map(Object.entries(source).filter(([name]) => /^fonts\/[A-Z0-9_-]+\.FNT$/.test(name)).map(([name, bytes]) => [name.slice(6), bitmapFont(bytes)]));
    if (fonts.size !== 5 || !fonts.has('12METFNT.FNT')) throw new Error('红警界面字体不完整');
    const audio = unzipSync(loaded.get('audio')!);
    const clips = JSON.parse(new TextDecoder().decode(audio['metadata.json'])).clips as { name: string; file: string; bytes: number; sha256: string; durationMS: number }[];
    const sounds = new Map<string, SoundClip>();
    for (const clip of clips) {
      if (!/^[A-Z0-9_-]{1,16}\.[A-Z0-9]{2,3}$/.test(clip.name) || clip.file !== 'audio/' + clip.name + '.flac' || !Number.isInteger(clip.durationMS) || clip.durationMS < 1 || clip.durationMS > 5000 || sounds.has(clip.name) || !audio[clip.file]) throw new Error('红警音源清单无效');
      await verify(audio[clip.file], { ...clip, mime: 'audio/flac' });
      sounds.set(clip.name, { bytes: audio[clip.file], durationMS: clip.durationMS });
    }
    if (sounds.size !== 311) throw new Error('红警音源不完整');
    const cursors = source['cursors/MOUSE.SHP'];
    if (!cursors || cursors.length < 6) throw new Error('原版光标不完整');
    report(100, '资源已就绪');
    return { core: loaded.get('core')!, rules, shapes, cursors, fonts, sounds, palette: source['palette.bin'], remaps: source['remaps.bin'], snowPalette, snowRemaps, map, maps };
  })();
  cached.set(key, pending);
  try { return await pending; }
  catch (error) { cached.delete(key); throw error; }
}

const SHADOW_INDEX = 4;

export function indexedRGBA(shape: Shape, frame: number, palette: Uint8Array, remaps: Uint8Array, color = -1, shadowAlpha = 0) {
  if (!Number.isInteger(frame) || frame < 0 || frame >= shape.frames || !Number.isInteger(color) || color < -1 || color > 7) throw new Error('红警图像帧或配色无效');
  const length = shape.width * shape.height;
  const pixels = shape.pixels.subarray(frame * length, (frame + 1) * length);
  const rgba = new Uint8ClampedArray(length * 4);
  for (let index = 0; index < length; index++) {
    const original = pixels[index];
    if (original === 0) continue;
    if (original === SHADOW_INDEX && shadowAlpha) {
      rgba[index * 4 + 3] = shadowAlpha;
      continue;
    }
    const value = color < 0 ? original : remaps[color * 256 + original];
    rgba[index * 4] = palette[value * 3] * 4;
    rgba[index * 4 + 1] = palette[value * 3 + 1] * 4;
    rgba[index * 4 + 2] = palette[value * 3 + 2] * 4;
    rgba[index * 4 + 3] = 255;
  }
  return rgba;
}
