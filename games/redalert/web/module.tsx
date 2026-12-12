import { defineGame } from '../../../web/src/game-api/module';
import catalog from './catalog';
import { Board } from './Board';
import { residentResources } from './publication';
import { mergeStreamData, type NetworkView } from './client';
import { Options, resizeOptions, type RoomOptions } from './Options';

export default defineGame<NetworkView, RoomOptions>({ ...catalog, WaitingSeats: "options", defaultOptions: resizeOptions({ factions: [], teams: [] }, 8), Options, resizeOptions, asyncBoard: true, streamInputOnly: true, mergeStreamData, assetLoading: 'board', resources: () => [], residentResources: (room, media, assets) => residentResources(assets), Board,
  PlayerSummary: ({ data, seat }) => <span className="ra-player-status">{data.l & (1 << seat) ? '作战中' : '已淘汰'}</span>,
  Rules: () => <div><p>2～8 个席位进行遭遇战，真人和电脑共用席位。8 席是房间上限，至少 2 名实际参与者全部准备并分属至少两队即可开始，空席不参战。默认使用最快速度。在房间内选择地图（含温带与雪地共 14 张官方经典八人图，其中 7 张为原版上限 126×126 大地图）、盟军或苏军以及队伍；相同队号互为盟友，默认各自作战。摧毁其他队伍的全部作战力量，最后存活的队伍获胜，同队席位共享胜利。</p><ol><li>点击基地车选中，移到开阔的平地，再点击车身展开建造厂；依次建造发电厂、矿石精炼厂、兵营和战车工厂。采矿车自动采矿并把矿石送回精炼厂。建筑只需在己方建造范围内且占地地形清晰即可放置，允许伸入未探索黑幕并在落成后揭开视野。</li><li>桌面端左键点击战场自动锁定鼠标并接管原版光标，按 Esc 解锁。左键点击单位选择，直接左键拖动框选（按住 Shift 追加选择），点击地面移动、点击敌军攻击；右键轻点取消或取消选中。</li><li>锁定鼠标后移至屏幕边缘按八个方向快速滚动战场，锁定状态下可直接点击原版侧栏与小地图；笔记本触摸板支持双指滑动平移地图、双指捏合缩放，鼠标滚轮或键盘加减键缩放战场，右键或中键拖动也可平移地图，空格或 Home 返回基地。手机与平板支持单指拖动平移、长按或点底部「框选」拖动框选、双指缩放、双指轻点取消，底部触控栏提供强制攻击、强制移动、停止、区域警戒、散开、追加选择、返回基地及 1～4 编组（长按存组、轻点选组），放置建筑时自动收起侧栏并预览落点绿红格。</li><li>侧栏左列为建筑，右列为部队，底部箭头滚动；进入战场默认展开生产面板，点击「生产面板」或按 Tab 可随时收起、展开原版侧栏。点击生产图标开始建造；完成的建筑再次点击后选择合法位置（逐格绿红提示）。建造或造兵期间右键图标暂停（HOLD），暂停后左键点击可恢复继续生产，再次右键取消并全额退费；触屏长按生产中、暂停中或待放建筑图标可直接取消并全额退费。原版 REPAIR、SELL 按钮切换维修、出售模式，再点击自己的建筑。建成雷达且电力充足后，概览图可拖动定位。</li><li>左上角「快捷键」按钮可随时查看当前生效的快捷键与键鼠说明，点击任意处或按 Esc 关闭。默认 S 停止，G 区域警戒，X 散开，R 维修，Y 出售；Ctrl 配合点击强制攻击，Alt 配合点击强制移动。Ctrl 加数字键保存编组，数字键选择编组，Shift 加数字键追加选择。特殊武器充能就绪后点击图标，再点击目标位置；超时空传送先选择己方或友军单位，再选择目的地；Esc 先解锁鼠标，未锁定时取消放置、模式或选择。方向键浏览地图中心目标，Enter 选择或确认，B 进入生产选择，Backspace 返回；操作方案可在平台统一控制器设置中修改。战争迷雾遮住未探索区域。</li><li>断线不自动托管，可使用平台的托管与取消托管；重连继续同一对局。电脑与真人使用相同规则。</li></ol><p>原生规则基于 GPLv3 的 Vanilla Conquer。完整来源与构建说明随项目提供。</p></div>,
});
