import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { registerPublications } from "../game-api/registry";
import { launcherScroll } from "./desktop-session";
import { api } from "./board-host";
import { Launcher, type LoginAction, type StoreData } from "./launcher";
import type { useCatalog } from "./launcher-catalog";

const Auth = lazy(() =>
  import("./auth").then(({ Auth }) => ({ default: Auth })),
);

export function GuestStore({
  invited,
  authenticated,
  catalogControls,
  audio,
}: {
  invited: boolean;
  authenticated: (action: LoginAction) => Promise<void>;
  catalogControls: ReturnType<typeof useCatalog>;
  audio: ReactNode;
}) {
  const [catalog, setCatalog] = useState<StoreData>();
  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [intent, setIntent] = useState<LoginAction>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    let revision = 0;
    const load = async () => {
      const request = ++revision;
      try {
        const { availableGames, version, studioGames, libraryRequired } =
          await api("/store");
        if (live && revision === request) {
          registerPublications(studioGames);
          setCatalog({
            availableGames,
            version,
            ...(libraryRequired ? { library: [] } : {}),
          });
          setFailed(false);
        }
      } catch {
        if (live && revision === request) setFailed(true);
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [attempt]);
  function login(action: LoginAction = { type: "login" }) {
    setError("");
    setIntent(action);
  }
  const submit = async (body: unknown, register: boolean) => {
    if (busy || !intent) return;
    setBusy(true);
    setError("");
    try {
      await api(register ? "/register" : "/login", body);
      await authenticated({ ...intent, scroll: launcherScroll() });
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "暂时无法登录，请重试",
      );
    } finally {
      setBusy(false);
    }
  };
  if (!catalog)
    return (
      <div className="loading" role="status">
        {failed ? (
          <>
            <p>商店暂时无法加载</p>
            <button
              className="jv-retry"
              onClick={() => {
                setFailed(false);
                retry((n) => n + 1);
              }}
            >
              重试
            </button>
          </>
        ) : (
          "正在进入乐境…"
        )}
      </div>
    );
  return (
    <>
      <Launcher
        state={catalog}
        catalogControls={catalogControls}
        login={login}
        friends={[]}
        openFriends={() => login({ type: "friends" })}
        profile={() => login({ type: "profile" })}
        controls={() => login({ type: "controls" })}
        leaderboard={() => login({ type: "leaderboard" })}
        wishes={() => login({ type: "wishes" })}
        network={null}
        audio={audio}
        lobby={() => null}
      />
      {intent && (
        <Suspense fallback={<div role="status">正在打开登录窗口…</div>}>
          <Auth
            busy={busy}
            invited={invited}
            error={error}
            onClose={() => setIntent(undefined)}
            submit={submit}
          />
        </Suspense>
      )}
    </>
  );
}
