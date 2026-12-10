function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function openBodyCache() {
  if (!globalThis.indexedDB) return null;
  const request = indexedDB.open("wire-board-dota-originals", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("bodies");
  try {
    const database = await requestResult(request);
    const write = (entries, remove = false) => new Promise((resolve, reject) => {
      const tx = database.transaction("bodies", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error ?? Error("资源缓存事务已取消"));
      tx.onerror = () => reject(tx.error ?? Error("资源缓存写入失败"));
      const store = tx.objectStore("bodies");
      for (const [key, body] of entries) {
        if (remove) store.delete(key);
        else store.put(body, key);
      }
    });
    return {
      read: (key) =>
        requestResult(
          database.transaction("bodies").objectStore("bodies").get(key),
        ),
      readMany: async (keys) => {
        const store = database.transaction("bodies").objectStore("bodies");
        return new Map(await Promise.all(keys.map(async (key) => [key, await requestResult(store.get(key))])));
      },
      put: (key, body) => write([[key, body]]),
      putMany: (entries) => write(entries),
      remove: (key) => write([[key]], true),
      close: () => database.close(),
    };
  } catch {
    return null;
  }
}

export function bodyKey(entry) {
  return "sha256:" + entry.sha256;
}
