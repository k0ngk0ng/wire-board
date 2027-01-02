import { objectKey, type ContentObject } from "../../../sdk/game-version";

export type GameFile = ContentObject & { url: string; owned: boolean };
export type GameContent = {
  gameId: string;
  version: string;
  revision: string;
  api: number;
  build: string;
  files: GameFile[];
};
let database: Promise<IDBDatabase> | undefined;

function open() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("joyverse-game-library", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("objects");
        request.result.createObjectStore("games");
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          database = undefined;
        };
        db.onclose = () => {
          database = undefined;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error("本地游戏库正被占用"));
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

async function access<T>(
  table: string,
  mode: IDBTransactionMode,
  issue: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(table, mode);
    const request = issue(tx.objectStore(table));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? Error("游戏库写入失败"));
  });
}

export function installedGame(id: string): Promise<GameContent | undefined> {
  return access("games", "readonly", (store) => store.get(id));
}

export function installedGames(): Promise<GameContent[]> {
  return access("games", "readonly", (store) => store.getAll());
}

async function hasDatabase() {
  if (database) return true;
  if (typeof indexedDB.databases !== "function") return true;
  const list = await indexedDB.databases().catch(() => undefined);
  return !list || list.some((entry) => entry.name === "joyverse-game-library");
}

export async function readObject(key: string): Promise<Blob | undefined> {
  if (!(await hasDatabase())) return undefined;
  return access("objects", "readonly", (store) => store.get(key));
}

export function storeObject(file: GameFile, body: Blob) {
  return access("objects", "readwrite", (store) =>
    store.put(body, objectKey(file)),
  );
}

async function replaceGame(id: string, replacement?: GameContent) {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["objects", "games"], "readwrite");
    const games = tx.objectStore("games");
    const objects = tx.objectStore("objects");
    const all = games.getAll();
    all.onsuccess = () => {
      const rows: GameContent[] = all.result;
      const target = rows.find((row) => row.gameId === id);
      if (replacement) games.put(replacement, id);
      else games.delete(id);
      if (!target) return;
      const held = new Set(
        rows
          .filter((row) => row.gameId !== id)
          .flatMap((row) => row.files.map(objectKey)),
      );
      for (const file of replacement?.files ?? []) held.add(objectKey(file));
      for (const file of target.files) {
        const key = objectKey(file);
        if (!held.has(key)) objects.delete(key);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function storeGame(content: GameContent) {
  return replaceGame(content.gameId, content);
}

export function forgetGame(id: string) {
  return replaceGame(id);
}

export async function desktopAliases(id: string, build: string) {
  const game = await installedGame(id);
  if (!game || game.build !== build) throw Error("本地游戏版本不匹配");
  const result: Record<string, string> = {};
  for (const file of game.files) {
    const key = objectKey(file);
    const target = new URL(file.url, location.origin);
    if (target.origin !== location.origin && target.protocol !== "https:")
      throw Error("无效内容来源");
    if (
      !file.path.startsWith("/") ||
      file.path.startsWith("/api/") ||
      file.path.includes("..")
    )
      throw Error("无效内容路径");
    for (const name of [
      file.path,
      "/bga" + file.path,
      "/_media" + file.path,
      new URL("/bga" + file.path, target.origin).href,
      new URL(file.path, target.origin).href,
      target.href,
    ]) {
      const url = new URL(name, location.origin).href;
      if (result[url] && result[url] !== key) throw Error("游戏内容冲突");
      result[url] = key;
    }
  }
  return result;
}

export async function desktopResponse(key: string) {
  const body = await readObject(key);
  if (!body) return;
  const [, size, type] = JSON.parse(key);
  if (body.size !== size || body.type !== type) return;
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(size),
      "X-Wire-Board-Bytes": String(size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    },
  });
}
