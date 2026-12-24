# 沙丘 2

在大厅创建 2～3 人自由对战。新房间默认使用重制版。房主在准备区的「游戏版本」中切换重制版和经典版，选择同步给全房间，保留席位和家族。开局后本局版本固定。真人选择自己的家族，房主可为电脑选择。允许同家族对战。新房间默认采用原版采矿节奏，房主也可选快速。直接开放三家族的后期科技，保留局内生产条件。平台不读取战役密码或关卡进度。

| 家族 | 重工厂专属武器 | 王宫 | 其他差异 |
| --- | --- | --- | --- |
| 厄崔迪 | 声波坦克沿射线伤害地面目标 | 弗雷曼援军 | 三轮车、扑翼机、轻步兵 |
| 哈肯尼 | 毁灭者可主动自爆 | 死亡之手导弹 | 重兵营，不生产扑翼机 |
| 奥多斯 | 偏离者有机会暂时控制敌军 | 破坏者 | 掠夺者、两类兵营、可通过星际港订购导弹车 |

每席开局只有一座建造厂和 2,000 资金。先建风力发电站，再建精炼厂。每座精炼厂落成后，运输机自动送来一辆采集车。额外车辆可在精炼厂或重工厂花 300 生产。电脑遵循相同的生产条件。建轻工厂、前哨站、重工厂和高科工厂可生产家族装甲，建星际港再建王宫可使用特有能力。电力不足会放慢生产并停用王宫与防御塔。完全没铺地基的建筑落成时只有一半耐久。维修风力发电站可提高供电。全部建造厂和基地车都损失后出局，最后存活的席位获胜。

## 地图

房主在准备区点选地图缩略图，默认选中「中央矿带」。三张地图均为 64 × 64，选图不影响阵营和版本。中文名称按地貌拟定，原版战役用家族和任务编号区分。旧的 42 × 32 地图只供历史对局恢复。

| 地图 | 使用这一地形的原版关卡 | 卡带偏移 |
| --- | --- | --- |
| 中央矿带 | 厄崔迪 8、奥多斯 9 | `0x76D74` |
| 南北沙海 | 奥多斯 8、哈肯尼 9 | `0x7E574` |
| 三角高地 | 哈肯尼 8、厄崔迪 9 | `0x86D74` |

`build/campaign.py` 核对关卡表中的场景名和 0x0153 地图字段，使用 0x1B276 指针表定位 4,096 个图块。依照原版加载例程归一化 0xB0 和 0xC0 后，用六次原版运行内存 0xFF6C98 的内容逐字节验证并去重。规则端按 0x5818 类型表保留可建岩地、沙丘、山地、沙地和两级香料。原版六个开局中，玩家均有一座建造厂、6 或 7 支部队以及 2,000 或 2,500 资金。对战去掉战役部队和任务目标。第一席使用原版建造厂位置，另外两席从靠近矿区的岩地起步。经典版用原始地图图块绘制，重制版在同一格网铺设重绘地表。

## 采矿与进厂

采集车驶上香料格才会扬尘、增加载量和消耗矿藏。满载 100 单位，已发现矿区耗尽时可运回剩余货物。每座精炼厂同一时间只接待一辆车，车辆进入右侧卸料位后分批结算，每单位 7 资金，满车共 700。仓容不足会等待。工位灯和车辆随进厂、卸料、离厂变化，出口被围时等待相邻空地。新生产的车也从这里出厂。运输机可以接回满载的采集车，飞行期间不会提前结算。

回厂路线优先使用常规寻路。被建筑堵住且无法前进时，在可通行地面上查找通往精炼厂周围空格的路径，最多缓存接下来的 16 步。三座相邻建筑也可能封住直达工位的路线，单靠某一席位获胜无法证明所有玩家都能采矿。`TestSupplyAtEveryBase` 通过平台的电脑指令和规则时钟，逐席验收三张图中第一车、第二车的实际入账。

开发回放在欧版第 8,354 帧首次装货，14,428 帧满载，14,866 帧到达工位，14,924 帧开始卸料，19,232 帧卸空，19,304 帧离厂。用原版采集车记录偏移 `0x5e` 的载量和收获计数逐笔比对。在同一段回放中，第 7,627 帧精炼厂完成并创建采集车，第 7,804 帧运输机把车放在右下工位，第 7,852 帧卸下 1 单位香料，第 7,922 帧离厂。对战按每步 160 毫秒换算，飞入 23 步，停靠 15 步，停靠第 6 步计入 7 资金。满编时等待空位，交付之前失去工厂则取消这次交付。运输机只负责这一次投送。

原版节奏按欧版计时。以每千分之一视频帧为单位累计，一次 160 毫秒逻辑步折算为 7,952 个单位。依据 0x45a9c、0x0e42、0x1a518 与首关回放，每 25 帧尝试一次采集，取一次随机低位增加 0 或 1 单位，再按另一次随机数的低五位判断是否降低矿层。富矿降为普通矿，普通矿降为沙地，重新寻矿。采集车独立保存随机状态，起始值来自第 8,280 帧的本地原版记录。多人局中其他单位的随机消费不会改变己方采矿流，整局随机序列与原版单人战役有差异。采集时间随矿区、车辆路径和换格次数变化。

按首关样本，进厂到第一次入账约 58 帧，后续 99 次入账共 4,308 帧。这座精炼厂首次收款时剩 234 点耐久。按卡带函数 `0xd068` 核对 1 至 900 的每种耐久后，原版节奏每次卸料量如下。每次结算都读取工厂当前耐久，最后一次按剩余货物与仓容结算。满仓暂停，空车稍候离厂。

| 精炼厂耐久 | 每次最多卸料 | 满载需要结算 |
| --- | --- | --- |
| 1～506 | 1 | 100 次，约 88 秒 |
| 507～808 | 2 | 50 次，约 44 秒 |
| 809～900 | 3 | 34 次，约 30 秒 |

原版节奏的精炼厂没铺地基时有 450 点耐久。修好后能更快卸料。原版单人战役会为电脑加入收入随机项，平台所有席位统一每单位 7 资金。快速模式每步最多采集 3 单位、卸料 5 单位。房主的选择不改变矿价、阵营或画面版本。旧对局保留原有快速节奏。

## 操作

战场铺满 10∶7 画幅。资金在右上，选中目标后出现图标和状态条，右下为雷达。点选建造厂，再点一次或点右上图标，进入独立生产面板。选择建筑后逐步扣款，完成后在相邻岩地放置。绿纹表示可放，红纹表示位置无效。点第二个图标可快捷生产或恢复选址。面板顶行的 EXIT 返回战场，FIX 切换维修，STOP 撤单。

点一下风力发电站查看电力。原版右上角图标下的第一条是电站耐久，第二条蓝条是全基地用电量占发电量的比例。蓝条满格表示达到或超过供电能力。两版另加用电量／发电量数字，超载时底色变红。战场上为视野内的敌方建筑和部队显示血条，失去视野或目标被摧毁时移除。

点资金打开选项。鼠标左键点选或拖动框选，左键点空地取消选择。右键移动、攻击、采集或返回精炼厂。选址或从指令菜单选定动作后，左键指定目标，右键取消。中键或 Alt 加左键拖动平移，滚轮缩放。触屏点选单位后再点目标下令，拖动平移，长按拖动框选，双指缩放。方向键移动准星或菜单选框，J 确认，K 或退格键取消，L 快捷操作，B 打开建造厂，O 打开选项。王宫就绪后点右上第二个图标，再选择战场目标。

## 版本与范围

原版为 MD 欧版，产品号 T-70246-00，容量 1 MiB，CRC32 为 `B58AE71D`，SHA-1 为 `133cc86b43afe133fc9c9142b448340c17fa668e`。归档内文件虽以 .smd 结尾，实测为连续布局。REA 7.2.0 对卡带头和向量表的分析与 [No-Intro 数据](https://github.com/libretro/libretro-database/blob/master/metadat/no-intro/Sega%20-%20Mega%20Drive%20-%20Genesis.dat) 和 [MAME 数据](https://github.com/mamedev/mame/blob/master/hash/megadriv.xml) 相符。地区码 E 单独解释有歧义，以上判断还核对了内容摘要及实机模拟时钟。

- REA 与 Ghidra 12.2 的 68000 复位入口为 `0x200`，六级中断向量为 `0x17f4`。函数清单有 764 个候选，含向量表处的误判。静态检查未覆盖全部路径。
- `build/technology.py` 从镜像读取建筑表的 19 条记录和移动单位表的前 18 条记录，分别以 102、92 字节为步长。保留价格、初始耐久、发电与用电量、家族掩码和部分战斗参数。家族掩码为零的 IX 不进入菜单。弹体、沙虫和运输舰不进入单位生产队列。
- 经典版使用 320 × 224 画布。`build/art.py` 按图块读取色表，生成战场图集。`build/console.py` 读取卡带字体、图标、预览图和本地原版回放的面板部件。界面由浏览器按当前状态绘制。`build/motion.py` 按单位表的图形编号从 0x60E84 读取图案指针，解码步行、扑翼、车体和炮塔，利用对称翻转补全方向。重制版沿用重绘的单位图，移动、后坐和扑翼使用独立绘制逻辑。普通坦克、攻城坦克分层绘制底盘和炮塔。两类防御塔根据朝向读取不同图块。建筑施工、落成及遗迹取自卡带分组表。原版六关实测的 751 个墙格覆盖上下左右全部 16 种组合。经典版按原始方向贴图绘制，重制版保留独立美术。
- `build/sound.py` 用原版 MUSIC TEST 与 SOUND TEST 记录 6 首音乐和 32 条语音、音效。战场仅准备 5 首背景曲。0x87F3C 的曲号、0x6A8B8 的计时表以及 0xA806 的随机选曲逻辑共同决定播放顺序。相邻曲目去重，选曲由服务器推进，客户端按服务器起始步恢复。Spice Trip、Trenching、Command Post、The Lego Tune 和 Turbulence 属于战场曲池。Evasive Action 保留在原版试听记录中。开火不打断当前曲目。
- 重制版使用 1280 × 896 画布。建筑、单位、生产面板、预览和封面沿用 `gpt-image-2.5` 编辑图。三张地图均读取所选原版地形图。重制版按 32 × 32 图块放大四倍，保留原始中心像素，依据相邻同色像素修整边角。不同的山岩、沙丘、岩地过渡和两级香料保留原本轮廓与方向。旧图集里的地面纹理不再用于对战。游戏动态绘制数字、进度、选框和交互提示。两版共用规则、逻辑坐标和输入。对战只加载当前版本的战场和界面图集，另有共用特效图集。两版只加载本局选中的地形。房间和大厅共用重制封面。
- 两次原版冷启动按相同输入运行，前 26,000 帧的工作内存、画面和尺寸摘要相同。第 5,400 帧恢复后重演 20,600 帧一致。部分其他存档点的内存摘要有差异。原版实测覆盖首关的建造和采集、三家族末两关的开局和哈肯尼第八关局部交战，未完成三条战役的逐关核验。

## 对战实现

服务器每 160 毫秒推进一次整数逻辑。地面单位使用格子寻路，单席常规生产上限 36。服务器检查席位、家族、视野、占用、资金和生产队列。手动接管保留已有指令。浏览器先响应选择、镜头、放置预览和指令标记，再按确认状态插值显示。发射和命中分开记录，两种坦克及两种防御塔在面向目标之后开火。重装期间仍可转向。被击毁建筑的残骸在视野内显示，重新铺地基或建造后清除。首次接入和恢复发送席位视图，常规流发送差异和可见效果。客户端上行发送经过席位校验的操作，服务端负责规则、电脑、视野和结算。使用服务端模式的依据是普通、满编和快慢连接并存时的实际推进时间。两端看不到相同的单位和矿藏，当前协议需要下发席位可见的状态差异。

仅位置、生命、朝向及计时等字段变化时使用定长数字数组，切换行为或进出视野时更新整个可见单位或移除编号。采集消耗按矿格增量发送。事件在服务端保留 16 个逻辑步，增量只包含上次推送后新增且发生时可见的事件。客户端按事件编号去重，发射、飞行、命中和爆炸分别绘制，长时间切出后不补播旧音效。服务端和浏览器的增量编解码须一同更新。

在原版哈肯尼第八关观察部队结构偏移 0x56 的重装计数。68000 指令 0x44BEA 起将武器表间隔乘二，部分武器使用 5 或 6 的短间隔再射击。对战让移动和重装共用同一更新时钟，每个 160 毫秒步长推进两次。普通坦克基础间隔 40 步，部分双发单位的短间隔为 3 步。MD 的更新间隔会随负载波动，原版实战的毫秒时序依然有差异。发射和伤害分开结算，弹体和地面单位的格内移动进度随服务器状态保存。

每格用 256 个整数坐标单位。射程取长边加短边的一半，建筑按外缘方向表取点。地面移动预约下一格，按卡带的地形、血量和行进方向累计步幅。每个逻辑步内交替推进两次移动和弹体，按当时的位置计算爆炸伤害。炮塔发射威力 20 的炮弹，导弹塔以建筑左上角测距，未满三格发射同款炮弹，较远时发射威力 30 的导弹。弹体可偏离，炮弹会被山地或建筑拦截。范围爆炸有友军伤害。炮击矿区会消耗矿层，打到空地会留下逐级加深的弹坑。偏离者的成功率取自各家族作为玩家时的卡带表，控制时间受移动、射击和受击影响。

### 规则对照

`build/mechanics.py` 读取单位表、地形速度、角度、绕障与弹药参数。`build/oracle.py` 在本地内核装入用户提供的欧版 ROM，在哈肯尼第八关的独立内存快照中设置情境。68000 函数通过原版代码执行，卡带文件保持只读。独立 Go 实现从相同起点和种子运行，仅在测试中读取对照值。数据保存在 `.local/dune2/parity/evidence/rules/`，原始结果、平台事件和逐项计数分别为 `original.json`、`events.json` 和 `comparison.json`。复核 68000 调用需要内核导出 `m68k_get_reg` 和 `m68k_set_reg`。

540 条路径对照包含平地和三张原版地形。512 次单格移动覆盖 16 种地面单位及八个方向。32 组固定靶与 40 组移动靶在同一组受控条件下测量，后者移动一格。两组双发对照取自攻城坦克和导弹车。防御塔样本将搜索上限统一设为 16 格，仅比较发射阶段。毁灭者测试以入口寄存器 D6 为零核对八个爆点。测试时将两次原版弹体子步对应到一次平台逻辑步。图块对照和函数对照均不代表整局从同一输入开始可以逐帧等价。

开局资金和建筑、视野、速度、特技持续时间、建造前置关系、星际港供应、寻路、电脑决策和胜负仍包含多人对战调整。对照重点为三个家族的可玩差异，尚未验证与单人原作逐帧等价。电脑对战矩阵用于检查能否完成一局，不能据此推断竞技平衡。

### 连续交火与王宫

在哈肯尼第八关从 31,700 帧起采集原版单位计数、弹体、受击与播放器状态。0x43784 在同一次逻辑更新中推进移动与重装。22 个同目标未换位的射击间隔，原版有时在两个显示采样之间同时完成上一次计数的最后一步和下一次发射。对战使用整数时钟，各次间隔的实测误差与样本保存在 `.local/dune2/parity/evidence/encounter/`。

王宫发动后先锁定，再蓄能。按 0xBCD8，原版每轮至少经过 60 个视频帧，实际间隔随处理负载波动。锁定期间的计数不受断电影响，蓄能在断电时暂停。哈肯尼两段计数为 300、400，厄崔迪为 180、50，奥多斯为 240、125。死亡之手按瞄准位置产生随机偏移，弹体抵达后按实际坐标结算 17 个爆点。弗雷曼最多尝试投放五支双倍耐久的重兵，注意预留五个兵位。援军起点由随机数决定，所选目标是进攻方向。平台沿用所属玩家的席位与操作权。破坏者从王宫周围可用的位置出发。

只更新未确认项目时，按需运行 `python3 -B games/dune2/build/encounter.py "$DUNE2_REFERENCE_CORE" battle`、`tracks` 或 `palace`。每条命令最后一个参数只选一个项目。新的原版音源可通过 `python3 -B games/dune2/build/sound.py "$DUNE2_REFERENCE_CORE" --turbulence` 单独处理。已采样后运行 `DUNE2_ENCOUNTER=1 go test -count=1 -run 'Test(ScoreTransitions|Palace|ContinuousReload)' ./games/dune2/server`，再用 `node games/dune2/tests/audio.mjs` 对照服务器发给客户端的曲目。三人王宫和切歌验收在科技房使用 `DUNE2_ENCOUNTER=1 DUNE2_TECH=1`，单独保存截图和播放器事件。

## 本地验证

在仓库根目录执行。每次先创建本地目录，工具缓存和输出均留在工作区。

```sh
D="$PWD/.local/dune2"
P="$D/parity"
mkdir -p "$D"/{cache/go,home,tmp} "$P"/{tmp,evidence,results}
export TMPDIR="$D/tmp" GOCACHE="$D/cache/go" GOMODCACHE="$PWD/.local/go-mod" GOTELEMETRY=off PYTHONDONTWRITEBYTECODE=1
python3 -B games/dune2/build/oracle.py "$DUNE2_REFERENCE_CORE"
DUNE2_REPLAY=1 DUNE2_ORACLE=1 go test -count=1 -v -parallel 3 -timeout 12m ./games/dune2/server > "$P/evidence/server.log"
node games/dune2/tests/stream.mjs
go test -count=1 ./games
DUNE2_REPLAY=1 DUNE2_ORACLE=1 go test -race -v -parallel 4 -count=1 -timeout 36m ./games/dune2/server > "$P/evidence/race.log"
node games/dune2/build/lint.mjs
web/node_modules/.bin/tsc -p web
```

原始归档留在 `.local/dune2/Dune - The Battle for Arrakis (E).zip`，ZIP 的 SHA-256 为 `0b0fc581a09daf41f6c7c1bb655b3aeb442479e7b9e304a964a4a94ef96107af`。源素材、图集、内核和浏览器产物均不入 Git。复核图集需要 Pillow 12.1 或更高版本、FFmpeg 和已核对摘要的 Genesis Plus GX 对照内核。若已有完整原版回放和面板部件，可跳过第一行，并对第二行省略内核参数。

```sh
python3 -B games/dune2/build/reference.py --core "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/console.py "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/remaster.py
python3 -B games/dune2/build/sound.py "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/campaign.py "$DUNE2_REFERENCE_CORE"
python3 -B games/dune2/build/original.py "$DUNE2_REFERENCE_CORE"
node games/dune2/tests/campaign.mjs
node games/dune2/tests/observations.mjs
python3 -B games/dune2/build/technology.py
python3 -B games/dune2/build/mechanics.py
gofmt -w games/dune2/server/catalog.go games/dune2/server/landscapes.go games/dune2/server/mechanics.go
web/node_modules/.bin/prettier --write games/dune2/web/catalog-data.ts
```

重制图集依赖本机 `.local/dune2/remaster/` 中的 `source`、`prompts` 和 `output` 三个目录。制作脚本直接使用保存的六张生成图，不会再次调用图像服务。`checks/manifest.json` 记录输入、提示词、生成图和成品的摘要。相同提示词重新生成的图像可能不同。

设置 `CHROME` 和 `PLAYWRIGHT_CORE` 分别指向 Chromium 可执行文件和 Playwright Core 入口。运行 `node games/dune2/tests/console.mjs`，在原生分辨率下把浏览器绘制的同状态界面与 MD 回放比较。整帧测试覆盖 4690、4970、5370、5620、6380 五个生产画面。另六帧仅比较资金、图标、状态条、放置条纹、建筑、准星或选项页指定区域。选项内容适配了多人对战。测试固定了数值、选项和动画相位，不能推断战斗时序或整局与原版一致。

`node games/dune2/tests/field.mjs` 读取六关开局状态，各追加 180 个连续视频帧。比较的是相同显示状态下的全部 320 × 224 像素。输入为建筑和车辆位置、提交到显示队列的朝向、资金、已探索范围、选框开关与徽灯相位。绘图不使用参考帧像素。原版已提交的方向和内存逻辑方向有两到三帧错位。脚本保留两类读数和对照结果。此项检验画面，不等于把两套游戏的输入从头重演到结算。

`node games/dune2/tests/animations.mjs` 比较矿尘、引导灯、炮弹、火箭和命中特效的 16 个独立取样。原版参考从实时显存的精灵表和地图层读取。每次完整比较 64 × 64 像素，包含透明部分。先执行上面的原版函数测试生成事件，再用同一脚本检查两版画布中 330 个弹体位置。`node games/dune2/tests/audio.mjs` 验证声音事件去重和恢复。

浏览器测试使用真实大厅界面、独立测试数据库和本地回环地址。先运行 `node games/dune2/tests/build.mjs`。执行 `DUNE2_BROWSER=1 go test -v -count=1 -timeout 24m -run '^TestDuneBrowser$' ./games/dune2/server`，待本地 url 文件出现后在另一终端执行 `node games/dune2/tests/browser.mjs`。结束时在 `.local/dune2/` 创建空文件 `stop`，令测试关闭服务并清理独立数据库。分别以 `DUNE2_EDITION=remastered` 和 `DUNE2_EDITION=classic` 运行，每个版本分别使用独立房间，指定 `DUNE2_TECH=0` 进行人机混合测试，`DUNE2_TECH=1` 核对三个席位生产、王宫发动及冷却。

`.local/dune2/parity/results/{classic,remastered}/` 保留浏览器结果与截图。`.local/dune2/md-verification/records/` 保留静态证据、核对资料和原版回放。`.local/dune2/interface/evidence/pixels.json` 列出每个对照画面的区域、比较像素数和差异。另以 `DUNE2_MAP=arrakis8`、`arrakis17`、`arrakis27` 分别启动新房间，验证地图同步、鼠标操作、音乐和语音。`.local/dune2/campaign/evidence/` 保留关卡、装填、动画和音频的核对记录。

核对建厂送车、鼠标及触控下令、敌军血条、供电和缓存内音频时，给测试宿主和浏览器同时设置 `DUNE2_PREFIX=bga` 或 `DUNE2_PREFIX=_media`。以默认地图建立双人房，前者使用经典版，后者使用重制版。测试读取真实播放事件、响应路径、Range 和工作线程实际下载次数，刷新后再检查一次。另用 `node games/dune2/tests/indicators.mjs` 取样血条、电力条和运输机出入，用 `node games/dune2/tests/terrain.mjs` 读取本地原版记录并逐图核对放大后源像素中心，排除资金覆盖区。结果保存在 `.local/dune2/parity/evidence/service/`。

测试宿主与浏览器可设置相同的 `DUNE2_SUITE` 分组，支持 `technology`、`classic`、`remastered` 和 `network`。使用分组时，信号文件 `url` 和 `stop` 都放在 `.local/dune2/parity/tmp/<分组>/`，按组隔离。混合房通过本地 TCP 代理给其中一端双向各引入 150 毫秒延迟。每段各发送 6 条真实行军指令，分别记录原生松开事件到画布落点绘制、指令发出到确认、画布绘制间隔与网络包解压后的字节数。浏览器为本地 Chromium 及模拟触屏，结果只代表所测环境。

`build/original.py` 在 Genesis Plus GX 中运行原版，用内存、显存和实际画面核对 REA 反编译定位的场景、地形、弹体和采集记录。MD 录屏在 `.local/dune2/parity/evidence/`，采集录像依次截取采集、进厂和离厂时段。平台原版采矿节奏的录像位于各版本的 `economy/`，快速采集与交战录像位于 `arrakis8/`，直接录制对局画布。地图、特色科技、混合房及负载验收完成后，执行 `node games/dune2/tests/report.mjs` 生成视频和本地对照页 `.local/dune2/parity/index.html`。

按上文设置环境变量并构建本地前端后，用下列命令依次生成对照页所需的十二组实战记录。每次运行在独立的临时数据库里创建账号和房间。

「中央矿带」交战录像使用三个独立浏览器账号，第三席待命，以便完整记录建造厂被摧毁后的残骸。其他两张地图与原版采矿长录像使用双人房。科技对照为三人房，慢连接、托管和重连使用两位玩家与一名电脑的混合房。混合房在桌面端用鼠标右键下令，触屏端先明确选择移动再点目的地，避免指令落在己方车辆上时变成选择操作。

```sh
set -e
unset DUNE2_SUITE DUNE2_TECH DUNE2_MAP DUNE2_ECONOMY
for edition in classic remastered; do
  for scenario in room 1 arrakis8 arrakis17 arrakis27 md; do
    (
      export DUNE2_EDITION="$edition"
      case "$scenario" in
        1) export DUNE2_TECH=1 ;;
        md) export DUNE2_MAP=arrakis8 DUNE2_ECONOMY=md ;;
        arrakis*) export DUNE2_MAP="$scenario" ;;
      esac
      mkdir -p "$P/results/$edition"
      logfile="$P/results/$edition/$edition-$scenario"
      test ! -e "$D/url"
      test ! -e "$D/stop"
      DUNE2_BROWSER=1 go test -count=1 -v -timeout 24m -run '^TestDuneBrowser$' ./games/dune2/server > "$logfile.host.log" 2>&1 &
      host=$!
      trap 'if test -f "$D/url"; then touch "$D/stop"; fi; wait "$host"' EXIT
      while ! test -s "$D/url"; do kill -0 "$host"; sleep 0.1; done
      node games/dune2/tests/browser.mjs > "$logfile.log" 2>&1
    )
  done
done
node games/dune2/tests/report.mjs
node games/dune2/tests/review.mjs
```
