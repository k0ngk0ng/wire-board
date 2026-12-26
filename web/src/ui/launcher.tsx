import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import {
  Monitor,
  CodeXml,
  Mic,
  LockKeyhole,
  SlidersHorizontal,
  Earth,
  Accessibility,
  HardDrive,
  Radio,
  Bell,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Gamepad2,
  Heart,
  LayoutGrid,
  Play,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Trophy,
  UserRound,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { gameModule, gameName, isPublication } from "../game-api/registry";
import type { State, User } from "../types";
import { api } from "./board-host";
import { Brand } from "./brand";
import { playingFriends, type Friend, type FriendTab } from "./friends";
import {
  Art,
  categoryName,
  Details,
  GameCatalog,
  useCatalog,
} from "./launcher-catalog";
import { ReleaseVersionLink } from "../releases/link";
import { WebLinks } from "./web-links";
import { LauncherNavigation } from "./launcher-navigation";
import { useLibraryTransfers } from "../game-api/library-transfers";
import { useLibraryLaunch, clearLibrary } from "../game-api/library-session";
import { desktopLibraryTabs, scrollLauncher } from "./desktop-session";

const Studio = lazy(() => import("../studio/site"));
const WebDistribution = lazy(() => import("./client-distribution"));
const DesktopUpdates = lazy(() => import("./desktop-updates"));
const DesktopDownload = lazy(() => import("./desktop-download"));

const nav = (studio: boolean) =>
  [
    ["store", "商店", ShoppingBag],
    ["library", "游戏库", LayoutGrid],
    ...(studio ? [["sdk", "游戏工作室", CodeXml, "工作室"] as const] : []),
    ["community", "社区", Users],
    ["settings", "设置", Settings],
  ] as const;
const upcoming: Record<string, string> = {
  community: "社区",
  coming: "即将推出",
  reviews: "玩家评价",
  voice: "语音聊天",
  privacy: "隐私设置",
  dlc: "扩展内容",
  requirements: "系统要求",
  appearance: "界面设置",
  network: "网络设置",
  startup: "启动设置",
  accessibility: "无障碍",
  overlay: "游戏内叠加层",
  alerts: "通知设置",
};
const route = () =>
  location.hash === "#downloads"
    ? "library"
    : location.hash.slice(1) || "store";
export type StoreData = Pick<
  State,
  "availableGames" | "version" | "saves" | "library"
> & {
  rooms?: State["rooms"];
  user?: User;
};
export type LoginAction = {
  type:
    | "login"
    | "profile"
    | "controls"
    | "wishes"
    | "leaderboard"
    | "friends"
    | "wishlist"
    | "cart"
    | "purchase"
    | "library"
    | "lobby";
  kind?: string;
  scroll?: number;
};
type Props = {
  state: StoreData;
  catalogControls: ReturnType<typeof useCatalog>;
  login?: (action?: LoginAction) => void;
  resume?: () => LoginAction | undefined;
  friends: Friend[];
  openFriends: (tab?: FriendTab) => void;
  profile: (id: string) => void;
  admin?: () => void;
  controls: () => void;
  leaderboard: () => void;
  wishes: () => void;
  network: ReactNode;
  audio: ReactNode;
  lobby: (kind: string) => ReactNode;
};
function useGameList(key: string) {
  const [items, setItems] = useState<string[]>(() => {
    try {
      if (!key) return [];
      const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(stored)
        ? stored.filter((id) => typeof id === "string")
        : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      if (key) localStorage.setItem(key, JSON.stringify(items));
    } catch {}
  }, [key, items]);
  return [items, setItems] as const;
}

export function Launcher({
  state,
  catalogControls,
  login,
  resume,
  friends,
  openFriends,
  profile,
  admin,
  controls,
  leaderboard,
  wishes,
  network,
  audio,
  lobby,
}: Props) {
  const [path, setPath] = useState(route);
  const [section, kind = ""] = path.split("/");
  const user = state.user;
  const desktop = Object.hasOwn(globalThis, "joyverseDesktop");
  const libraryMode = Array.isArray(state.library);
  const launchState = useLibraryLaunch();
  const openStudio = (
    window as Window & { joyverseDesktop?: { openStudio?: () => void } }
  ).joyverseDesktop?.openStudio;
  const [purchased, addPurchased] = useState<string[]>([]);
  const owned = (id: string) =>
    !!(state.library?.includes(id) || purchased.includes(id));
  const [buying, setBuying] = useState(false);
  const [problem, warn] = useState("");
  const canEnter = launchState?.user === user?.id && launchState?.kind === kind;
  const page =
    libraryMode &&
    kind &&
    (section === "library" || (section === "lobby" && !canEnter))
      ? user && owned(kind)
        ? "owned"
        : "game"
      : (desktop && ["client", "sdk"].includes(section)) ||
          (!desktop && section === "updates")
        ? "store"
        : !user && section === "lobby"
          ? "game"
          : section;
  const account = user?.id ?? "";
  const transfer = useLibraryTransfers().find(
    (row) => row.user === account && row.state === "running",
  );
  const available = state.availableGames.filter((id) => !!gameModule(id));
  const [wishlist, setWishlist] = useGameList(
    account && "joyverse.wishlist." + account,
  );
  const [cart, setCart] = useGameList(account && "joyverse.cart." + account);
  const [recent, setRecent] = useState<string[]>([]);
  const { query, setQuery, filter, setFilter } = catalogControls;
  const game = available.includes(kind) ? gameModule(kind) : undefined;
  const isStore = ["store", "browse", "free"].includes(page);
  const isLibrary = page === "library";
  const catalog = isStore || isLibrary || page === "wishlist";
  const go = (next: string, replace = false) => {
    if (route() !== next)
      history[replace ? "replaceState" : "pushState"](null, "", "#" + next);
    setPath(next);
    catalogControls.reset();
    scrollLauncher();
  };
  useLayoutEffect(() => {
    const action = resume?.();
    scrollLauncher(action?.scroll ?? 0);
    if (action && user) {
      const id = action.kind;
      if (action.type === "library") go("library");
      if (action.type === "friends") openFriends();
      if (action.type === "profile") profile(account);
      if (action.type === "leaderboard") leaderboard();
      if (action.type === "controls") controls();
      if (action.type === "wishes") wishes();
      if (id && available.includes(id)) {
        if (action.type === "lobby") go("lobby/" + id);
        if (action.type === "purchase") void buy([id]);
        if (action.type === "wishlist")
          setWishlist((items) => (items.includes(id) ? items : [id, ...items]));
        if (action.type === "cart")
          setCart((items) => (items.includes(id) ? items : [...items, id]));
      }
    }
    const onHistory = () => {
      if (desktop && route() === "installed") {
        go("library", true);
        setFilter("local");
        return;
      }
      if (desktop && route() === "controllers") {
        go("settings", true);
        controls();
        return;
      }
      go(route(), true);
    };
    if (desktop && ["installed", "controllers"].includes(route())) onHistory();
    window.addEventListener("hashchange", onHistory);
    return () => window.removeEventListener("hashchange", onHistory);
  }, []);
  useEffect(() => {
    if (!account) return;
    let live = true;
    const load = () => {
      api("/players/" + account)
        .then((data) => {
          if (live)
            setRecent(
              [
                ...new Set<string>(
                  data.history.map((item: { kind: string }) => item.kind),
                ),
              ].slice(0, 4),
            );
        })
        .catch(() => {});
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [account]);
  const inCart = available.filter(
    (id) => cart.includes(id) && (!libraryMode || !owned(id)),
  );
  const buy = async (ids: string[]) => {
    if (!user) {
      login?.({ type: "purchase", kind: ids[0] });
      return;
    }
    if (buying || !ids.length) return;
    setBuying(true);
    warn("");
    try {
      const result = await api("/library/purchase", { games: ids });
      addPurchased(result.library);
      setCart((items) => items.filter((id) => !ids.includes(id)));
      go(ids.length === 1 ? "library/" + ids[0] : "library");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      setBuying(false);
    }
  };
  const purchaseButton = (id: string) =>
    owned(id) ? (
      <button
        className="jv-primary"
        data-view-library={id}
        onClick={() => go("library/" + id)}
      >
        <LayoutGrid />
        在游戏库中查看
      </button>
    ) : (
      <button
        className="jv-primary"
        data-purchase-game={id}
        disabled={buying}
        onClick={() => void buy([id])}
      >
        <ShoppingBag />
        {buying ? "正在入库" : "免费购买"}
      </button>
    );
  useEffect(() => {
    if (libraryMode && page !== "lobby" && launchState && page !== "owned")
      clearLibrary();
  }, [page, libraryMode]);

  const online = friends.filter(
    (friend) => friend.relationship === "friends" && friend.online,
  );
  const playing = playingFriends(state.rooms ?? []);
  const invitations = friends.filter(
    (friend) => friend.relationship === "incoming",
  );
  const wishlistButton = (id: string) => (
    <button
      className="jv-secondary"
      aria-pressed={wishlist.includes(id)}
      onClick={() =>
        !user
          ? login?.({ type: "wishlist", kind: id })
          : setWishlist((items) =>
              items.includes(id)
                ? items.filter((item) => item !== id)
                : [id, ...items],
            )
      }
    >
      <Heart fill={wishlist.includes(id) ? "currentColor" : "none"} />
      {wishlist.includes(id) ? "已加入愿望单" : "加入愿望单"}
    </button>
  );
  const launch = (id: string) => (
    <button
      className="jv-primary"
      data-enter-game={id}
      onClick={() =>
        user ? go("lobby/" + id) : login?.({ type: "lobby", kind: id })
      }
    >
      <Play />
      进入游戏
    </button>
  );
  const empty = (title: string, reset = false) => (
    <div className="jv-empty">
      <Search />
      <h2>{title}</h2>
      <button
        className="jv-secondary"
        onClick={() => {
          if (reset) catalogControls.reset();
          else go("store");
        }}
      >
        {reset ? "清除筛选" : "浏览游戏"}
      </button>
    </div>
  );
  const renderDetail = () =>
    game && (
      <section className="jv-detail" data-owned={page === "owned"}>
        {page !== "owned" && (
          <nav className="jv-tabs jv-detail-tabs" aria-label="游戏详情">
            <button aria-pressed="true" onClick={() => scrollLauncher()}>
              概览
            </button>
            {["dlc", "reviews", "community", "requirements"].map((id) => (
              <button key={id} onClick={() => go(id + "/" + kind)}>
                {upcoming[id]}
              </button>
            ))}
          </nav>
        )}
        <div className="jv-detail-layout">
          <Art kind={kind} />
          <div className="jv-detail-info">
            <Details kind={kind} />
            <h1>{gameName(kind)}</h1>
            <p>{game.description}</p>
            {page !== "owned" && (
              <div className="jv-cost">
                {libraryMode && owned(kind) ? "已入库" : "免费"}
              </div>
            )}
            {libraryMode ? (
              page === "owned" ? (
                <Suspense fallback={<span role="status">正在读取游戏库…</span>}>
                  <DesktopDownload
                    key={kind}
                    kind={kind}
                    user={account}
                    onLaunch={() => go("lobby/" + kind)}
                  />
                </Suspense>
              ) : (
                purchaseButton(kind)
              )
            ) : (
              launch(kind)
            )}
            {!libraryMode && desktop && !isPublication(kind) && (
              <Suspense fallback={null}>
                <DesktopDownload key={kind} kind={kind} />
              </Suspense>
            )}
            <div className="jv-row">
              {wishlistButton(kind)}
              {!owned(kind) && (
                <button
                  className="jv-secondary"
                  aria-label={cart.includes(kind) ? "查看购物车" : "加入购物车"}
                  title={cart.includes(kind) ? "查看购物车" : "加入购物车"}
                  onClick={() =>
                    !user
                      ? login?.({ type: "cart", kind })
                      : cart.includes(kind)
                        ? go("cart")
                        : setCart((items) => [...items, kind])
                  }
                >
                  {cart.includes(kind) ? <Check /> : <ShoppingCart />}
                </button>
              )}
            </div>
          </div>
        </div>
        {(page !== "owned" || available.filter(owned).length > 1) && (
          <div className="jv-more">
            <h2>{page === "owned" ? "库中其他游戏" : "更多游戏"}</h2>
            <div className="jv-grid">
              {available
                .filter((id) => id !== kind && (page !== "owned" || owned(id)))
                .sort(
                  (a, b) =>
                    Number(categoryName(b) === categoryName(kind)) -
                    Number(categoryName(a) === categoryName(kind)),
                )
                .slice(0, 4)
                .map((id) => (
                  <button
                    className="jv-card"
                    key={id}
                    onClick={() =>
                      go((page === "owned" ? "library/" : "game/") + id)
                    }
                  >
                    <Art kind={id} />
                    <strong>{gameName(id)}</strong>
                  </button>
                ))}
            </div>
          </div>
        )}
      </section>
    );
  const renderSettings = () => (
    <section className="jv-settings">
      <h1>设置</h1>
      <h2>个人</h2>
      <button onClick={() => profile(account)}>
        <UserRound />
        个人资料与战绩<span>{user?.name}</span>
        <ChevronRight />
      </button>
      <button onClick={() => openFriends()}>
        <Users />
        好友管理
        <ChevronRight />
      </button>
      <button onClick={wishes}>
        <Sparkles />
        游戏许愿池
        <ChevronRight />
      </button>
      <button onClick={leaderboard}>
        <Trophy />
        积分榜
        <ChevronRight />
      </button>
      <h2>游戏</h2>
      <div>
        <Volume2 />
        声音{audio}
      </div>
      <button onClick={controls}>
        <Gamepad2 />
        控制器设置
        <ChevronRight />
      </button>
      <button onClick={() => go("appearance")}>
        <Monitor />
        界面设置
        <ChevronRight />
      </button>
      <button onClick={() => go("overlay")}>
        <SlidersHorizontal />
        游戏内叠加层
        <ChevronRight />
      </button>
      <button onClick={() => go("accessibility")}>
        <Accessibility />
        无障碍
        <ChevronRight />
      </button>
      <h2>系统与网络</h2>
      {desktop && (
        <button
          onClick={() => {
            go("library");
            setFilter("local");
          }}
        >
          <HardDrive />
          本地游戏
          <ChevronRight />
        </button>
      )}
      <button onClick={() => go("startup")}>
        <Radio />
        启动设置
        <ChevronRight />
      </button>
      <button onClick={() => go("network")}>
        <Earth />
        网络设置{network}
        <ChevronRight />
      </button>
      {desktop && (
        <button onClick={() => go("updates")}>
          <Settings />
          客户端更新
          <ChevronRight />
        </button>
      )}
      <h2>社交</h2>
      <button onClick={() => go("alerts")}>
        <Bell />
        通知设置
        <ChevronRight />
      </button>
      <button onClick={() => go("voice")}>
        <Mic />
        语音聊天
        <ChevronRight />
      </button>
      <button onClick={() => go("privacy")}>
        <LockKeyhole />
        隐私设置
        <ChevronRight />
      </button>
      <h2>关于</h2>
      <a href="/releases">
        <BookOpen />
        更新日志
        <ChevronRight />
      </a>
      {admin && (
        <button aria-label="管理后台" onClick={admin}>
          <ShieldCheck />
          管理后台
          <ChevronRight />
        </button>
      )}
    </section>
  );
  const renderCart = () => (
    <section>
      <h1>购物车</h1>
      {!inCart.length ? (
        empty("购物车还是空的")
      ) : (
        <>
          {inCart.map((id) => (
            <div className="jv-item" key={id}>
              <Art kind={id} />
              <strong className="jv-grow">{gameName(id)}</strong>
              {libraryMode ? purchaseButton(id) : launch(id)}
              <button
                className="jv-icon"
                aria-label={"移除" + gameName(id)}
                onClick={() =>
                  setCart((items) => items.filter((value) => value !== id))
                }
              >
                <X />
              </button>
            </div>
          ))}
          <strong>共 {inCart.length} 款 · 免费</strong>
          {libraryMode && (
            <button
              className="jv-primary"
              data-purchase-cart
              disabled={buying}
              onClick={() => void buy(inCart)}
            >
              <ShoppingBag />
              全部免费购买
            </button>
          )}
        </>
      )}
    </section>
  );
  const renderNotifications = () => (
    <section>
      <h1>通知</h1>
      {!invitations.length && empty("暂无新通知")}
      {invitations.map((friend) => (
        <button
          key={friend.id}
          className="jv-item"
          onClick={() => openFriends("requests")}
        >
          <Users />
          {friend.name} 请求加你为好友
          <ChevronRight />
        </button>
      ))}
    </section>
  );
  const renderPage = () => {
    if (catalog)
      return (
        <GameCatalog
          page={page}
          state={
            libraryMode ? { ...state, library: available.filter(owned) } : state
          }
          available={
            libraryMode && isLibrary ? available.filter(owned) : available
          }
          recent={recent}
          wishlist={wishlist}
          controls={catalogControls}
          go={go}
          wishlistButton={wishlistButton}
          empty={empty}
        />
      );
    if (!desktop && page === "sdk")
      return (
        <Suspense fallback={null}>
          <Studio art={Art} user={user?.name} login={() => login?.()} />
        </Suspense>
      );
    if (!desktop && page === "client")
      return (
        <Suspense fallback={null}>
          <WebDistribution />
        </Suspense>
      );
    if (desktop && page === "updates")
      return (
        <Suspense fallback={null}>
          <DesktopUpdates />
        </Suspense>
      );
    if (page === "settings") return renderSettings();
    if (page === "notifications") return renderNotifications();
    if (page === "cart") return renderCart();
    if (page === "lobby" && game) return lobby(kind);
    if ((page === "game" || page === "owned") && game) return renderDetail();
    const title = Object.hasOwn(upcoming, page) ? upcoming[page] : "";
    const fromSettings = title && page !== "community" && page !== "coming";
    const destination = game
      ? "game/" + kind
      : fromSettings
        ? "settings"
        : "store";
    return (
      <section className="jv-empty">
        <Brand icon />
        <h1>{title ? "Coming Soon" : "游戏暂不可用"}</h1>
        <p>{title || "请返回商店选择其他游戏"}</p>
        <button className="jv-primary" onClick={() => go(destination)}>
          {game ? "返回游戏详情" : fromSettings ? "返回设置" : "返回商店"}
        </button>
      </section>
    );
  };
  const tabs = isLibrary
    ? [
        ["all", "全部游戏"],
        ...(libraryMode ? [["local", "已下载"]] : desktopLibraryTabs),
        ["favorites", "收藏"],
        ["recent", "最近游玩"],
        ["saved", "有存档"],
      ]
    : [
        ["store", "发现"],
        ["browse", "浏览"],
        ["free", "免费游戏"],
        ["coming", "即将推出"],
      ];
  return (
    <div className="joyverse">
      <LauncherNavigation
        label="主导航"
        items={nav(!desktop || !!openStudio)}
        active={
          libraryMode && ["owned", "lobby"].includes(page)
            ? "library"
            : isStore ||
                ["game", "lobby", "cart", "wishlist", "coming"].includes(page)
              ? "store"
              : page
        }
        onSelect={(id) =>
          desktop && id === "sdk"
            ? openStudio?.()
            : id === "library" && libraryMode && !user
              ? login?.({ type: "library" })
              : go(id)
        }
        onHome={() => go("store")}
      >
        <div className="jv-side-extra">
          <button onClick={leaderboard}>
            <Trophy />
            积分榜
          </button>
          <button aria-label="打开游戏许愿池" onClick={wishes}>
            <Sparkles />
            许愿池
          </button>
          {!!recent.filter((id) => available.includes(id)).length && (
            <h3>最近游玩</h3>
          )}
          {recent
            .filter((id) => available.includes(id))
            .map((id) => (
              <button
                key={id}
                onClick={() =>
                  go((libraryMode && owned(id) ? "library/" : "game/") + id)
                }
              >
                <Art kind={id} />
                {gameName(id)}
              </button>
            ))}
        </div>
        <div className="jv-social">
          <button
            aria-label="好友"
            title="好友列表"
            onClick={() => openFriends()}
          >
            <Users />
            好友 {user && <small>{online.length} 在线</small>} <ChevronRight />
          </button>
          {online.slice(0, 4).map((friend) => (
            <button
              key={friend.id}
              data-playing={playing.get(friend.id)}
              onClick={() => profile(friend.id)}
            >
              <span className="jv-avatar">{friend.name[0]}</span>
              {friend.name}
            </button>
          ))}
          <WebLinks desktop={desktop} />
          <div>
            {network}
            <ReleaseVersionLink version={state.version} />
          </div>
        </div>
      </LauncherNavigation>
      <div className="jv-body">
        <header className="jv-header">
          <button
            aria-label="乐境首页"
            className={user ? "jv-mobile-logo" : "jv-mobile-logo jv-guest-logo"}
            onClick={() => go("store")}
          >
            <Brand icon={!!user} />
          </button>
          {isStore || isLibrary || page === "coming" ? (
            <nav
              aria-label={isLibrary ? "游戏库筛选" : "商店导航"}
              className="jv-tabs"
            >
              {tabs.map(([id, name]) => (
                <button
                  key={id}
                  aria-pressed={id === (isLibrary ? filter : page)}
                  onClick={() => (isLibrary ? setFilter(id) : go(id))}
                >
                  {name}
                </button>
              ))}
            </nav>
          ) : page === "sdk" ? null : (
            <button
              className="jv-back"
              onClick={() =>
                go(
                  libraryMode && page === "lobby"
                    ? "library/" + kind
                    : page === "owned"
                      ? "library"
                      : "store",
                )
              }
            >
              <ChevronLeft />
              {libraryMode && page === "lobby"
                ? "返回游戏"
                : page === "owned"
                  ? "游戏库"
                  : "商店"}
            </button>
          )}
          <div className="jv-spacer" />
          {catalog && (
            <label className="jv-search">
              <Search />
              <input
                type="search"
                placeholder="搜索游戏"
                aria-label="搜索游戏"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          )}
          <div className="jv-tools">
            <WebLinks compact desktop={desktop} />
            {!user ? (
              <button
                className="jv-primary jv-login"
                data-open-login
                onClick={() => login?.()}
              >
                登录
              </button>
            ) : (
              <>
                <button
                  className="jv-icon jv-mobile-friends"
                  aria-label="好友"
                  title="好友列表"
                  onClick={() => openFriends()}
                >
                  <Users />
                </button>
                <button
                  className="jv-icon"
                  aria-label="愿望单"
                  title="愿望单"
                  onClick={() => go("wishlist")}
                >
                  <Heart />
                </button>
                <button
                  className="jv-icon"
                  aria-label="通知"
                  title="通知"
                  onClick={() => go("notifications")}
                >
                  <Bell />
                  {!!invitations.length && <b>{invitations.length}</b>}
                </button>
                <button
                  className="jv-icon"
                  aria-label="购物车"
                  title="购物车"
                  onClick={() => go("cart")}
                >
                  <ShoppingCart />
                  {!!inCart.length && <b>{inCart.length}</b>}
                </button>
                <button
                  className="jv-profile"
                  aria-label="我的玩家页面"
                  title="个人资料与战绩"
                  onClick={() => profile(account)}
                >
                  <span className="jv-avatar">{user.name[0]}</span>
                  <strong>{user.name}</strong>
                </button>
              </>
            )}
          </div>
        </header>
        {libraryMode &&
          transfer &&
          !(page === "owned" && kind === transfer.kind) && (
            <button
              className="jv-transfer-status"
              data-transfer={transfer.kind}
              onClick={() => go("library/" + transfer.kind)}
            >
              <HardDrive size={16} />
              <strong>{gameName(transfer.kind)}</strong>
              <progress
                value={transfer.loaded}
                max={Math.max(1, transfer.total)}
              />
              下载中{" "}
              {Math.floor(
                (transfer.loaded * 100) / Math.max(1, transfer.total),
              )}
              %
            </button>
          )}
        <main className="jv-main">
          {problem && <p role="alert">{problem}</p>}
          {renderPage()}
        </main>
      </div>
    </div>
  );
}
