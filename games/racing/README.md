# 极品飞车

2～8 人的车后追逐视角竞速，支持真人、电脑和混合对战。游戏 ID 为 `racing`，沿用平台的大厅、两步创建、等待房间、玩家栏、托管和结算浮层。

## 赛道与车型

游戏提供六条赛道，均支持白天和夜间。新房间默认选择列表首项上海国际赛车场，白天、3 圈。上海国际赛车场由 Three.js 建模。法国乡间公路、海豚湾、凯尔特遗迹、金迪亚克公园、德国乡间公路以《极品飞车 4》PC 版为参考。可选 1～10 圈。新对局最长 20 分钟，首车冲线后其他车辆有 30 秒完赛。排名按实际过线时间，未完赛按有效沿线进度；没有有效进度时使用平台和局结果。

上海国际赛车场采用 5,451 米、16 弯的大奖赛路线。赛车在主直道错列发车，发车线位于黑白格计时线前约 190 米。首圈绕场后通过计时线，后续圈从该线起算。赛道有 18 块可撞倒的距离牌，维修区以护墙隔开。平面来源为 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)（ODbL），高度参考 OpenF1 公开数据，局部坡度和建筑为近似还原。[建模与资源生成](build/README.md#上海国际赛车场游戏资源)记录了尺寸依据、近似范围和验收入口。

电脑按所选车型的动力、制动和抓地能力规划配速，并用车辆物理预演转向。混合车型仍保留性能差异，收车期限不会为电脑额外延长。碰撞包含质量相关的冲量、偏心偏航、切向摩擦和双方冲击反馈；高速运动沿途检查车辆与护墙接触，持续贴墙会损失前进速度。高速越过坡顶或落差可以腾空，空中保留惯性并受重力作用，轮胎转向和制动在落地前不起作用；落地根据相对地面的垂直速度产生冲击减速。平路不会仅因车速高而起飞。

本轮回归场景与复现入口见 [驾驶物理回归](tests/dynamics-failures.md)。命名、目录和禁用写法由 `node games/racing/build/lint.mjs --self-test` 检查；登记范围见 `build/lint-rules.json`，不代表全仓库 lint。

在等待房间可选十六款车。原有的保时捷 911 Turbo、法拉利 550 Maranello、兰博基尼 Diablo SV、迈凯伦 F1 GTR、雪佛兰 Corvette、宝马 M5、捷豹 XKR 和奔驰 CLK GTR 保留原始几何、贴图、菜单图和动力参数。Model S Plaid、野马和威龙使用项目自制的 Three.js 曲面、轮圈、灯组和驾驶舱。三菱、保时捷敞篷、明锐旅行版、Model 3 和 AE86 使用玩家提供的模型，按部件重新配色并精简。房间只渲染所选车型的缩略图，不加载赛道。五款导入车型按车身部件保留曲面细节，远处车辆使用同一模型中的简化网格。玩家可为自己选择黑、白、银、红、蓝、黄、橙、绿、紫九种常用车漆，房主也能为电脑选色。默认跟随席位色。换车型保留已选车漆，开赛后车型与车漆固定。排名和地图保持席位色。

| 车型 | 传动 | 游戏内质量 | 标称极速 |
| --- | --- | --- | --- |
| 特斯拉 Model S Plaid | 单速四驱 | 2162 kg | 322 km/h |
| 福特 Mustang Dark Horse | 六挡后驱 | 1810 kg | 267 km/h |
| 布加迪威龙 Veyron Super Sport | 七挡四驱 | 1838 kg | 415 km/h |
| 三菱 Lancer Evolution X | 五挡四驱 | 1560 kg | 240 km/h |
| 保时捷 718 Spyder RS | 七挡后驱 | 1410 kg | 308 km/h |
| 斯柯达明锐 Octavia Combi | 七挡前驱 | 1282 kg | 229 km/h |
| 特斯拉 Model 3 | 单速后驱 | 1760 kg | 201 km/h |
| 丰田 Sprinter Trueno AE86 | 五挡后驱 | 970 kg | 180 km/h |

两款特斯拉静止时电机转速为零，起步不升挡，松开油门减速更明显。野马与威龙按车速自动换挡。威龙、Evo X 和 Spyder RS 的电脑驾驶会为入弯制动和横向抓地保留余量，车辆物理与手动驾驶相同。八款扩展车都使用平台连续音频通道，按转速和负载合成各自的动力声音。原版车仍按清单读取模型和录音。

五辆导入车各自保留原模型的方向盘和仪表台，按轮毂中心与盘面倾角设置转轴。Evo X 保留双表筒、原车标、按键、出风口和空调旋钮。Spyder RS 保留镂空轮辐、三联表、圆形风口与挡把。明锐原件只有盘圈、轮辐和台面轮廓，另补表盘、风口和中控。Model 3 的车速与挡位位于中控屏。AE86 沿用所给文件的左舵布局和方形仪表罩，补绘指针表及收音机。Model S Plaid 使用轭式方向盘和独立仪表屏，野马使用双联屏，威龙使用中央时速表和金属中控台。盘面、车标细节和屏幕由游戏绘制，速度、挡位、转速和赛道位置随本车状态刷新。

传动、尺寸和质量参考下列资料，动力曲线、抓地力和换挡响应按游戏手感调整。模型与音效均非厂商出品。

- `EVO10.max` 按尾标和车身识别为第十代 Lancer Evolution。五挡齿比参考[三菱技术资料](https://media.mitsubishicars.com/en-US/releases/2015-lancer-evolution-technical-and-mechanical-features)，质量与车身取[欧洲版 2.0 MIVEC 参数](https://www.auto-data.net/en/mitsubishi-lancer-evolution-x-2.0-mivec-295hp-s-awc-44881)。
- `GT4RS.obj` 有敞篷座舱和双驼峰后盖，按[保时捷 718 Spyder RS](https://newsroom.porsche.com/en/2023/products/porsche-718-spyder-rs-world-premiere-32257.html)识别，采用[七挡 PDK 参数](https://www.auto-data.net/en/porsche-718-spyder-982-rs-4.0-500hp-pdk-48554)。
- `SKD.obj` 车尾有 Škoda 和 Octavia 字样，车身为[明锐旅行版](https://www.skoda-storyboard.com/en/press-releases/the-perfect-everyday-companion-25-years-of-the-skoda-octavia-combi/)。外观不能确认发动机配置，游戏采用[第三代 1.8 TSI DSG 参数](https://www.auto-data.net/en/skoda-octavia-iii-combi-1.8-tsi-180hp-dsg-19281)。
- `Model3/3d66.com_20202186.max` 的文件名没有标注动力版本，选用[特斯拉中国 Model 3 后轮驱动版](https://www.tesla.cn/model3)的尺寸和质量。
- `AE86红色.max` 的红黑配色用于选车预览，按 Sprinter Trueno AE86 五挡后驱设定，质量、动力和限速采用游戏参数。

驾驶核心独立实现双轴轮胎力、转向建立与回正、制动、侧滑、坡度和自动挡，采用固定 20ms 规则步；输入与滤波后的驾驶状态分别保存。当前模型是基于原版参数的街机驾驶重建，未声称完整复现原版物理。电脑通过普通驾驶输入完成路线，提前制动并对真实障碍选择可通行侧，卡住时按正常操作倒车恢复。

## 操作

- W／↑：油门；S／↓：制动，停稳后继续按住约 0.3 秒进入倒车；A／D 或 ←／→：转向。倒车停稳后按油门恢复前进。
- 空格：手刹，降低侧向抓地并减速。
- C：循环近追车、远追车、引擎盖、原车驾驶舱。按住 B 向后看，松开恢复所选视角；H 按住鸣笛。
- F3 切换最大绘距，F5 显示或隐藏仪表，F7 开关真实后视镜，F11／F12 缩小／放大普通窗口的游戏视区，M 打开赛道地图。
- R：行驶中复位到当前位置附近的同层道路，等待 2 秒重新起步；不增加圈数，没有额外冷却。倒计时和复位保护期间显示原因。
- 转向逐渐建立并自动回正，高速弯道需要提前减速。四轮下方的实际地面材质决定附着，坡度影响受力；不按偏离道路的距离人为降速。键盘、鼠标、手柄与本地预测使用同一驾驶含义。
- 全部自动挡，不提供手动换挡。速度表显示实际挡位与发动机转速；Corvette 为 4 个前进挡，Diablo 与 XKR 为 5 挡，其余原版车型为 6 挡。单速电动车前进显示 D，倒车显示 R。
- 手机使用左右转向箭头、油门、刹车、手刹及后视按钮，可同时多指操作；左侧两箭头转向，右侧为刹车和油门，手刹作为小按钮放在右下边缘。油门按住加速、松开滑行，制动优先于油门，不提供自动加速。

赛道图通过统一弹窗打开，支持鼠标拖动、滚轮锚点缩放、触屏拖动／双指缩放及小地图连续定位。关闭地图回到驾驶键盘焦点。新对局由平台滚动到实时游戏区域一次，快照不会抢回用户的滚动位置。

失焦、隐藏、失去控制权和重连会清除旧按键；键盘自动重复不能在重连后重新踩油门。真人空闲不自动托管，手动托管和取消托管继续使用平台入口。

触屏按原生触点编号分别维护转向和踏板，每次触摸事件都核对当前仍在屏幕上的手指；丢失 pointer 松开通知时，也会释放已离开的触点。转向可在左右箭头间滑动，滑出后归零；松开一根手指保留其他手指、键盘和手柄的输入。比赛区域禁止文字选择、长按菜单和 iOS 触摸呼出，平台聊天等编辑控件保留正常选择。

## 画面与联机

主画面为 Three.js／WebGL 2 真三维追车场景，包含起伏道路、车身路面姿态、独立车轮、原生环境动画和转向惯性镜头。渲染器随赛车模块按需加载。三维画面初始化或贴图解码失败时保留重试，不会在白模场景上确认就绪；开局后的图形故障释放本地输入。旧存档仍使用其原有的透视兼容路径。

桌面速度和转速使用缩小的双圆表，贴右侧并与左下地图底边对齐。挡位用小号 `1、2…／R` 放在圆盘外，不遮刻度。窄屏使用紧凑的速度／转速／挡位数字，配合缩小的小地图优先保留驾驶视野；手机地图在左上、读数在右上，顶边对齐，横屏与后视镜使用独立避让布局。原车驾驶舱的方向盘随实际转角旋转，原转速针与速度针随车况变化；McLaren F1 GTR 与 Mercedes CLK GTR 原模型没有独立速度针。急刹、侧滑与手刹在实际铺装接触面留下逐轮胎印，正常直行不持续留印；胎印有容量与淡出期限。

道路与碰撞规则使用和场景相同的原始变换，并按精确几何摘要冻结；常规网络更新只发送几何引用与动态车况。自身使用有界短预测，驾驶视角中的其他车辆短推算，观众按同一时间轴插值高度、姿态与转向；客户端不决定圈数、名次或碰撞结果。旧版 `physics=0` 存档保留已保存的赛道几何、运动、进度和期限；旧五个路线 ID 只作为兼容入口，不计入当前六条赛道。

五条原版参考路线包含 302 件经原始属性核实的可撞毁物件，包括部分路牌和护栏。首次有效接触由服务端确认，播放原 TR02／TR03 一次性动作，之后车辆可通过；固定墙仍保留碰撞。破坏状态按比赛保存并同步，刷新或迟到观战不会重播旧动作。物件识别边界和数值验收见 [可撞毁物件说明](../../docs/research/racing-nfs/PROPS.md)。

普通移动和物理帧在内存中推进，每秒保存检查点，关键阶段立即保存。模型、贴图、声音按所选路线、时段与当前车型加载，显示真实读取大小，完成解码和首帧绘制后才确认就绪。正式资源绑定当前构建的不可变 CDN 目录；GLB 通过无损 gzip 传输。

原车发动机使用 46 个有原始循环标记的无损 FLAC 片段，由平台连续音频通道按转速与负载平滑调整音量和音调，再通过一个原生媒体元素输出。静音、失焦与离场由平台统一控制，不建立游戏私有播放器。源文件保持不变，解码播放副本处理最多 5 ms 接缝，声部在零音量时保留相位；机制和数字录音验证见 [连续音频核验](../../docs/research/racing-nfs/AUDIO-CONTINUITY.md)。新增内容的离线复现见 [内容生成](build/README.md)。资源来源、离线验证和限制见 [NFS4 资源记录](assets/source/nfs4/README.md)；许可及旧版素材见 [assets/README.md](assets/README.md)。

## 验收

[全屏回归](tests/fullscreen-failures.md)在真实房间核对原生全屏、网页回退、手机可见区偏移、旋转及多指操作。在已构建的前端目录上运行 `python3 -B games/racing/build/check_fullscreen.py --dist web/dist`。测量记录和截图保存在 `.local/racing/fullscreen-check/browser/`，浏览器高度差异和触屏使用 Chromium 仿真。

[自制车型回归](tests/modern-cars-failures.md)和[导入车型回归](tests/imported-cars-failures.md)覆盖房间、驾驶、三维显示与音频。以下命令从已恢复依赖和素材的仓库根目录执行，每次浏览器检查生成独立的报告、输入记录和真实房间截图，保存在 `.local/racing/imports/`。触屏由 Chromium 仿真。

```sh
. scripts/env.sh
mkdir -p .local/racing/imports/dist .local/racing/imports/evidence
export WIRE_BOARD_RACING_EVIDENCE="$PWD/.local/racing/imports/evidence"
npm --prefix web run build -- --outDir "$PWD/.local/racing/imports/dist" --emptyOutDir
npm --prefix web test -- racing
go test ./games/racing/... -count=1 -timeout=28m
go test -race ./games/racing/server ./games/racing/tests -run 'TestModern|TestClassicPredictionProductionTrace' -count=1
for car in tesla mustang veyron evo10 spyderrs octavia model3 ae86; do
  python3 -B games/racing/build/check_modern_cars.py --vehicle "$car"
  python3 -B games/racing/build/check_modern_cars.py --vehicle "$car" --night
done
```

[驾驶舱验收](tests/vehicle-cockpit-failures.md)使用生产渲染器、上海赛道和固定的车速、挡位与转向输入。设置 `PLAYWRIGHT_CORE` 和 `CHROMIUM` 指向本地 Playwright 模块及浏览器，执行 `node games/racing/tests/vehicle-cockpit.e2e.mjs`。结果保存在 `.local/racing/cockpits/evidence/scenes/`，包含昼夜八车同场、切换跟车目标、直行、转向、车外、后视与竖屏画面，以及带 SHA-256 的 `views.json`。使用本地正式构建目录 `.local/racing/cockpits/tmp/dist/` 运行 `node games/racing/tests/shanghai-game.e2e.mjs day evo10` 等命令，另行验证房间选车、按需下载、键盘、驾驶舱、触屏和托管。两辆新车的内容地址缩略图由本地夹具提供。

失败清单、完成依据与性能预算先于本轮实现写入 [新版计划](../../docs/research/racing-nfs/IMPLEMENTATION-PLAN.md)。原版内容验收覆盖五条原路线、八款车型、2～6 席与 1／3／5 圈，另有原始资源转换、跨语言运动与生产输入轨迹、HTTP／恢复／托管、真实浏览器加载及输入响应。各项是否通过以对应产物为准，不以离线转换或单车型完整比赛代替全范围验收。旧版计划见 [重制计划](../../docs/research/racing-remake/PLAN.md)。

```sh
. scripts/env.sh
npm --prefix web run build
npm --prefix web test -- racing
go test ./games/racing/... -count=1 -timeout=45m
python3 -B scripts/racing/check-nfs.py --out .local/racing-nfs-browser/new-full --phase full
python3 -B scripts/racing/check-nfs.py --out .local/racing-nfs-browser/new-latency --phase latency
```

浏览器记录区分桌面和 320px 触屏仿真，不将 Chrome 仿真声称为实体手机性能测试。main 按改动范围检查，tag 只复用同一提交的已验证构建。

本轮触屏卡键与防选中验证见 [手机输入验收](../../docs/research/racing-nfs/MOBILE-SAFETY.md) 和 [机器记录](../../docs/research/racing-nfs/mobile-safety-validation.json)；可撞毁物件的规则验证另见 [物件验收记录](../../docs/research/racing-nfs/props-validation.json)，实际网页、观战、恢复和性能见 [物件网页验收](../../docs/research/racing-nfs/PROPS-BROWSER.md)。

计圈与复位位置回归见 [计圈验收](../../docs/research/racing-nfs/LAPS.md)：沿线连续绕行替代稠密检查点，不设横向距离门槛。离道、回道和复位不锁住后续计圈，复位不增加已完成圈数；四条赛道的实际三圈驾驶由网页与服务端共同核对，结果以本轮记录为准。

## 画面与操作

新版桌面场景取消底部方向盘、踏板和车辆设置，仪表叠加在赛道画面内；手机使用画面内的左侧双箭头、右侧双踏板与独立手刹。操作说明集中在平台「玩法速查」，不再重复占用画面下方空间。

- W／↑ 油门；S／↓ 制动，停稳后继续按住倒车；A／D、←／→ 转向；空格手刹；R 重置。
- C 依次切换近追车、远追车、引擎盖、原车驾驶舱。B 按住后视，松开回到当前视角。H 按住鸣笛。
- F3 轮换最大绘距（1200／1800／2400 米，仍受原赛道雾距限制）；F5 显示或隐藏仪表；F7 开关真实后视镜。
- F11／F12 调整普通窗口的视区尺寸。平台全屏沿用公共入口，比赛画面铺满窗口，退出时恢复原视区比例。M 打开地图，Backspace 关闭。
- 标准映射 Gamepad：左摇杆／十字键转向、右／左扳机油门／制动，下方面键手刹、上方面键后视、左方面键重置，L1 视角、R1 喇叭、Start 地图。使用平台控制器设置保存按用户、游戏和设备隔离的键盘／按钮／轴映射。

视角与显示操作可在托管、观战期间使用；驾驶、重置和鸣笛仍按手动席位权限处理。原车发动机音频沿用平台媒体通道，喇叭使用项目自制双音循环，不能视为已确认的原版 H 音效。
