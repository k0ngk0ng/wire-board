import { bodyKey } from "./body-cache.mjs";

const maxRaw = 64 * 1024 * 1024;
const maxWire = maxRaw + 1024 * 1024;
const maxTotal = 1024 * 1024 * 1024;
const hex = /^[0-9a-f]{64}$/;
const integer = (value, limit) => Number.isSafeInteger(value) && value >= 0 && value <= limit;
const object = (value) => value && typeof value === "object" && !Array.isArray(value);

export function deliveryURL(value, directory = false) {
  if (typeof value !== "string") throw Error("资源 CDN 地址缺失");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || (directory && url.search)) throw Error("资源 CDN 地址无效");
  if (directory && !url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

export function packInventory(manifest) {
  const delivery = manifest.delivery;
  if (!object(delivery) || delivery.format !== "dota-gzip-pack-v1" || !object(delivery.packs) || !object(delivery.members) || !object(manifest.assets)) throw Error("生产资源包清单无效");
  const base = deliveryURL(delivery.baseURL, true);
  const packs = new Map();
  for (const [id, record] of Object.entries(delivery.packs)) {
    if (!hex.test(id) || !object(record) || record.sha256 !== id || record.file !== id + ".pack.gz" || !integer(record.bytes, maxWire) || !integer(record.rawBytes, maxRaw)) throw Error("资源包身份或大小无效");
    packs.set(id, { ...record, url: deliveryURL(record.url ?? new URL(record.file, base).href), files: [] });
  }
  const files = new Map();
  const bodies = new Map();
  const digests = new Map();
  for (const [name, entry] of Object.entries(manifest.assets)) {
    if (!object(entry) || typeof entry.file !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry.file) || !hex.test(entry.sha256) || !integer(entry.bytes, maxRaw)) throw Error("资源成员身份无效");
    const old = files.get(entry.file);
    if (old && (old.sha256 !== entry.sha256 || old.bytes !== entry.bytes)) throw Error("资源成员身份冲突");
    if (digests.has(entry.sha256) && digests.get(entry.sha256) !== entry.bytes) throw Error("资源摘要大小冲突");
    digests.set(entry.sha256, entry.bytes);
    files.set(entry.file, entry);
    const key = bodyKey(entry);
    const body = bodies.get(key) ?? { entry, files: new Set(), paths: [] };
    body.files.add(entry.file);
    body.paths.push(name);
    bodies.set(key, body);
  }
  if (files.size !== Object.keys(delivery.members).length || files.size > 10000) throw Error("资源成员覆盖不完整");
  const ranges = new Map();
  const locations = new Map();
  for (const [file, entry] of files) {
    const location = delivery.members[file];
    if (!Array.isArray(location) || location.length !== 2 || !packs.has(location[0]) || !integer(location[1], maxRaw)) throw Error("资源成员位置无效");
    const [id, offset] = location;
    const pack = packs.get(id);
    if (offset + entry.bytes > pack.rawBytes) throw Error("资源成员越界");
    const old = locations.get(bodyKey(entry));
    if (old && (old[0] !== id || old[1] !== offset)) throw Error("相同正文的位置冲突");
    locations.set(bodyKey(entry), location);
    pack.files.push(file);
    const rows = ranges.get(id) ?? [];
    rows.push({ offset, end: offset + entry.bytes, sha256: entry.sha256 });
    ranges.set(id, rows);
  }
  let rawTotal = 0;
  for (const [id, pack] of packs) {
    if (!pack.files.length) throw Error("清单包含未引用资源包");
    rawTotal += pack.rawBytes;
    const rows = ranges.get(id).sort((a, b) => a.offset - b.offset || a.end - b.end);
    let previous = null;
    for (const row of rows) {
      if (previous && row.offset < previous.end && (row.offset !== previous.offset || row.end !== previous.end || row.sha256 !== previous.sha256)) throw Error("资源成员区间重叠");
      if (!previous || row.end > previous.end) previous = row;
    }
  }
  const total = [...bodies.values()].reduce((sum, body) => sum + body.entry.bytes, 0);
  if (rawTotal > maxTotal || total > maxTotal) throw Error("资源包总大小超过上限");
  return { packs, files, bodies, locations, total };
}

async function boundedBody(stream, expected, stats, wire) {
  if (!stream) throw Error("资源包正文缺失");
  const reader = stream.getReader();
  const result = new Uint8Array(expected);
  let offset = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (wire) stats.wireBytes += next.value.byteLength;
      if (offset + next.value.byteLength > expected) throw Error("资源包正文超过上限");
      result.set(next.value, offset);
      offset += next.value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  if (offset !== expected) throw Error("资源包正文长度不符");
  return result.buffer;
}

export async function preparePacked(manifest, cache, digest, stats, progress, signal) {
  const inventory = packInventory(manifest);
  const result = new Map();
  const cacheKeys = [...new Set([...inventory.bodies.keys(), ...inventory.files.keys()])];
  const cached = cache ? await cache.readMany(cacheKeys) : new Map();
  let writable = Boolean(cache);
  const store = async (entries) => {
    if (!writable || !entries.length) return;
    try {
      await cache.putMany(entries);
    } catch (error) {
      if (error.name !== "QuotaExceededError") throw error;
      writable = false;
    }
  };
  const pending = new Set();
  const migration = [];
  for (const [key, body] of inventory.bodies) {
    let data = cached.get(key);
    if (data === undefined) for (const file of body.files) {
      if (cached.get(file) !== undefined) {
        data = cached.get(file);
        break;
      }
    }
    if (data !== undefined) {
      if (!(data instanceof ArrayBuffer) || data.byteLength !== body.entry.bytes || await digest(data) !== body.entry.sha256) throw Error("本地资源正文校验失败");
      result.set(key, data);
      stats.reusedBytes += data.byteLength;
      progress(data.byteLength);
      if (cached.get(key) === undefined) migration.push([key, data]);
    } else pending.add(inventory.locations.get(key)[0]);
  }
  await store(migration);
  const queue = [...pending];
  let cursor = 0;
  const load = async () => {
    while (cursor < queue.length) {
      if (signal.aborted) throw signal.reason;
      const id = queue[cursor++];
      const pack = inventory.packs.get(id);
      stats.packRequests++;
      const response = await fetch(pack.url, { signal, mode: "cors", credentials: "omit" });
      if (!response.ok) throw Error("资源包 CDN 响应失败 " + response.status);
      const encoding = response.headers.get("content-encoding");
      if (encoding && encoding !== "identity") throw Error("资源包不能由 HTTP 自动解压");
      const data = await boundedBody(response.body, pack.bytes, stats, true);
      if (await digest(data) !== id) throw Error("资源包原始正文摘要不符");
      if (new Uint8Array(data)[0] !== 31 || new Uint8Array(data)[1] !== 139) throw Error("资源包 gzip 头无效");
      const decoded = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
      const raw = await boundedBody(decoded, pack.rawBytes, stats, false);
      const additions = new Map();
      for (const file of pack.files) {
        const entry = inventory.files.get(file);
        const offset = manifest.delivery.members[file][1];
        const body = raw.slice(offset, offset + entry.bytes);
        if (await digest(body) !== entry.sha256) throw Error("资源包成员摘要不符 " + file);
        const key = bodyKey(entry);
        if (!result.has(key)) additions.set(key, body);
      }
      await store([...additions]);
      for (const [key, body] of additions) {
        result.set(key, body);
        progress(body.byteLength);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, load));
  if (result.size !== inventory.bodies.size) throw Error("资源包准备不完整");
  return { inventory, result };
}
