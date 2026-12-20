import { useEffect, useState } from "react";
import {
  downloadProgram,
  programAvailable,
  type ProgramReceipt,
} from "../game-api/load-assets";

type RecordEntry = ProgramReceipt & { kind: string; time: number };
type Job = { kind: string; repair?: boolean; paused?: boolean; error?: string };
type Progress = { kind: string; loaded: number; total: number };
export function bytesLabel(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  return bytes < 1048576
    ? (bytes / 1024).toFixed(1) + " KB"
    : (bytes / 1048576).toFixed(1) + " MB";
}

export function useLocalList<T>(key: string, valid: (entry: T) => boolean) {
  const [items, setItems] = useState<T[]>(() => {
    try {
      if (!key) return [];
      const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(stored) ? stored.filter(valid) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (!key) return;
      localStorage.setItem(key, JSON.stringify(items));
    } catch {}
  }, [key, items]);
  return [items, setItems] as const;
}

export function useDownloads(user: string, available: string[]) {
  const [history, setHistory] = useLocalList<RecordEntry>(
    user && "joyverse.downloads." + user,
    (item) =>
      !!item &&
      typeof item.kind === "string" &&
      Number.isSafeInteger(item.bytes) &&
      Number.isSafeInteger(item.time) &&
      typeof item.build === "string",
  );
  const [saved] = useState(history);
  const [verified, setVerified] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(
      saved.map(async (item) =>
        (await programAvailable(item).catch(() => false)) ? item.kind : "",
      ),
    ).then((kinds) => {
      if (live) setVerified(kinds.filter(Boolean));
    });
    return () => {
      live = false;
    };
  }, [saved]);
  const queueKey = "joyverse.queue." + user;
  const [queue, setQueue] = useState<Job[]>(() => {
    try {
      if (!user) return [];
      const pending: string[] = JSON.parse(
        sessionStorage.getItem(queueKey) ?? "[]",
      );
      return pending
        .filter((kind) => available.includes(kind))
        .map((kind) => ({ kind, paused: true }));
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (!user) return;
      sessionStorage.setItem(
        queueKey,
        JSON.stringify(queue.map((item) => item.kind)),
      );
    } catch {}
  }, [queueKey, queue, user]);
  const [progress, setProgress] = useState<Progress>();
  const [ready, setReady] = useState<string[]>([]);
  const jobs = queue.filter((job) => available.includes(job.kind));
  const current = jobs.find((job) => !job.paused && !job.error);
  const active = current?.kind;
  const repair = current?.repair === true;
  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    const { signal } = abort;
    setProgress({ kind: active, loaded: 0, total: 0 });
    downloadProgram(active, repair, signal, (loaded, total) => {
      if (!signal.aborted) setProgress({ kind: active, loaded, total });
    })
      .then((receipt) => {
        if (signal.aborted) return;
        const entry = { kind: active, ...receipt, time: Date.now() };
        setHistory((items) => [
          entry,
          ...items.filter((item) => item.kind !== active),
        ]);
        setReady((items) =>
          items.includes(active) ? items : [...items, active],
        );
        setQueue((items) => items.filter((item) => item.kind !== active));
      })
      .catch((error) => {
        if (!signal.aborted)
          setQueue((items) =>
            items.map((item) =>
              item.kind === active
                ? {
                    ...item,
                    error:
                      error instanceof Error
                        ? error.message
                        : "下载失败，请重试",
                  }
                : item,
            ),
          );
      });
    return () => abort.abort();
  }, [active, repair, setHistory, setQueue]);
  return {
    installed: available.filter(
      (kind) => verified.includes(kind) || ready.includes(kind),
    ),
    history: history.filter((item) => available.includes(item.kind)),
    jobs,
    active,
    ready,
    progress: progress?.kind === active ? progress : undefined,
    enqueue: (kind: string, repair = false) =>
      setQueue((items) =>
        items.some((job) => job.kind === kind)
          ? items
          : [...items, { kind, repair }],
      ),
    pause: (kind: string) =>
      setQueue((items) =>
        items.map((job) => (job.kind === kind ? { kind, paused: true } : job)),
      ),
    resume: (kind: string) =>
      setQueue((items) =>
        items.map((job) => (job.kind === kind ? { kind, repair: true } : job)),
      ),
    cancel: (kind: string) =>
      setQueue((items) => items.filter((job) => job.kind !== kind)),
    prioritize: (kind: string) =>
      setQueue((items) => [
        { kind, repair: true },
        ...items.filter((job) => job.kind !== kind),
      ]),
  };
}
