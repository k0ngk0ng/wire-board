import { useEffect, useLayoutEffect, useState } from "react";
import "./desktop-frame.css";

type Session = "unknown" | "busy" | "idle";

const desktop = Object.hasOwn(globalThis, "joyverseDesktop");
if (desktop) document.documentElement.dataset.joyverseDesktop = "";

export const desktopLibraryTabs = desktop ? [["local", "已下载"]] : [];

export function useLocalGames(enabled: boolean) {
  const [ids, setIDs] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const refresh = () =>
      void import("../game-api/desktop-store")
        .then(({ installedGames }) => installedGames())
        .then((games) => {
          if (active) setIDs(games.map((game) => game.gameId));
        })
        .catch(() => {
          if (active) setIDs([]);
        });
    refresh();
    window.addEventListener("joyverse-library", refresh);
    return () => {
      window.removeEventListener("joyverse-library", refresh);
      active = false;
    };
  }, [enabled]);
  return ids;
}

export function launcherScroll() {
  return desktop
    ? (document.querySelector<HTMLElement>(
        ".jv-body > :is(.jv-main, .admin-page)",
      )?.scrollTop ?? 0)
    : window.scrollY;
}

export function scrollLauncher(top = 0) {
  if (desktop) {
    document
      .querySelector<HTMLElement>(".jv-body > :is(.jv-main, .admin-page)")
      ?.scrollTo(0, top);
  } else window.scrollTo(0, top);
}

export function useDesktopGameDisplay(automatic: boolean) {
  useLayoutEffect(() => {
    if (!desktop) return;
    const root = document.documentElement;
    root.toggleAttribute("data-auto-desktop-fullscreen", automatic);
    return () => root.removeAttribute("data-auto-desktop-fullscreen");
  }, [automatic]);
}

export function useDesktopSession(session: Session) {
  useLayoutEffect(() => {
    if (!desktop) return;
    document.documentElement.dataset.joyverseSession = session;
    window.dispatchEvent(new Event("joyverse-session"));
    return () => {
      document.documentElement.dataset.joyverseSession = "unknown";
    };
  }, [session]);
}

export function DesktopUpdate() {
  const [visible, show] = useState(false);
  const [dismissed, dismiss] = useState(false);
  useEffect(() => {
    if (!desktop) return;
    let ready = false;
    const sync = () =>
      show(
        ready && document.documentElement.dataset.joyverseSession === "idle",
      );
    const available = () => {
      ready = true;
      sync();
    };
    window.addEventListener("joyverse-update-ready", available);
    window.addEventListener("joyverse-session", sync);
    return () => {
      window.removeEventListener("joyverse-update-ready", available);
      window.removeEventListener("joyverse-session", sync);
    };
  }, []);
  if (!visible || dismissed) return null;
  return (
    <aside className="version-update-notice" role="status" data-desktop-update>
      <div>
        <strong>客户端更新已就绪</strong>
        <p>退出乐境时将自动安装。</p>
      </div>
      <button className="outline" onClick={() => dismiss(true)}>
        稍后
      </button>
      <button
        className="primary"
        onClick={() => {
          if (document.documentElement.dataset.joyverseSession === "idle")
            window.dispatchEvent(new Event("joyverse-restart"));
        }}
      >
        立即重启更新
      </button>
    </aside>
  );
}
