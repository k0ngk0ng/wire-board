import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import "./desktop-updates.css";

type Phase =
  | "idle"
  | "checking"
  | "current"
  | "downloading"
  | "ready"
  | "paused"
  | "failed";
type Update = { phase: Phase; percent: number };
type Client = {
  version: string;
  platform: string;
  update?: Update;
  checkForUpdates?: () => void;
};
const labels: Record<Phase, string> = {
  idle: "已开启自动更新",
  checking: "正在检查更新…",
  current: "已是最新版本",
  downloading: "正在下载更新",
  ready: "已完成校验，退出时自动安装",
  paused: "空闲时将继续检查",
  failed: "更新检查或校验失败，请稍后重试",
};

export default function DesktopUpdates() {
  const client = (window as Window & { joyverseDesktop?: Client })
    .joyverseDesktop;
  const [state, setState] = useState<Update>(
    () => client?.update ?? { phase: "idle", percent: 0 },
  );
  const [idle, setIdle] = useState(
    document.documentElement.dataset.joyverseSession === "idle",
  );
  useEffect(() => {
    const sync = () => {
      setIdle(document.documentElement.dataset.joyverseSession === "idle");
      if (client?.update) setState(client.update);
    };
    const ready = () => setState({ phase: "ready", percent: 100 });
    window.addEventListener("joyverse-update-state", sync);
    window.addEventListener("joyverse-update-ready", ready);
    window.addEventListener("joyverse-session", sync);
    sync();
    return () => {
      window.removeEventListener("joyverse-update-state", sync);
      window.removeEventListener("joyverse-update-ready", ready);
      window.removeEventListener("joyverse-session", sync);
    };
  }, [client]);
  if (!client) return null;
  const busy = state.phase === "checking" || state.phase === "downloading";
  return (
    <section className="jv-updates">
      <h1>客户端更新</h1>
      <article>
        <h2 data-client-version>乐境 {client.version}</h2>
        <p>
          {client.platform === "macos-aarch64"
            ? "macOS · Apple 芯片"
            : "Windows · x64"}
        </p>
        <div role="status" data-update-phase={state.phase}>
          {labels[state.phase]}
          {state.phase === "downloading" && (
            <>
              <span> {state.percent}%</span>
              <progress value={state.percent} max={100} />
            </>
          )}
        </div>
        {state.phase === "ready" ? (
          <button
            className="jv-primary"
            disabled={!idle}
            onClick={() => window.dispatchEvent(new Event("joyverse-restart"))}
          >
            立即重启更新
          </button>
        ) : (
          client.checkForUpdates && (
            <button
              data-check-client
              className="jv-primary"
              disabled={!idle || busy}
              onClick={() => client.checkForUpdates?.()}
            >
              <RefreshCw size={16} aria-hidden />
              检查更新
            </button>
          )
        )}
      </article>
      <p>
        每 30 分钟在空闲时检查。新版本会自动下载，正常退出后安装，不会中断对局。
      </p>
    </section>
  );
}
