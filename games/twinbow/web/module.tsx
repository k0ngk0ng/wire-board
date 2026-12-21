import { defineGame } from "../../../web/src/game-api/module";
import { Board } from "./Board";
import catalog from "./catalog";
import type { View } from "./types";
import "./style.css";

export default defineGame<View>({
  ...catalog,
  Board,
  PlayerSummary: ({ data, seat }) => (
    <span className="twinbow-summary">{data.counts[seat]} 张</span>
  ),
  Rules: () => (
    <div>
      <p>
        2～6 人各自为战，可添加电脑。准备后由房主开始，每人 7
        张，随机一人先出。先出完手牌的人获胜，其余按剩牌从少到多排名。
      </p>
      <p>
        <b>接牌</b>
        　先选手牌，再点亮起的左叠或右叠。颜色、数字或功能相同就能接。万色可以接任一叠，先选新颜色。日、月、星、山分别代表红、蓝、金、绿。
      </p>
      <p>
        <b>搭桥</b>
        　如果一张数字牌两边都能接，任选一边打出后再行动一次。功能牌不搭桥。
      </p>
      <p>
        <b>功能牌</b>
        　反向改变顺序，两人时等同跳过。跳过让下家停一轮。加二让下家摸两张并停一轮，不能叠加。最后一张也结算效果。
      </p>
      <p>
        <b>喊牌</b>　还剩两张时，点亮「最后一张」再出牌。忘喊会立即补摸两张。
      </p>
      <p>
        <b>摸牌</b>
        　无牌可接时摸一张，能接就打出这张或保留过牌，不能接会自动过牌。牌库用完会洗回两叠顶牌以外的弃牌。
      </p>
      <p>
        点击或轻触操作，也可以用方向键移动焦点、回车确认。每次决定限时 45
        秒，超时由电脑托管，可随时取消。
      </p>
    </div>
  ),
});
