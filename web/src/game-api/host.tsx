import { RoomSettings } from "../ui/room-settings";
import type { GameSetupFormProps } from "../ui/create-room";
import { useContext, useEffect, useState } from "react";
import { X, ArrowRight, Check, Clock, Crown, Plus } from "lucide-react";
import { AssetsContext } from "../ui/board-host";
import type { Act, Room } from "../types";
import "./host.css";
import type { GameAudioPort, GameClock, GameControllerBindings, PlayerGroup, SeatRenderer } from "./module";
import { PlayerName } from "../profiles";
import { gameModule, gameName } from "./registry";
import { GameViewportFit } from "./viewport-fit";
import { NetworkSignal } from "../ui/network-signal";
import { cooperativeRatingNotice } from "../ui/cooperative-rating";
import { GameMobilePlayNotice } from "../ui/game-mobile-play-notice";
import { NavigationController } from "../controllers/NavigationController";
import { formatPlayerCounts, gameDefaultPlayers } from "./default-players";

export function GameBoard({
  room,
  act,
  command,
  busy,
  assets,
  sound,
  audioEnabled,
  audio,
  clock,
  inputWindow,
  loadEvents,
}: {
  room: Room;
  act: Act;
  command: (type: string, extra?: Record<string, unknown>) => Promise<void>;
  busy: boolean;
  assets: string;
  sound: boolean;
  audioEnabled?: boolean;
  audio: GameAudioPort;
  clock: GameClock;
  inputWindow?: number;
  loadEvents?: Pick<
    import("./module").BoardProps,
    "onReady" | "onLoadProgress" | "onLoadError" | "loadSizes"
  >;
}) {
  const [controllerBindings, setControllerBindings] = useState<GameControllerBindings>();
  const module = gameModule(room.kind);
  if (!module) return <p role="alert">尚未安装此游戏的界面：{room.kind}</p>;
  const Board = module.Board;
  const board = (
    <Board
      {...loadEvents}
      room={room}
      data={room.game?.data}
      act={act}
      inputWindow={inputWindow}
      command={command}
      busy={busy}
      assets={assets}
      sound={sound}
      audioEnabled={audioEnabled}
      audio={audio}
      clock={clock}
      controllerBindings={controllerBindings}
    />
  );
  const fitted = module.viewportFit ? (
    <GameViewportFit enabled={!room.loading} aspect={module.viewportAspect}>
      {board}
    </GameViewportFit>
  ) : (
    board
  );
  return (
    <>
      <NavigationController
        gameId={room.kind}
        onProfileChange={setControllerBindings}
        userId={room.seats[room.you]?.id ?? ""}
        enabled={
          !busy &&
          !room.spectating &&
          room.you >= 0 &&
          !room.seats[room.you]?.autoPlay &&
          !room.seats[room.you]?.left
        }
      />
      {fitted}
      <GameMobilePlayNotice enabled={module.mobilePlayNotice} />
    </>
  );
}

export function ModuleCreate({
  kind,
  busy,
  onSubmit,
  draft,
  onDraftChange,
}: GameSetupFormProps) {
  const module = gameModule(kind)!;
  const [capacity, setCapacity] = useState(() => gameDefaultPlayers(module));
  const [options, setOptions] = useState<unknown>(module.defaultOptions ?? {});
  const Options = module.Options;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onSubmit({
          kind,
          capacity,
          options,
          name: form.get("name"),
          password: form.get("password"),
        });
      }}
    >
      <label>
        房间名称
        <input
          name="name"
          required
          maxLength={40}
          placeholder="例如：周五晚上的快乐"
          value={draft.name}
          disabled={busy}
          onChange={(e) => onDraftChange({ name: e.target.value })}
        />
      </label>
      <div className="form-grid">
        <label>
          座位上限
          <select
            aria-label="座位上限"
            value={capacity}
            disabled={busy}
            onChange={(e) => setCapacity(Number(e.target.value))}
          >
            {(
              module.playerCounts ??
              Array.from(
                { length: module.maxPlayers - module.minPlayers + 1 },
                (_, i) => module.minPlayers + i,
              )
            ).map((n) => (
              <option key={n} value={n}>
                {n} 人
              </option>
            ))}
          </select>
        </label>
        <label>
          房间密码
          <input
            name="password"
            value={draft.password}
            disabled={busy}
            onChange={(e) => onDraftChange({ password: e.target.value })}
            type="password"
            maxLength={72}
            placeholder="留空即可直接加入"
            autoComplete="off"
          />
        </label>
      </div>
      {Options && (
        <Options
          value={options}
          onChange={setOptions}
          capacity={capacity}
          disabled={busy}
        />
      )}
      <p className="muted small">
        {module.requiresFullTable
          ? `需要坐满 ${capacity} 人后开始。`
          : `至少 ${module.minPlayers} 个座位即可开始，不必坐满。`}
        {module.supportsBots && "一个人也可以在房间里添加电脑玩家体验。"}
      </p>
      <button className="primary wide" disabled={busy} type="submit">
        创建房间
        <ArrowRight size={18} />
      </button>
      {module.ratingPolicy === "coop_campaign_v1" && (
        <p className="muted small">
          {cooperativeRatingNotice(!!module.supportsBots)}
        </p>
      )}
    </form>
  );
}

export function ModuleWaiting({
  room,
  busy,
  host,
  command,
}: {
  room: Room;
  busy: boolean;
  host: boolean;
  command: (type: string, extra?: Record<string, unknown>) => void;
}) {
  const module = gameModule(room.kind)!;
  const assets = useContext(AssetsContext);
  const Preparation = module.Preparation;
  const WaitingSeatBadge = module.WaitingSeatBadge;
  const inOptions = module.WaitingSeats === "options" && !!module.Options;
  const WaitingSeats = module.WaitingSeats === "options" ? undefined : module.WaitingSeats;
  const Options = module.preparationOwnsOptions && (Preparation || WaitingSeats) ? undefined : module.Options;
  const options = room.options ?? module.defaultOptions ?? {};
  const startBlockReason = module.startBlockReason?.(room, options);
  const preparation = {
    room,
    options,
    host,
    busy,
    assets,
    prepare: (action: Record<string, unknown>) => command("prepare", { action }),
  };
  const renderSeat: SeatRenderer = (i, choices) => {
    const seat = room.seats[i];
    const avatarBg = seat
      ? (module.seatColor?.(i) ?? seatColors[i % seatColors.length])
      : undefined;
    return (
      <div key={i} data-waiting-seat={i} className={`waiting-seat ${seat ? "filled" : ""}${choices ? " waiting-seat-combined" : ""}`}>
        <span
          className="avatar"
          style={{
            background: avatarBg,
            color:
              avatarBg && module.seatColor
                ? compactAvatarInk(avatarBg)
                : undefined,
          }}
        >
          {seat ? seat.name[0] : <Plus size={22} />}
        </span>
        <h3>
          {seat ? <PlayerName user={seat} /> : "虚位以待"}
          {seat && choices && room.you === i && !room.spectating && <small className="waiting-self">你</small>}
          {seat?.id === room.host && <Crown size={14} />}{" "}
          {seat?.bot && <small className="bot-badge">AI</small>}
        </h3>
        <span className="waiting-seat-status">
          {seat
            ? seat.ready
              ? "✓ 已准备"
              : "等待准备"
            : "邀请一位朋友"}
        </span>
        {choices && <div className="waiting-seat-choices">{choices}</div>}
        {seat && WaitingSeatBadge && !choices && (
          <div className="waiting-seat-badge">
            <WaitingSeatBadge
              room={room}
              options={options}
              seat={i}
              assets={assets}
            />
          </div>
        )}
        {host && seat?.bot && (
          <button
            type="button"
            className="bot-remove"
            disabled={busy}
            aria-label={`移除${seat.name}`}
            title={`移除${seat.name}`}
            onClick={() => command("remove_bot", { target: seat.id })}
          >
            <X size={16} />
          </button>
        )}
      </div>
    );
  };
  return (
    <div className="waiting-layout">
      <div className="waiting-cover">
        <ModuleCover kind={room.kind} />
        <h2>{module.name}</h2>
        <p>{module.description}</p>
        <span className="tag">
          {formatPlayerCounts(module)} 人 ·{" "}
          {module.supportsBots
            ? "支持电脑与托管"
            : module.minPlayers === 1
              ? "单人或好友同玩"
              : "好友对局"}
        </span>
      </div>
      <div className="waiting-seats">
        <h2>
          {room.capacity === 1
            ? "准备好，就能开局。"
            : module.supportsBots
              ? "朋友或电脑，到齐就开局。"
              : "好友到齐，就能开局。"}
        </h2>
        <GameMobilePlayNotice enabled={module.mobilePlayNotice} />
        <RoomSettings
          room={room}
          host={host}
          busy={busy}
          command={command}
          optionsForCapacity={module.resizeOptions ? (capacity) => module.resizeOptions!(room.options ?? module.defaultOptions ?? {}, capacity) : undefined}
        >
          {Options && (
            <Options
              renderSeat={inOptions ? renderSeat : undefined}
              seatNames={inOptions ? room.seats.map(seat => seat.name) : undefined}
              value={options}
              onChange={(options) => command("room_settings", { capacity: room.capacity, options })}
              capacity={room.capacity}
              disabled={!host || room.spectating || busy}
            />
          )}
        </RoomSettings>
        {Preparation && <Preparation {...preparation} />}
        {inOptions ? null : WaitingSeats ? (
          <WaitingSeats {...preparation} renderSeat={renderSeat} />
        ) : (
          <div className="seats-grid">
            {Array.from({ length: room.capacity }, (_, i) => renderSeat(i))}
          </div>
        )}
        {module.ratingPolicy === "coop_campaign_v1" && (
          <p className="muted small">
            {cooperativeRatingNotice(!!module.supportsBots)}
          </p>
        )}
        {!room.spectating && (
          <div className="waiting-actions">
            {host && module.supportsBots && (
                <button
                  className="outline"
                  data-add-bot
                  disabled={busy || room.seats.length >= room.capacity}
                  onClick={() => command("add_bot")}
                >
                  添加电脑玩家
                </button>
              )}
            {module.maxPlayers > 1 && <button
              className={room.seats[room.you]?.ready ? "outline" : "primary"}
              disabled={busy}
              onClick={() => command("ready")}
            >
              {room.seats[room.you]?.ready ? "取消准备" : "我准备好了"}
              <Check size={18} />
            </button>}
            {host && (
              <button
                className="primary gold"
                disabled={
                  busy ||
                  !!startBlockReason ||
                  room.seats.length < module.minPlayers ||
                  (!!module.playerCounts &&
                    !module.playerCounts.includes(room.seats.length)) ||
                  room.seats.some((s) => !s.ready)
                }
                onClick={() => command("start")}
              >
                开始游戏
                <ArrowRight size={18} />
              </button>
            )}
          </div>
        )}
        <p className="muted small" role={startBlockReason ? "status" : undefined}>
          {startBlockReason ?? (room.spectating
            ? "等待玩家准备下一局。"
            : host
              ? module.supportsBots
                  ? "电脑自动准备。你准备好后即可开始，也可以继续邀请朋友。"
                  : room.capacity === 1
                    ? "准备好后即可开始。"
                    : "好友到齐并准备好后即可开始。"
              : "准备好后，等待房主开始游戏。")}
        </p>
      </div>
    </div>
  );
}
const seatColors = [
  "#b74134",
  "#2c75a7",
  "#c8981c",
  "#368161",
  "#8656a5",
  "#cb752c",
  "#4f8f7d",
  "#8a6f4d",
  "#6f7f9d",
  "#9a6a7d",
  "#4f8b83",
  "#8a783c",
];
function compactAvatarInk(background: string) {
  const rgb = [1, 3, 5]
    .map((index) => parseInt(background.slice(index, index + 2), 16) / 255)
    .map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    );
  const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
  return 1.05 / (luminance + 0.05) >= 4.5 ? "#fff" : "#000";
}

export function ModulePlayers({ room }: { room: Room }) {
  const assets = useContext(AssetsContext);
  const module = gameModule(room.kind),
    Summary = module?.PlayerSummary;
  const compact = module?.playerLayout?.density === "compact";
  const declared = module?.playerLayout?.groups?.(room, room.game?.data) ?? [];
  const ids = new Set<string>(),
    seats = new Set<number>();
  const valid =
    declared.length > 0 &&
    declared.every((group) => {
      if (!group.id || !group.label || ids.has(group.id) || !group.seats.length)
        return false;
      ids.add(group.id);
      return group.seats.every((seat) => {
        if (
          !Number.isInteger(seat) ||
          seat < 0 ||
          seat >= room.seats.length ||
          seats.has(seat)
        )
          return false;
        seats.add(seat);
        return true;
      });
    }) &&
    seats.size === room.seats.length;
  const groups: readonly PlayerGroup[] = valid ? declared : [];
  const player = (seat: Room["seats"][number], i: number) => {
    const status = room.game?.eliminated?.includes(i)
      ? "已出局"
      : seat.left
        ? "已离桌"
        : seat.autoPlay
          ? "托管中"
          : seat.bot
            ? "电脑"
            : (room.game?.attention ?? room.game?.actors)?.includes(i)
              ? "等待行动"
              : undefined;
    return (
      <div
        className={`player-panel ${(room.game?.attention ?? room.game?.actors)?.includes(i) ? "current" : ""}`}
        data-player-seat={i}
        key={seat.id}
      >
        <span
          className="avatar"
          style={{
            background: module?.seatColor?.(i) ?? seatColors[i % seatColors.length],
            color:
              compact || module?.seatColor
                ? compactAvatarInk(
                    module?.seatColor?.(i) ?? seatColors[i % seatColors.length],
                  )
                : undefined,
          }}
        >
          {seat.name[0]}
        </span>
        <div className="player-info">
          <strong>
            {compact ? (
              <>
                <PlayerName user={seat}>{seat.name}</PlayerName>
                {!seat.bot && seat.network && (
                  <NetworkSignal info={seat.network} name={seat.name} />
                )}
              </>
            ) : (
              <PlayerName user={seat} />
            )}
            {room.you === i && <small>你</small>}
            {compact && status && (
              <small className="player-state">{status}</small>
            )}
          </strong>
          {!compact && (
            <small>
              {room.game?.eliminated?.includes(i)
                ? "已出局"
                : seat.left
                  ? "已离桌"
                  : seat.autoPlay
                    ? "托管中"
                    : (room.game?.attention ?? room.game?.actors)?.includes(i)
                      ? "等待行动"
                      : "已入座"}
            </small>
          )}
        </div>
        {Summary && (
          <div className="player-extras">
            <Summary
              room={room}
              data={room.game?.data}
              seat={i}
              assets={assets}
            />
          </div>
        )}
      </div>
    );
  };
  return (
    <div
      className="players-strip module-players"
      data-player-density={compact ? "compact" : undefined}
      data-player-flow={module?.playerLayout?.flow}
      role={module?.playerLayout?.flow === "horizontal" ? "group" : undefined}
      tabIndex={module?.playerLayout?.flow === "horizontal" ? 0 : undefined}
      aria-label={
        module?.playerLayout?.flow === "horizontal" ? "玩家信息" : undefined
      }
      data-player-grouped={groups.length ? "true" : undefined}
    >
      {groups.length
        ? groups.map((group) => (
            <div
              key={group.id}
              className="module-player-group"
              data-player-group={group.id}
              role="group"
              aria-label={group.label}
            >
              <div className="module-player-group-members">
                {group.seats.map((i) => player(room.seats[i], i))}
              </div>
            </div>
          ))
        : room.seats.map((seat, i) =>
            compact ? (
              player(seat, i)
            ) : (
              <div
                className={`player-panel ${(room.game?.attention ?? room.game?.actors)?.includes(i) ? "current" : ""}`}
                data-player-seat={i}
                key={seat.id}
              >
                <span
                  className="avatar"
                  style={{
                    background:
                      module?.seatColor?.(i) ?? seatColors[i % seatColors.length],
                    color: module?.seatColor
                      ? compactAvatarInk(module.seatColor(i))
                      : undefined,
                  }}
                >
                  {seat.name[0]}
                </span>
                <div className="player-info">
                  <strong>
                    <PlayerName user={seat} />
                    {room.you === i && <small>你</small>}
                  </strong>
                  <small>
                    {room.game?.eliminated?.includes(i)
                      ? "已出局"
                      : seat.left
                        ? "已离桌"
                        : seat.autoPlay
                          ? "托管中"
                          : (
                                room.game?.attention ?? room.game?.actors
                              )?.includes(i)
                            ? "等待行动"
                            : "已入座"}
                  </small>
                </div>
                {Summary && (
                  <div className="player-extras">
                    <Summary
                      room={room}
                      data={room.game?.data}
                      seat={i}
                      assets={assets}
                    />
                  </div>
                )}
              </div>
            ),
          )}
    </div>
  );
}

export function ModuleTurn({
  room,
  serverNow,
  receivedAt,
}: {
  room: Room;
  serverNow: number;
  receivedAt: number;
}) {
  const [now, setNow] = useState(performance.now());
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(id);
  }, []);
  const remaining = Math.max(
    0,
    Math.ceil(
      ((room.turnDeadline || 0) - serverNow - Math.max(0, now - receivedAt)) /
        1000,
    ),
  );
  const hasClock =
    !!room.turnDeadline && !room.game?.finished && !room.game?.paused;
  const compact = gameModule(room.kind)?.viewportFit;
  return (
    <section
      className={`turn-card ${(room.game?.attention ?? room.game?.actors)?.includes(room.you) ? "mine" : ""}`}
      data-turn-density={compact ? "compact" : undefined}
    >
      {!compact && <span className="eyebrow">TURN · 行动提示</span>}
      <h3>
        {room.game?.finished
          ? "本局已结束"
          : room.game?.paused
            ? "对局已暂停"
            : (room.game?.attention ?? room.game?.actors)?.includes(room.you)
              ? "请行动"
              : room.game?.eliminated?.includes(room.you)
                ? compact
                  ? "你已出局"
                  : "你已出局，可以观战或离桌"
                : (room.game?.attention ?? room.game?.actors)?.length
                  ? "等待其他玩家"
                  : "对局进行中"}
      </h3>
      <div
        className={`turn-clock ${hasClock ? (remaining <= 20 ? "urgent" : "") : "turn-clock-placeholder"}`}
        aria-hidden={hasClock ? undefined : true}
      >
        <div className="clock-reading">
          <Clock size={20} />
          <time aria-label={`本回合剩余 ${remaining} 秒`}>
            {String(Math.floor(remaining / 60)).padStart(2, "0")}:
            {String(remaining % 60).padStart(2, "0")}
          </time>
          <span>超时自动托管</span>
        </div>
      </div>
    </section>
  );
}

export function ModuleRules({ kind }: { kind: string }) {
  const module = gameModule(kind);
  const Rules = module?.Rules;
  return Rules ? <Rules /> : <p>{module?.description || gameName(kind)}</p>;
}

export function ModuleCover({
  kind,
  mini = false,
}: {
  kind: string;
  mini?: boolean;
}) {
  const module = gameModule(kind)!;
  const Cover = module.Cover;
  const assets = useContext(AssetsContext);
  // AssetsContext remains available to game-owned cover components.
  return (
    <AssetsContext.Provider value={assets}>
      <div className={`cover ${kind} ${mini ? "mini" : ""}`} aria-hidden="true">
        {Cover ? <Cover /> : <strong>{module.name}</strong>}
      </div>
    </AssetsContext.Provider>
  );
}
