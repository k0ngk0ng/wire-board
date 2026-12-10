import { openBodyCache, bodyKey } from "./body-cache.mjs";
import { preparePacked } from "./packed-assets.mjs";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import tgaModule from "tga-js";
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image.js";

export async function resourceDigest(data) {
  const digest = globalThis.crypto?.subtle
    ? new Uint8Array(await crypto.subtle.digest("SHA-256", data))
    : sha256(new Uint8Array(data));
  return bytesToHex(digest);
}

export function resourcePath(path) {
  return path
    .replaceAll("/", "\\")
    .toLowerCase()
    .replace(/\.mdl$/, ".mdx");
}

export class DotaAssets {
  constructor(manifest, progress = () => {}) {
    this.manifest = manifest;
    this.progress = progress;
    this.bytes = new Map();
    this.urls = new Map();
    this.images = new Map();
    this.unresolved = new Set();
    this.loaded = 0;
    this.reusedBytes = 0;
    this.packRequests = 0;
    this.wireBytes = 0;
    this.controller = new AbortController();
    this.total = [
      ...new Map(
        Object.values(manifest.assets).map((item) => [bodyKey(item), item]),
      ).values(),
    ].reduce((sum, item) => sum + item.bytes, 0);
  }

  async prepare() {
    const cache = await openBodyCache();
    if (Object.hasOwn(this.manifest, "delivery")) {
      try {
        const { inventory, result } = await preparePacked(this.manifest, cache, resourceDigest, this, (bytes) => {
          this.loaded += bytes;
          this.progress(this.loaded, this.total);
        }, this.controller.signal);
        if (this.controller.signal.aborted) throw this.controller.signal.reason;
        for (const [key, body] of inventory.bodies) this.install(body.paths, result.get(key));
      } catch (error) {
        this.controller.abort(error);
        throw error;
      } finally {
        cache?.close();
      }
      return;
    }
    let writable = Boolean(cache);
    const groups = new Map();
    for (const [path, entry] of Object.entries(this.manifest.assets)) {
      const group = groups.get(bodyKey(entry)) ?? { entry, paths: [] };
      group.paths.push(path);
      groups.set(bodyKey(entry), group);
    }
    const files = [...groups.values()];
    let cursor = 0;
    const load = async () => {
      while (cursor < files.length) {
        const { entry, paths } = files[cursor++];
        const path = paths[0];
        let data = await cache?.read(bodyKey(entry)) ?? await cache?.read(entry.file);
        const reused = data !== undefined;
        if (!reused) {
          const response = await fetch("/objects/" + entry.file, { signal: this.controller.signal });
          if (!response.ok) throw Error("无法读取原版资源 " + path);
          data = await response.arrayBuffer();
          this.wireBytes += data.byteLength;
        }
        const hash = await resourceDigest(data);
        if (data.byteLength !== entry.bytes || hash !== entry.sha256)
          throw Error("原版资源校验失败 " + path);
        if (reused) this.reusedBytes += data.byteLength;
        else if (writable) {
          try {
            await cache.put(bodyKey(entry), data);
          } catch (error) {
            if (error.name !== "QuotaExceededError") throw error;
            writable = false;
          }
        }
        if (this.controller.signal.aborted) throw this.controller.signal.reason;
        this.install(paths, data);
        this.loaded += entry.bytes;
        this.progress(this.loaded, this.total);
      }
    };
    try {
      await Promise.all(Array.from({ length: 8 }, load));
    } finally {
      cache?.close();
    }
  }

  install(paths, data) {
    const url = URL.createObjectURL(new Blob([data]));
    for (const path of paths) {
      const name = resourcePath(path);
      this.bytes.set(name, data);
      this.urls.set(name, url);
    }
  }

  resolve(path) {
    if (typeof path !== "string") return path;
    const normalized = resourcePath(path);
    const url = this.urls.get(normalized);
    if (!url) this.unresolved.add(normalized);
    return url;
  }

  image(path) {
    const normalized = resourcePath(path);
    if (this.images.has(normalized)) return this.images.get(normalized);
    const bytes = this.bytes.get(normalized);
    if (!bytes) throw Error("缺少原版图片 " + normalized);
    let pixels;
    if (normalized.endsWith(".tga")) {
      const TgaImage = tgaModule.default ?? tgaModule;
      const parser = new TgaImage();
      parser.load(new Uint8Array(bytes));
      pixels = new ImageData(parser.header.width, parser.header.height);
      parser.getImageData(pixels);
    } else {
      const parser = new BlpImage();
      parser.load(bytes);
      pixels = parser.getMipmap(0);
    }
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas.getContext("2d").putImageData(pixels, 0, 0);
    this.images.set(normalized, canvas);
    return canvas;
  }

  destroy() {
    this.controller.abort();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.images.clear();
    this.bytes.clear();
  }
}
