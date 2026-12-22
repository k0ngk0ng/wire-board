# RuneMaster Puzzle 初代规则取证

目标是 ATTOMEDIA 的初代 RuneMaster Puzzle。Apple ID 为 470156573，首发日期为 2011-10-21。RuneMaster II 和 Polarbear 的 Runemaster classic 均不是本次规则来源。

用户要求单人给定目标即可，当前不设计对战。这个单局终点是平台接入范围，局内交换、消除和反馈依据初代产品资料核实。

## 来源与版本

- 官方商店 https://apps.apple.com/us/app/runemaster-puzzle/id470156573
- 官方公开元数据 https://itunes.apple.com/lookup?id=470156573&country=us
- 初代产品 Android 3.5.5 原包保存在 `.local/runemaster/research/original-runemaster-3.5.5.apk`。
- APK SHA-256 为 `cddbfad0bd5d52b46faf932c795cb584d2f458a51dbddc19002562bbdfa4ad8f`。
- 规则静态观察对象为包内 `lib/arm64-v8a/libgame.so`，SHA-256 为 `f1c7115a386d81e551ad8e65cf274d5b4c083acff77cf426ef02ad82d9c29698`。
- 包内 `assets/string_en.lng`、`assets/string_zh-Hans.lng` 的帮助和道具键提供文字证据，原文保留在 `.local/runemaster/research/original/`。
- 3.3.3 与 3.5.5 的两套主要棋盘图集及全部 45 个 OGG 音频共 49 个媒体文件字节相同，对照结果保存在 `.local/runemaster/research/version-media-comparison.json`。
- 静态分析没有执行原版程序，没有解密、移除签名或绕过付费。ARM64 代码观察能证明所取 3.5.5 的程序分支，不能单独证明 2011 首发包的所有行为。

## 棋盘与交换

棋盘为 5 列 7 行。原生 `PuzzleLayer::onEnter` 在 `0x26bacc`、`0x26bad0` 传入 5 和 7，随后调用规则初始化。

交换支持点击两颗相邻符石和拖动。每次合法交换扣一点精神力，未形成消除的交换仍然成立。`tutorial_swap_desc`、`tutorial_match_desc1` 与官方商店说明共同确认横、纵及双斜线四颗以上同色连续符石消除。

原生 `KPuzzleLogic_Base::Changable` 位于 `0x2c5c40`，普通交换的格点距离平方上限为 2。`KPuzzleBody_SinglePlay::GD__Changable` 位于 `0x26355c`，启用 Jump Swap 道具后将上限设为 8，因此允许两格范围内的各类偏移。被冰冻的起点或终点不能交换。

## 计分与多重消除

按颜色分别统计同一阶段全部消除线，每条线贡献 `长度减二` 个有效点。设某颜色有效点之和为 `e`，则该颜色的基础分如下。

| 有效点 e | 基础分 |
| --- | --- |
| 2 | 100 |
| 3 | 200 |
| 4 | 400 |
| 5 | 800 |
| 大于等于 6 | 800 × (e − 4) |

本阶段总分为所有颜色基础分之和，再乘以连锁轮次。直接消除乘 1，首次下落引发的消除乘 2，之后乘 3、4，以此类推。

| 布局 | 基础分 |
| --- | --- |
| 一条四连 | 100 |
| 一条五连 | 200 |
| 一条六连 | 400 |
| 一条七连 | 800 |
| 同色两条四连 | 400 |
| 同色四连与五连 | 800 |
| 同色两条五连 | 1600 |
| 同色三条四连 | 1600 |
| 异色各一条四连 | 200 |

Double 和 Triple 按同一种颜色的消除线数成立。相交和不相交均可，同色两线为 Double，同色三线为 Triple。异色各一条四连分别计分，不触发同色 Double 奖励。

依据为原生 `M__GatherOperation_Step1` 的 `0x266e8c`、`M__GatherOperation_StepFinal` 的 `0x267090` 以及 `GD__CrossMatchCheck` 的 `0x26505c`。有效点查表位于 `0x5bb3f4`，值依次为 1、2、4、8，显示分数以每单位 100 分换算。

帮助键 `tutorial_scoring_desc`、`tutorial_doubleScoring_desc`、`tutorial_tripleScoring_desc` 与 `tutorial_combo_desc2` 可作为文字对照。中文三重帮助比英文该键完整。帮助中以交叉图形说明最少七颗可 Double，不能据此把所有布局的去重符石数直接代入得分。

## 精神力与发光符石

消除包含精神力的发光符石，每颗恢复本阶段该颜色的消除线数，至少恢复一点。同色 Double 每颗回两点，同色 Triple 每颗回三点。异色同时各一线的精神力分别按一倍恢复。Double Spirit 道具再将恢复值乘二。

整次交换的全部下落连锁结束后，根据本次累计消除线数生成发光符石，每条线一颗。生成候选为整张棋盘的普通、未发光、未冰冻格。不会在连锁中途生成新发光符石供同次后续连锁收集。

发光符石具有五次交换寿命。每次交换结算时先扣旧发光符石一次寿命，归零就不再发光，然后生成本次奖励的发光符石。寿命随符石下落保留。

依据为 `GD__OneMoveOperation` 的 `0x266490`、`GD__MakeSpiritToCellByRandom` 的 `0x2652f4`、`_GatherSpirit` 的 `0x267388`，以及 `KPuzzleData::MatchAll_Begin` 的 `0x2ca7cc` 和 `MatchOne_Begin` 的 `0x2ca7d8`。帮助键 `tutorial_match_desc2`、`tutorial_matchSpirit_desc`、`tutorial_doubleSpirit_desc` 和 `tutorial_tripleSpirit_desc` 提供对应说明。

## 提示与风暴进度条

Hint 本身不扣精神力或机会库存。原生提示先寻找一步可消除操作，没有时搜索两步布局。依据为 `MakeHint` 的 `0x268588` 和 `PuzzleLayer::showHint` 的 `0x279910`。3.5.5 菜单经 Chance 界面进入，`ChanceLayer::btnClick` 的 `0x23375c` 调用提示后以取消标志退出，`PuzzleLayer::chanceEnd` 只对实际使用机会的路径扣数量。

蓝条按交换次数消耗。`PuzzleLayer::updateNumberData` 的 `0x26c830` 到 `0x26c864` 使用交换次数与风暴阈值计算进度，没有使用现实秒表。首段阈值为 50 次交换，依据为 `GetMoveNumForIceStorm` 的 `0x264260`。

以 Easy I-1 为例，原生旧关卡序号为 1，满足风暴处理条件。第 50 次交换结算时触发风暴预警，第 51 次开始冻结一颗符石，之后每五次交换追加冻结。第 51、56、61 等次交换冻结一颗，第 96 次起每五次冻结两颗。冻结时会去掉目标原有的精神力发光状态。冻结目标仍参与同色消除，下落移除逻辑依据匹配标志而非冰冻标志。所有连锁完成后都会经过该结算路径，存在消除的交换同样可能触发风暴。

原生 `M__MatchFailed` 在 `0x266a64` 到 `0x266b28` 包含阈值、五步间隔与冻结数量升级。`ReadyGameInfo::getOldLevelValue` 在 `0x29ed48`，`selectMissionStage` 在 `0x29eccc`。

## 道具语义

原包 `ItemString_0` 到 `ItemString_9` 共十种道具。英文和中文 Jump Swap 存在差异，以上述原生距离判断为准。

| 编号 | 效果 |
| --- | --- |
| 0 | 当前交换中获得的精神力加倍 |
| 1 | 当前交换与连锁得到的分数加倍 |
| 2 | 连续选择同组的三颗符石，将后两颗改为第一颗颜色 |
| 3 | 收集棋盘上全部可用精神力 |
| 4 | 随机重新排列棋盘 |
| 5 | 当前交换及连锁获得额外分数，帮助列明 500 分 |
| 6 | 生成两颗发光符石 |
| 7 | 连续成功获得分数时增加奖励，断开后结束 |
| 8 | 摧毁选择的一颗符石 |
| 9 | 当前交换可选择距离翻倍 |

具体道具初始库存、当前平台给定目标模式的装备组合仍需核对。不能将调查时任意分配的库存记为原版初始值。

## 音乐与音效

局内背景音乐为 `Music_02.ogg`。原生 `PuzzleLayer::MsgLoop` 在 `0x26d3c4` 传入编号 41，`SoundManager::playMusic` 使用的资源表在 `0x6fae20`，编号 40、41、42 分别对应三首音乐。

| 事件 | 原版资源 |
| --- | --- |
| 选择 | wavRuneSelect.ogg |
| 交换 | wavRuneChange.ogg |
| 匹配 | wavMatched.ogg |
| 下落 | wavRuneDrop.ogg |
| 新发光符石生成 | wavGatherSpirit.ogg |
| 消除或道具回收精神力 | wavSpiritAdd.ogg |
| 提示 | wavHint.ogg |
| 道具使用 | wavItemUse.ogg |
| 开局 | wavLevelGo.ogg |
| 成功 | wavLevelClear.ogg |
| 失败 | wavLevelFailed.ogg |
| 风暴预警 | wavPenaltyBell.ogg |
| 冰冻 | wavPenaltyIce.ogg |
| 下雪 | wavPenaltySnow.ogg |
| 精神力不大于三点且数值发生变化 | wavWarningHeart.ogg |
| Double 到多重 | wavCross_02.ogg 到 wavCross_06.ogg |
| 连锁 | wavCombo_01.ogg 到 wavCombo_07.ogg |

`updateBoard_CrashStart` 在 `0x26e444` 先播放普通匹配声。两线到六线分别播放 Cross02 到 Cross06，首次下落连锁播放 Combo01。多重和连锁同时发生时，两类音效均播放。精神力音效的事件由调用路径确认。普通消除回收和 Gather Spirit 道具均发送 10037 消息，再进入 `gatherSpirit`、`makeSpiritAni`，在 `0x273e78` 播放编号 17，也就是 `wavSpiritAdd.ogg`。新发光符石生成发送 10038 消息，进入 `makeSpiritCell`，在 `0x271c24` 设置编号 20 的声音回调，经过 350 毫秒等待和 300 毫秒生成动作后播放 `wavGatherSpirit.ogg`。该回调通过 `0x740528` 的 ELF 重定位指向 `soundActionPlay`。不能依据文件名把这两个事件对调。

低精神力提醒由 `warningSpirit` 的 `0x26b4bc` 到 `0x26b50c` 控制，当前精神力不大于三点，并且与上次记录值不同，才播放一次编号 43。函数随即记录当前值，重复渲染、数值未变化时不会再播。恢复到三点以上时，`0x26b600` 到 `0x26b638` 停止警告视觉效果并记录恢复后的数值。这个分支没有设置声音周期循环。

完整音频编号到文件名对照来自原生资源表。应通过平台音频接口播放原版音源，保留原始波形及事件时序。

## 布局与动画时长

3.3.3 的 ARM32 与 3.5.5 的 ARM64 规则画面都使用 320 × 568 的 Cocos 坐标。`PuzzleLayer::updateBoard` 在 ARM64 的 `0x26dfc4`、ARM32 的 `0x12e168` 确认符石中心为 `x = 71 + 52 × 列`、`y = 568 − 111.5 − 53 × 行`，原点在左下方。使用两倍素材时，横向步距为 104 像素，纵向为 106 像素。

经典早期 iOS 教程采用更矮的 HUD，320 像素宽截图的首排中心约在顶部 90 像素处。不能把后期 320 × 568 的绝对纵坐标直接搬到 640 × 960 的经典画面。经典版纵向位置须依据原版教程截图对齐，并单独确认棋盘底行、道具栏和提示按钮均无遮挡。

经典教程和最早商店截图的底部为原木卷轴。`easy_ui_down.png` 和 `easy_ui_up.png` 在旧图集中保留，但两个已取得原生版本都没有对应字面字符串，不能将其旧版实际用途判为已确认。3.5.5 的直接引用为 `PuzzleLayer::init` 在 `0x26a930` 使用 `puzzle_ui_bg.png`，`LayerInfo::init` 在 `0x24fae4` 使用 `ui_up.png`、在 `0x24fbd8` 使用 `menu_ui_down.png`。经典画面不额外覆盖 `easy_ui_down` 金色花板的依据是原版截图对照。

| 动作 | 已观测时长和方式 | 原生位置 |
| --- | --- | --- |
| 两颗符石交换 | 160 毫秒，Cocos EaseInOut，rate 为 5 | MsgLoop 的 0x26d0f0 到 0x26d108 |
| 符石爆碎图集 | 完整序列 350 毫秒，每帧为 350 除以图集实际帧数 | updateBoard_CrashStart 的 0x26e728、0x26e7b8 |
| 下落一格 | 150 毫秒 | MsgLoop 的 0x26d394、表 0x5bc688 |
| 下落二到九格 | 180、210、240、270、300、330、360、390 毫秒 | 同上 |
| 下落超过九格的分支 | 固定 180 毫秒 | 0x26d7f0，常量 0x5bb5c8 |
| 匹配前抖动 | 上下各 5 个逻辑像素，每段 34 毫秒 | vibrateRune 的 0x277e54 到 0x277ea4 |
| 多重与连锁文字 | 1 秒弹性放大到正常大小，同时上移 25 个逻辑像素 | showText 的 0x270a14 到 0x270a5c |
| 同时出现的第 n 个文字 | 延迟 n × 150 毫秒，纵向错开 (n−1) × 30 个逻辑像素 | showText 的 0x27098c 到 0x270a10 |

常驻发光符石依据剩余交换寿命选择静态图。原生表按黄色、蓝色、绿色、红色、紫色排列，各色依次使用 `yellow_01.png` 到 `yellow_05.png` 等同名序列。索引为 `颜色编号 × 5 + min(剩余寿命, 5) − 1`。只剩一次寿命时，使用 200 毫秒淡入的重复闪动。`daguz_e_001.png` 等 `_e_` 图属于爆碎序列，不能作为常驻发光动画循环播放。

以上时长是所取原生版本的静态动作常量。没有执行原版进行运行时测量，未确认的额外等待、音频输出延迟或首发版本差异没有补造数值。

## 首局参数与版本边界

原版镜像的教程截图清楚显示 Easy I-1 从 15 点精神力、0/500 分、三次继续机会和空道具栏开始。该截图源地址为 https://img.ddooo.com/uppic/220622/202206221100142048.jpg ，本地证据为 `.local/runemaster/research/reference-screenshots/9.png`，SHA-256 为 `c6da00f5519ffc1a24dba14554e2414b8807676e80d338924f750dddb02b4a01`。因此单局默认采用 15 点精神力与 500 分目标。另两张教程图显示 Easy I-3 起始为 15 点与 900 分，可交叉核对。

3.5.5 的初始精神力由 `ReadyGameInfo::getLevelMovePoint` 读取远端 `MissionInfo` 的精神力字段，再按账号已购加成增加七点。APK 没有查到该首关 JSON。`SaveGame.plist` 仅含空存档标记。旧截图的 32、35 等中途数值不能直接当初值，先前对话中的 20 也无证据。

原生公开服务根地址为 `http://v30.runemasterpuzzle.com/api/`。本调查仅检查普通公开入口，没有生成登录、签名或请求令牌，没有尝试解密任何请求或存档保护。

较早 Android 1.5.2 下载镜像目前返回 403。对已取得 3.3.3 和 3.5.5 的媒体一致性已经完成核验。首关 15 点精神力、500 分目标和空道具栏已通过原版教程画面核对。三次继续机会的跨版本恢复行为仍需结合原版观察单独确认，不能把付费补充或后续版本每日药水机制混入早期规则。
