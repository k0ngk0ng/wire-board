import { defineGame } from "../../../web/src/game-api/module";
import catalog from "./catalog";
import { Board } from "./Board";
import type { NineballView, NineballOptions } from "./types";
import { gameResources, residentResources } from "./media";
import "./style.css";

function Rules() {
  return (
    <div className="nineball-rules">
      <p>
        两位玩家准备后由房主开局，第一席先手。也可以添加电脑。每次瞄准或摆球限时
        60 秒，超时由电脑托管，可随时取消托管。
      </p>
      <p>
        先碰台面上号码最小的球。合法进球后继续出杆，未进球则换人。只要先碰对球，就可以借球打进
        9 号球获胜。
      </p>
      <p>
        母球落袋、没碰到目标球或先碰错球均算犯规，对手获得自由球。犯规时打进 9
        号球，判对手获胜。
      </p>
      <p>
        点按或拖动球桌瞄准，滑动力度条，选择「出杆」。自由球时在空位预览母球，再选择「放置母球」。
      </p>
      <p>
        聚焦球桌后，左右调整角度，上下调整力度。自由球时用方向键移动母球。默认按
        Enter 确认，Q、E 微调角度。键盘与手柄可在控制器设置中改键。
      </p>
    </div>
  );
}

export default defineGame<NineballView, NineballOptions>({
  ...catalog,
  resources: gameResources,
  residentResources,
  Board,
  Rules,
});
