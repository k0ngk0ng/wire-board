import {
  contentRevision,
  objectKey,
  planGameUpdate,
} from "../../../sdk/game-version";
import {
  installedGame,
  readObject,
  storeGame,
  storeObject,
  type GameContent,
  type GameFile,
} from "./desktop-store";
import { connectResidentWorker, useDesktopResources } from "./resident-assets";
import {
  activeLibrary,
  requiresLibrary,
  activateLibrary,
} from "./library-session";
import worker from "./resident-worker.ts?worker&url";

export type DownloadProgress = { loaded: number; total: number };
type Report = (progress: DownloadProgress) => void;
const tasks = new Map<string, Promise<void>>();

export async function contentFor(
  id: string,
  signal?: AbortSignal,
): Promise<GameContent> {
  const res = await fetch("/api/games/" + encodeURIComponent(id) + "/content", {
    cache: "no-store",
    signal,
  });
  if (!res.ok) throw Error("无法读取游戏版本");
  const content = (await res.json()) as GameContent;
  if (
    content.gameId !== id ||
    !content.version ||
    !content.build ||
    content.api !== 1 ||
    !/^[0-9a-f]{64}$/.test(content.revision) ||
    !Array.isArray(content.files) ||
    !content.files.length
  )
    throw Error("当前客户端不支持此游戏版本");
  if ((await contentRevision(id, content.files)) !== content.revision)
    throw Error("游戏版本摘要不匹配");
  for (const file of content.files) {
    const url = new URL(file.url, location.origin);
    if (
      (url.origin !== location.origin && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.startsWith("/api/") ||
      (url.origin === location.origin &&
        url.pathname !== file.path &&
        !url.pathname.startsWith("/bga/"))
    )
      throw Error("游戏资源地址无效");
  }
  return content;
}

async function valid(file: GameFile, body: Blob | undefined) {
  if (!body || body.size !== file.bytes || body.type !== file.mime)
    return false;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await body.arrayBuffer(),
  );
  return (
    Array.from(new Uint8Array(digest), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("") === file.sha256
  );
}

async function parallel(
  files: GameFile[],
  signal: AbortSignal | undefined,
  action: (file: GameFile, signal: AbortSignal) => Promise<void>,
) {
  const abort = new AbortController();
  const shared = signal
    ? AbortSignal.any([abort.signal, signal])
    : abort.signal;
  let cursor = 0;
  const task = async () => {
    while (cursor < files.length) {
      shared.throwIfAborted();
      const file = files[cursor++];
      await action(file, shared);
    }
  };
  const work = Array.from({ length: Math.min(files.length, 6) }, task);
  try {
    await Promise.all(work);
  } catch (e) {
    abort.abort();
    await Promise.allSettled(work);
    throw e;
  }
}
export async function inventory(content: GameContent, signal?: AbortSignal) {
  const available: GameFile[] = [];
  const unique = planGameUpdate([], content.files);
  await parallel(unique.missing, signal, async (file) => {
    if (await valid(file, await readObject(objectKey(file))))
      available.push(file);
  });
  return planGameUpdate(available, content.files);
}

export async function prepareLibraryService(
  content: GameContent,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  await connectResidentWorker(worker, content.build);
  signal.throwIfAborted();
}

async function transfer(
  content: GameContent,
  signal: AbortSignal,
  report: Report,
) {
  const { missing, bytes } = await inventory(content, signal);
  let loaded = 0;
  report({ loaded, total: bytes });
  await parallel(missing, signal, async (file, signal) => {
    signal.throwIfAborted();
    const response = await fetch(file.url, {
      signal,
      credentials: "omit",
      redirect: "error",
      cache: "reload",
    });
    if (response.status !== 200) throw Error("下载失败，请重试");
    const type = response.headers.get("Content-Type")?.split(";")[0].trim();
    if (
      type !== file.mime &&
      !(type === "application/javascript" && file.mime === "text/javascript") &&
      !(type === "audio/x-wav" && file.mime === "audio/wav")
    )
      throw Error("游戏资源格式不匹配");
    const reader = response.body?.getReader();
    if (!reader) throw Error("未收到游戏文件");
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let count = 0;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      count += next.value.byteLength;
      loaded += next.value.byteLength;
      if (count > file.bytes) {
        await reader.cancel();
        throw Error("游戏文件大小不符");
      }
      chunks.push(new Uint8Array(next.value));
      report({ loaded, total: bytes });
    }
    const body = new Blob(chunks, { type: file.mime });
    if (!(await valid(file, body))) throw Error("游戏内容校验失败");
    await storeObject(file, body);
  });
  await prepareLibraryService(content, signal);
  const previous = await installedGame(content.gameId);
  if (
    !previous ||
    previous.build !== content.build ||
    previous.version !== content.version ||
    previous.revision !== content.revision ||
    missing.length
  )
    await storeGame(content);
}

export function downloadGame(
  content: GameContent,
  signal: AbortSignal,
  report: Report,
) {
  const current = tasks.get(content.gameId);
  if (current) return current;
  const pending = transfer(content, signal, report).finally(() =>
    tasks.delete(content.gameId),
  );
  tasks.set(content.gameId, pending);
  return pending;
}

export async function startInstalledGame(
  id: string,
  user: string,
  signal: AbortSignal,
) {
  const [release, local] = await Promise.all([
    contentFor(id, signal),
    installedGame(id),
  ]);
  if (
    !local ||
    local.revision !== release.revision ||
    local.version !== release.version
  )
    throw Error("请先下载或更新游戏");
  if ((await inventory(release, signal)).bytes) throw Error("本地内容需要修复");
  signal.throwIfAborted();
  await storeGame(release);
  await useDesktopResources(worker, release.build, id, signal, true);
  signal.throwIfAborted();
  activateLibrary(id, release.revision, release.build, user);
}

export async function prepareLibrary(
  id: string,
  build?: string,
  signal?: AbortSignal,
  publication?: unknown,
) {
  if (requiresLibrary()) {
    const active = activeLibrary();
    const stored = await installedGame(id);
    if (
      active?.kind !== id ||
      !stored ||
      stored.revision !== active.revision ||
      stored.build !== active.build ||
      (build && build !== active.build)
    )
      throw Error("请从游戏库重新验证并启动");
    if (publication !== undefined) {
      const { digest, frameHash, frameSize } = publication as {
        digest: string;
        frameHash: string;
        frameSize: number;
      };
      const path =
        "/studio-games/" +
        digest +
        "/" +
        frameHash +
        "/" +
        frameSize +
        "/game.json";
      if (
        !stored.files.some(
          (file) =>
            file.path === path &&
            file.sha256 === frameHash &&
            file.bytes === frameSize,
        )
      )
        throw Error("本局需要的版本未安装，请回游戏库更新");
    }
    await useDesktopResources(worker, active.build, id, signal, true);
    return;
  }
  if (!(await installedGame(id))) return;
  const content = await contentFor(id, signal);
  if (build && content.build !== build) throw Error("游戏版本已更新，请刷新");
  await downloadGame(content, signal ?? new AbortController().signal, () => {});
  await useDesktopResources(worker, content.build, id, signal);
}
