import { useSyncExternalStore } from "react";
import type { GameContent } from "./desktop-store";
import type { DownloadProgress } from "./desktop-library";

type Transfer = DownloadProgress & {
  kind: string;
  user: string;
  state: "queued" | "running" | "paused" | "failed" | "finished";
  error?: string;
};
const controls = new Map<string, AbortController>();
let entries: Transfer[] = [];
let queue = Promise.resolve();
const listeners = new Set<() => void>();
const read = () => entries;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function useLibraryTransfers() {
  return useSyncExternalStore(subscribe, read, read);
}
function update(row: Transfer) {
  entries = [...entries.filter((x) => x.kind !== row.kind), row];
  for (const listener of listeners) listener();
}
export function pauseTransfer(kind: string) {
  controls.get(kind)?.abort();
}
export function stopTransfers() {
  for (const task of controls.values()) task.abort();
  entries = [];
  for (const listener of listeners) listener();
}
export function enqueueDownload(
  content: GameContent,
  user: string,
  total: number,
  downloadGame: typeof import("./desktop-library").downloadGame,
) {
  const kind = content.gameId;
  if (controls.has(kind)) return;
  const cancel = new AbortController();
  const row: Transfer = { kind, user, total, loaded: 0, state: "queued" };
  controls.set(kind, cancel);
  update(row);
  queue = queue.then(async () => {
    const { signal } = cancel;
    try {
      signal.throwIfAborted();
      update({ ...row, state: "running" });
      const estimate = await navigator.storage?.estimate?.();
      if (
        estimate?.usage !== undefined &&
        estimate.quota !== undefined &&
        total > estimate.quota - estimate.usage
      )
        throw new DOMException("空间不足", "QuotaExceededError");
      let last = 0;
      await downloadGame(content, signal, (progress) => {
        const now = Date.now();
        if (
          signal.aborted ||
          (progress.loaded < progress.total && now - last < 65)
        )
          return;
        last = now;
        update({ ...row, ...progress, state: "running" });
      });
      signal.throwIfAborted();
      update({ ...row, state: "finished", loaded: total });
      window.dispatchEvent(new Event("joyverse-library"));
    } catch (e) {
      if (!entries.some((x) => x.kind === kind && x.user === user)) return;
      if (signal.aborted) {
        update({ ...row, state: "paused" });
        return;
      }
      update({
        ...row,
        state: "failed",
        error:
          e instanceof DOMException && e.name === "QuotaExceededError"
            ? "本地空间不足"
            : "下载未完成，请重试",
      });
    } finally {
      if (controls.get(kind) === cancel) controls.delete(kind);
    }
  });
}
