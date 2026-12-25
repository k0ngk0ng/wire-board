import { defineGame } from "../../../web/src/game-api/module";
import catalog from "./catalog";
import { drawRiftPreview } from "./rift";
import {
  assetPath,
  houses,
  clans,
  battlefields,
  dimensions,
  type MapId,
  type View,
  type Options,
} from "./state";
import { Board, battleAssets } from "./Board";
import "./style.css";

export default defineGame<View, Options>({
  ...catalog,
  asyncBoard: true,
  assetLoading: "board",
  defaultOptions: {
    houses: [...houses],
    edition: "remastered",
    map: "rift",
    economy: "md",
  },
  resources: battleAssets,
  Board,
  preparationOwnsOptions: true,
  WaitingSeats: ({
    assets,
    room,
    options,
    host,
    busy,
    prepare,
    renderSeat,
  }) => (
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
          采矿节奏
          <select
            aria-label="采矿节奏"
            data-dune-economy=""
            value={options.economy ?? "md"}
            disabled={!host || busy || !!room.spectating}
            onChange={(e) =>
              prepare({ type: "economy", economy: e.target.value })
            }
          >
            <option value="md">原版</option>
            <option value="fast">快速</option>
          </select>
        </label>
      </div>
      <div role="group" aria-label="对战地图" className="dune-maps">
        {Object.entries(battlefields).map(([id, label], i) => (
          <button
            type="button"
            key={id}
            aria-pressed={
              (options.map === "skirmish"
                ? "arrakis8"
                : (options.map ?? "rift")) === id
            }
            data-dune-map={id}
            disabled={!host || busy || !!room.spectating}
            onClick={() => {
              if (id !== options.map) prepare({ type: "map", map: id });
            }}
          >
            <span className="dune-map-preview">
              {id === "rift" ? (
                <canvas
                  width="128"
                  height="128"
                  ref={drawRiftPreview}
                  aria-hidden="true"
                />
              ) : (
                <img
                  src={assetPath(assets, "/dune2/maps.webp")}
                  alt=""
                  style={{ left: -(i - 1) * 100 + "%" }}
                />
              )}
            </span>
            <span>{label}</span>
            <small>
              {dimensions(id as MapId).width} × {dimensions(id as MapId).height}
            </small>
          </button>
        ))}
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
        人即时自由对战。准备时选择家族，房主可为电脑选择。房主可在经典版和重制版之间切换，默认重制版，两个版本共用同一套对战规则。新房间默认选择
        128 × 128 的裂谷沙海。房主也可改选三张 64 × 64
        地图，所有家族都能参加。最后保有建造厂或基地车的家族获胜。失去二者即出局。
      </p>
      <ol>
        <li>
          建造厂默认生产四格地基组，按 2 × 2
          放置。绿色格可铺，红色格跳过。至少一格可铺且与己方基地相邻时消耗一组。需要补空位时选择单格地基。
        </li>
        <li>
          开局只有一座建造厂和 2,000
          资金。先造风力发电站，再建精炼厂。每座精炼厂落成后，运输机会送来一辆采集车，出厂后自动寻找香料。额外采集车只能在车辆工厂生产，每辆
          300。选中采集车后，左键点橙色矿区可改采集点，点己方精炼厂可回厂。满载后回厂，进入右侧卸料位才会增加资金。每车最多
          100 单位，每单位换 7
          资金。房主可选原版或快速采矿节奏。看见沙浪靠近时，尽快把地面部队撤到岩地上。
        </li>
        <li>
          点选建造厂，再点建筑或右上图标打开生产面板。选择建筑后先生产，等进度条结束，在紧邻己方建筑或地基的岩地上确认。绿纹可以放置，红纹代表位置无效。完全没铺地基的建筑只有一半耐久。选中风力发电站，右上图标下第一条是耐久，第二条蓝条显示全基地用电比例，下方数字为用电量／发电量。维修风力发电站可恢复供电，原版节奏下维修精炼厂可加快卸料。电力不足会减慢生产并使防御塔与王宫停机。
        </li>
        <li>
          全科技无需闯关。车辆工厂（Vehicle）同时生产轻型和重型车辆。建好前哨站后可生产坦克、建高科工厂，再解锁家族专属装甲。工厂半血时生产耗时约加倍，维修期间暂停生产。建星际港后可修建王宫。再次选择生产建筑可订购单位。面板顶部
          EXIT 返回，FIX 维修，STOP
          撤单。右上第二个图标可以快速生产或重新放置。基地车开到空地可展开。
        </li>
        <li>
          厄崔迪拥有声波坦克和弗雷曼援军，哈肯尼拥有毁灭者和死亡之手，奥多斯拥有掠夺者、偏离者和破坏者。偏离者有机会暂时控制敌方部队，移动、开火和受击会缩短控制时间。王宫就绪后点右上第二个图标，再点战场目标。死亡之手可能偏离目标。弗雷曼援军从随机位置出发，需预留五个兵位。王宫发动后先锁定再蓄能，断电会暂停蓄能。
        </li>
        <li>
          导弹塔近距离改用炮弹。重装兵远射改用小火箭。炮弹会被山地和建筑拦截，火箭可能偏离，爆炸也会伤及友军。重炮轰击矿区会消耗香料。
        </li>
        <li>
          己方部队、视野内的敌军和敌方建筑上方显示血量。触屏或手柄选中单位后，再选地面移动或选敌军进攻。点右上头像打开部队指令，点生产面板右侧的圆形风口打开建筑指令。点资金或按
          O
          打开选项，可缩放、回到基地或投降。鼠标左键点选或拖框选部队，再用左键指定移动、采集或攻击目标。单击右键取消当前操作或选择。鼠标移到战场边缘自动平移。按住右键、中键或
          Alt
          加左键拖动平移，滚轮缩放。触屏轻点选择或下令，单指直接拖动平移，长按至出现小方框后拖动框选，双指缩放。小地图可拖动定位。方向键移动准星或选择菜单，回车或
          J 确认，K 或退格键取消，L 快捷生产或使用能力，B 建造，A
          选中作战部队，S 停止，空格回基地。
        </li>
        <li>可使用房间工具主动托管与接管，断线不会自动托管。</li>
      </ol>
    </div>
  ),
});
