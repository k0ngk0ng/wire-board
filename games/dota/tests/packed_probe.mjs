import { DotaAssets } from "../web/assets.mjs";
import { openBodyCache, bodyKey } from "../web/body-cache.mjs";

const saved = new Map();
globalThis.packProbe = {
  run: async (manifest) => {
    let assets;
    try {
      assets = new DotaAssets(manifest);
      await assets.prepare();
      return { passed: true, packRequests: assets.packRequests, wireBytes: assets.wireBytes, loaded: assets.loaded, reusedBytes: assets.reusedBytes, members: assets.bytes.size };
    } catch (error) {
      return { passed: false, error: error.message, packRequests: assets?.packRequests ?? 0, wireBytes: assets?.wireBytes ?? 0 };
    } finally { assets?.destroy(); }
  },
  remove: async (entry) => {
    const cache = await openBodyCache();
    try { await cache.remove(bodyKey(entry)); await cache.remove(entry.file); }
    finally { cache.close(); }
    return true;
  },
  corrupt: async (entry) => {
    const cache = await openBodyCache();
    const key = bodyKey(entry);
    try { saved.set(key, await cache.read(key)); await cache.put(key, new Uint8Array([1, 2, 3]).buffer); }
    finally { cache.close(); }
    return true;
  },
  restore: async () => {
    const cache = await openBodyCache();
    try { await cache.putMany([...saved]); saved.clear(); }
    finally { cache.close(); }
    return true;
  },
  legacy: async (entry) => {
    const cache = await openBodyCache();
    try { await cache.put(entry.file, await cache.read(bodyKey(entry))); await cache.remove(bodyKey(entry)); }
    finally { cache.close(); }
    return true;
  },
  removeLegacy: async (entry) => {
    const cache = await openBodyCache();
    try { await cache.remove(entry.file); }
    finally { cache.close(); }
    return true;
  },
  cancel: async (manifest) => {
    const assets = new DotaAssets(manifest);
    const pending = assets.prepare();
    assets.destroy();
    try { await pending; return { passed: true }; }
    catch (error) { return { passed: false, error: error.message, packRequests: assets.packRequests, members: assets.bytes.size }; }
  },
  clear: () => new Promise((resolve, reject) => {
    const request = indexedDB.open("wire-board-dota-originals", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("bodies", "readwrite");
      transaction.objectStore("bodies").clear();
      transaction.oncomplete = () => { database.close(); resolve(true); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  }),
};
