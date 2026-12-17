import type { Room } from "../types";
import { unratedDescription } from "./cooperative-rating";

export function ClosedRoomDescription({
  room,
}: {
  room: Pick<Room, "closeReason" | "result">;
}) {
  const { closeReason, result } = room;
  const inactive =
    "连续 10 分钟没有真人玩家操作，牌桌已自动关闭，未生成续玩存档。";
  if (result?.ratingPolicy === "coop_campaign_v1") {
    if (closeReason === "inactive" || result.outcome === "expired") {
      return (
        <p>
          {inactive}
          {result.rated ? "全队按失败结算。" : unratedDescription(result)}
        </p>
      );
    }
    return (
      <p>
        {result.rated
          ? "已放弃本次挑战，全队按失败结算。"
          : unratedDescription(result)}
      </p>
    );
  }
  switch (closeReason) {
    case "unpublished":
      return <p>等待中的牌桌已关闭，可以返回大厅选择其他游戏。</p>;
    case "admin":
      return <p>本局已中止，不计胜负与积分。</p>;
    case "waiting_timeout":
      return <p>未开始的房间连续 10 分钟无人操作，系统已自动关闭牌桌。</p>;
    case "inactive":
      return <p>{inactive}本局不计胜负与积分。</p>;
    default:
      return <p>休息一下，或者准备下一局。</p>;
  }
}
