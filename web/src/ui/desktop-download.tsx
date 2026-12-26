import { useEffect, useRef, useState } from "react";
import { Check, Download, Pause, RefreshCw, Trash2 } from "lucide-react";
import {
  contentFor,
  downloadGame,
  inventory,
  type DownloadProgress,
} from "../game-api/desktop-library";
import {
  forgetGame,
  installedGame,
  storeGame,
  type GameContent,
} from "../game-api/desktop-store";
import "./desktop-download.css";

function size(bytes: number) {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.ceil(bytes / 1024) + " KB";
  return bytes + " B";
}

export default function DesktopDownload({ kind }: { kind: string }) {
  const [content, setContent] = useState<GameContent>();
  const [local, setLocal] = useState<GameContent>();
  const [remaining, setRemaining] = useState<number>();
  const [failure, setFailure] = useState("");
  const [progress, setProgress] = useState<DownloadProgress>();
  const [confirm, setConfirm] = useState(false);
  const [paused, setPaused] = useState(false);
  const [revision, refresh] = useState(0);
  const action = useRef<AbortController | undefined>(undefined);
  const ready =
    !!local && content?.revision === local.revision && remaining === 0;

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    setRemaining(undefined);
    setFailure("");
    void (async () => {
      const [manifest, stored] = await Promise.all([
        contentFor(kind, signal),
        installedGame(kind),
      ]);
      signal.throwIfAborted();
      setContent(manifest);
      setLocal(stored);
      const result = await inventory(manifest, signal);
      signal.throwIfAborted();
      if (
        stored &&
        !result.bytes &&
        (stored.version !== manifest.version || stored.build !== manifest.build)
      ) {
        await storeGame(manifest);
        signal.throwIfAborted();
        setLocal(manifest);
      }
      setRemaining(result.bytes);
    })().catch(() => {
      if (!signal.aborted) setFailure("无法读取游戏版本");
    });
    return () => {
      abort.abort();
      action.current?.abort();
    };
  }, [kind, revision]);

  const start = async () => {
    if (!content || remaining === undefined || action.current) return;
    const abort = (action.current = new AbortController());
    setProgress({ total: remaining, loaded: 0 });
    setPaused(false);
    setFailure("");
    try {
      const estimate = await navigator.storage.estimate();
      if (
        estimate.quota !== undefined &&
        estimate.usage !== undefined &&
        remaining > estimate.quota - estimate.usage
      )
        throw new DOMException("空间不足", "QuotaExceededError");
      await downloadGame(content, abort.signal, setProgress);
      setLocal(content);
      setRemaining(0);
    } catch (error) {
      if (abort.signal.aborted) {
        setPaused(true);
        refresh((value) => value + 1);
      } else
        setFailure(
          error instanceof DOMException && error.name === "QuotaExceededError"
            ? "本地空间不足"
            : "下载未完成，请重试",
        );
    } finally {
      action.current = undefined;
      setProgress(undefined);
    }
  };

  const remove = async () => {
    try {
      await forgetGame(kind);
      setLocal(undefined);
      refresh((value) => value + 1);
    } catch {
      setFailure("清理失败，请重试");
    } finally {
      setConfirm(false);
    }
  };

  return (
    <section className="jv-download" aria-label="本地游戏内容">
      <div className="jv-row">
        {content && (
          <span data-game-version title={content.version}>
            v{content.version.replace("+", " · ")}
          </span>
        )}
        {progress ? (
          <span>
            {size(progress.loaded)} / {size(progress.total)}
          </span>
        ) : ready ? (
          <span data-desktop-game-ready={kind}>
            <Check size={16} />
            已下载
          </span>
        ) : remaining !== undefined ? (
          <span>{size(remaining)}</span>
        ) : !failure ? (
          <span role="status">正在检查版本…</span>
        ) : null}
      </div>
      {progress && (
        <progress
          value={progress.loaded}
          max={Math.max(1, progress.total)}
          aria-label="游戏下载进度"
        />
      )}
      {failure && <small role="alert">{failure}</small>}
      <div className="jv-row">
        {confirm ? (
          <>
            <button className="jv-secondary" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button className="jv-secondary" onClick={() => void remove()}>
              确认清理本地文件
            </button>
          </>
        ) : progress ? (
          <button
            className="jv-secondary"
            onClick={() => action.current?.abort()}
          >
            <Pause />
            暂停
          </button>
        ) : failure && remaining === undefined ? (
          <button
            className="jv-secondary"
            onClick={() => refresh((value) => value + 1)}
          >
            重试
          </button>
        ) : ready ? (
          <>
            <button
              className="jv-secondary"
              onClick={() => refresh((value) => value + 1)}
            >
              <RefreshCw />
              验证文件
            </button>
            <button
              className="jv-icon"
              aria-label="清理本地文件"
              title="清理本地文件"
              onClick={() => setConfirm(true)}
            >
              <Trash2 />
            </button>
          </>
        ) : (
          <button
            className="jv-secondary"
            data-desktop-game-download={kind}
            disabled={remaining === undefined}
            onClick={() => void start()}
          >
            <Download />
            {paused
              ? "继续下载"
              : failure
                ? "重试下载"
                : local
                  ? local.revision === content?.revision
                    ? "修复文件"
                    : "更新游戏"
                  : "下载游戏"}
          </button>
        )}
      </div>
    </section>
  );
}
