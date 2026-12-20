import { useEffect, useRef, useState } from "react";
import { cooperativeOutcomeLabel } from "../ui/cooperative-rating";
import { RefreshButton } from "../ui/refresh-button";

export type HistoryTarget = {
  roomId?: string;
  userId?: string;
  kind?: string;
  title?: string;
};
type Entry = {
  id: string;
  roomId?: string;
  room: string;
  kind: string;
  gameName: string;
  status: string;
  ended: number;
  rated: boolean;
  unrated?: boolean;
  draw?: boolean;
  cooperative?: boolean;
  outcome?: string;
  players: {
    id: string;
    name: string;
    bot?: boolean;
    won: boolean;
    score?: number;
  }[];
};

function historyResult(entry: Entry) {
  if (entry.cooperative && entry.outcome) {
    const label = cooperativeOutcomeLabel(entry);
    switch (entry.outcome) {
      case "cleared":
        return { label, color: "green" };
      case "failed":
        return { label, color: "red" };
      case "expired":
        return { label: `${label} · 超时`, color: "red" };
      case "abandoned":
        return { label: `${label} · 放弃`, color: "red" };
      default:
        return { label, color: "gray" };
    }
  }
  if (entry.status === "closed") return { label: "已关闭", color: "gray" };
  if (entry.draw) return { label: "和局", color: "gold" };
  if (!entry.cooperative && entry.unrated && entry.players.length === 1)
    return { label: "单人练习", color: "gray" };
  if (!entry.cooperative && entry.players.some((p) => p.won))
    return {
      label: entry.rated ? "计分对局" : "不计积分",
      color: "gray",
      showWinners: true,
    };
  return { label: "胜负未记录", color: "gray" };
}

function HistoryCard({ entry }: { entry: Entry }) {
  const result = historyResult(entry);
  return (
    <article
      className="admin-room-card admin-history-card"
      data-admin-history-id={entry.id}
      data-admin-history-kind={entry.kind}
    >
      <header>
        <h3>{entry.gameName}</h3>
        <span className={`admin-badge ${result.color}`}>{result.label}</span>
      </header>
      <p>{entry.room}</p>
      <div className="admin-room-seats">
        {entry.players.map((p) => (
          <span
            key={p.id}
            className={result.showWinners && p.won ? "winner" : undefined}
          >
            {p.bot ? "🤖 " : ""}
            {p.name}
            {result.showWinners && (p.won ? " · 获胜" : " · 落败")}
            {p.score !== undefined ? ` · ${p.score} 分` : ""}
          </span>
        ))}
      </div>
      <div className="admin-history-identity">
        {entry.roomId && <small>房间 {entry.roomId.toUpperCase()}</small>}
        <small>对局 {entry.id.toUpperCase()}</small>
        <small>{new Date(entry.ended * 1000).toLocaleString("zh-CN")}</small>
      </div>
    </article>
  );
}

export function RoomHistory({
  games,
  initial = {},
  heading = true,
}: {
  games: { kind: string; name: string }[];
  initial?: HistoryTarget;
  heading?: boolean;
}) {
  const [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [kind, setKind] = useState(initial.kind ?? ""),
    [status, setStatus] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]),
    [cursor, setCursor] = useState(""),
    [more, setMore] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  async function load(append = false) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    if (!append) setEntries([]);
    const values = {
      q: search,
      kind,
      status,
      roomId: initial.roomId ?? "",
      userId: initial.userId ?? "",
      before: append ? cursor : "",
    };
    const params = new URLSearchParams(
      Object.entries(values).filter(([, v]) => v),
    );
    try {
      const response = await fetch(`/api/admin/rooms/history?${params}`, {
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "无法读取历史房间");
      if (controller.signal.aborted) return;
      setEntries((old) =>
        append
          ? [
              ...old,
              ...(data.entries as Entry[]).filter(
                (e) => !old.some((p) => p.id === e.id),
              ),
            ]
          : data.entries,
      );
      setCursor(data.nextBefore ?? "");
      setMore(data.hasMore);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError((e as Error).message);
        setEntries([]);
        setMore(false);
      }
    } finally {
      if (pending.current === controller) setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    return () => pending.current?.abort();
  }, [search, kind, status, initial.roomId, initial.userId]);
  return (
    <div className="admin-history" data-admin-room-history>
      <div className="admin-section-head">
        {heading && <h2>历史房间</h2>}
        <RefreshButton disabled={busy} onRefresh={() => load()} />
      </div>
      <div className="admin-history-filters">
        <label>
          搜索
          <input
            type="search"
            aria-label="搜索历史房间"
            placeholder="房间号、对局号、名称或玩家"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          游戏
          <select
            aria-label="历史房间游戏"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="">全部游戏</option>
            {games.map((g) => (
              <option key={g.kind} value={g.kind}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          状态
          <select
            aria-label="历史房间状态"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">全部状态</option>
            <option value="finished">已结束</option>
            <option value="closed">已关闭</option>
          </select>
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="admin-room-grid">
        {entries.map((entry) => (
          <HistoryCard key={entry.id} entry={entry} />
        ))}
      </div>
      {!entries.length && !busy && !error && (
        <p className="admin-empty">暂无符合条件的已结束或已关闭对局。</p>
      )}
      {more && (
        <button className="outline" disabled={busy} onClick={() => load(true)}>
          加载更早房间
        </button>
      )}
    </div>
  );
}
