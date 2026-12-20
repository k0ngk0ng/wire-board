import { useCallback, useEffect, useRef, useState } from "react";
import {
  Search,
  Users,
  UserPlus,
  UserMinus,
  RefreshCw,
  Inbox,
} from "lucide-react";
import { gameName } from "../game-api/registry";
import type { Room, User } from "../types";
import { api, Modal } from "./board-host";
import "./friends.css";

export type Friend = Pick<User, "id" | "name"> & {
  relationship: "incoming" | "outgoing" | "friends";
  online?: boolean;
};
export type FriendTab = "list" | "requests" | "add";
type Person = Pick<User, "id" | "name">;

export function playingFriends(rooms: Room[]) {
  const playing = new Map<string, string>();
  for (const room of rooms) {
    if (room.status === "playing")
      for (const seat of room.seats)
        if (!seat.bot && !seat.left) playing.set(seat.id, gameName(room.kind));
  }
  return playing;
}

export function useFriends(
  account: string | undefined,
  open: boolean,
  inRoom: boolean,
) {
  const [records, setRecords] = useState<Friend[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    if (!account) return;
    const current = ++revision.current;
    setLoading(true);
    try {
      const result = await api("/friends");
      if (current === revision.current) {
        setRecords(result.friends ?? []);
        setError("");
      }
    } catch (reason) {
      if (current === revision.current)
        setError(reason instanceof Error ? reason.message : "无法读取好友列表");
    } finally {
      if (current === revision.current) setLoading(false);
    }
  }, [account]);
  useEffect(() => {
    setRecords([]);
    setError("");
    return () => {
      revision.current++;
    };
  }, [account]);
  useEffect(() => {
    if (!account || (inRoom && !open)) return;
    const reload = () => {
      if (!document.hidden) void refresh();
    };
    reload();
    const timer = window.setInterval(reload, open ? 12000 : 60000);
    window.addEventListener("focus", reload);
    return () => {
      revision.current++;
      clearInterval(timer);
      window.removeEventListener("focus", reload);
    };
  }, [account, inRoom, open, refresh]);
  return { records, loading, refresh, error };
}

export function FriendsPanel({
  initial,
  self,
  rooms,
  data,
  hide,
  onClose,
  onProfile,
}: {
  initial: FriendTab;
  self: User;
  rooms: Room[];
  data: ReturnType<typeof useFriends>;
  hide: boolean;
  onClose: () => void;
  onProfile: (id: string) => void;
}) {
  const { records, refresh, loading, error } = data;
  const [tab, setTab] = useState(initial);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState("");
  const locked = useRef(false);
  const run = async (fn: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      await fn();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "操作失败，请重试");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const action = (id: string, command: "request" | "accept" | "remove") =>
    void run(async () => {
      try {
        await api("/players/" + id + "/friend", { action: command });
        setConfirm("");
      } finally {
        await refresh();
      }
    });
  if (hide) return null;
  const received = records.filter((item) => item.relationship === "incoming");
  const sent = records.filter((item) => item.relationship === "outgoing");
  const friends = records.filter((item) => item.relationship === "friends");
  const term = query.trim().toLowerCase();
  const visible = friends.filter((friend) =>
    friend.name.toLowerCase().includes(term),
  );
  const playing = playingFriends(rooms);
  const select = (value: FriendTab) => {
    setTab(value);
    setQuery("");
    setResults(undefined);
    setMessage("");
    setConfirm("");
  };
  const group = (title: string, people: Person[]) =>
    people.length > 0 && (
      <section className="friend-group" key={title}>
        <h3>
          {title}
          <span>{people.length}</span>
        </h3>
        {people.map((person) => {
          const entry = records.find((friend) => friend.id === person.id);
          const relation = entry?.relationship;
          const online = relation === "friends" && !!entry?.online;
          const game = online ? playing.get(person.id) : undefined;
          return (
            <div
              className="friend-row"
              key={person.id}
              data-friend-online={online}
              data-friend-request={relation === "incoming" ? "" : undefined}
              data-playing={game}
            >
              <button
                className="friend-summary"
                aria-label={"查看" + person.name + "的资料"}
                onClick={() => onProfile(person.id)}
              >
                <span className="friend-avatar">
                  {Array.from(person.name)[0]}
                </span>
                <span>
                  <strong>{person.name}</strong>
                  {relation && (
                    <small>
                      {relation === "outgoing"
                        ? "已发送"
                        : relation === "incoming"
                          ? "请求加你为好友"
                          : game
                            ? "正在玩 " + game
                            : online
                              ? "在线"
                              : "离线"}
                    </small>
                  )}
                </span>
              </button>
              {confirm === person.id && relation === "friends" ? (
                <div className="friend-confirm">
                  <button disabled={busy} onClick={() => setConfirm("")}>
                    取消
                  </button>
                  <button
                    className="friend-danger"
                    disabled={busy}
                    onClick={() => action(person.id, "remove")}
                  >
                    确认移除
                  </button>
                </div>
              ) : (
                <>
                  {relation === "friends" && (
                    <button
                      aria-label={"移除" + person.name}
                      title="移除好友"
                      className="friend-remove"
                      disabled={busy}
                      onClick={() => setConfirm(person.id)}
                    >
                      <UserMinus size={17} />
                    </button>
                  )}
                  {relation === "incoming" && (
                    <button
                      disabled={busy}
                      className="friend-accept"
                      onClick={() => action(person.id, "accept")}
                    >
                      接受
                    </button>
                  )}
                  {relation === "incoming" || relation === "outgoing" ? (
                    <button
                      disabled={busy}
                      onClick={() => action(person.id, "remove")}
                    >
                      {relation === "incoming" ? "拒绝" : "撤回"}
                    </button>
                  ) : null}
                  {!relation && (
                    <button
                      disabled={busy}
                      className="friend-accept"
                      onClick={() => action(person.id, "request")}
                    >
                      发送申请
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
      </section>
    );
  const blank = (title: string) => (
    <div className="friends-blank">
      <Users size={32} />
      <p>{title}</p>
    </div>
  );
  return (
    <Modal
      title="好友列表"
      className="friends-panel"
      onClose={onClose}
      headerActions={
        <button
          aria-label="刷新好友"
          title="刷新好友"
          className="friend-refresh"
          disabled={busy || loading}
          onClick={() => void refresh()}
        >
          <RefreshCw size={17} />
        </button>
      }
    >
      <div className="friends-tabs">
        <button
          aria-label="我的好友"
          aria-pressed={tab === "list"}
          disabled={busy}
          onClick={() => select("list")}
        >
          <Users />
          好友
        </button>
        <button
          aria-label="好友申请"
          aria-pressed={tab === "requests"}
          disabled={busy}
          onClick={() => select("requests")}
        >
          <Inbox />
          申请{!!received.length && <b>{received.length}</b>}
        </button>
        <button
          aria-label="添加好友"
          aria-pressed={tab === "add"}
          disabled={busy}
          onClick={() => select("add")}
        >
          <UserPlus />
          添加
        </button>
      </div>
      {tab !== "requests" && (
        <form
          className="friend-search"
          onSubmit={(event) => {
            event.preventDefault();
            if (tab !== "add" || !term) return;
            void run(async () => {
              const data = await api(
                "/players?q=" + encodeURIComponent(query.trim()),
              );
              setResults(
                data.players.filter((player: Person) => player.id !== self.id),
              );
            });
          }}
        >
          <label>
            <Search size={17} />
            <input
              type="search"
              disabled={busy}
              aria-label={tab === "add" ? "搜索玩家昵称" : "筛选好友"}
              placeholder={tab === "add" ? "输入玩家昵称" : "搜索好友"}
              maxLength={30}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setResults(undefined);
                setMessage("");
                setConfirm("");
              }}
            />
          </label>
          {tab === "add" && (
            <button
              type="submit"
              disabled={busy || !term}
              aria-label="搜索玩家"
            >
              搜索
            </button>
          )}
        </form>
      )}
      {(message || error) && <p role="alert">{message || error}</p>}
      <div className="friends-scroll" key={tab}>
        {tab === "list" && (
          <>
            {group(
              "游戏中",
              visible.filter(
                (friend) => friend.online && playing.has(friend.id),
              ),
            )}
            {group(
              "在线",
              visible.filter(
                (friend) => friend.online && !playing.has(friend.id),
              ),
            )}
            {group(
              "离线",
              visible.filter((friend) => !friend.online),
            )}
            {!visible.length &&
              !error &&
              blank(
                loading
                  ? "正在读取好友…"
                  : term
                    ? "没有找到匹配的好友"
                    : "暂无好友",
              )}
          </>
        )}
        {tab === "requests" && (
          <>
            {group("收到的申请", received)}
            {group("发出的申请", sent)}
            {!received.length &&
              !sent.length &&
              !error &&
              blank(loading ? "正在读取申请…" : "暂无好友申请")}
          </>
        )}
        {tab === "add" &&
          (results?.length
            ? group("搜索结果", results)
            : results
              ? blank("没有找到匹配的玩家")
              : group("已发送", sent))}
      </div>
    </Modal>
  );
}
