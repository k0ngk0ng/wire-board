import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import {
  ArrowUpToLine,
  Monitor,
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
  Download,
  Gamepad2,
  Heart,
  LayoutGrid,
  Pause,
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
import { gameModule, gameName } from "../game-api/registry";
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
import { bytesLabel, useDownloads, useLocalList } from "./downloads";
import { ReleaseVersionLink } from "../releases/link";
import "./launcher.css";

const nav = [
  ["store", "商店", ShoppingBag],
  ["library", "游戏库", LayoutGrid],
  ["community", "社区", Users],
  ["downloads", "下载", Download],
  ["settings", "设置", Settings],
] as const;
const upcoming: Record<string, string> = {
  community: "社区",
  coming: "即将推出",
  reviews: "玩家评价",
  storage: "存储管理",
  updates: "自动更新",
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
const route = () => location.hash.slice(1) || "store";
type Downloads = ReturnType<typeof useDownloads>;
export type StoreData = Pick<State, "availableGames" | "version" | "saves"> & {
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
function Transfer({
  kind,
  downloads,
  cancel,
}: {
  kind: string;
  downloads: Downloads;
  cancel: () => void;
}) {
  const job = downloads.jobs.find((item) => item.kind === kind);
  const progress =
    downloads.progress?.kind === kind ? downloads.progress : undefined;
  const active = downloads.active === kind;
  const percent = progress?.total
    ? Math.floor((progress.loaded * 100) / progress.total)
    : 0;
  const label = job?.error
    ? "下载失败"
    : job?.paused
      ? "已暂停"
      : !active
        ? "等待下载"
        : !progress?.total
          ? "正在准备游戏"
          : percent === 100
            ? "正在校验程序"
            : "正在下载";
  return (
    <div className="jv-transfer">
      <div className="jv-spread">
        <strong>{label}</strong>
        {!!progress?.total && (
          <span>
            {bytesLabel(progress.loaded)} / {bytesLabel(progress.total)} ·{" "}
            {percent}%
          </span>
        )}
      </div>
      <progress
        aria-label="游戏下载进度"
        value={progress?.total ? percent : undefined}
        max={100}
      />
      {job?.error && (
        <p className="jv-error" role="alert">
          {job.error}
        </p>
      )}
      <div className="jv-row">
        {job?.error || job?.paused ? (
          <button
            className="jv-primary"
            data-download-game
            onClick={() => downloads.resume(kind)}
          >
            <Play />
            {job.error ? "重试" : "继续"}
          </button>
        ) : active ? (
          <button
            className="jv-secondary"
            onClick={() => downloads.pause(kind)}
          >
            <Pause />
            暂停
          </button>
        ) : (
          <button
            className="jv-secondary"
            onClick={() => downloads.prioritize(kind)}
          >
            <ArrowUpToLine />
            优先下载
          </button>
        )}
        <button className="jv-secondary" onClick={cancel}>
          取消
        </button>
      </div>
    </div>
  );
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
  const page = !user && section === "lobby" ? "game" : section;
  const account = user?.id ?? "";
  const available = state.availableGames.filter((id) => !!gameModule(id));
  const valid = (id: string) => typeof id === "string";
  const [wishlist, setWishlist] = useLocalList(
    account && "joyverse.wishlist." + account,
    valid,
  );
  const [cart, setCart] = useLocalList(
    account && "joyverse.cart." + account,
    valid,
  );
  const [recent, setRecent] = useState<string[]>([]);
  const downloads = useDownloads(account, user ? available : []);
  const { query, setQuery, filter, setFilter } = catalogControls;
  const installed = downloads.installed;
  const game = available.includes(kind) ? gameModule(kind) : undefined;
  const inLobby = page === "lobby" && !!game;
  const ready = downloads.ready.includes(kind);
  const isStore = ["store", "browse", "free"].includes(page);
  const isLibrary = page === "library";
  const catalog = isStore || isLibrary || page === "wishlist";
  const go = (next: string, replace = false) => {
    if (route() !== next)
      history[replace ? "replaceState" : "pushState"](null, "", "#" + next);
    setPath(next);
    catalogControls.reset();
    window.scrollTo(0, 0);
  };
  useLayoutEffect(() => {
    const action = resume?.();
    window.scrollTo(0, action?.scroll ?? 0);
    if (action && user) {
      const id = action.kind;
      if (action.type === "friends") openFriends();
      if (action.type === "profile") profile(account);
      if (action.type === "leaderboard") leaderboard();
      if (action.type === "controls") controls();
      if (action.type === "wishes") wishes();
      if (id && available.includes(id)) {
        if (action.type === "lobby") {
          downloads.enqueue(id, true);
          go("lobby/" + id);
        }
        if (action.type === "wishlist")
          setWishlist((items) => (items.includes(id) ? items : [id, ...items]));
        if (action.type === "cart")
          setCart((items) => (items.includes(id) ? items : [...items, id]));
      }
    }
    const onHistory = () => go(route(), true);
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
  useEffect(() => {
    if (inLobby && !ready) downloads.enqueue(kind);
  }, [kind, inLobby, ready]);
  const inCart = available.filter((id) => cart.includes(id));
  const online = friends.filter(
    (friend) => friend.relationship === "friends" && friend.online,
  );
  const playing = playingFriends(state.rooms ?? []);
  const invitations = friends.filter(
    (friend) => friend.relationship === "incoming",
  );
  const current = downloads.active;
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
      data-download-game={id}
      onClick={() => {
        if (!user) return login?.({ type: "lobby", kind: id });
        if (!downloads.ready.includes(id)) downloads.enqueue(id, true);
        go("lobby/" + id);
      }}
    >
      {installed.includes(id) ? <Play /> : <Download />}
      {downloads.jobs.some((item) => item.kind === id)
        ? "查看下载"
        : installed.includes(id)
          ? "进入游戏"
          : "免费下载"}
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
      <section className="jv-detail">
        {!inLobby && (
          <nav className="jv-tabs jv-detail-tabs" aria-label="游戏详情">
            <button aria-pressed="true" onClick={() => window.scrollTo(0, 0)}>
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
            <div className="jv-cost">免费</div>
            {inLobby ? (
              <Transfer
                kind={kind}
                downloads={downloads}
                cancel={() => {
                  downloads.cancel(kind);
                  go("game/" + kind, true);
                }}
              />
            ) : (
              <>
                {launch(kind)}
                <div className="jv-row">
                  {wishlistButton(kind)}
                  <button
                    className="jv-secondary"
                    aria-label={
                      cart.includes(kind) ? "查看购物车" : "加入购物车"
                    }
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
                </div>
              </>
            )}
          </div>
        </div>
        <div className="jv-more">
          <h2>更多游戏</h2>
          <div className="jv-grid">
            {available
              .filter((id) => id !== kind)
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
                  onClick={() => go("game/" + id)}
                >
                  <Art kind={id} />
                  <strong>{gameName(id)}</strong>
                </button>
              ))}
          </div>
        </div>
      </section>
    );
  const renderDownloads = () => (
    <section>
      <h1>下载</h1>
      {!downloads.jobs.length && !downloads.history.length ? (
        empty("暂无下载")
      ) : (
        <>
          {!!downloads.jobs.length && <h2>下载队列</h2>}
          {downloads.jobs.map((job) => (
            <div
              className="jv-item"
              data-download-row={job.kind}
              key={job.kind}
            >
              <Art kind={job.kind} />
              <strong>{gameName(job.kind)}</strong>
              <Transfer
                kind={job.kind}
                downloads={downloads}
                cancel={() => downloads.cancel(job.kind)}
              />
            </div>
          ))}
          {!!downloads.history.length && <h2>下载记录</h2>}
          {downloads.history
            .filter(
              (entry) => !downloads.jobs.some((job) => job.kind === entry.kind),
            )
            .map((entry) => (
              <div
                className="jv-item"
                data-download-row={entry.kind}
                key={entry.kind}
              >
                <Art kind={entry.kind} />
                <div className="jv-grow">
                  <strong>{gameName(entry.kind)}</strong>
                  <small>
                    {entry.bytes ? bytesLabel(entry.bytes) + " · " : ""}
                    {new Date(entry.time).toLocaleDateString("zh-CN")}
                  </small>
                </div>
                {launch(entry.kind)}
              </div>
            ))}
        </>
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
      <h2>下载与网络</h2>
      <button onClick={() => go("downloads")}>
        <Download />
        下载队列
        <ChevronRight />
      </button>
      <button onClick={() => go("storage")}>
        <HardDrive />
        存储管理
        <ChevronRight />
      </button>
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
      <button onClick={() => go("updates")}>
        <Settings />
        自动更新
        <ChevronRight />
      </button>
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
              <b>免费</b>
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
          <div className="jv-spread">
            <strong>共 {inCart.length} 款 · 免费</strong>
            <button
              className="jv-primary"
              onClick={() => {
                inCart.forEach((id) => downloads.enqueue(id, true));
                setCart([]);
                go("downloads");
              }}
            >
              <Download />
              全部下载
            </button>
          </div>
        </>
      )}
    </section>
  );
  const renderNotifications = () => (
    <section>
      <h1>通知</h1>
      {!invitations.length && !downloads.history.length
        ? empty("暂无新通知")
        : null}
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
      {downloads.history.map((item) => (
        <button
          key={item.kind}
          className="jv-item"
          onClick={() => go("game/" + item.kind)}
        >
          <Check />
          {gameName(item.kind)} 已下载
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
          state={state}
          available={available}
          recent={recent}
          wishlist={wishlist}
          controls={catalogControls}
          downloads={downloads}
          go={go}
          wishlistButton={wishlistButton}
          empty={empty}
        />
      );
    if (page === "downloads") return renderDownloads();
    if (page === "settings") return renderSettings();
    if (page === "notifications") return renderNotifications();
    if (page === "cart") return renderCart();
    if (inLobby && ready) return lobby(kind);
    if ((page === "game" || inLobby) && game) return renderDetail();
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
        ["downloaded", "已下载"],
        ["missing", "未下载"],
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
      <aside className="jv-side">
        <a
          href="#store"
          aria-label="乐境首页"
          onClick={(e) => {
            e.preventDefault();
            go("store");
          }}
        >
          <Brand />
        </a>
        <nav aria-label="主导航">
          {nav.map(([id, label, Icon]) => (
            <button
              key={id}
              data-nav={id}
              aria-current={
                (
                  id === "store"
                    ? isStore ||
                      ["game", "lobby", "cart", "wishlist", "coming"].includes(
                        page,
                      )
                    : id === page
                )
                  ? "page"
                  : undefined
              }
              onClick={() => go(id)}
            >
              <Icon />
              {label}
              {id === "downloads" && !!downloads.jobs.length && (
                <b>{downloads.jobs.length}</b>
              )}
            </button>
          ))}
        </nav>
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
              <button key={id} onClick={() => go("game/" + id)}>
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
          <div>
            {network}
            <ReleaseVersionLink version={state.version} />
          </div>
        </div>
      </aside>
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
              {!isLibrary && <a href="/releases">更新日志</a>}
            </nav>
          ) : (
            <button className="jv-back" onClick={() => go("store")}>
              <ChevronLeft />
              商店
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
        <main className="jv-main">{renderPage()}</main>
      </div>
      {current && page !== "downloads" && (
        <div className="jv-bar">
          <button onClick={() => go("downloads")}>
            <Art kind={current} />
            <strong>{gameName(current)}</strong>
            <progress
              aria-label="当前下载"
              max={downloads.progress?.total || 1}
              value={downloads.progress?.loaded ?? 0}
            />
            <span>下载队列 ({downloads.jobs.length})</span>
          </button>
          <button
            className="jv-icon"
            aria-label="暂停下载"
            onClick={() => downloads.pause(current)}
          >
            <Pause />
          </button>
        </div>
      )}
    </div>
  );
}
