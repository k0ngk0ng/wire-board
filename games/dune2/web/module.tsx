import { defineGame } from "../../../web/src/game-api/module";
import catalog from "./catalog";
import { houses, clans, battlefields, type View, type Options } from "./state";
import { Board, battleAssets } from "./Board";
import "./style.css";

export default defineGame<View, Options>({
  ...catalog,
  asyncBoard: true,
  assetLoading: "board",
  defaultOptions: {
    houses: [...houses],
    edition: "remastered",
    map: "skirmish",
  },
  resources: battleAssets,
  Board,
  preparationOwnsOptions: true,
  WaitingSeats: ({ room, options, host, busy, prepare, renderSeat }) => (
    <div>
      <div className="dune-settings">
        <label className="dune-version">
          游戏版本
          <select
            aria-label="游戏版本"
            data-dune-edition=""
            value={options.edition ?? "remastered"}
            disabled={!host || busy || !!room.spectating}
            onChange={(e) =>
              prepare({ type: "edition", edition: e.target.value })
            }
          >
            <option value="remastered">重制版</option>
            <option value="classic">经典版</option>
          </select>
        </label>
        <label className="dune-version">
          对战地图
          <select
            aria-label="对战地图"
            data-dune-map=""
            value={options.map ?? "skirmish"}
            disabled={!host || busy || !!room.spectating}
            onChange={(e) => prepare({ type: "map", map: e.target.value })}
          >
            {Object.entries(battlefields).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="seats-grid dune-roster">
        {Array.from({ length: room.capacity }, (_, seat) => {
          const player = room.seats[seat],
            current = options.houses?.[seat] ?? houses[seat];
          const enabled =
            !room.spectating &&
            !busy &&
            player &&
            (room.you === seat || (host && player.bot));
          return renderSeat(
            seat,
            player ? (
              <select
                data-dune-house=""
                aria-label={player.name + "的家族"}
                disabled={!enabled}
                value={current}
                onChange={(e) =>
                  prepare({ type: "house", seat, house: e.target.value })
                }
              >
                {houses.map((h) => (
                  <option key={h} value={h}>
                    {clans[h].name}
                  </option>
                ))}
              </select>
            ) : undefined,
          );
        })}
      </div>
    </div>
  ),
  PlayerSummary: ({ data, seat, room }) => {
    const p = data.players[seat];
    return p ? (
      <span className="dune-summary">
        {clans[p.house].name} ·{" "}
        {p.out
          ? "已淘汰"
          : room.you === seat || room.spectating
            ? "¤ " + p.credits
            : "作战中"}
      </span>
    ) : null;
  },
  Rules: () => (
    <div>
      <p>
        2～3
        人即时自由对战。准备时选择家族，房主可为电脑选择。房主可在经典版和重制版之间切换，默认重制版，两个版本共用同一套对战规则。房主可保留自由对战地图，也可选三张
        64 × 64
        原版战场。地图名标明共用该地形的家族和关卡，选图不限制家族。最后保有建造厂或基地车的家族获胜。失去二者即出局。
      </p>
      <ol>
        <li>
          开局已有电站、精炼厂、前哨站和采集车。采集车自动运送香料，点选它再点橙色矿区可改采集点。注意沙地中的沙虫。
        </li>
        <li>
          点选建造厂，再点建筑或右上图标打开生产面板。选择建筑后先生产，等进度条结束，在紧邻己方建筑或地基的岩地上确认。绿纹可以放置，红纹代表位置无效。无地基的建筑落成时损失部分耐久。电力不足会减慢生产并使防御塔与王宫停机。
        </li>
        <li>
          全科技无需闯关。轻工厂解锁重工厂，重工厂解锁高科工厂。建星际港后可修建王宫。再次选择生产建筑可订购单位。面板顶部
          EXIT 返回，FIX 维修，STOP
          撤单。右上第二个图标可以快速生产或重新放置。基地车开到空地可展开。
        </li>
        <li>
          厄崔迪拥有声波坦克和弗雷曼援军，哈肯尼拥有毁灭者和死亡之手，奥多斯拥有掠夺者、偏离者和破坏者。偏离者可暂时转化敌方车辆。王宫就绪后点右上第二个图标，再点战场目标。
        </li>
        <li>
          点选单位，再点地面移动或点敌军进攻。点右上头像打开部队指令，点生产面板右侧的圆形风口打开建筑指令。点资金或按
          O
          打开选项，可缩放、回到基地或投降。鼠标左键点选或拖框选择，右键移动、采集、攻击或取消选址。按住中键或
          Alt
          加左键拖动平移，滚轮缩放。触屏拖动平移，长按后拖动框选，双指缩放。小地图可拖动定位。方向键移动准星或选择菜单，回车或
          J 确认，K 取消，L 快捷生产或使用能力，B 建造，A 选中作战部队，S
          停止，空格回基地，Esc 取消。
        </li>
        <li>可使用房间工具主动托管与接管，断线不会自动托管。</li>
      </ol>
    </div>
  ),
});
