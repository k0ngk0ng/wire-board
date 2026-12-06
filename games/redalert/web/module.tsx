import { defineGame } from '../../../web/src/game-api/module';
import catalog from './catalog';
import { Board } from './Board';
import { residentResources } from './publication';
import { mergeStreamData, type NetworkView } from './client';
import { Options, resizeOptions, type RoomOptions } from './Options';

export default defineGame<NetworkView, RoomOptions>({ ...catalog, defaultOptions: resizeOptions({ factions: [], teams: [] }, 8), Options, resizeOptions, asyncBoard: true, streamInputOnly: true, mergeStreamData, assetLoading: 'board', resources: () => [], residentResources: (room, media, assets) => residentResources(assets), Board,
  PlayerSummary: ({ data, seat }) => <span className="ra-player-status">{data.l & (1 << seat) ? '作战中' : '已淘汰'}</span>,
  Rules: () => <div><p>2～8 个席位进行遭遇战，真人和电脑共用席位。8 席是房间上限，至少 2 名实际参与者全部准备并分属至少两队即可开始，空席不参战。默认使用最快速度。在房间内选择盟军或苏军；相同队号互为盟友，默认各自作战。摧毁其他队伍的全部作战力量，最后存活的队伍获胜，同队席位共享胜利。</p><ol><li>点击基地车选中，移到开阔的平地，再点击车身展开建造厂；依次建造发电厂、矿石精炼厂、兵营和战车工厂。采矿车自动采矿并把矿石送回精炼厂。</li><li>点击自己的单位选择，点击地面移动、点击敌军攻击。按住 Shift 拖动框选；手机长按后拖动框选，单指直接拖动平移。</li><li>滚轮、双指或键盘加减键缩放战场，空格或 Home 返回基地。建成雷达且电力充足后，概览图可拖动定位。点击「生产面板」或按 Tab 收起、展开原版侧栏；手机放置建筑时自动收起面板，双指轻点取消当前操作。</li><li>侧栏左列为建筑，右列为部队，底部箭头滚动。点击生产图标开始建造；完成的建筑再次点击后选择合法位置。图标右键先暂停、再次取消；原版 REPAIR、SELL 按钮切换维修、出售模式，再点击自己的建筑。</li><li>默认 S 停止，G 区域警戒，X 散开，R 维修，Y 出售；Ctrl 配合点击强制攻击，Alt 配合点击强制移动。Ctrl 加数字键保存编组，数字键选择编组，Shift 加数字键追加选择。特殊武器充能就绪后点击图标，再点击目标位置；超时空传送先选择己方或友军单位，再选择目的地；Esc 取消放置、模式或选择。方向键浏览地图中心目标，Enter 选择或确认，B 进入生产选择，Backspace 返回；操作方案可在平台统一控制器设置中修改。战争迷雾遮住未探索区域。</li><li>断线不自动托管，可使用平台的托管与取消托管；重连继续同一对局。电脑与真人使用相同规则。</li></ol><p>原生规则基于 GPLv3 的 Vanilla Conquer。完整来源与构建说明随项目提供。</p></div>,
});
