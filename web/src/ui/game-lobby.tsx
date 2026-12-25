import { useRef, useState } from "react";
import { ArrowRight, Eye, Lock, Plus, Search, Users } from "lucide-react";
import { ModuleCover } from "../game-api/host";
import { gameModule, gameName, useGameRegistry } from "../game-api/registry";
import { Runtime } from "../game-api/runtime";
import { gameDefaultPlayers } from "../game-api/default-players";
import { PlayerName } from "../profiles";
import type { Room, State } from "../types";
import { SavedGames } from "./saved-games";
import { railMapNames } from "../../../games/rail/web/rail-expansions";
import { Modal } from "./board-host";

const statusName: Record<string, string> = {
  waiting: "等待入座",
  playing: "游戏中",
  finished: "已结算",
  closed: "已结束",
};

export function Lobby({
  kind,
  state,
  onCreate,
  onJoin,
  onWatch,
  busy,
  onResumeSave,
}: {
  state: Pick<State, "rooms" | "saves" | "availableGames">;
  kind: string;
  onCreate: (options?: unknown) => void | Promise<boolean | void>;
  onJoin: (r: Room) => void;
  onWatch: (r: Room) => void;
  busy: boolean;
  onResumeSave: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [configuring, setConfiguring] = useState(false);
  const [selectedOptions, setSelectedOptions] = useState<unknown>();
  const [creating, setCreating] = useState(false);
  const [creationError, setCreationError] = useState("");
  const creationPending = useRef(false);
  useGameRegistry();
  const game = gameModule(kind);
  const Options = game?.Options;
  const creationOptions = selectedOptions ?? game?.defaultOptions ?? {};
  const term = query.trim().toLowerCase();
  const filtered = !!term || status !== "all";
  const rooms = state.rooms
    .filter(
      (room) =>
        room.kind === kind &&
        (room.status === "waiting" || room.status === "playing") &&
        (status === "all" || room.status === status) &&
        (room.id + " " + room.name).toLowerCase().includes(term),
    )
    .sort((a, b) => b.updated - a.updated);
  const invited = new URLSearchParams(location.search).get("room");
  return (
    <section className="lobby" data-game-lobby={kind}>
      <div className="section-heading lobby-heading">
        <div className="jv-lobby-title">
          <ModuleCover kind={kind} mini />
          <div>
            <h1>{gameName(kind)}</h1>
            <span>游戏大厅</span>
          </div>
        </div>
        <button
          className="jv-primary lobby-create"
          disabled={busy || !state.availableGames.includes(kind)}
          onClick={() => {
            if (game?.configureOnCreate) {
              setSelectedOptions(undefined);
              setCreationError("");
              setConfiguring(true);
            } else void onCreate();
          }}
        >
          <Plus size={17} />
          创建房间
        </button>
      </div>
      <div className="jv-lobby-tools">
        <div className="jv-filters">
          {["all", "waiting", "playing"].map((id) => (
            <button
              key={id}
              aria-pressed={status === id}
              onClick={() => setStatus(id)}
            >
              {id === "all" ? "全部" : statusName[id]}
            </button>
          ))}
        </div>
        <label className="jv-search">
          <Search />
          <input
            aria-label="搜索房间"
            type="search"
            value={query}
            placeholder="房间名或房间号"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      <div className="jv-rooms">
        <section className="room-list" aria-label={gameName(kind) + "房间"}>
          <div className="room-results">
            <span role="status">{rooms.length} 个房间</span>
            <span className="live-dot">实时更新</span>
          </div>
          {rooms.length ? (
            <div className="room-table">
              <div className="table-label">
                <span>房间 / 游戏</span>
                <span>房间玩家</span>
                <span>状态</span>
                <span />
              </div>
              {rooms.map((r) => (
                <div
                  className={`room-row ${invited === r.id ? "invited" : ""}`}
                  key={r.id}
                >
                  <div className="room-title">
                    <span className="room-cover" aria-hidden="true">
                      <ModuleCover kind={r.kind} mini />
                    </span>
                    <div>
                      <h3>
                        {r.name}
                        {r.locked && <Lock size={13} />}
                      </h3>
                      <small>
                        {gameName(r.kind)}
                        {r.kind === "rail" &&
                          ` · ${railMapNames[r.railMap || "usa"]}`}{" "}
                        {r.kind === "sanguosha" &&
                          ` · ${r.sanguoshaOptions?.mode === "3v3" ? "3v3竞技" : r.sanguoshaOptions?.mode === "hegemony" ? "国战双将" : r.sanguoshaOptions?.deck === "military" ? "标准＋军争" : "身份局"}`}{" "}
                        · {r.id.toUpperCase()}
                        {invited === r.id ? " · 朋友邀请的房间" : ""}
                      </small>
                    </div>
                  </div>
                  <div className="seat-preview">
                    {r.seats.map((p) => (
                      <span className="avatar" key={p.id} title={p.name}>
                        <PlayerName user={p}>{p.name[0]}</PlayerName>
                      </span>
                    ))}
                    <small>
                      {r.seats.length} / {r.capacity}
                    </small>
                  </div>
                  <span className={`status ${r.status}`}>
                    {statusName[r.status]}
                  </span>
                  {r.status === "playing" ? (
                    <button
                      className="join-button"
                      disabled={busy}
                      onClick={() => onWatch(r)}
                    >
                      <Eye size={16} />
                      观战{r.spectatorCount ? ` · ${r.spectatorCount}` : ""}
                    </button>
                  ) : (
                    <button
                      className="join-button"
                      disabled={
                        busy ||
                        r.status !== "waiting" ||
                        r.seats.length >= r.capacity
                      }
                      onClick={() => onJoin(r)}
                    >
                      {r.status === "waiting"
                        ? r.seats.length >= r.capacity
                          ? "已满员"
                          : "加入房间"
                        : statusName[r.status]}
                      <ArrowRight size={16} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-room">
              <Users size={36} />
              <h3>{filtered ? "没有符合条件的房间" : "还没有房间"}</h3>
              {filtered && (
                <button
                  className="jv-secondary"
                  onClick={() => {
                    setQuery("");
                    setStatus("all");
                  }}
                >
                  清除筛选
                </button>
              )}
            </div>
          )}
        </section>
      </div>
      <SavedGames
        saves={(state.saves ?? []).filter((save) => save.kind === kind)}
        busy={busy}
        onResume={onResumeSave}
      />
      {configuring && game && (
        <Modal
          title={`创建${game.name}房间`}
          className="game-create-options"
          initialFocus={Options ? "select" : undefined}
          dismissible={!busy && !creating}
          onClose={() => setConfiguring(false)}
        >
          <Runtime kind={kind}>
            {Options ? (
              <form
                aria-busy={busy || creating}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (busy || creationPending.current) return;
                  creationPending.current = true;
                  setCreating(true);
                  setCreationError("");
                  void Promise.resolve()
                    .then(() => onCreate(creationOptions))
                    .then((success) => {
                      if (success !== false) setConfiguring(false);
                      else setCreationError("未能创建房间，请重试");
                    })
                    .catch((error) =>
                      setCreationError(
                        error instanceof Error
                          ? error.message
                          : "创建房间失败，请重试",
                      ),
                    )
                    .finally(() => {
                      creationPending.current = false;
                      setCreating(false);
                    });
                }}
              >
                <Options
                  value={creationOptions}
                  capacity={gameDefaultPlayers(game)}
                  onChange={setSelectedOptions}
                  disabled={busy || creating}
                />
                {creationError && <p role="alert">{creationError}</p>}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="outline"
                    disabled={busy || creating}
                    onClick={() => setConfiguring(false)}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    className="primary"
                    disabled={busy || creating}
                  >
                    {creating ? "正在创建…" : "创建房间"}
                  </button>
                </div>
              </form>
            ) : (
              <p role="alert">未找到房间设置</p>
            )}
          </Runtime>
        </Modal>
      )}
    </section>
  );
}
