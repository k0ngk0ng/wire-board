import { ResetPasswordField } from "./admin/password-field";
import { scrollLauncher } from "./ui/desktop-session";
import { WishContent } from "./admin/wish-content";
import { GameSort } from "./admin/game-sort";
import { reorderVisible } from "./admin/game-order";
import { sortAdminUsers } from "./admin/user-sort";
import { UserActivity } from "./admin/user-activity";
import { RoomHistory, type HistoryTarget } from "./admin/room-history";
import { InviteCodes } from "./admin/invite-codes";
import { Modal } from "./ui/board-host";
import { LauncherNavigation } from "./ui/launcher-navigation";
import { ReleaseVersionLink } from "./releases/link";
import { RefreshButton } from "./ui/refresh-button";
import { RoomToolButton } from "./ui/room-tool-button";
import { CategoryFilter, matchesCategory } from "./ui/game-category";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronLeft,
  ShieldCheck,
  Users,
  Radio,
  Layers3,
  Search,
  Eye,
  EyeOff,
  LockKeyhole,
  X,
  Activity,
  ScrollText,
  CircleStop,
  Sparkles,
  Check,
  Hammer,
  Trophy,
  XCircle,
  Settings2,
  Ticket,
} from "lucide-react";
import type { GameBaseConfig, Room, User } from "./types";
import { PlayerName } from "./profiles";
import { WishStatus, type Wish } from "./wishes";
import "./admin.css";

type ManagedUser = User & {
  role: string;
  disabled: boolean;
  online: boolean;
  connections: number;
  activity: string;
  roomId?: string;
  roomKind?: string;
  roomName?: string;
  roomGameName?: string;
  lastSeen: number;
  createdAt: number;
  registeredIP: string;
  lastLoginIP: string;
  inviteId?: string;
  inviteCode?: string;
};
type Game = {
  kind: string;
  name: string;
  enabled: boolean;
  config: GameBaseConfig;
};
type Overview = {
  users: ManagedUser[];
  rooms: Room[];
  games: Game[];
  wishes: Wish[];
  wishStats: {
    pending: number;
    approved: number;
    in_progress: number;
    implemented: number;
    rejected: number;
  };
  stats: { users: number; online: number; playing: number; waiting: number };
  serverNow: number;
};
type Audit = {
  ip: string;
  id: number;
  actor: string;
  action: string;
  target: string;
  detail: string;
  createdAt: number;
};
type Decision = {
  title: string;
  text: string;
  path: string;
  body: Record<string, unknown>;
  password?: boolean;
  note?: boolean;
};
const navigation = [
  ["users", "用户管理", Users, "用户"],
  ["invites", "邀请码管理", Ticket, "邀请码"],
  ["games", "游戏管理", Layers3, "游戏"],
  ["rooms", "房间管理", Activity, "房间"],
  ["wishes", "许愿管理", Sparkles, "许愿"],
  ["audit", "操作记录", ScrollText, "记录"],
] as const;
const roles: Record<string, string> = {
  superadmin: "永久管理员",
  admin: "管理员",
  player: "玩家",
};
const actions: Record<string, string> = {
  root_created: "创建永久管理员",
  root_promoted: "指定永久管理员",
  root_password_rotated: "轮换管理员密码",
  game_published: "上架游戏",
  game_unpublished: "下架游戏",
  game_order: "调整游戏顺序",
  game_config: "修改游戏基础配置",
  user_enable: "恢复账号",
  user_disable: "停用账号",
  user_logout: "强制退出",
  user_password: "重置密码",
  user_role: "调整权限",
  invite_created: "生成邀请码",
  invite_enable: "启用邀请码",
  invite_disable: "停用邀请码",
  room_closed: "结束房间",
  room_watched: "管理员观战",
  wish_edited: "编辑许愿",
  wish_approved: "通过许愿",
  wish_question: "AI 追问许愿",
  wish_in_progress: "开始实现许愿",
  wish_implemented: "完成许愿",
  wish_rejected: "驳回许愿",
};
const date = (value: number) =>
  value
    ? new Date(value * 1000).toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "暂无记录";
const userDate = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function UserTime({ value }: { value: number }) {
  if (!value) return <b>暂无记录</b>;
  const timestamp = new Date(value * 1000);
  return <time dateTime={timestamp.toISOString()}>{userDate.format(timestamp)}</time>;
}
async function request(path: string, body?: unknown) {
  const r = await fetch("/api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "管理操作失败");
  return data;
}

export function AdminDashboard({
  user,
  tools,
  version,
  onBack,
  onChange,
}: {
  user: User;
  tools?: ReactNode;
  version?: string;
  onBack: () => void;
  onChange: () => Promise<void>;
}) {
  const [data, setData] = useState<Overview>();
  const [tab, setTab] = useState("users");
  const metrics = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const [gameQuery, setGameQuery] = useState("");
  const [gameCategory, setGameCategory] = useState("all");
  const [orderSaving, setOrderSaving] = useState(false);
  const orderPending = useRef(false);
  const draggingGame = useRef(false);
  const onGameDrag = useCallback((active: boolean) => {
    draggingGame.current = active;
    if (active) generation.current++;
  }, []);
  const [configuredGameID, setConfiguredGameID] = useState("");
  const [activityUser, setActivityUser] = useState<ManagedUser>();
  const [roomFilter, setRoomFilter] = useState("all");
  const [roomHistory, setRoomHistory] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<HistoryTarget>();
  const [wishFilter, setWishFilter] = useState("all");
  const [wishDetailID, setWishDetailID] = useState<string>();
  const wishDetail = data?.wishes.find((w) => w.id === wishDetailID);
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [decision, setDecision] = useState<Decision>();
  const [busy, setBusy] = useState(false);
  const [savingGame, setSavingGame] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [logs, setLogs] = useState<Audit[]>([]);
  async function watchRoom(id: string) {
    setBusy(true);
    setError("");
    try {
      await request(`/admin/rooms/${id}/watch`, {});
      await onChange();
      onBack();
    } catch (error) {
      setError(error instanceof Error ? error.message : "无法进入观战");
    } finally {
      setBusy(false);
    }
  }
  const [more, setMore] = useState(false);
  const generation = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);
  async function refresh() {
    if (orderPending.current || draggingGame.current) return;
    const n = ++generation.current;
    try {
      const next = await request("/admin");
      if (n === generation.current) {
        setData(next);
        setLoadError("");
      }
    } catch (e) {
      if (n === generation.current) setLoadError((e as Error).message);
    }
  }
  async function audit(append = false) {
    try {
      const next = await request(
        "/admin/audit" +
          (append && logs.length ? `?before=${logs[logs.length - 1].id}` : ""),
      );
      setLogs((old) => (append ? [...old, ...next.entries] : next.entries));
      setMore(next.hasMore);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const visibleGames = (data?.games ?? []).filter(
    (g) =>
      matchesCategory(g.kind, gameCategory) &&
      `${g.name} ${g.kind}`
        .toLocaleLowerCase()
        .includes(gameQuery.trim().toLocaleLowerCase()),
  );
  const configuredGame = data?.games.find(
    (game) => game.kind === configuredGameID,
  );
  async function moveGame(from: string, to: string) {
    if (!data || busy || orderPending.current || from === to) return;
    const expectedOrder = data.games.map((game) => game.kind);
    const order = reorderVisible(
      expectedOrder,
      visibleGames.map((game) => game.kind),
      from,
      to,
    );
    if (order.join() === expectedOrder.join()) return;
    orderPending.current = true;
    generation.current++;
    setOrderSaving(true);
    setError("");
    setNotice("");
    try {
      await request("/admin/games/order", { order, expectedOrder });
      setData(
        (current) =>
          current && {
            ...current,
            games: order.map((kind) =>
              current.games.find((game) => game.kind === kind)!,
            ),
          },
      );
      setNotice("游戏顺序已保存");
      await onChange();
    } catch (error) {
      setError((error as Error).message);
      orderPending.current = false;
      await refresh();
    } finally {
      orderPending.current = false;
      setOrderSaving(false);
    }
  }
  async function saveGameConfig(game: Game) {
    if (savingGame) return;
    setSavingGame(game.kind);
    setError("");
    setNotice("");
    try {
      const config: GameBaseConfig = await request(
        `/admin/games/${game.kind}/config`,
        {
          autoFullscreen: !game.config.autoFullscreen,
        },
      );
      generation.current++;
      setData(
        (current) =>
          current && {
            ...current,
            games: current.games.map((entry) =>
              entry.kind === game.kind ? { ...entry, config } : entry,
            ),
          },
      );
      setNotice(`${game.name}的基础配置已保存`);
      await onChange();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSavingGame("");
    }
  }
  function metric(index: number) {
    if (index < 2) {
      setTab("users");
      setOnlineOnly(index === 1);
      setQuery("");
    } else {
      setTab("rooms");
      setRoomHistory(false);
      setRoomFilter(index === 2 ? "playing" : "waiting");
    }
    requestAnimationFrame(() =>
      metrics.current?.nextElementSibling?.scrollIntoView({ block: "start" }),
    );
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      clearInterval(timer);
      generation.current++;
    };
  }, []);
  useEffect(() => {
    if (tab === "audit") void audit();
  }, [tab]);
  useEffect(() => {
    if (!decision) return;
    const previous = document.activeElement as HTMLElement;
    dialog.current
      ?.querySelector<HTMLElement>("input,textarea,button")
      ?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setDecision(undefined);
      if (e.key === "Tab") {
        const nodes = Array.from(
          dialog.current?.querySelectorAll<HTMLElement>(
            "input,textarea,button:not(:disabled)",
          ) || [],
        );
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [decision, busy]);
  async function submit(password?: string, note?: string) {
    if (!decision || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(decision.path, {
        ...decision.body,
        ...(password ? { password } : {}),
        ...(note !== undefined ? { note } : {}),
      });
      setNotice(`${decision.title}，已生效`);
      setDecision(undefined);
      await refresh();
      await onChange();
      if (tab === "audit") await audit();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function manage(target: ManagedUser, action: string) {
    const title = {
      disable: "停用",
      enable: "恢复",
      logout: "强制退出",
      password: "重置密码",
      role: target.role === "admin" ? "移除管理员权限" : "设为管理员",
    }[action];
    const text =
      action === "disable"
        ? "该账号将立即退出且无法登录。进行中的席位交由电脑托管，等待中的席位会移除，战绩与好友保留。"
        : action === "logout"
          ? "使该账号的所有登录会话失效，正在进行的席位转为电脑托管。玩家可以重新登录。"
          : action === "password"
            ? "设置新密码后，原有登录会话全部失效。请私下把新密码告知玩家。"
            : action === "role"
              ? "管理员可以上下架游戏、管理普通用户、查看在线情况和结束房间；不能修改永久管理员或其他管理员。"
              : "恢复登录资格，原有战绩与好友保持不变。";
    setDecision({
      title: `${title} · ${target.name}`,
      text,
      path: `/admin/users/${target.id}`,
      body: {
        action,
        ...(action === "role"
          ? { role: target.role === "admin" ? "player" : "admin" }
          : {}),
      },
      password: action === "password",
    });
  }
  const filteredWishes = (data?.wishes || []).filter(
    (wish) => wishFilter === "all" || wish.status === wishFilter,
  );
  const filtered = sortAdminUsers(
    (data?.users || []).filter(
      (u) =>
        (!onlineOnly || u.online) &&
        (!query || u.name.toLowerCase().includes(query.toLowerCase())),
    ),
  );
  const content = (
    <main className="admin-page">
      {(error || loadError) && (
        <div className="admin-message error" role="alert">
          {error || loadError}
        </div>
      )}
      {notice && (
        <div className="admin-message" role="status">
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            <X size={15} />
          </button>
        </div>
      )}
      {!data ? (
        <p className="admin-empty">正在读取管理信息…</p>
      ) : (
        <>
          <section className="admin-metrics" aria-label="站点概览" ref={metrics}>
            {[
              [Users, "注册玩家", data.stats.users, "含管理员账号"],
              [
                Radio,
                "当前在线",
                data.stats.online,
                "最近 60 秒内有连接或活动",
              ],
              [Activity, "进行中的房间", data.stats.playing, "真人与电脑对局"],
              [Layers3, "等待开局", data.stats.waiting, "朋友们正在入座"],
            ].map(([Icon, label, value, description], i) => {
              const I = Icon as typeof Users;
              return (
                <button type="button" key={i} onClick={() => metric(i)}>
                  <I size={22} />
                  <span>{label as string}</span>
                  <strong>{value as number}</strong>
                  <small>{description as string}</small>
                </button>
              );
            })}
          </section>
          {tab === "invites" && <InviteCodes />}
          {tab === "games" && (
            <section>
              <div className="admin-section-head">
                <div>
                  <h2>开放给朋友的游戏</h2>
                  <p>下架会隐藏入口、关闭等待房间；已经开始的对局可以继续。</p>
                </div>
                <RefreshButton onRefresh={refresh} />
              </div>
              <CategoryFilter
                value={gameCategory}
                onChange={setGameCategory}
                label="管理游戏分类"
              />
              <label className="game-search admin-game-search">
                搜索游戏
                <input
                  type="search"
                  aria-label="搜索管理游戏"
                  placeholder="输入游戏名称"
                  value={gameQuery}
                  onChange={(event) => setGameQuery(event.target.value)}
                />
              </label>
              {!visibleGames.length && (
                <p className="game-search-empty" role="status">
                  没有找到匹配的游戏，请换个名称搜索。
                </p>
              )}
              <GameSort
                games={data.games}
                visibleGames={visibleGames}
                busy={busy || orderSaving || !!savingGame}
                onMove={moveGame}
                onDragChange={onGameDrag}
              >
                {(game) => (
                  <>
                    <button
                      type="button"
                      className="outline"
                      data-game-config
                      aria-label={`${game.name}基础配置`}
                      disabled={orderSaving || busy}
                      onClick={() => {
                        setError("");
                        setConfiguredGameID(game.kind);
                      }}
                    >
                      <Settings2 size={16} />
                      基础配置
                    </button>
                    <button
                      className={game.enabled ? "outline" : "primary"}
                      disabled={orderSaving || busy}
                      onClick={() =>
                        setDecision({
                          title: `${game.enabled ? "下架" : "上架"} · ${game.name}`,
                          text: game.enabled
                            ? "等待开局的房间会关闭，用户不能新建、加入或再开一局。正在进行的对局及历史战绩保留。"
                            : "用户将在大厅看到这款游戏，并可正常创建、加入和开始对局。",
                          path: `/admin/games/${game.kind}`,
                          body: { enabled: !game.enabled },
                        })
                      }
                    >
                      {game.enabled ? <EyeOff size={16} /> : <Eye size={16} />}
                      {game.enabled ? "下架" : "上架"}
                    </button>
                  </>
                )}
              </GameSort>
            </section>
          )}
          {tab === "wishes" && (
            <section>
              <div className="admin-section-head">
                <div>
                  <h2>游戏许愿审核</h2>
                  <p>
                    通过后，本地制作代理可以领取并推进状态；驳回时请写明原因，玩家会在「我的许愿」中看到。
                  </p>
                </div>
                <RefreshButton onRefresh={refresh} />
              </div>
              <div className="admin-wish-summary" role="status">
                <span>待审核 {data.wishStats.pending}</span>
                <span>已通过 {data.wishStats.approved}</span>
                <span>正在实现 {data.wishStats.in_progress}</span>
                <span>已实现 {data.wishStats.implemented}</span>
                <span>已驳回 {data.wishStats.rejected}</span>
              </div>
              <div
                className="admin-wish-filter"
                role="group"
                aria-label="筛选许愿状态"
              >
                {[
                  ["all", "全部"],
                  ["pending", "待审核"],
                  ["approved", "已通过"],
                  ["in_progress", "正在实现"],
                  ["implemented", "已实现"],
                  ["rejected", "已驳回"],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={wishFilter === value ? "active" : ""}
                    aria-pressed={wishFilter === value}
                    onClick={() => setWishFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="admin-wish-list">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">内容</th>
                      <th scope="col">提交者</th>
                      <th scope="col">状态</th>
                      <th scope="col">提交时间</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredWishes.map((wish) => {
                      const chars = Array.from(
                        wish.text.replace(/\s+/gu, " ").trim(),
                      );
                      const preview =
                        chars.slice(0, 80).join("") +
                        (chars.length > 80 ? "…" : "");
                      return (
                        <tr className="admin-wish-card" key={wish.id}>
                          <td className="admin-wish-content">
                            <p className="admin-wish-preview">{preview}</p>
                          </td>
                          <td className="admin-wish-author">{wish.userName}</td>
                          <td className="admin-wish-state">
                            <WishStatus wish={wish} />
                          </td>
                          <td className="admin-wish-created">
                            <time
                              dateTime={new Date(
                                wish.createdAt * 1000,
                              ).toISOString()}
                            >
                              {date(wish.createdAt)}
                            </time>
                          </td>
                          <td className="admin-wish-view">
                            <button
                              className="outline"
                              data-admin-wish-view
                              aria-label={`查看 ${wish.userName} 的许愿详情`}
                              onClick={() => setWishDetailID(wish.id)}
                            >
                              查看详情
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {wishDetail && (
                <Modal
                  title="许愿详情"
                  className="admin-wish-detail"
                  onClose={() => setWishDetailID(undefined)}
                >
                  <header>
                    <WishStatus wish={wishDetail} />
                    <small>
                      {wishDetail.userName} · {date(wishDetail.createdAt)}
                      {wishDetail.reviewedByName
                        ? ` · ${wishDetail.reviewedByName} 审核`
                        : ""}
                    </small>
                  </header>
                  <WishContent
                    key={wishDetail.id}
                    wish={wishDetail}
                    onSaved={refresh}
                  />
                  {wishDetail.imageUrl && (
                    <a
                      className="admin-wish-image"
                      href={wishDetail.imageUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="查看许愿参考图"
                    >
                      <img
                        src={wishDetail.imageUrl}
                        alt="许愿参考图"
                        loading="lazy"
                      />
                    </a>
                  )}
                  {!!wishDetail.questions?.length && (
                    <div className="admin-wish-qa">
                      <small>
                        AI 已追问 {wishDetail.questionCount} / 2 次
                        {wishDetail.needsAnswer ? " · 等待玩家回答" : ""}
                      </small>
                      {wishDetail.questions.map((question) => (
                        <div className="admin-wish-question" key={question.id}>
                          <p>
                            <b>AI 追问</b>
                            {question.question}
                          </p>
                          <p>
                            <b>玩家回答</b>
                            {question.answer || "尚未回答"}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                  {wishDetail.note && (
                    <div className="admin-wish-note">
                      审核备注：{wishDetail.note}
                    </div>
                  )}
                  <div className="admin-wish-actions">
                    {(wishDetail.status === "pending" ||
                      wishDetail.status === "rejected") && (
                      <button
                        className="primary"
                        onClick={() =>
                          setDecision({
                            title: `通过许愿 · ${wishDetail.userName}`,
                            text: "通过后，这条许愿会出现在本地代理的「已通过」列表中。可以附上排期或实现说明。",
                            path: `/admin/wishes/${wishDetail.id}`,
                            body: { action: "approve" },
                            note: true,
                          })
                        }
                      >
                        <Check size={16} />
                        {wishDetail.status === "rejected" ? "重新通过" : "通过"}
                      </button>
                    )}
                    {wishDetail.status === "approved" && (
                      <button
                        className="primary"
                        onClick={() =>
                          setDecision({
                            title: `开始实现 · ${wishDetail.userName}`,
                            text: "标记为「正在实现」，本地代理可以据此识别并避免重复开工。",
                            path: `/admin/wishes/${wishDetail.id}`,
                            body: { action: "start" },
                            note: true,
                          })
                        }
                      >
                        <Hammer size={16} />
                        开始实现
                      </button>
                    )}
                    {wishDetail.status === "in_progress" && (
                      <button
                        className="primary"
                        onClick={() =>
                          setDecision({
                            title: `标记已实现 · ${wishDetail.userName}`,
                            text: "标记为「已实现」，本地代理和玩家都会看到最终状态。",
                            path: `/admin/wishes/${wishDetail.id}`,
                            body: { action: "implement" },
                            note: true,
                          })
                        }
                      >
                        <Trophy size={16} />
                        标记已实现
                      </button>
                    )}
                    {(wishDetail.status === "pending" ||
                      wishDetail.status === "approved" ||
                      wishDetail.status === "in_progress") && (
                      <button
                        className="outline danger"
                        onClick={() =>
                          setDecision({
                            title: `驳回许愿 · ${wishDetail.userName}`,
                            text: "请写下驳回原因，玩家会在自己的许愿记录中看到。之后仍可重新通过。",
                            path: `/admin/wishes/${wishDetail.id}`,
                            body: { action: "reject" },
                            note: true,
                          })
                        }
                      >
                        <XCircle size={16} />
                        驳回
                      </button>
                    )}
                  </div>
                </Modal>
              )}
              {!filteredWishes.length && (
                <p className="admin-empty">
                  没有符合条件的许愿。切换筛选或等待玩家提交。
                </p>
              )}
            </section>
          )}
          {tab === "users" && (
            <section>
              <div className="admin-section-head">
                <div>
                  <h2>用户管理</h2>
                </div>
                <RefreshButton onRefresh={refresh} />
              </div>
              <div className="admin-filter">
                <label className="admin-search">
                  <Search size={17} />
                  <input
                    aria-label="搜索玩家昵称"
                    placeholder="搜索玩家昵称"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={onlineOnly}
                    onChange={(e) => setOnlineOnly(e.target.checked)}
                  />
                  只看在线 <b>{data.stats.online}</b>
                </label>
              </div>
              <div className="admin-user-list">
                {filtered.map((u) => {
                  const protectedUser =
                    u.role === "superadmin" ||
                    u.id === user.id ||
                    (u.role === "admin" && user.role !== "superadmin");
                  return (
                    <article className="admin-user-card" key={u.id}>
                      <div className="admin-user-name">
                        <span className="admin-avatar">{u.name[0]}</span>
                        <div>
                          <h3>
                            <PlayerName user={u} />
                            <span
                              className={`admin-badge ${u.disabled ? "red" : u.role !== "player" ? "gold" : "gray"}`}
                            >
                              {u.disabled ? "已停用" : roles[u.role]}
                            </span>
                          </h3>
                          <p>
                            <span
                              className={`admin-presence ${u.online ? "is-online" : ""}`}
                            />
                            {u.online ? "在线" : "离线"}
                            {u.activity !== "离线" && ` · ${u.activity}`}
                            {u.connections > 1
                              ? ` · ${u.connections} 个连接`
                              : ""}
                            {u.roomGameName ? ` · ${u.roomGameName}` : ""}
                            {u.roomId ? ` · ${u.roomId.toUpperCase()}` : ""}
                          </p>
                        </div>
                      </div>
                      <div className="admin-user-times">
                        <span>
                          最后活跃 <UserTime value={u.lastSeen} />
                        </span>
                        <span>
                          注册时间 <UserTime value={u.createdAt} />
                        </span>
                        <div className="admin-user-invite">
                          <span>注册邀请码</span>
                          {u.inviteCode ? (
                            <code>{u.inviteCode}</code>
                          ) : (
                            <span>历史未记录</span>
                          )}
                        </div>
                      </div>
                      <div className="admin-user-ips">
                        <span>
                          注册 IP <b>{u.registeredIP || "暂无记录"}</b>
                        </span>
                        <span>
                          最近登录 IP <b>{u.lastLoginIP || "暂无记录"}</b>
                        </span>
                      </div>
                      <div className="admin-user-actions">
                        <button
                          className="outline"
                          onClick={() => setActivityUser(u)}
                        >
                          查看动态
                        </button>
                        {protectedUser ? (
                          <span className="admin-protected">
                            <LockKeyhole size={15} />
                            {u.role === "superadmin"
                              ? "永久账号保护"
                              : u.id === user.id
                                ? "当前登录账号"
                                : "需永久管理员操作"}
                          </span>
                        ) : (
                          <>
                            <button
                              className="subtle"
                              onClick={() =>
                                manage(u, u.disabled ? "enable" : "disable")
                              }
                            >
                              {u.disabled ? "恢复账号" : "停用账号"}
                            </button>
                            <button
                              className="subtle"
                              onClick={() => manage(u, "logout")}
                            >
                              强制退出
                            </button>
                            <button
                              className="subtle"
                              onClick={() => manage(u, "password")}
                            >
                              重置密码
                            </button>
                            {user.role === "superadmin" && (
                              <button
                                className="subtle"
                                onClick={() => manage(u, "role")}
                              >
                                {u.role === "admin"
                                  ? "移除管理权限"
                                  : "设为管理员"}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
                {!filtered.length && (
                  <p className="admin-empty">没有符合条件的玩家。</p>
                )}
              </div>
            </section>
          )}
          {tab === "rooms" && (
            <section>
              <div className="admin-room-views">
                <button
                  className={roomHistory ? "outline" : "primary"}
                  aria-pressed={!roomHistory}
                  onClick={() => setRoomHistory(false)}
                >
                  活动房间
                </button>
                <button
                  className={roomHistory ? "primary" : "outline"}
                  aria-pressed={roomHistory}
                  onClick={() => setRoomHistory(true)}
                >
                  历史房间
                </button>
              </div>
              {roomHistory ? (
                <RoomHistory games={data.games} />
              ) : (
                <>
                  <div className="admin-section-head">
                    <div>
                      <h2>所有活动房间</h2>
                      <p>
                        包括已下架游戏中尚未结束的房间。管理界面仅展示公开信息。
                      </p>
                    </div>
                    <RefreshButton onRefresh={refresh} />
                  </div>
                  <label className="admin-room-filter">
                    房间状态{" "}
                    <select
                      aria-label="房间状态"
                      value={roomFilter}
                      onChange={(e) => setRoomFilter(e.target.value)}
                    >
                      <option value="all">全部</option>
                      <option value="playing">进行中</option>
                      <option value="waiting">等待开局</option>
                    </select>
                  </label>
                  <div className="admin-room-grid">
                    {data.rooms
                      .filter(
                        (room) =>
                          roomFilter === "all" || room.status === roomFilter,
                      )
                      .map((room) => (
                        <article className="admin-room-card" key={room.id}>
                          <span className="admin-badge green">
                            {room.status === "playing" ? "进行中" : "等待开局"}
                          </span>
                          <h3>{room.name}</h3>
                          <p>
                            {data.games.find((g) => g.kind === room.kind)?.name}{" "}
                            · {room.id.toUpperCase()}
                          </p>
                          <div className="admin-room-seats">
                            {room.seats
                              .filter((p) => !p.left)
                              .map((p) => (
                                <span key={p.id}>
                                  {p.bot ? "🤖 " : ""}
                                  {p.name}
                                  {p.autoPlay ? " · 托管" : ""}
                                </span>
                              ))}
                          </div>
                          <small>
                            {room.seats.filter((p) => !p.left).length} /{" "}
                            {room.capacity} 人 · {room.spectatorCount || 0}{" "}
                            人观战
                          </small>
                          <div className="admin-room-actions">
                            {room.status === "playing" && (
                              <RoomToolButton
                                label="观战房间"
                                data-admin-watch={room.id}
                                disabled={busy}
                                onClick={() => void watchRoom(room.id)}
                              >
                                <Eye size={16} />
                              </RoomToolButton>
                            )}
                            <RoomToolButton
                              label="结束房间"
                              className="outline danger"
                              disabled={busy}
                              onClick={() =>
                                setDecision({
                                  title: `结束房间 · ${room.name}`,
                                  text: "此操作会立即关闭房间，终止当前比赛，本局不计胜负与积分。玩家之后可以离开或重新开局。",
                                  path: `/admin/rooms/${room.id}/close`,
                                  body: {},
                                })
                              }
                            >
                              <CircleStop size={16} />
                            </RoomToolButton>
                          </div>
                        </article>
                      ))}
                  </div>
                  {!data.rooms.some(
                    (room) =>
                      roomFilter === "all" || room.status === roomFilter,
                  ) && <p className="admin-empty">暂时没有活动房间。</p>}
                </>
              )}
            </section>
          )}
          {tab === "audit" && (
            <section>
              <div className="admin-section-head">
                <div>
                  <h2>管理操作记录</h2>
                  <p>记录操作人、时间与对象；不会记录密码内容。</p>
                </div>
                <RefreshButton onRefresh={() => audit()} />
              </div>
              <div className="admin-audit">
                {logs.map((log) => (
                  <article key={log.id}>
                    <span className="admin-audit-dot" />
                    <div>
                      <strong>{actions[log.action] || log.action}</strong>
                      <p>{log.detail}</p>
                      <small>
                        {log.actor} · {date(log.createdAt)} · IP：
                        {log.ip || "暂无记录"}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
              {more && (
                <button className="outline" onClick={() => void audit(true)}>
                  加载更早记录
                </button>
              )}
              {!logs.length && (
                <p className="admin-empty">暂无管理操作记录。</p>
              )}
            </section>
          )}
        </>
      )}
      {configuredGame && (
        <Modal
          title={`${configuredGame.name} · 基础配置`}
          className="admin-game-settings"
          dismissible={!savingGame}
          onClose={() => setConfiguredGameID("")}
        >
          <div className="admin-game-config">
            <span>开始后自动全屏</span>
            <button
              type="button"
              role="switch"
              aria-label={`${configuredGame.name}：开始后自动全屏`}
              aria-checked={configuredGame.config.autoFullscreen}
              aria-busy={savingGame === configuredGame.kind}
              disabled={!!savingGame}
              className="admin-game-config-switch"
              onClick={() => void saveGameConfig(configuredGame)}
            >
              {configuredGame.config.autoFullscreen ? "已开启" : "已关闭"}
            </button>
          </div>
          {error && (
            <p role="alert" className="admin-error">
              {error}
            </p>
          )}
        </Modal>
      )}
      {activityUser && (
        <UserActivity
          user={activityUser}
          onClose={() => setActivityUser(undefined)}
          onHistory={(target) => {
            setActivityUser(undefined);
            setHistoryTarget(target);
          }}
        />
      )}
      {historyTarget && data && (
        <Modal
          title={historyTarget.title ?? "历史房间"}
          onClose={() => setHistoryTarget(undefined)}
          className="admin-history-modal"
        >
          <RoomHistory
            games={data.games}
            initial={historyTarget}
            heading={false}
          />
        </Modal>
      )}
      {decision && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setDecision(undefined);
          }}
        >
          <div
            className="modal admin-confirm"
            role="dialog"
            aria-modal="true"
            aria-label={decision.title}
            ref={dialog}
          >
            <div className="modal-head">
              <h2>{decision.title}</h2>
              <button
                className="icon-button"
                disabled={busy}
                aria-label="关闭确认"
                onClick={() => setDecision(undefined)}
              >
                <X size={20} />
              </button>
            </div>
            <p>{decision.text}</p>
            {error && (
              <div className="admin-message error" role="alert">
                {error}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                void submit(
                  fields.get("password")?.toString(),
                  fields.get("note")?.toString(),
                );
              }}
            >
              {decision.password && (
                <ResetPasswordField key={decision.path} disabled={busy} />
              )}
              {decision.note && (
                <label>
                  审核备注（可选）
                  <textarea
                    name="note"
                    rows={3}
                    maxLength={500}
                    placeholder="写给玩家的说明或驳回原因"
                  />
                </label>
              )}
              <div className="admin-confirm-actions">
                <button
                  className="outline"
                  type="button"
                  disabled={busy}
                  onClick={() => setDecision(undefined)}
                >
                  取消
                </button>
                <button className="primary" disabled={busy}>
                  {busy ? "正在保存…" : "确认操作"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
  return (
    <div className="joyverse admin-shell">
      <LauncherNavigation
        label="管理分类"
        className="admin-tabs"
        items={navigation}
        active={tab}
        onSelect={(id) => {
          setTab(id);
          if (id === "rooms") setRoomFilter("all");
          scrollLauncher();
        }}
      >
        <div className="jv-social">
          <div>
            <span className="admin-identity">
              <ShieldCheck />
              {roles[user.role || "player"]}
            </span>
            <ReleaseVersionLink version={version} />
          </div>
        </div>
      </LauncherNavigation>
      <div className="jv-body">
        <header className="topbar jv-header admin-heading">
          <div className="admin-title">
            <button className="jv-back" onClick={onBack} aria-label="返回游戏" title="返回游戏">
              <ChevronLeft />
              <span>返回游戏</span>
            </button>
            <h1>管理后台</h1>
          </div>
          {tools}
        </header>
        {content}
      </div>
    </div>
  );
}
