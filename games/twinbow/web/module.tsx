import { defineGame } from "../../../web/src/game-api/module";
import { Board } from "./Board";
import catalog from "./catalog";
import type { View } from "./types";
import "./legacy.css";
import "./style.css";

export default defineGame<View>({
  ...catalog,
  Board,
  PlayerSummary: ({ data, seat }) => (
    <span className="uno-summary">
      {data.counts[seat]} 张
      {data.scores && <small> · {data.scores[seat]} 分</small>}
    </span>
  ),
  Rules: () => (
    <div>
      <p>
        经典 UNO，2～10 人，每人 7 张，使用 108
        张牌。每轮先出完者获得其他玩家手牌的总分，累计先到 500 分获胜。
      </p>
      <p>
        每回合出一张，与弃牌堆顶牌颜色、数字或功能相同即可。先点手牌，再确认出牌。可以主动摸一张，摸后只能出这张新牌或保留过牌；摸到不能出的牌自动过牌。
      </p>
      <p>
        反转改变顺序，跳过使下家停一回合，加二让下家摸两张并停一回合。双人反转等同跳过。罚牌不能叠加，没有抢牌或同数字连出。
      </p>
      <p>
        万能牌指定颜色，即使有同色牌也能出。万能加四只有手中没有当前颜色的牌时才合法；有同数字或功能牌仍可出加四。
      </p>
      <p>
        下家可以接受加四，或质疑出牌者。有同色牌时出加四属于冒险出牌。质疑成功时出牌者摸四张，质疑者继续自己的回合；失败时质疑者摸六张并跳过。质疑者可以查看出牌者当时的手牌。
      </p>
      <p>
        剩两张时点亮
        UNO，再出倒数第二张。漏喊后可以及时补喊；其他人在下家开始行动前抓到才罚摸两张。平台不会自动罚漏喊。
      </p>
      <p>
        起手翻出加二或跳过时，发牌者左手玩家受罚；翻出反转时由发牌者先出并逆向；起手万能由首位玩家选色，加四放回重翻。
      </p>
      <p>
        数字牌按牌面计分，反转、跳过和加二各 20 分，万能和万能加四各 50
        分。末张加二或加四先结算罚牌，再统计本轮分数，未到 500 分继续下一轮。
      </p>
      <p>
        牌库用完会保留顶牌，洗回其余弃牌。点击或触屏选牌，方向键导航，回车确认。每次决定限时
        45 秒，超时托管，可从平台取消。
      </p>
      <a
        href="https://service.mattel.com/instruction_sheets/W2085-Eng.pdf"
        target="_blank"
        rel="noreferrer"
      >
        Mattel 经典规则说明书
      </a>
    </div>
  ),
  ResultDetails: ({ data }) => (
    <div>
      {data.scores?.map((score, seat) => (
        <span key={seat}>
          {seat + 1} 号位 {score} 分　
        </span>
      ))}
    </div>
  ),
});
