import { defineGame } from "../../../web/src/game-api/module";
import { Board } from "./Board";
import catalog from "./catalog";
import { gameResources } from "./media";
import { createRoomPresentation } from "./presentation";
import type { View } from "./types";
import "./style.css";

export default defineGame<View>({
  ...catalog,
  defaultOptions: {},
  asyncBoard: true,
  assetLoading: "board",
  fullscreenToolbarOverlay: true,
  resources: () => [],
  residentResources: () => gameResources(),
  createPresentation: () => createRoomPresentation(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches),
  Board,
  PlayerSummary: ({ data }) => <div className="rm-player-summary"><strong>{data.score} / {data.target}</strong><span>灵力 {data.spirit}</span></div>,
  Rules: () => <div>
    <p>单人目标挑战。创建房间后开始，在灵力耗尽前达到目标分数。成绩保留，不计竞技积分。</p>
    <p>与八方向任一相邻符石交换，每次消耗一点灵力。允许先移动布局。横向、纵向及两种斜向至少四颗同色符石成线即可消除。</p>
    <p>同色符石一次形成多条线可获得 Double、Triple 等奖励；下落再次消除形成 Combo。消除发光符石会恢复灵力，多重消除提高恢复量。</p>
    <p>鼠标或触屏拖动，或依次点击两颗符石。键盘方向键移动，Enter 选择或交换。Home、Page Up、End、Page Down 移向斜角，Escape 取消。HINT 提示可行操作。</p>
    <p>支持平台统一托管、观战、静音、全屏和保存续玩。真人连续十分钟没有有效操作时房间关闭。</p>
  </div>,
  ResultDetails: ({ data }) => <p>{data.phase === "won" ? "达到目标" : "灵力耗尽"} · {data.score} 分 · {data.moves} 次交换</p>,
});
