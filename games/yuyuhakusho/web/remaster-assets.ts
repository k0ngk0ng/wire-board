import { yomiID } from "./labels.ts";
import manifest from "../assets/remaster.json" with { type: "json" };
import { assetURL, fetchVerified } from "./assets.ts";
import type { GameOptions, Progress } from "./types";

export const planeLength = 320 * 224 * 5 + 4096;
type Stamp = [number, number, number, number, number, number, number, number];
type Metadata = {
  width: number;
  height: number;
  frames: Record<string, Stamp>;
  palette: number[];
  indices: number;
  graphics: number;
};
export type Sheet = Metadata & { bitmap: ImageBitmap; map: Uint8Array };
type Name = keyof typeof manifest;
const stored = new Map<string, Uint8Array>();
export function remasterFiles(options: GameOptions): Name[] {
  if (options.edition !== "remastered") return [];
  const { arena, characters } = options;
  if (
    !Number.isInteger(arena) ||
    arena < 0 ||
    arena > 14 ||
    arena % 2 ||
    characters.length < 2 ||
    characters.length > 4 ||
    characters.some((n) => !Number.isInteger(n) || n < 0 || n > yomiID)
  )
    throw Error("重制版对局素材未确定");
  return [
    ...new Set([
      "arena-" + arena,
      "effects",
      "titles",
      "portraits",
      ...characters.map((n) => "fighter-" + n),
    ]),
  ] as Name[];
}
export function decodeArt(bytes: Uint8Array) {
  const invalid = () => Error("重制版图集格式错误");
  if (bytes.length < 20) throw invalid();
  const pos =
    4 + new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  if (pos >= bytes.length || pos > 131072) throw invalid();
  const meta = JSON.parse(
    new TextDecoder().decode(bytes.subarray(4, pos)),
  ) as Metadata;
  const { width, height, indices, frames, palette } = meta;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 1 ||
    Math.max(width, height) > 4096 ||
    ![0, 512 * 256 * 2].includes(indices) ||
    pos + indices + 12 >= bytes.length ||
    !frames ||
    !Object.keys(frames).length ||
    !Array.isArray(palette) ||
    ![0, 16].includes(palette.length)
  )
    throw invalid();
  for (const r of Object.values(frames)) {
    if (
      !Array.isArray(r) ||
      r.length !== 8 ||
      !r.every(Number.isInteger) ||
      r[0] < 0 ||
      r[1] < 0 ||
      Math.min(r[2], r[3], r[6], r[7]) < 1 ||
      r[0] + r[2] > width ||
      r[1] + r[3] > height
    )
      throw invalid();
  }
  const image = bytes.subarray(pos + indices);
  if (
    String.fromCharCode(...image.subarray(0, 4), ...image.subarray(8, 12)) !==
    "RIFFWEBP"
  )
    throw invalid();
  return { ...meta, map: bytes.subarray(pos, pos + indices), image };
}
export async function loadRemaster(
  options: GameOptions,
  base: string,
  signal: AbortSignal,
  progress: (v: Progress) => void,
) {
  const names = remasterFiles(options);
  const bytes = names.map(() => 0);
  const total = names.reduce((sum, k) => sum + manifest[k].bytes, 0);
  const sheets = new Map<string, Sheet>();
  const report = () => {
    const loaded = bytes.reduce((a, b) => a + b, 0);
    progress({
      label: "加载重制版画面",
      loaded,
      total,
      percent: Math.floor((100 * loaded) / total),
    });
  };
  let cursor = 0;
  const worker = async () => {
    while (cursor < names.length) {
      signal.throwIfAborted();
      const i = cursor++,
        key = names[i],
        entry = manifest[key];
      const url = assetURL(base, "/yuyuhakusho/remaster/" + key + ".bin");
      let data = stored.get(entry.sha256);
      if (!data) {
        data = await fetchVerified(url, entry, signal, (n) => {
          bytes[i] = n;
          report();
        });
      }
      signal.throwIfAborted();
      const { map, image, ...meta } = decodeArt(data);
      if (
        key.startsWith("arena-") &&
        (meta.width !== 1024 ||
          meta.height !== 1024 ||
          map.length !== 512 * 256 * 2)
      )
        throw Error("场地图层不完整");
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(image)], { type: "image/webp" }),
      );
      if (
        bitmap.width !== meta.width ||
        bitmap.height !== meta.height ||
        signal.aborted
      ) {
        bitmap.close();
        signal.throwIfAborted();
        throw Error("重制版图集尺寸不匹配");
      }
      stored.set(entry.sha256, data);
      sheets.set(key, { ...meta, map, bitmap });
      bytes[i] = entry.bytes;
      report();
    }
  };
  report();
  const jobs = await Promise.allSettled(Array.from({ length: 3 }, worker));
  const failure = jobs.find((j) => j.status === "rejected");
  if (failure || signal.aborted) {
    sheets.forEach((item) => item.bitmap.close());
    signal.throwIfAborted();
    if (failure) throw failure.reason;
  }
  return sheets;
}
