# 星际争霸：母巢之战 1.16.1

正式平台入口提供三族经济、标准生产、研究升级、施法、隐身侦测、潜地、运输与空地对战。地图包含 Big Game Hunters（8 席）、Lost Temple（iCCup 2.4，4 席）、Heartbreak Ridge、Python 和 Hunters KeSPA 1.1，按实际起点支持 2 至 8 个参赛席位。使用 103 类运行时对象图像，对象数包含兵种、建筑、资源和变形中间态；数据已准备不代表玩法完成。规则为独立 JavaScript 实现，未验证与原版逐帧等价。

stage26 的持久图像与攻击呈现已保留完整验收基线。两张新增经典地图使用公开明文地形和地图数据重建，原有三图的规则数据、像素与载荷保持一致。BGH 已通过八账号传输与八席经济、生产、重演和换主验收，各设备视区的触屏模拟另行记录。地图范围验收不替代当前源码的完整发布检查。特殊时间线、附图像素及原版完整开火时序仍未完成。范围与证据见[持久图像动画](../../docs/research/starcraft/animation.md)与[经典地图及八席验收](../../docs/research/starcraft/classic-maps.md)。

stage27 接入三类独立炮塔的 306 帧公开明文图层。炮塔保留独立朝向、原始动画和私有持久状态，点击其可见图案选中父单位；坦克转换按原始图像信号完成，替换固定 37 帧计时。完整原版开火资格与发射时序、未观测的挂接方向仍须继续，不能因此宣称逐帧等价。原版像素证据与资源入口见[明文图层](../../docs/research/starcraft/plain-graphics.md)，运行时范围与验证入口见[独立炮塔运行时](../../docs/research/starcraft/turrets.md)。

选中圈与生命条现按原始精灵表和选圈图案定位，修复用图集高度把状态条放在单位上方的问题。完整绿色、边框及坦克的 52×5 尺寸有 Windows 1.16.1 截图对照；其他状态条颜色仍明确标为未完全核验。能量与限时生命只向所属席位显示。验收入口和原始证据见[选圈与状态条](../../docs/research/starcraft/selection.md)。

已实现采矿运回、瓦斯建筑与交付、造价和半人口整数约束、人族施工、神族独立传送建筑和供能、虫族工蜂变形、幼虫与卵、施工取消退款、生产队列、护盾和生命恢复、移动、地面攻击、战争迷雾、电脑经营与进攻、托管切换、胜负、检查点及命令重演。主程序在浏览器本机推进，同一输入可以在另一份规则实例重演。

新增工厂、机械车间、军械库、星港、控制塔、研究院、控制核心、星门、刺蛇巢、巢穴与飞龙塔，支持秃鹫、歌利亚、坦克、火焰兵、幽灵战机、龙骑士、侦察机、刺蛇、飞龙和自爆飞虫。空地武器、伤害类型和多发系数来自原版数据表，附属建筑和巢穴变形可恢复、取消及重演。

研究阶段加入工程站、科学设施、熔炉、亚顿圣堂、圣堂档案馆、舰队航标、进化腔、皇后巢和主巢，当前支持 74 个研究项目。三族攻防升级最多三级，费用、时间和逐级增量来自原版数据；射程、移动和跳虫攻击间隔升级作用于现有部队。攻城模式需要研究，坦克切换时保留生命、人口与对象 ID，架起后不能移动并使用独立的远射程武器。

三族标准生产、74 项研究、26 项治疗及施法和特殊作战已接入。供能使用原版格状遮罩，菌毯保存格子并逐格扩张与消退；移动速度、寻路及部分战斗时序仍有近似，完整原版动画、高地与命中等细节继续以各专题文档的实测范围为准。正式入口通过平台创建房间；独立开发页保留对照与调试用途。

运输阶段加入运输船、运输机、机械制造厂和地堡。研究腹囊后王虫也能运输。乘客保留生命、人口与资源，不在战场暴露或接受直接指令；载体到达落点后按附近合法位置卸载。地堡驻军自动开火，建筑毁坏时撤出，空中运输载体毁坏则损失乘客。

顶部资源栏使用三族原版图案和1.16.1实机数字字形，透明叠在战场右上角；左上角不加标题或版本，MENU回到控制台位置。来源、原坐标和三端验收见[顶部资源栏](../../docs/research/starcraft/top-hud.md)。

底部控制界面现使用原版三族控制台、指令图标、单位线框和动态头像，九宫格格位和工人建造分页取自原版按钮表，实际图标坐标读取三族 `rez/statbtn*.bin`。右下角使用 36×34 画布，内部图案按原始帧尺寸居中，不拉伸或额外缩小；快捷键在悬停或键盘聚焦提示中出现，各族位置、46×40 间距与背景格框分别对齐。原版截图和前后对照见[命令图案修正](../../docs/research/starcraft/hud-alignment.md)。桌面保留小地图、单位信息、头像和指令四区，手机适配到 320 像素，触屏指令、编组和乘客点击区域至少 44 × 44 px。工人 G 选择采集目标，C 运回已有资源后停止。头像暂循环提取的前十六帧，原版完整说话、受击和待机脚本仍待实现。

建筑施工现按人族支架、虫族变异和神族折跃绘制阶段主图像，51种建筑读取同一组原始图像程序，七套新增图集在就绪前加载。当前阶段由本实现的剩余时间确定，不修改规则时间、生命和碰撞；完整子图像、阴影、复合图锚点和原版完成时钟尚未等价。世界与控制台按同一视区倍率放大，居中与旋转保留玩家相对缩放。三族三端施工、取消和画布像素验证见[施工画面](../../docs/research/starcraft/construction.md)。

集体移动为地面单位分配附近不重叠的落点，目标被友军、建筑或后续障碍占用时在可达位置停下。重复下达同一点保持已停稳位置，攻击移动、Shift 队列和命令重演沿用同一行为。该修复解决持续绕圈，尚未验证与原版寻路逐帧一致。

高级兵种阶段新增幽灵、战列巡航舰、瓦格雷、黑暗圣堂武士、海盗船、观察者、雷兽、守护者、吞噬者和潜伏者，以及对应前置、附属、防御建筑与中间态。C 开关主动隐形，U 潜地／出土，图标和快捷键按原版数据。观察者不展示攻击按钮；能量、生命和护盾分别显示。单位变形保留 ID 与人口，取消全额退款；普通虫卵取消会消耗原幼虫。建筑取消仍退款四分之三。潜伏者在地下不能移动，其脊刺沿线传播；吞噬者孢子独立到期并影响伤害、冷却与显形。详细范围见 [高级兵种证据](../../docs/research/starcraft/roster.md)。

战斗阶段加入在途弹体、加速与跟踪、坦克三档溅射、火焰兵三处前移发射和飞龙三次递减弹射。坦克会误伤友军，火焰兵过滤友军。发射后停止、目标或来源死亡、乘客装入、寿命耗尽及升级在飞行中完成均有规则回归，检查点保存未命中的弹体。原版 56 类武器特效与 50 类状态、场地及合体图像使用独立图集；发光遮罩使用当前 Jungle 地形的查色表与背景合成，截图像素按原版查色表复核。

上述规则未验证原版逐帧时序：完整攻击脚本、弹道转向、命中概率、高地、遮蔽与原版候选搜索顺序仍待对照。当前飞龙按距离和对象 ID 稳定选择后续目标，RGB 画布以最近调色板颜色重建背景索引。原始数据、公开行为参考和当前边界见 [战斗证据](../../docs/research/starcraft/combat.md)。

人族支援阶段加入医疗兵、科学球和雷达站，并提供治疗、兴奋剂、防护罩、锁定、EMP、辐射、恢复、致盲、大和炮和扫描。等待时间来自原版施法脚本，状态按八帧周期更新，法术命令、扫描、蓄力、能量和状态可恢复及重演。修正了四项人族研究编号错位，完整范围与剩余内容见 [人族施法证据](../../docs/research/starcraft/spells.md)。

神族与虫族施法阶段加入高阶圣堂、两类执政官、仲裁者、虫后、蝎子和巢虫，以及仲裁法庭和蝎子穴。当前共有 26 项治疗及施法命令，另有两类合体。精神控制可移交乘客、授予专项能力，并支持异族工人建立科技与独立人口池。原版合体能量层、身体层和场地效果进入绘制，该阶段范围见 [施法与合体证据](../../docs/research/starcraft/arcane.md)。

航母与弹药阶段加入航母、拦截机、金甲虫、圣甲虫、机械研究所和护盾电池。制造队列遵守原版容量，隐藏的内部弹药不占空间、视野或人口；外部弹药保留父对象、目标、所有权与到期状态。护盾电池以能量补充己方神族部队护盾，支持 R 指定目标或区域、部队右键与触屏轻点。容量、圣甲虫伤害、运输机和侦察机的专项升级已接入，全部研究图标与编号逐项核对原版生产者按钮记录。完整范围与限制见 [航母与弹药证据](../../docs/research/starcraft/arsenal.md)。

特殊作战阶段接入蜘蛛雷、核弹与核弹井、虫后感染、感染指挥中心与感染人、坑道虫和双向出口。选定清单的 103 类对象已进入运行时，仍不代表完整复刻。I 放雷或感染，N 建通道出口、制造核弹或指定核打击；按钮按当前选择读取原版图标和槽位，没有常驻快捷键字母。详见 [特殊作战证据](../../docs/research/starcraft/operations.md)。

建筑与行军阶段提供七类建筑升降、落地预留和中立附属重新连接；空中分类参与武器、地面占位、资源交付和生产检查。R 设置生产集结点，虫卵成对孵化沿用基地集结；工人只移动到矿物，不自动采集。P 往返巡逻并在交战或治疗后继续，右键友军或 M 点友军跟随。原版最多八项排队指令，升降动画期间接收的移动在动画结束后执行。详见 [建筑与行军证据](../../docs/research/starcraft/navigation.md)。

采集与音效阶段修正同矿无限并行产出的错误：每矿只有一个实际开采者，其他工人等待或选择附近空矿。工人显示原版矿块和三族瓦斯容器，采气时隐藏并检查合法出口；建造失败显示具体原因。已接入原版声音及平台统一静音，验证原生输出采样与加载后操作阶段零资源请求。范围与未完成项见[采集和音效证据](../../docs/research/starcraft/economy-audio.md)。

声音脚本独立解析默认死亡、升空死亡、地面／空中攻击及武器初始化路径，修复随机范围、近战列表、派生图像和升空分支漏音。五种视区实际验证机枪兵、观察者、地面／升空建筑死亡、自爆飞虫攻击、海盗船对空和跳虫近战，确认原生媒体推进及非零输出。可达音源覆盖不代表已复原全部事件时序，详见[声音脚本证据](../../docs/research/starcraft/audio-scripts.md)。

进一步核对 CastSpell 入口后，增加大和炮、锁定、停滞场和分裂网的四段前奏，当前为 538 条入口配置、529 段音源，保留之前 525 段正文及 PCM 摘要。前奏按确认的施法起点及原始相对等待调度，取消与静音清理未来片段；真实媒体与帧边界验证见[施法声音时序](../../docs/research/starcraft/cast-audio.md)。

按用户指定的 `gpt-image-2.5` 完成首批素材增强：SCV 的 51 帧、指挥中心的 6 帧与水晶矿的 4 帧，共 61 帧，原版相同帧复用同一张增强图。新图集为两倍取图分辨率，世界尺寸、透明轮廓、命中、队色和动画索引沿用原数据，新增六张不可变图片共 814,135 字节。存在增强清单时默认启用，开发地址加 `?art=classic` 可查看原始图；没有清单时仍使用原始素材。地形目前只生成一张对照试样，其他兵种和控制台尚未批量增强。详见[素材增强证据](../../docs/research/starcraft/enhanced-art.md)。

维护阶段加入 SCV 的 R 修理、右键与触屏修理、停工建筑换人续建和电脑建筑维护。修理使用原始生命速率与矿气分次收费，工人会选择可达的建筑边缘；施工受到的生命和护盾伤害不再被进度更新或完工强制回满。编组中被修理的 SCV 保留原任务。范围见[维修与续建证据](../../docs/research/starcraft/maintenance.md)。

生命与菌毯阶段补齐人族低血量燃烧、按原始标志回血、施工护盾恢复和水晶塔格状供能。菌毯保存实际格子、扩张与消退计时、来源和最后所见记录，检查建筑完整占地及落地，绘制原版纹理、边缘和 LO 位置的损伤火焰。原版 CV5 建造标志与 VF4 行走阈值分别读取；绘制只选原版有效的 13 种菌毯变体。详见[生命、供能与菌毯证据](../../docs/research/starcraft/ecology.md)。

房间协议阶段增加 JavaScript 浏览器主机、服务端中继、传输序号、受理／拒绝重演、控制屏障与独立结果核对。已通过真实平台账号、HTTP／WebSocket、主机接替、托管切回手动及电脑房间测试，服务器不推进游戏规则。原生画面现已通过独立 iframe 接入同一认证房间、输入中继和平台结果，正式构建已登记大厅入口，实际线上版本与上架状态由服务端核验。详见[房间协议证据](../../docs/research/starcraft/hosting.md)和[原生房间接入](../../docs/research/starcraft/room-integration.md)。

多人阶段将核心、协议与等待区扩至八席，支持预设同盟、共享视野和侦测、盟友治疗与修理，以及逐人失败和最后存活同盟结算。每人保留独立资源、生产、控制、供能、运输及续建权限。经典队色按原版八档调色表绘制，高清素材保留连续明暗。地图只加载本局选择，五图按原始起点归属整理；随机出生、对局内外交、其余原版地图与模式仍待继续。详见[多地图与八席证据](../../docs/research/starcraft/multiplayer.md)。

侦察阶段修复电脑反复停留在已探明空出生点的问题：按本席探索继续检查可达起点、迷雾前沿和已知区域，不读取隐藏敌军位置。寻敌增加每帧独立空间分区，保留精确射程、可见性、优先级和对象 ID 排序；移动、召回、卸载、坑道及所有权变化逐帧对照未优化规则。合成八席 1000 对象的正常时钟战场覆盖实际主机、预测、模拟确认与五视区输入，详见[侦察与密集场景证据](../../docs/research/starcraft/strategy.md)。电脑阶段已接通三族标准生产和 74 项研究的独立预算、经济通路、地堡驻军、附属起落恢复与主动坑道出口；三族四万帧科技隔离流程通过，标准生产路线只统计实际完成的对象或事件。整局矩阵与当前完整房间门禁分别核对，详见[电脑策略当前证据](../../docs/research/starcraft/computer.md)。

八席预测的 CPU 采样定位到检查点与恢复重复复制，现由 `fork()` 接收本次新建的隔离快照，只复制一次；外部检查点恢复继续复制输入并校验形状。嵌套状态双向隔离、生产、携矿、施法、视野、重演和同帧终局分别验证，正式房间仍使用 30 fps／50 ms 的原有可见更新预算。

当前源码的 19 场完整电脑矩阵已通过，覆盖五图、2 至 8 席、混战与同盟、手动接管、恢复和独立重演，用时 989,456 毫秒。39 份完整证明以字节保持的压缩缓存恢复，普通 CI 不访问 OSS 正文；源码或输入变化会拒绝旧证明。发布范围与最终检查入口见[八席验收记录](../../docs/research/starcraft/release-candidate.md)。

## 本地运行

在仓库根目录执行 `node games/starcraft/build/serve.mjs`，访问 `http://127.0.0.1:11611`。启动时用现有 esbuild 打包平台公共的 `GameFullscreen` 及开发页面，生成文件放在 `.local/starcraft/delivery/`。桌面左键选择与直接拖框，右键下令，中键或右键拖动平移。SCV 右键水晶矿采集，目标水晶短暂出现黄色外圈，SCV 保留绿色控制选圈。命令面板选择建筑后点击落点。兵营生产机枪兵，摧毁对手全部建筑获胜。Ctrl 加数字保存编队，Shift 加数字追加成员，数字召回并定位。手机轻点选择单位，再点矿物或目的地下令。单指平移，双指缩放，触屏工具保留框选入口。控制台 MENU 提供玩法和托管操作。

全屏使用平台公共组件，原生模式失败时沿用网页全屏回退。全屏内资源、建造和生产面板保持可用，鼠标靠屏幕边缘连续移屏，回中央停止。按 Esc 或公共退出按钮退出。

问号菜单内可选择双方种族并开始新对局。也可以用 `?race=protoss&versus=zerg` 固定神族对虫族。种族值为 `terran`、`protoss` 或 `zerg`。切换种族会创建新局，当前对战的种族不能原地变化。神族先建水晶塔再建传送门，虫族选择幼虫孵化单位，可同时给多只幼虫下令。

## 素材准备

已验证的样本来源为 [AIIDE 与 CoG 资源页](https://davechurchill.ca/starcraft/resources/) 中的 1.16.1 精简包。文件 SHA-256 固定为 `1b9f0bf5b719c59ec44563ba0df834bfc7087332315d7a9e67b0731268ae90dc`。包内标明 iCCup，零售原版一致性仍未核实。它只用于本地开发对照，未发布到 CDN 或打包进服务器。

构建使用已登记的明文素材缓存。运行输入位于 `games/starcraft/assets/runtime/`，独立测试输入位于 `games/starcraft/assets/test-inputs/`；正文由资源缓存恢复，不进入 Git。全部路径、长度、SHA-256 与用途登记在 `build/runtime-inputs.json`。

已恢复缓存后，执行 `python3 -B games/starcraft/build/runtime_inputs.py` 准备运行素材；游戏验收使用 `--tests` 明确准备独立测试输入。恢复先核对全部输入，再更新 `.local/starcraft/`，不会自动访问网络。普通 CI 通过统一缓存入口恢复，OSS／CDN 正文下载预算为 0。

正式 Vite 构建调用 `build/platform-delivery.mjs`，从相同输入生成固定地址的星际对象与 `starcraft-delivery.json`。浏览器按所选地图准备资源，平台统一选择种族与同盟。开发页可加 `?map=big-game-hunters&players=8&actor=7` 预览第八席。

补丁包的 `arr/units.dat` 为 19,876 字节，基础包版本为 19,192 字节。提取时先查补丁、再查资料片与基础包。生命、造价、建造时间、补给和视野的来源值保存在 `catalog-source.json`，资产测试逐项对比当前规则表。

`weapons.dat` 为 5,460 字节，共 130 个原始武器条目。地面和空中武器分别定位，坦克及歌利亚读取副单位的炮塔武器。图像帧和数据表不能替代原版动画脚本；部分单位速度仍是独立规则中的显式近似值。

`upgrades.dat` 和 `techdata.dat` 分别读取 61 个升级和 44 个科技条目，实际启用的项目由 `shared/research.mjs` 列出。星门和熔炉的原版单位编号分别为 167、166，身份断言独立于生成表校验。

控制台读取 `tconsole.pcx`、`pconsole.pcx` 与 `zconsole.pcx`，指令和线框分别读取 `cmdicons.grp`、`wirefram.grp`、`grpwire.grp`、`tranwire.grp`。指令低色值通过 `ticon.pcx` 重映射，线框生命色通过 `tunit.pcx` 重映射，并保留原版 RGBA 像素断言。原版 PE 按钮表位于 `0x005187e8`，通过只读 Python 解析，未将其记为 REA 深度反编译成果。当前 REA 深度引擎不可用，详情见 [进度与证据](../../docs/research/starcraft/development.md)。

## 验证

测试与失败场景先于实现编写，详见 [测试场景](tests/scenarios.md)。

| 命令 | 覆盖范围 |
| --- | --- |
| `node games/starcraft/tests/construction-assets-e2e.mjs` | 五份固定明文来源、七套施工图集、51种建筑逐帧边界、纯呈现与损坏拒绝 |
| `node games/starcraft/tests/construction-browser-e2e.mjs` | 三族在桌面、手机、Pad的可信建造、阶段画布像素、完成与虫族取消后原工蜂移动 |
| `node games/starcraft/tests/presentation-browser-e2e.mjs` | 七视区同比例世界／HUD、可见生产进度条、取消及完成、缩放后居中与旋转 |
| `node games/starcraft/tests/assets-e2e.mjs` | 原始包身份、生成文件摘要、地图和帧数，以及补丁版单位基础数据 |
| `node games/starcraft/tests/browser-tools-e2e.mjs` | 显式浏览器路径、三种系统路径分支、全部已登记入口的错误配置拒绝和真实本机浏览器启动；保留结果及截图 |
| `node games/starcraft/tests/multiplayer-assets-e2e.mjs` | 三张原版地图、起点顺序、队色来源、所选资源分组、不可变复用和损坏拒绝 |
| `node games/starcraft/tests/multiplayer-e2e.mjs` | 2 至 8 席经济、视野、同盟支援、自动攻击、逐人淘汰、检查点和主机重演 |
| `node games/starcraft/tests/multiplayer-platform-e2e.mjs` | 八个真实认证席位、第八席接替、六人先行投降、独立结算及七电脑同盟结算 |
| `node games/starcraft/tests/multiplayer-browser-e2e.mjs` | 五视区第八席原生采矿、编队、八种队色实际像素及操作期间零资源下载 |
| `node games/starcraft/tests/multiplayer-room-e2e.mjs` | 正式等待区权限、八席混合电脑房、共享视野、触屏生产、可见帧预算和只加载所选地图 |
| `node games/starcraft/tests/fork-e2e.mjs` | 隔离分叉与外部恢复、嵌套状态双向保护、确定性推进、生产／携矿／施法和八席主机预测 |
| `node games/starcraft/tests/strategy-e2e.mjs --full` | 空出生点、可达侦察、隐藏信息独立、托管恢复与三场多人完整电脑对局重演 |
| `node games/starcraft/tests/computer-e2e.mjs --full` | 三族真实采集与标准生产、全部 74 项满级研究、预算边界、规划纯度与八席活动部队性能 |
| `node games/starcraft/tests/computer-combat-e2e.mjs` | 全部技能意图、合体、分批调度、主动坑道出口与通行、运输、地堡驻军、射击与恢复 |
| `node games/starcraft/tests/computer-matrix-e2e.mjs` | 两至八席各一组自由混战和交替同盟、Heartbreak Ridge 双席，逐场手动接管、恢复、完整对局与逐命令重演；含准备限时三十分钟 |
| `node games/starcraft/tests/computer-matrix-e2e.mjs --verify` | 复核完整矩阵的当前规则、地图、驱动和复核器摘要及三十份结果产物；缺失或过期时失败，显式完整入口重新生成 |
| `node games/starcraft/tests/computer-matrix-proof-e2e.mjs` | 完整矩阵证明的缺失、损坏、配置、预算与源码变化拒绝场景 |
| `node games/starcraft/tests/validation-queue-e2e.mjs` | 独立规则检查的三路上限、恰好一次、失败停派与在途结果收取 |
| `node games/starcraft/tests/computer-building-e2e.mjs` | 完整搜索对照、三族经济通路、气泉预留、人口补充、附属迁移与中立附属重连 |
| `node games/starcraft/tests/computer-connectivity-e2e.mjs` | 多基地间地面通路、同轮建造、全图绕行、安全替代选址和施工恢复重演 |
| `node games/starcraft/tests/computer-recovery-e2e.mjs` | 扩张基地轮转选址、缺电原因、虫族战后工人恢复及正常付费重演 |
| `node games/starcraft/tests/movement-crowd-e2e.mjs` | 十二单位狭窄通道、静态阻挡、逐帧碰撞、检查点和普通命令重演 |
| `node games/starcraft/tests/visibility-e2e.mjs` | 隐藏、寄生、同盟、显形、扫描、侦测范围相邻整数及供能状态 |
| `node games/starcraft/tests/spatial-e2e.mjs` | 移动、生产、死亡、召回、精神控制、卸载、出矿和坑道的逐帧完整状态对照 |
| `node games/starcraft/tests/dense-e2e.mjs` | 八席 1000 对象、动态战斗与射程边界的未优化规则对照及 30 毫秒规则预算 |
| `node games/starcraft/tests/dense-browser-e2e.mjs` | 合成密集主机／预测战场、五视区帧率、真实移动输入、750 毫秒模拟确认和零新增素材下载 |
| `node games/starcraft/tests/audio-browser-e2e.mjs` | 五视区的七类死亡／攻击原生播放、同帧自爆、隐藏来源、静音和就绪后零下载，保留三十五张截图 |
| `node games/starcraft/tests/cue-browser-e2e.mjs` | 五视区的四类施法帧边界与取消，以及静音、后台、恢复、死亡、追帧、过期与十二来源并发；保留二十张截图 |
| `node games/starcraft/tests/enhanced-assets-e2e.mjs` | 离线重建 61 帧，原始 Alpha 与重复帧、红蓝队色、实际返回尺寸、不可变交付、原图回退和错误输入拒绝 |
| `node games/starcraft/tests/enhanced-browser-e2e.mjs` | 经典／增强两种画面的七视区与倍率流程，核对实际绘制像素、同尺寸 DPR 切换、可信选择采矿、动作与货物、相同规则摘要及零下载 |
| `node games/starcraft/tests/room-browser-e2e.mjs` | 双账号与旁观者、原生音频、五视区建造、实时时钟生产、延迟预测、清缓存重进、资源服务重启、换主与平台结算 |
| `node games/starcraft/tests/seat-browser-e2e.mjs` | 第二席自己的视野、资源、三族面板与语音，敌军离开视野清空面板，水晶可见上部像素命中 |
| `node games/starcraft/build/hosting-check.mjs` | 规则与服务端身份、17 条主机重演、Go 中继竞态与八房间、真实双账号和电脑房间、语言策略；结果位于 `validation/hosting/` |
| `node games/starcraft/tests/multiplayer-fork-e2e.mjs` | 八席分叉、全部可变引用双向隔离、携货与生产重演、真实施法和未来效果、非法恢复、第八席换主与同帧终局；六项结果由主机入口在原预算内执行 |
| `node games/starcraft/tests/ecology-e2e.mjs` | 燃烧与恢复边界、逐像素供能、菌毯种子／扩张／消退、1024 活动格、完整占地、迷雾、检查点与正常经济重演 |
| `node games/starcraft/tests/ecology-browser-e2e.mjs` | 五种视区实际修理、菌落和萃取场建造、原生菌毯和火焰像素、消退，保留二十五张截图 |
| `node games/starcraft/tests/maintenance-e2e.mjs` | 修理参数与矿气边界、八类目标、六方向和邻接建筑、编组与队列、换工人续建、三族施工伤害、电脑、检查点和重演 |
| `node games/starcraft/tests/maintenance-browser-e2e.mjs` | 五种视区的 R／右键／触屏修理、换工人续建和编组修理，保留十一张截图 |
| `node games/starcraft/tests/economy-e2e.mjs` | 三族百人同矿、占用与等待、原始采集时长、矿气枯竭、建造失败、合法气矿出口、检查点和重演 |
| `node games/starcraft/tests/economy-assets-e2e.mjs` | 原版矿块、三族容器与手部偏移、固定声音编号，以及全部压缩音源的 PCM 还原 |
| `node games/starcraft/tests/economy-browser-e2e.mjs` | 三族五视区搬运与建造反馈、44 像素头部操作、真实原生音频非零采样、静音和加载后零请求 |
| `node games/starcraft/tests/hud-assets-e2e.mjs` | 三族原版控制台、图标与线框调色板、动态头像、17 项实际图案边界与原始尺寸、原版九宫格位置和建造分页 |
| `node games/starcraft/tests/formation-e2e.mjs` | 十二兵、攻击移动、混合体型、反复下令、占位与动态障碍、两批部队的远处预留落点、队列、恢复及重演，停稳后连续 480 帧静止 |
| `node games/starcraft/tests/combat-e2e.mjs` | 原版包围框与火焰发射位置、三档溅射相邻整数、友伤与保护对象、护盾护甲与最低伤害、跟踪与非跟踪弹体、飞龙弹射、寿命、延迟发射、恢复及重演 |
| `node games/starcraft/tests/combat-browser-e2e.mjs` | 四种设备视区分别真实操作坦克、火焰兵与飞龙，验证范围命中、友伤过滤、在途弹体与原版查色表的实际画布像素，保留十二组夹具截图 |
| `node games/starcraft/tests/roster-e2e.mjs` | 三族正常经济到高级兵种，变形人口与退款、生命比例、隐身、侦测、潜地、穿刺、空中溅射、腐蚀孢子、升级与重演 |
| `node games/starcraft/tests/roster-browser-e2e.mjs` | 五种视区分别操作三族高级生产、变形、隐形或潜地与交战，共十五条夹具流程，保留隐形、虫茧和潜地图像及截图 |
| `node games/starcraft/tests/spells-e2e.mjs` | 正常经济到支援单位与研究、原版编号、施法射程和能量、八帧状态、治疗、友伤、扫描、取消、恢复及重演 |
| `node games/starcraft/tests/spells-browser-e2e.mjs` | 五种视区实际操作生产和十项技能，核对原版查色表与实际像素，保留防护罩、辐射、蓄力与扫描截图 |
| `node games/starcraft/tests/arcane-e2e.mjs` | 两族正常经济、两类合体、风暴、幻象、精神控制与异族经济、召回、虫族法术、持久场地、边界、恢复及重演 |
| `node games/starcraft/tests/arcane-browser-e2e.mjs` | 五种视区各完成神族与虫族流程，操作生产、十四项新增技能和两类合体，保留四十张夹具截图 |
| `node games/starcraft/tests/arsenal-e2e.mjs` | 正常神族经济到航母、金甲虫与电池，弹药容量与退款、隐藏、战斗、原版研究编号、护盾边界、运输、所有权、幻象、恢复和重演 |
| `node games/starcraft/tests/arsenal-browser-e2e.mjs` | 五种视区实际生产航母与弹药、攻击、停止、研究容量、补盾及装载中制造，保留二十张夹具截图 |
| `node games/starcraft/tests/operations-e2e.mjs` | 正常人族和虫族经济、放雷、感染与中立附属、感染人自爆、免费通道与堵塞恢复、核弹制造与人口、追踪取消、原版伤害、检查点和重演 |
| `node games/starcraft/tests/operations-browser-e2e.mjs` | 五种视区各完成两族特殊作战操作，保留三十张夹具截图，验证原版图标、无常驻字母和核爆完整时长 |
| `node games/starcraft/tests/navigation-e2e.mjs` | 原始升降脚本、七类建筑、空中武器、落地预留与动态阻挡、中立附属与核弹人口、经典集结、巡逻、跟随、队列、检查点和正常经济重演 |
| `node games/starcraft/tests/navigation-browser-e2e.mjs` | 五种视区各完成三族集结、巡逻、跟随与强制攻击，人族另验证升降和附属重连，保留五十五张截图 |
| `node games/starcraft/tests/match-e2e.mjs` | 采集、施工、生产、资源边界、权限、退款、检查点、双副本、电脑整局和命令重演 |
| `node games/starcraft/tests/races-e2e.mjs --full` | 三族开局、供能、幼虫编组、半人口、瓦斯、工蜂取消恢复、跨族电脑整局和操作重演 |
| `node games/starcraft/tests/technology-e2e.mjs` | 三族瓦斯科技、附属绑定、升级取消、生产退款、空地武器、体型、射程边界、冷却、空军移动、检查点和重演 |
| `node games/starcraft/tests/transport-e2e.mjs` | 三族经济到运输、容量与预留、隐藏乘客、全部与单独卸载、无落地点恢复、地堡、毁坏、非法乘客、检查点和重演 |
| `node games/starcraft/tests/research-e2e.mjs` | 原版研究费用、三级科技门槛、重复项目、退款、断电暂停、攻防护盾、速度射程、主巢、坦克切换与最小射程、恢复和重演 |
| `node games/starcraft/tests/browser-e2e.mjs` | Chrome 内真实鼠标和浏览器信任的触摸事件，桌面、手机横竖屏、Pad，生产、建造、拖动、缩放与结局 |
| `node games/starcraft/tests/browser-e2e.mjs --races` | 在上述设备流程外，操作神族水晶塔与传送门、虫族孵化池和幼虫编组并留存截图 |
| `node games/starcraft/tests/browser-e2e.mjs --technology` | 四种设备视区内分别操作三族瓦斯科技、空军生产、研究和坦克架起收起，保留浏览器结果与截图 |
| `node games/starcraft/tests/browser-e2e.mjs --races --technology --transport` | 18 项浏览器流程，四种视区分别完成三族科技、研究、运输与多次装卸，保留已装载与最终截图 |
| `node games/starcraft/tests/input-e2e.mjs` | 水晶目标选圈像素、默认鼠标框选、Shift 选择、编队、公共全屏与回退、边缘移屏、手机和平板横竖屏长按框选、直接平移、取消和双指缩放 |
| `node games/starcraft/tests/walking-browser-e2e.mjs` | SCV 行走本体第零组、32 朝向与不同逻辑时刻、经典／增强图像实际像素、工作覆盖、携货偏移及四视区原生输入采矿交付 |
| `node games/starcraft/tests/animation-data-e2e.mjs` | 独立读取公开明文程序，核对全部指令、入口、原始字节 PC 与对象图像映射 |
| `node games/starcraft/tests/animation-kernel-e2e.mjs` | 25 项图像程序隔离契约；入口／正常推进、附图、随机、代次与局部序号，不代表整局或原生时序 |
| `node games/starcraft/tests/animation-e2e.mjs` | 42 项；行走、工作、普通空地开火与退出、独占采集、失能、死亡、检查点、fork 及重演 |
| `node games/starcraft/tests/animation-checkpoint-e2e.mjs` | 旧固定失败输入的显式视觉 Init，保留完整旧规则字节，拒绝伪造连续相位 |
| `node games/starcraft/tests/animation-browser-e2e.mjs` | 经典／高清四视区的原生输入、行走与开火身体像素、冻结 100 次绘制和保存偏移的点击几何 |
| `node games/starcraft/tests/render-browser-e2e.mjs` | 经典／增强与四视区的非缓存像素对照、同帧指令／建造／隐形／升空／恢复／投降、列表和小地图重复工作约束 |
| `node games/starcraft/tests/hud-e2e.mjs` | 三族在桌面、手机、320 像素窄屏、横屏和 Pad 的十五项界面验收，读取已绘制像素检查图案居中并保留建造页截图，五种视区实际框选十二兵、下令并确认停稳 |
| `node games/starcraft/build/lint.mjs` | 本游戏全部源码的目录、命名、注释、运行时、数值和输出目录策略 |
| `node games/starcraft/tests/path-regions-e2e.mjs` | 按半径共享障碍、精确连通与原路线排序、256 种相邻遮挡、动态桥口、最大格号、完整恢复及重演 |
| `node games/starcraft/tests/computer-resource-e2e.mjs` | 矿物枯竭后的遥采和公开地形侦察、矿气改派、原始钱包与基础兵预算边界，以及实际八席失败状态的收入／生产／恢复／重演 |
| `node games/starcraft/tests/lint-e2e.mjs` | lint 正例与反例 |

结果、命令轨迹与设备截图位于 `.local/starcraft/validation/`。浏览器测试需要已安装的 `agent-browser` 和 Chrome／Chromium。24 个入口统一使用 `build/browser-tools.mjs`：优先保留 `AGENT_BROWSER_EXECUTABLE_PATH`，其次查找 PATH 和当前系统的常见安装位置；显式路径无效时直接失败，不自动下载安装。调用方按普通环境变量传入完整路径，路径中空格予以保留。工具的系统路径分支测试不代表已在对应系统完成游戏验收。

测试用 `?test=1` 暂停实时时钟，通过原规则推进帧数，生产、采集、建造和战斗都使用同一规则。普通页面和认证房间测试按现实时间推进。认证房间另外测量原生输入到画布像素、显示帧间隔与 750 毫秒传输延迟下的本地预测。上述验收均使用 Chrome 和触屏模拟；物理设备、正式网络及 Windows 原程序相同场景对照仍未完成。

增强素材的离线重建和验收使用 `.local/starcraft/tools/imagegen/bin/python`，安装 `openai==3.65.0` 与 `Pillow==13.0.0`，缓存与临时目录仍放在 `.local/starcraft/`。原始模型输出、参考图和提示词位于 `.local/starcraft/imagegen/`，身份记录为 `build/enhanced-inputs.json`。执行 `.local/starcraft/tools/imagegen/bin/python -B games/starcraft/build/enhance_assets.py` 仅从已有结果重建 `.local/starcraft/enhanced/`，不会再次调用计费接口；缺少输入时须先恢复已核验的原稿。CI 和游戏运行时不调用生图服务。

本轮鼠标、小地图、Shift 路径、目标选圈、自由还击及网页内全屏修正见 [操作补充](../../docs/research/starcraft/input-followup.md)。
