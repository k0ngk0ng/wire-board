import { useEffect, useRef, useState } from "react";
import {
  enqueueDownload,
  pauseTransfer,
  useLibraryTransfers,
} from "../game-api/library-transfers";
import { clearLibrary } from "../game-api/library-session";
import { Check, Download, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import {
  contentFor,
  prepareLibraryService,
  startInstalledGame,
  downloadGame,
  inventory,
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

export default function DesktopDownload({
  kind,
  user,
  onLaunch,
  auto = false,
}: {
  kind: string;
  user?: string;
  onLaunch?: () => void;
  auto?: boolean;
}) {
  const [starting, launching] = useState(false);
  const resumed = useRef(false);
  const [content, setContent] = useState<GameContent>();
  const [local, setLocal] = useState<GameContent>();
  const [remaining, setRemaining] = useState<number>();
  const [failure, setFailure] = useState("");
  const transfer = useLibraryTransfers().find(
    (entry) => entry.kind === kind && entry.user === (user ?? ""),
  );
  const progress =
    transfer?.state === "running" || transfer?.state === "queued"
      ? transfer
      : undefined;
  const paused = transfer?.state === "paused";
  const [confirm, setConfirm] = useState(false);
  const [revision, refresh] = useState(0);
  const action = useRef<AbortController | undefined>(undefined);
  const ready =
    !!local &&
    content?.revision === local.revision &&
    content.version === local.version &&
    remaining === 0;

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    setRemaining(undefined);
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
      if (stored && !result.bytes && onLaunch)
        await prepareLibraryService(manifest, signal);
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
      if (auto && stored && user && result.bytes === 0 && !resumed.current) {
        resumed.current = true;
        try {
          await startInstalledGame(kind, user, signal);
          onLaunch?.();
        } catch (e) {
          resumed.current = false;
          if (!signal.aborted) setFailure((e as Error).message);
        }
      }
    })().catch(() => {
      if (!signal.aborted) setFailure("无法读取游戏版本");
    });
    return () => {
      abort.abort();
      action.current?.abort();
    };
  }, [kind, revision, transfer?.state]);

  const launch = async () => {
    if (!user || !onLaunch || action.current) return;
    const control = new AbortController();
    action.current = control;
    launching(true);
    setFailure("");
    try {
      await startInstalledGame(kind, user, control.signal);
      onLaunch();
    } catch (e) {
      if (!control.signal.aborted) {
        setFailure((e as Error).message);
        setRemaining(undefined);
        refresh((x) => x + 1);
      }
    } finally {
      launching(false);
      action.current = undefined;
    }
  };
  const start = () => {
    if (!content || remaining === undefined || progress) return;
    setFailure("");
    enqueueDownload(content, user ?? "", remaining, downloadGame);
  };
  const remove = async () => {
    try {
      await forgetGame(kind);
      clearLibrary(kind);
      setLocal(undefined);
      refresh((value) => value + 1);
    } catch {
      setFailure("清理失败，请重试");
    } finally {
      setConfirm(false);
    }
  };

  return (
    <section
      className="jv-download"
      data-library-game={onLaunch ? kind : undefined}
      aria-label="本地游戏内容"
    >
      <div className="jv-row">
        {content && (
          <span data-game-version title={content.version}>
            v{content.version.replace("+", " · ")}
          </span>
        )}
        {progress ? (
          <span>
            {progress.state === "queued" ? "排队中 · " : ""}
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
      {(failure || transfer?.error) && (
        <small role="alert">{failure || transfer?.error}</small>
      )}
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
          <button className="jv-secondary" onClick={() => pauseTransfer(kind)}>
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
            {onLaunch && (
              <button
                data-enter-game={kind}
                className="jv-primary"
                disabled={starting}
                onClick={() => void launch()}
              >
                <Play />
                {starting ? "正在核验" : "开始游戏"}
              </button>
            )}
            <button
              className="jv-secondary"
              disabled={starting}
              onClick={() => {
                setFailure("");
                refresh((value) => value + 1);
              }}
            >
              <RefreshCw />
              验证文件
            </button>
            <button
              className="jv-icon"
              disabled={starting}
              aria-label="清理本地文件"
              title="清理本地文件"
              onClick={() => setConfirm(true)}
            >
              <Trash2 />
            </button>
          </>
        ) : (
          <button
            className={onLaunch ? "jv-primary" : "jv-secondary"}
            data-desktop-game-download={kind}
            disabled={remaining === undefined}
            onClick={() => void start()}
          >
            <Download />
            {paused
              ? "继续下载"
              : failure || transfer?.error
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
