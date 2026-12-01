import { defineGame } from "../../../web/src/game-api/module";
import { Board } from "./Board";
import catalog from "./catalog";
import { isReleaseAction } from "./input";
import { Options } from "./Options";
import { Rules } from "./Rules";
import { DEFAULT_OPTIONS, GAME_SPEED_NAMES, type GameOptions, type View } from "./types";

function possessionPercent(data: View, seat: number): number {
  const total = data.stats[0].possessionTicks + data.stats[1].possessionTicks;
  if (total <= 0) return 50;
  return Math.round((data.stats[seat].possessionTicks * 100) / total);
}

export default defineGame<View, GameOptions>({
  ...catalog,
  assetLoading: "board",
  asyncBoard: true,
  fullscreenToolbarOverlay: true,
  defaultOptions: DEFAULT_OPTIONS,
  Board,
  Options,
  Rules,
  isInputRelease: isReleaseAction,
  seatColor: seat => (seat === 0 ? "#53b9e4" : "#e76e62"),
  PlayerSummary: ({ room, data, seat }) => {
    const teamLabel = seat === 0 ? "蓝队" : "红队";
    const poss = possessionPercent(data, seat);
    const hasBall = data.ball.owner >= 0 && data.players[data.ball.owner]?.side === seat;
    return (
      <div className={`fb-player-summary fb-summary-${seat === 0 ? "home" : "away"}`}>
        <strong>
          {teamLabel} · {data.score[seat]} 球{seat === room.you ? " · 你" : ""}
        </strong>
        <span>
          射门 {data.stats[seat].shots} · 控球 {poss}%{hasBall ? " · 持球" : ""}
        </span>
      </div>
    );
  },
  ResultDetails: ({ room, data }) => (
    <div className="fb-result-details">
      <strong>
        {room.seats[0]?.name ?? "蓝队"} {data.score[0]} : {data.score[1]} {room.seats[1]?.name ?? "红队"}
      </strong>
      <p className="fb-result-meta">
        11v11 全场 · {GAME_SPEED_NAMES[data.options?.gameSpeed ?? 50]} ·{" "}
        {data.shootout
          ? `点球大战 ${data.shootout.goals[0]} : ${data.shootout.goals[1]}`
          : data.half === 3
            ? "金球加时"
            : "常规赛"}
      </p>
      <div className="fb-result-grid">
        {([0, 1] as const).map(side => (
          <section key={side} className={side === 0 ? "fb-res-home" : "fb-res-away"}>
            <h3>
              {side === 0 ? "蓝队" : "红队"} · {room.seats[side]?.name ?? `席位 ${side + 1}`}
            </h3>
            <div>射门 / 射正：{data.stats[side].shots} / {data.stats[side].shotsOnTarget}</div>
            <div>传球：{data.stats[side].passes} · 铲断：{data.stats[side].tackles}</div>
            <div>门将扑救：{data.stats[side].saves} · 控球：{possessionPercent(data, side)}%</div>
            <div>犯规：{data.stats[side].fouls} · 黄牌 {data.stats[side].yellowCards} / 红牌 {data.stats[side].redCards}</div>
          </section>
        ))}
      </div>
    </div>
  ),
});
