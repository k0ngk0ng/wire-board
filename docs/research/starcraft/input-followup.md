# 鼠标与目标操作补充

本轮按 Windows Brood War 1.16.1 Expansion 规则修正输入：普通左键和拖框选择，右键上下文命令，中键或右键拖动地图。小地图普通左键定位镜头，右键向已选部队下令，A/M/P 等点目标模式可以左键点小地图。Shift 连点保持当前目标模式并追加队列，松开 Shift 完成一次下令后恢复选择。

经典光标取自已登记公开仓库 `PinkySmile/MixRTS-StarcraftBroodwar` 的固定提交 `0da66718cbcffa7409112328d2b5cb35529a0111`，只读取普通 PNG。75 帧组成 17 种指针，源热点为 (63,63)，仅裁去透明边缘后统一放入 64 像素帧，热点平移至 (32,32)，编译逐像素检查没有丢失可见内容。保留来源动画顺序，当前显示节奏采用源清单 duration 5 对应 210 毫秒；未新增原版运行计时，不能宣称光标动画逐帧等价。来源摘要在 `build/cursor-inputs.json`，程序为 `build/cursor_graphics.py`。运行素材就绪前准备，交战时由已加载图像生成浏览器本地光标，不补下载。

建筑目标反馈改用 `selection-data.json` 中每个原版图像的选圈遮罩和垂直偏移。己方绿色、中立黄色、敌方红色；控制选圈与目标反馈可同时保留。矿物继续保留此前原版实测的 450 毫秒窗口；本轮没有把这个时长结论套到所有目标。桌面截图与选中同一建筑时的原图圈位置相互核对，删除按碰撞半径手画的目标椭圆。

实际伤害来源进入自由攻击的优先目标，但每帧重新检查敌我、可见性、空地武器、射程和存活。显式目标攻击、移动和采矿保持原指令；防守不追出射程，攻击移动终点和后续队列保持。对应规则通过普通命令、推进、实际 shot/hit、检查点恢复和摘要重演检查。完整电脑对局另确认了全图探索后的雷达复查问题：静止雷达站不再反复扫描自己附近的同一点，而按公开对手出生区和相邻扇区复查，优先未扫描或更久未扫描的位置。历史扫描按真实视野半径覆盖判断，不能只按中心精确相等判断；边界及相邻一个定点单位分别验证。计划只用公开出生点、公开败北状态及本席实际扫描记录，不读取隐藏对象。浏览器主机身份按全部实际规则源码生成，存储回滚保护代次升为 25。

正式房间的 iframe 自行接入公共 `protectGameControls`，覆盖主画布、小地图、头像、控制台与指令图标，取消原生菜单和拖动，不停止游戏事件传播。公共全屏改用网页内全屏，ESC 交给游戏取消目标模式，退出仍可用按钮或 F11。

可重复入口：`node games/starcraft/tests/input-e2e.mjs`、`node games/starcraft/tests/cursor-assets-e2e.mjs`、`node games/starcraft/tests/combat-e2e.mjs`、`node games/starcraft/tests/computer-scan-e2e.mjs`、`node games/starcraft/tests/room-browser-e2e.mjs`。本轮证据在 `.local/starcraft/validation/input-followup/` 与 `.local/starcraft/release/patch-v1.99.8/`；物理手机、完整原引擎逐帧一致和延期的千对象浏览器压力不在本轮通过声明中。
