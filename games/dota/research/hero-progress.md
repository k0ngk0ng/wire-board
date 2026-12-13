# 全英雄复刻进度

目标仍为经典 6.83d 的全部 112 名英雄、原版操作与完整平台对局。当前工作分支为 `feat/dota`。尚未达到全量发布条件，目录、对象数据、按钮或 JASS 编译成功均不计为英雄技能完成。

规则版本 `6.83d-match-55` 的全英雄集成回归使用同一份战斗数据和共享代码。Sven 与 Sniper 用双英雄对局和扩展战斗场景覆盖，其余 110 名英雄各有独立技能场景。安装原始数据后运行 `python3 -B games/dota/tests/full_roster_e2e.py`，结果见 `.local/dota/validation/full-roster/result.json`。神符引入后，Time Lock 测试用早、晚两组确定性攻击覆盖结界和眩晕的两种结束顺序。圣骑士召回使用可通行格中心与落点的实际距离，单独记录单位落地后的移动。

55 版按 ARO、ASO、ANO、IDO、OEO 和 O6O 复原死亡经验、远距离补偿及附近分金。664 种单位类型、20 项经验覆盖值及 921 个物品码的登记价均有来源记录。缺失等级及非正等级按 0 查表，英雄按实际等级计算。经验分享和附近奖励分别枚举单位。召唤标志来自物编和生效中的限时生命，不能仅靠平台的召唤物分类判断。简单模式的引擎经验倍率不作用于地图直接调用的 AddHeroXP。参见 `tests/experience_match_scenarios.md` 和 `tests/nearby_rewards_scenarios.md`。

单独处理了米波分身的实际死亡位置与连带死亡、血精石复活转交、风暴双雄暂停经验和炸弹人死亡后的远程击杀。附近金和首杀金同帧出现在同一位置时分行显示。原始地图与引擎的静态核对保留在 `.local/dota/validation/nearby-rewards/`。原机同点死亡、携盾米波分身首杀、特殊掉落物原物主及未占用席位的余额仍缺实机对照。财产按平台已占席位和保留的物主记录计算，复制鞋按原生创建时的归属排除。

第 55 版局域网正常时钟实测从观战接入到结算重开共 2737.68 秒。第 1200 帧首波出兵，第 90 波天灾摧毁遗迹，第 54654 帧结算。斯温达到 17 级，火枪达到 25 级。439 条操作共 7480 字节，最大 20 字节，峰值 230 个单位。除初始检查点外没有恢复。独立回环 24 倍速另跑 83 波，期间一次时钟追帧，双方结算一致。记录保存在 `.local/dota/validation/roster-112-55/`。

54 版按地图脚本和物编区分个人赏金、军团余额和团队分金。导出 514 种单位的原生金骰、68 座建筑的原始编号与分金条件。两军余额、阵营击杀、首杀状态、未选人分金和投骰状态均进入检查点与重演校验。玩家补刀、军团补刀和反补分别验证了普通与 EM 下每方塔、兵营和其他基地建筑。死亡队友照常收到建筑团队金，推塔所得的金额按级别计算。原机随机算法已对照原图 1923 条物编输入。平台以房间种子加局号初始化独立赏金通道，原机历史对局的初值和消费顺序未知，具体一局的金币不会逐笔相同。

英雄赏金、终结连杀、助攻和一血按原图 OPO、UW1 和 B1O 等函数结算。伤害记录保留最近 201 条，严格小于 15 秒才可能助攻。原生事件分发和脚本注册顺序支持主奖先于一血，尚缺多人同时命中后的原机实测。原图另有 OEO 的附近经验和财产差奖励，已在 55 版接入。平台按房间席位分配军团击杀的无人参与奖励，离场玩家的特殊余额转发未纳入这一版。来源与复跑记录分别在 `.local/dota/validation/faction-rewards/` 和 `.local/dota/validation/roster-112-54/`。

在平台房间连买侦察守卫与回城卷轴后，原实现可能因服务端校正购买时间而重建整个背包，导致按下和松开落在不同按钮上。54 版逐格复用相同单位的物品按钮。校正原物品购买时间、增加相邻物品后点击仍有效，物品类型改变或清空则舍弃旧点击。通过 `tests/command_slots_browser.py` 检查按住期间四种更新，再用 `DOTA_FACTION_REWARDS=1 python3 -B games/dota/tests/platform_browser.py` 核对落眼、剩余次数和兵线军团余额。

第 54 版在局域网按正常时钟运行 3770.47 秒。第 1200 帧首波出兵，天灾在第 124 波摧毁遗迹，结算帧为 75296。655 条操作共 11172 字节，最大 20 字节，场上单位数峰值为 472。浏览器收到 1 次初始检查点，未触发恢复，结算后成功重开。测试使用自动下令的 Sven 和电脑 Sniper。背包点击修复后的客户端另跑了 24 倍时钟对局，第 84 波结束并成功重开，347 条操作共 5824 字节。两次更早的加速对局各因客户端落后时钟而自动追赶两次，没有校验失配。两种测试的过程、胜负和截图分别保存在 `.local/dota/validation/roster-112-54/` 下。

53 版恢复选中单位的经验条、主属性、攻击与护甲图标、状态栏、无物品栏时的盖板和左上角血蓝条。位置与贴图依据 1.26 引擎、FDF、用户提供的英文地图和已有原机画面。原机比对覆盖 Sven、力量酒馆、近卫塔和兵营。原图采用补丁的 `DisplayEnemyInventory=1`，未获控制权时可查看物品、剩余次数和说明。普通玩家无法查看别人的物品冷却。敌人隐身或最后一个友方视野消失后，已选单位的背包与说明一并清除。兵线单位与状态栏的动态顺序仍需在原机补拍。53 版的军团栏只显示阵营、时间和版本，54 版补上独立军团余额。

命令说明来自原图 750 个能力对象、112 名英雄、313 件背包物品、149 个商店代理和 7 项基础指令。技能学习与施法分别检查 1690 个等级，主动按钮改键检查涵盖 454 个可见按钮。商店与物品栏采用各自的名称和说明。状态图标按原编号合并，已采样 223 种状态。复跑入口见 `tests/unit_panel_scenarios.md`、`tests/unit_buffs_scenarios.md`、`tests/command_tip_model_scenarios.md` 和 `tests/command_tips_room_scenarios.md`。

53 版在局域网按正常时钟跑了 47 分 27.5 秒。测试玩家在第 302 帧选中 Sven，第 1200 帧首波出兵，天灾在第 93 波摧毁遗迹并重开。508 条操作共 8520 字节，最大 20 字节。浏览器仅在初始化时接收了检查点，未发生失步恢复。证据见 `.local/dota/validation/roster-112-53/live/`。

53 版的 24 倍时钟回环对局在第 89 波结束。天灾摧毁遗迹后成功重开。383 条操作共 6420 字节，最大 20 字节。对局收到了 1 次初始检查点，没有失步恢复。局域网正常时钟下另验收过 60 秒默认准备、刷新重连、原版 AP 准备和肉山回巢。

52 版增加背包移动、交换、放下、交付和回售。原图中的使用后禁丢计时和代持形态来自 313 种物品、297 种共享形态和用户提供的地图脚本。两个格位和物品编号放入同一个 16 位参数，换格发送 16 字节，带坐标或目标的操作发送 20 字节。新命令只作用于发出者能控制的单位。队列、魔瓶里的神符和当前冷却跟随物品换格。地面物品与商店库存参与重演校验。换格、交付与满包时的差别经过原图脚本和 1.26 引擎静态核对，未逐项实测 Windows 原机操作。

原图重复列出的攻击和属性加成已分别计入。秘银锤增加 24 点攻击，圣者遗物增加 60，极限法球三属性各加 10，圣剑增加 300。原主组装的圣剑由队友代持时不加攻击，首次被敌人拾取后切到夺取形态，再次死亡仍会掉落。不朽之守护回收后触发五次百分比回复，正伤害事件在生命结算前额外回复一次并中断，零伤害事件不会中断。相关记录位于 `.local/dota/validation/inventory-orders/`、`.local/dota/validation/rapier-research/` 和 `.local/dota/validation/aegis-expiry/`。

51 版逐项核对了原图 448 个学习键、367 个可施放的主技能、69 个可施放的附加指令和 111 个属性学习键。赏金猎人的忍术按 J 学习，火枪在技能学习菜单内按 O 学习爆头。主技能按英雄技能顺序改键，同一格出现的后续命令继承主键和替代键，额外的两个命令按面板格位排列。按键配置保存在平台账号内，对局仍发送原有操作。独立浏览器用受控对局核对了火枪、撼地神牛、赏金猎人、屠夫、炼金术士、卡尔和六个背包格的真实指令。原图数据核对不等同于在原版客户端逐一施放。

选取英雄和小兵时，先按当前动作包围球筛选，再将模型碰撞球和盒子换算到当前姿态。重叠目标优先检查可选网格。风行者和剧毒术士没有原始碰撞体，使用可选网格。鼠标、触屏、右键、A 和指向施法在浏览器中共用这个判定。点选范围与攻击距离、技能作用范围分开。范围贴图沿地形绘制，坡面与高地边缘、隐藏单位和相邻像素边界的证据在 `.local/dota/validation/unit-picking/browser/`。

平台房间的近卫和天灾各有五个位置。真人可在开局前自行选边，电脑补位。原图的全阵营选择、阵营选择、全随机、三选一均可搭配简单模式。已验证双方选边、十席满房、开局锁定、重连与四种模式实际入场。全随机按原槽位每半秒处理一席，空位也占用时间。AP 选人扣 250 金的依据是原英雄物编标价、普通模式的退费条件，以及重选门槛与重选费用之间的差额。已有普通模式原机截图与净扣 75 一致，尚缺 AP 直接购买后的原机截图。

真实房间由 `DotaMatch.open` 创建，按原图分开计算选人和出兵。服务端在第 300 帧开放普通酒馆。49 版开始，等待房间和独立试玩可设置准备时间，四种模式默认在 1200 帧出兵。固定时间从进图算起，统一用剩余整秒向上取整显示。选择原版时，AP、阵营选择、全随机和三选一首波分别在 3020、2120、1820 和 2420 帧出现，保留原图时钟采样。预设模式以房间启动为确认时刻，原脚本 10 毫秒的预设命令在 50 毫秒步长下归入开局帧。首波同时出现两个赏金符，首个小野检查在 30 秒后。独立战斗场景用 `new DotaMatch` 从选定英雄即开战的局面检查技能和物品，不能以此证明房间时序。

肉山的出生点为 (4176, -2288)，索敌范围 150，守卫距离与最大守卫距离均为 600。按原脚本分开处理九个允许发起普通攻击的矩形、三个肉山活动矩形和中立守卫的追击。越界复核每十秒一次，第二次检测到越界才强制归位。正常脱战会走回原位。视野丢失、回巢时的眩晕和沟壑封路、死亡重生、二次交战与检查点按同一份数据回放。原机的每帧寻路与仇恨切换仍需独立校对。

50 版已按原地图对象数据和引擎静态证据接入肉山 A14B 重击、ANss 法术抵挡、ACtc 重踏及减速、A142 护甲和成长。重踏按附近合格单位数判断，常态需三个，生命低于 400 时需两个。攻击、免疫、驱散和复活有规则重演对照。原机 AI 的两个入口何时调用、同帧法术抵挡次序及随机数序列尚未实测。双方失去视野时检查附着模型及发射的粒子是否同时消失。

技能、物品、召唤物、能量环与酒馆共用扇形冷却遮罩，到期即清空。浏览器按普通冷却、打断、刷新以及跳帧检查了绘制像素。移屏时，静态模型批次只更新发生变化的实例，小地图按视野版本更新薄雾，视区框继续随镜头投射到真实地形。

两方各有 34 座建筑参与对局。点击本方自己的能量环可以买活和使用防御符文，两个命令各占 12 字节。顶部资源栏和计分板已在五种视口核对，选边、英雄和能量环使用同一席位的阵营与颜色。平台创建列表与等待区共用从加载图裁出的封面。

平台的十人开局基准包含两位真人和八个电脑。路径与视野在 Go 服务内加速，客户端仍使用同一组规则的 JavaScript 版本。对照 290 条路径的 26,177 个逐点坐标以及 79 组视野蒙版。49 版首波之后连续处理 20 个规则帧的单房间中位耗时为 864 毫秒，最慢的一帧约 99 毫秒。数据取自开发机三次独立运行。与其他回归并行时处理 20 帧约需 1.51 秒，尚未量到多房间持续负载下的帧率。

50 版的同组开局基准中，20 帧耗时中位数为 642 毫秒，最慢单帧约 85 毫秒。重复的建筑视野计算改为复用可见蒙版，1,088 次对照的视野与探索结果均与完整重算一致。密集移动在 28,722 帧的样本中与修改前逐秒校验，1,436 个检查点和结束摘要相同。客户端按帧保存尚未验证的时钟。推算不超出上次时钟 24 帧，超过 120 帧的真实缺口才触发超限恢复。摘要不一致、输入序号断开以及主动重连仍有各自的处理路径。

49 版的局域网实测截图与平台房间验证见 `.local/dota/validation/roster-112-49/`。默认局正常时钟下，第 1179 帧中路没有兵，第 1211 帧出场三近一远。浏览器核验四种模式与入场后锁定，规则层核验 24 个模式和时长组合及 53 次恢复。使用默认 60 秒时省略时长字段，显式 0 选择原版时长。开局设置不进入常规操作包。

49 版另用 24 倍测试时钟跑完整局。浏览器加载完成后接入测试玩家，Sven 在第 314 帧选中。第 1200 帧首波出兵，第 65,374 帧天灾摧毁遗迹，比赛共 107 波，随后成功重开。373 条操作共 6,252 字节，最大 20 字节。观战端共接收 7 次检查点，含初始同步。正常时钟的局域网开局测试中，刷新恢复后至首波行进只收到初始化的 1 次检查点。本版未实测正常时钟整局。

在 `.local/dota/validation/roster-112-47/` 查看 47 版正常开局与 24 倍时钟整局验证。第 89 波天灾获胜后重开，261 条操作共 4,360 字节，最大 20 字节。

在 `.local/dota/validation/roster-112-45/` 查看 45 版试玩验证。该版在本机以 24 倍测试时钟运行到第 78 波，天灾摧毁遗迹后成功重开。对局时间 2339.5 秒，312 次操作共 5272 字节，单次最多 20 字节。上版 `6.83d-match-44` 在局域网正常时钟下打到第 80 波，近卫获胜并重开，记录见 `.local/dota/validation/roster-112-44/live-wire-victory.json`。两版的对局均由测试玩家发送合法指令，浏览器观战并检查结算。

商店登记 313 种物品形态、92 条配方。25 家商店的 240 个货位分别核对报价及购买。常规对局的激活、被动、库存变化与死亡处理仍按物品分类验证。桃子和毒粉保持原图模式限制。六种神符、魔瓶、信使、死灵书单位指令、林肯抵挡死亡缠绕及暗杀、拉比克窃取后离开寄生宿主均有独立测试。无原始施法范围的魔瓶与两种药品暂按双方碰撞半径接触处理。原生格挡时序、部分特殊物品与技能的叠加顺序仍需核对。

当前局域网试玩有 112 名可选英雄。最后加入变体精灵、娜迦海妖、哥布林工程师、地卜师、死灵飞龙、炼金术士、精灵守卫、黑曜毁灭者、末日使者、天穹守望者和拉比克。按用户提供的 6.83d 地图核对英雄编号、酒馆位置、448 个主技能的归属和 224 组选中／移动语音。不同英雄的被动、转化、召唤和辅助命令需要分别验收。拉比克的窃取派发遍历使用模拟的来源事件，仍须核对真实施法产生的全部后续效果。

112 英雄版本在 `.local/dota/validation/roster-112/` 保留了 11 场加速单人和两场五对五。队伍自然摧毁对方遗迹后重开，重演同步操作包最大 20 字节。局域网原格位检查、带账号的平台房间、桌面鼠标、模拟触屏横竖屏和 Pad 测试均另有验证文件。开发机画面和规则回放无法覆盖 Windows 原机的全部行为细节。装备效果、神符、特殊技能组合与原机时序仍需继续对照。

101 英雄版记录。新增巨魔战将、光之守卫、半人猛犸、暗影恶魔、狼人、育母蜘蛛、巨牙海民、美杜莎、神谕者、牛头人酋长、德鲁伊、发条地精、灵魂守卫、凤凰、地精撕裂者、灰烬之灵、大地之灵、谜团、祈求者和熊猫酒仙。

这 20 名英雄的独立技能验证均已通过。局域网版本复核了原酒馆格位、祈求者选人、鼠标和触屏行走与热刷新。独立单位可用 16 字节无目标指令和 20 字节单位目标、地面目标或拾取指令。浏览器加载会针对原图 IceBolt 的特定摘要以经典版材质布局读取副本，保留包内原文。原机的技能时序与特效仍需逐项核对。

81 英雄版记录。新增极寒幽魂、地穴刺客、幽鬼、船长、月之女祭司、精灵龙、混沌骑士、魅惑魔女、黑暗贤者、山岭巨人、矮人直升机、风暴之灵、圣骑士、不朽尸王、鱼人夜行者、蝙蝠骑士、深渊领主、寒冬飞龙、幻影长矛手和兽王。

新增的 20 个英雄逐个跑过独立技能测试，另用无规则修改的 20 场单人对局和两场五对五检验胜负、重连和重开。测试按帧加速，独立试玩保持每帧 50 毫秒。81 英雄合包版冷启动 70 包共 119,228,054 字节。原机细节仍需继续对照，包括山岭巨人投掷的物品目标、蝙蝠骑士的转身速度和部分代理触发相位。

61 英雄版记录。新增哈斯卡、噬魂鬼、帕格纳、编织者、裂魂人、圣堂刺客、天怒法师、树精卫士、干扰者和军团指挥官。

61 人版的十场单人和一场五对五加速对局均完成了遗迹摧毁、重放窗口校验和重开。浏览器覆盖全部酒馆格位和单独引爆陷阱、寄生和释放、按键学习与局部镜头切换。冷启动 63 包共 99,077,719 字节，复用 57 包。去掉源文件遍历顺序对版本号的影响后，两组 Python 哈希种子生成相同的规则包。

51 英雄版记录。本轮新加入死亡先知、暗夜魔王、刚背兽、骷髅射手、血魔、双头龙、屠夫、地狱领主、死灵法师、先知、鱼人守卫和虚空假面。保留前 39 名英雄的操作编号。12 个单人对局和两场五对五用普通电脑指令加速推进到遗迹摧毁，覆盖重连、结算和重开。原机随机数、同帧事件次序和伤害精度仍需对照。

用户提供的英文版和中文版地图经 MPQ 读取，主 JASS、地形、通行、装饰物和单位、技能基础表逐项相同。两个压缩档案整体摘要不同。构建使用英文版。运行 `python3 -B games/dota/tests/provided_maps_e2e.py` 查看成员摘要和 REA 读取记录。用 `node games/dota/tests/extended_roster_e2e.mjs` 复核两组十席位选人、技能学习、移动与重演。

本轮按原版时钟模型驱动昼夜指针，视野变更时同步刷新雾层。冰封路径按显式触发求值从第零次开始，绘制十段地贴。先知传送的友军提示取自原小地图模型。血之祭祀按施法和命中位置播放。压缩资源包从上版 53 个变为 58 个，本轮实际复用 52 个。浏览器核对全部酒馆格位、屠夫鼠标与触屏移动及热刷新。技能专门验收、加速对局与原机观测分别记录。

两边共 22 座防御塔都使用原 `Adts` 能力，在己方视野内探测 900 范围里的隐形敌人。塔顶持续显示原 `MagicSentryCaster` 模型。已用隐身 Riki 核对进出边界、两座塔视野重叠、高地、毁塔以及重连。

从 39 英雄试玩起使用 Alternate 呈现 20 座可扎根的近卫古树，按原 RootAngle 朝向 250 度，22 个原建筑地贴共用一张盘根纹理。浏览器与平台服务器使用相同的紧凑规则数据。手机竖屏技能点按已经验证，小尺寸视区的按钮仍受原界面等比缩放限制。

112 名英雄的基础属性、两位小数成长、模型、头像、原酒馆和格位已逐项核对。技能运行时改为独立英雄模块，共同处理施法准入、魔法和冷却、学技能、前摇、弹道、伤害、状态、死亡、电脑操作和检查点。额外状态进入校验；普通联网仍只传操作。

| 英雄 | 本轮已验证 | 仍需继续核对 |
| --- | --- | --- |
| Sven、Sniper | 原有技能迁移、眩晕、低打高 miss、原准星与命令格、对局回归 | 完整原生免疫／阻挡、所有装备与特殊交互 |
| Skeleton King | 四级榔头及延迟火伤、近／远程吸血补充、暴击倍率、三级复活、原模型与声音事件、加速整局 | 原生 PRD、光环原生边界与死亡事件顺序 |
| Lich | 四级 Nova／冰甲／吃兵、双方经验分配、连环霜冻 11 次命中与神杖、原贴图特效和 Mana 飘字、加速整局 | 自动施法、原生目标判定及伤害事件顺序 |
| Luna | 四级月刃真实物理弹道、英雄光环、自身夜视研究、月蚀与神杖、原 Birth／Death 地面效果、加速整局 | 原生弹跳选取／重访／miss、原昼夜钟还原和部分原生视觉 |
| Zeus | 闪电链、单位／地面雷击、静电场、全图大招与神杖、原模型 alternate 形态、原闪电贴图和加速整局 | 原生链时序／代理伤害归属、新代理视野生效顺序 |
| Axe | 四级嘲讽、战斗饥渴、反击螺旋，三级普通／神杖淘汰之刃，原 Spin 动画、A2KD 附着、FC 音效、加速整局 | 原生魔免／护盾／光环细节、PRD 随机分布、原导入模型非法顶点分组的原机解释 |
| Vengeful Spirit | 四级导弹／恐怖波动、正负基础攻击光环、普通／神杖交换、原紫色 SPLK、砍树和加速整局 | 原生光环覆盖、原生位置碰撞修正、零秒计时器与魔法伤害事件顺序 |
| Lina | 四级龙破斩／光击阵／炽魂、普通与神杖神灭斩、双手原附着点、原投射物与闪电、加速整局 | 原生 AOsh 扫掠形状、Ablo 跨等级覆盖、原生 AOcl 时序与同类抗性 |
| Bounty Hunter | 四级投镖／忍术／疾风步、三级追踪、原代理弹跳、目标专属视野、赏金和破隐原飘字、真实 AI 与检查点 | 原生渐隐、护盾消耗、原生重生是否派发死亡事件、原始原生弹道准入 |
| Anti-Mage | 四级法力损毁／闪烁／法术护盾、三级法力虚空，原 h06K 人物残影与透明度、独立动画倍率、原法力虚空、魔抗叠加、真实躲弹道、加速整局 | 原生瞬移和 400ms 字段相位、原生抗性排序、显示单位与视野生效时刻 |
| Phantom Assassin | 四级飞行匕首、友敌闪烁突袭、四次攻击前摇计数、800ms 模糊切换、原 63 透明度和敌方小地图隐藏、三级恩赐解脱、原模型和匕首暴击飘字、加速整局 | 原伤害矩阵、视野生效相位、原技能准入及暴击／闪避／幻象／死亡排序 |
| Ursa | 四级震撼大地／超强力量／怒意狂击、三级激怒，400% 攻速、攻击前摇次数、独立九位攻击加成、原双手特效与加速整局 | 原生攻速上限、首次怒意狂击与伤害捕获顺序、310ms 重置与攻击前摇相位 |
| Crystal Maiden | 四级冰霜新星／冰封禁制／辉煌光环，三级普通与神杖极寒领域、全球回蓝、独立定身与 DOT、持续施法打断、原模型和循环音效、加速整局 | 原生持续施法同帧结束顺序、净化和免疫准入、原空间音效衰减 |

| Lion | 四级离散穿刺／抬升／落地眩晕、原鸡变形与还原、引导吸蓝和循环声、普通／神杖十六目标死亡一指、原模型顶点色、加速整局 | 原生吸蓝溢出和 tick、变形被动压制／移动加成、PauseUnit 事件顺序、原生链选取和伤害矩阵 |

| Shadow Shaman | 四级叉状闪电／原鸡妖术／枷锁，三级普通与神杖十根蛇棒、物理弹道和溅射、原出生／死亡模型、独立操控及加速整局 | 原生 ANfl 锥形与目标顺序、枷锁 tick／断链／原护盾、AOwd 零召唤数分支、原生出生和尸体移除相位 |

| Juggernaut | 四级剑刃风暴／真实可移动治疗守卫／剑舞，三级普通与神杖无敌斩、原 Spin 循环、原治疗和刀光轨迹、插入普攻、加速整局 | 原 AOww 普攻／法球例外、原生同帧伤害顺序、治疗光环刷新与叠加、零计时器／跳跃／无敌相位、原暴击动画与飘字 |

| Dazzle | 四级毒性之触／薄葬／暗影波，三级普通与神杖编织、原毒镖与死亡序列、原 DarkHands 和友方倒计时、SPLK、四附着点、加速整局与平台回归 | 原生零计时器、完整伤害与生命事件交错、技能准入、重叠与净化、触发器注册顺序 |

| Warlock | 四级致命链接／暗言术／剧变，三级普通与神杖混乱之祭、生命扣减与嵌套致死分支、真实地狱火微操／魔抗／献祭、独立 Awar 概率计数、原模型特效、平台与加速整局 | 原生伤害监听顺序、剧变结束与计时器相位、Awar 攻击阶段／伤害类型、召唤安装生命周期与原种子 |

| Witch Doctor | 四级麻痹药剂／巫毒恢复／诅咒，三级普通与神杖死亡守卫、独立脚本与原弹道计时、330ms 恢复与零魔法关闭、原开关 BLP、诅咒飘字／死亡序列、十席位守卫弹跳、原 Victory／Stand 与次级弹道像素、加速整局与平台回归 | 原生 AEim 开关／净化／死亡顺序、ANto 召唤／无敌／移除生命周期、缺失默认字段、原生攻击及计时器相位 |

| Leshrac | 四级裂地／恶魔赦令／闪电风暴、六种普通／神杖新星，350ms 落地、40 次赦令、两套独立闪电计时、免费关闭与独立冷却、原模型／波纹顶点像素和触屏、加速整局 | 原生 AUin／AOcl 默认与目标、事件上下文和触发注册顺序、Absk 瞬发时序、原地形时钟及完整形变管道 |

| Shadow Fiend | 近、中、远影压共 12 个等级组合、真实收魂飞行／15至36上限、全单位减甲与滞留、三级魂之挽歌／死亡放魂、原 X/C 格位热键／触屏和 16 字节操作、原模型像素与加速整局 | 原 AHad 滞留相位、伤害类型矩阵、代理原生技能枚举与零计时器、原随机和事件顺序 |

| Centaur | 四级马蹄践踏／双刃剑／反击，三级奔袭、攻击开始反伤、215 目标中心范围、自伤变换、独立友军碰撞与共享防重复标记、原图标／双脚特效和触屏、加速整局 | 原 AOws 目标枚举、负伤害准入、AEah 默认、光环叠加、零计时器与路径／死亡顺序 |

| Omniknight | 四级洗礼／驱逐／退化光环，三级普通与神杖守护天使、285 纯伤与严格生命边界、350 原光环、B014 定时魔免、原 +1000 护甲和 +25 生命恢复、全图友方建筑保护、原模型像素与加速整局 | 原 Aams 模式与驱散、原生光环相位／枚举、20ms AUfa 载体同帧顺序、法术准入和各类叠加 |

原 Aloc 不能直接解释成隐藏：普通 Aloc 保留脚本可见性与原模型，直接选择、普攻、定向技能、定向物品、生命条、小地图和电脑目标单独按原准入处理。另已沿原 AF2／AG2 与 main 注册证明，只有 e00E／e022 在注册后进入原可玩区域时，顺序执行隐藏、关闭寻路、无敌和 20 秒 BTLF；后续显式寿命调用覆盖旧期限。区域边界、进入／重入、399／400 帧、检查点与 Shadow Fiend 到期不收魂的真实 Match 回归通过。原生同帧区域事件次序仍待核对。

拉席克裂地直接驱动原地形顶点，保留原纹理与 UV；15 个顶点的同帧 GPU 变化、结束及检查点恢复已有记录，导航与视野高度不改。[原地形波纹依据](native-terrain-ripple.md) 区分已追踪的位移函数和仍待证明的时钟／顶点应用。

112 个原始英雄分别保留属性能力身份：98 个 Aamk、13 个隐藏按钮的 A0NR、Invoker 无通用属性学习；Drow 的 A0VC 虽以 Aamk 为原生基类，仍是独立英雄技能。学习面板与普通被动图标按原 BLP、格位和 Ihid 字段显示，不叠加自定义数字，原被动图标不再额外变灰。PC、手机和 Pad 的真实学习与 12 字节指令已有记录。原第六级累计属性字段缺失，保留原有每级加二的模拟配置，原生默认仍待校准。

辅助施法指令与四个学习槽分开映射，支持共用学习等级和独立冷却；属性仍为独立学习项。原版按钮格位、负坐标隐藏、主动技能热键优先、键鼠和触屏已通过共用夹具验证，操作仍为 16 字节；这项验证不代替影魔实际技能验收。

英雄测试经过实际 `DotaMatch` 指令流程，包含各级、相邻整数边界和飞行／状态中的检查点重演。浏览器记录保留原模型路径、附着点、同帧 GPU 像素差与截图；这些记录属于 Three.js 复刻验证，不冒充原机截图。基础定义验证另覆盖 112 名英雄的原武器类型，区分近战的未使用声明速度与真正飞行攻击。

树木使用 RJI 的六类原始 ID，保留 3675 个原 DOO 实例及其独立通行／遮挡模板。砍树重组原静态障碍和存活树木的重叠掩码，保留其他对局的缓存；R50 全局每 300 秒按原英雄 250 范围过滤尝试重生。原 Death 模型、重演和重开已有记录；原生枚举边界、死亡可见性和静态阴影仍需原机核对。

共用事件补充分别覆盖施法开始、被取消的合法原施法、物品开始、目标专属视野和单条生命的死亡通知。嵌套伤害致死只结算一次，检查点及复活保留正确的生命标记。死亡通知与原生重生的关系仍是声明的模拟配置；不能把规则夹具通过当成 AIrc／AOre 的原机事件证据。

PauseUnit 使用独立 token，保留已有指令与前摇；穿刺抬升按 fixed256 记录原曲线，头像、血条和模型跟随高度。Hex 保留英雄身份与属性，换成原 Critter 模型、比例、颜色和速度，打断引导并限制攻击、技能和物品；攻击被动压制、移动加成叠加及原生事件顺序仍需核对。原模型顶点色每帧还原后应用，避免颜色累乘与实例池串色。

定身和眩晕已分开：定身阻止走动与攻击，仍允许合法施法和物品。持续施法保存独立状态，正常结束、替换指令、停止、眩晕和死亡仅派发一次 ENDCAST；电脑的常规攻击与技能不会自行打断。全单位属性钩子与原非英雄魔法上限支持真实小兵回蓝。极寒领域当前使用明确的 99 次爆炸帧配置，不把该配置当成原生同帧时序。

原 Game.dll 的静态指令已证实：触发器构造器将计数置零，`GetTriggerEvalCount` 读取触发器 `+0x58`，事件分发在求值条件前增加该值，显式 `TriggerEvaluate` 的完整条件调用链不增加该值。月蚀保留原 `(GetTriggerEvalCount(t)+1)==VY3` 表达式，按独立计数配置执行；静态证据与运行观测分别登记。

原 AEev 闪避的静态指令直接比较随机数，没有此前分析者指定的单位失败计数，现已改用原 23 位均匀抽样和严格小于阈值。AOcr 暴击另有原表与技能计数；幻影刺客 15% 使用原 `320/10000` 系数，并保留原包含相等的比较。证据、复跑入口和剩余范围见 [原生闪避与暴击](native-chance.md)。原机种子、完整事件顺序及其他英雄的迁移仍在继续。

薄葬保留归一化后的完整伤害事件，在生命扣除前执行原脚本加生命逻辑，另以延迟队列扣除保护量。原 Game.dll 静态证据已证明 SetUnitState LIFE 受最大生命钳制；零计时器使用下一 50ms 帧的模拟配置，死亡状态、事件交错和多触发器顺序仍需原机核对。原倒计时仅向友方和观战者显示，声音和文字共享受众判断；电脑可在没有敌方目标时合法治疗或保护友方。

普通武器读取原 targsN，死亡守卫所需的敌方英雄限定与原 mbounce 已进入共用物理弹道流程。真实两／五目标、650 定点边界、独立并发、落空、护甲、主人归属和重演已验证；缺失衰减字段的默认、原生枚举与攻击时序仍待核对。原技能开关展示有独立浏览器记录，使用原 BLP 并保留格位／快捷键；它只是共用 UI 合约，不能替代巫医实际技能验收。详见 [原武器目标与弹跳](native-weapons.md)。

单位的 AIsr 魔抗从 UnitAbilities 与 DataB1 提取，非英雄与召唤物也进入共用魔法伤害计算；原生免疫与抗性分别处理。当前使用最强固有抗性乘最强物品抗性的整数配置，英雄基础魔抗另算，原生叠加和舍入仍待核对。

原模型声音按 `SND` 事件、`AnimLookups`、`AnimSounds` 追踪，不猜音源路径。独立 ADPCM `0x40` 与原 `0x41` 的 Huffman 后 ADPCM 分开解码。当前音频校验保存完整 WAV 与 PCM 摘要，包含全部原声明变体和原脚本显式音效。平台音效已解除原 32 条注册限制，以正文总量和单项上限约束，并在就绪前调用平台解码准备。有效档案中缺失的原文件与 `VengeanceDeath` 等悬空原标签明确登记，不能用其他声音替换。

循环声音按稳定 token 播放和停止，检查点恢复从当前技能状态重建，避免重播旧事件。原 `BlizzardLoop1.wav` 已分别验证本地持续播放和平台原生 HTMLAudio 的循环、同实例重复更新与停止；这两项与水晶室女实际施法的浏览器记录分开保留。原 SoundInfo 的音量、距离等字段进入元数据，尚未证明原生衰减曲线。

资源清单已保存每个原模型的贴图、附加模型和全部原 SND 声音依赖，以及各已接入英雄的资源根。两次完整提取与真实打包已验证索引、素材摘要和输出清单稳定；修正了原提取中集合顺序导致的清单变动。这一步尚未启用按本局英雄裁剪下载，当前加载器仍准备完整清单。

生产包继续按内容复用。十二英雄试玩的完整冷包为 32 个、45,718,626 字节；本次复用 30 个发布对象，只新增 5 个对象、5,608,041 字节。普通操作不超过 20 字节；实际试玩鼠标行走和触屏行走均无游玩中资源下载，热刷新不重新下载资源包。平台 PC、手机横竖屏及 Pad 核心操作有独立记录。全部英雄资源按本局选择分组、编队与多单位技能控制以及各端自然整局仍未完成。

平台已接入二至十个席位，保留两种原阵营，每方最多五人。席位与单位阵营、原玩家颜色分别保存，输入／召唤物控制按席位鉴权，电脑目标与撤退、共享视野、界面和声音按阵营处理。十人真实平台房间验证两名真人与八个电脑、加载门槛、第五席位归属、重连及托管切换；浏览器另验证席位 4／9 的 PC、手机与 Pad 行走、停止和恢复。十英雄完整加速比赛在 2273.2 秒摧毁遗迹、600 帧双端重演一致并重开；这项加速测试与各端自然完整比赛分别登记。

召唤物保存原定义、主人席位和英雄、独立指令与定时寿命。原六种蛇棒采用实际物理攻击和三圈溅射，非英雄按原回复数值恢复生命。独立移动／攻击为 20 字节，停止／原地不动为 16 字节；主人死亡和受控不阻止合法微操。PC、手机横屏及 Pad 已通过真实输入验证，仍需扩展编队、巡逻、背包和召唤物技能。

原图地面单位共用实体碰撞，十根蛇棒能实际围住英雄，杀掉一根后可以从缺口走出。局部避让配合有范围和搜索上限的动态绕路，避免密集兵线堵住原静态路径节点。保存的 668 单位现场通过 100 帧恢复，两名英雄离开卡点；更新后完整加速比赛在 2807.3 秒摧毁遗迹并重开。原生转向、推挤及碰撞优先级仍未原机校准。

蛇棒的 940ms 原单位死亡字段与 2000ms MDX Death 序列分开保存；当前模拟配置先移除战斗实体，再让原死亡画面持续到模型结束，检查点可以恢复这段画面。LEAS 原表缺少 TexCoordScale，绘制层使用明确的默认倍率 1，保留原字段缺失及原生默认值未知。动态单位命中使用原模型可见几何，避免蛇棒的大包围盒遮住附近运输鸡的选择。

原 Ward 分类与机械、魔免分开。治疗守卫保留 HP5、移动速度 450 和 A04R／A058，不补造 ACmi；21 个定向技能、点范围伤害及闪电弹跳已按原目标字段排除不适用的 Ward。标准 `magic` 入伤对原 RKI4252、ACmi 和明确免疫状态归零，物理与纯粹伤害仍走各自规则；这不证明完整原攻击类型／伤害类型矩阵。更新后 Sven／Sniper 的加速整局在 2704.6 秒摧毁遗迹并重开。

剑刃风暴按已绑定原 TriggerEvaluate 指令修正为手动条件 0，加计时器条件 1..19 共二十跳，条件 20 在 5000ms 清理且不再伤害；原计时器调度与死亡交错仍单独待核对。原 266ms Spin 动画循环播放，原模型序列元数据仅保留运行所需数组，不重复下发无关原表。无敌斩原 Phoenix_Missile_mini 使用带状轨迹，浏览器验证分别核对原刀光 995 像素、原治疗光环及身体动画；实际数值和截图保存在验收目录。更新后的剑圣整局在 3033.5 秒结束并重开，属于加速验证。


本批七英雄还验证了原自动施法 MDX 动画框与 12 字节切换指令、独立辅助技能冷却、龙骑士三形态的原身体／头像／阴影和在飞武器快照、嗜血四档体型倍率、沉默、原毒伤时间与触屏操作。电魂离子场的原模型包含 36 个嵌套 ATCH 模型，已按原骨骼和可见性轨道呈现；普通与技能弹道恢复原 Birth→Stand 及一次发射声音。Drow Gust 的原带状轨迹按有限源路径历史恢复，不以静止预热代替。原冷却模型的 KTAR 四元数插值已用原 63ms 纹理矩阵和实际 GPU 红绿核对。新冷却窗口状态、全尺寸等比画面及最终平台复验仍在进行，以上记录不代表全 112 英雄或原机一致性验收完成。

本批 31 英雄独立试玩采用冻结 rule34 服务，连接只保存在忽略目录。43 个资源包共 67,647,207 字节，复用原 36 包；只新增 7 包与 2 个程序对象，共 12,169,900 字节，保留旧 URL。真实冷加载 43 包，游玩阶段无追加资源请求，热刷新 0 包／0 字节。七个新增英雄的单人完整加速比赛及混合全部新增英雄的五对五均自然摧毁遗迹并重开，累计 8000 帧双端重演，另有两局从开局的全部输入重放；所有普通操作最多 20 字节。该记录不能替代原机或各端正常时钟的完整比赛。

## 复跑入口

```sh
python3 -B games/dota/tests/hero_data_e2e.py
node games/dota/tests/hero_runtime_e2e.mjs
python3 -B games/dota/tests/shadow_fiend_source_e2e.py
node games/dota/tests/shadow_fiend_hooks.mjs
node games/dota/tests/shadow_fiend_match_e2e.mjs .local/dota/assets/combat.json
python3 -B games/dota/tests/shadow_fiend_browser.py
python3 -B games/dota/tests/centaur_source_e2e.py
node games/dota/tests/centaur_match_e2e.mjs .local/dota/assets/combat.json
python3 -B games/dota/tests/centaur_browser.py
node games/dota/tests/skeleton_king_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/lich_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/luna_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/zeus_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/axe_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/vengeful_spirit_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/lina_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/bounty_hunter_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/anti_mage_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/phantom_assassin_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/ursa_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/crystal_maiden_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/lion_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/shadow_shaman_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/juggernaut_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/summoned_units_e2e.mjs
node games/dota/tests/crowd_recovery_e2e.mjs
node games/dota/tests/native_critical_e2e.mjs
python3 -B games/dota/tests/native_target_classes_source_e2e.py
node games/dota/tests/native_target_classes_e2e.mjs
node games/dota/tests/control_status_e2e.mjs
node games/dota/tests/channeling_e2e.mjs
node games/dota/tests/evasion_e2e.mjs .local/dota/assets/combat.json
python3 -B games/dota/tests/native_chance_source_e2e.py
node games/dota/tests/projectile_lifecycle_e2e.mjs
node games/dota/tests/native_events_e2e.mjs
node games/dota/tests/destructibles_e2e.mjs
python3 -B games/dota/tests/hero_effects_browser.py
python3 -B games/dota/tests/lich_browser.py
python3 -B games/dota/tests/luna_browser.py
python3 -B games/dota/tests/zeus_browser.py
python3 -B games/dota/tests/axe_browser.py
python3 -B games/dota/tests/vengeful_spirit_browser.py
python3 -B games/dota/tests/lina_browser.py
python3 -B games/dota/tests/bounty_hunter_browser.py
python3 -B games/dota/tests/anti_mage_browser.py
python3 -B games/dota/tests/phantom_assassin_browser.py
python3 -B games/dota/tests/ursa_browser.py
python3 -B games/dota/tests/crystal_maiden_browser.py
python3 -B games/dota/tests/lion_browser.py
python3 -B games/dota/tests/shadow_shaman_browser.py
python3 -B games/dota/tests/juggernaut_browser.py
python3 -B games/dota/tests/dazzle_browser.py
python3 -B games/dota/tests/warlock_browser.py
python3 -B games/dota/tests/witch_doctor_browser.py
python3 -B games/dota/tests/omniknight_browser.py
python3 -B games/dota/tests/omniknight_source_e2e.py
node games/dota/tests/omniknight_match_e2e.mjs .local/dota/assets/combat.json
python3 -B games/dota/tests/witch_doctor_source_e2e.py
node games/dota/tests/witch_doctor_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/team_seats_e2e.mjs
python3 -B games/dota/tests/team_seats_browser.py
node games/dota/tests/team_match_victory.mjs
python3 -B games/dota/tests/warlock_source_e2e.py
node games/dota/tests/warlock_match_e2e.mjs .local/dota/assets/combat.json
python3 -B games/dota/tests/native_warstomp_source_e2e.py
python3 -B games/dota/tests/audience_browser.py
python3 -B games/dota/tests/dazzle_source_e2e.py
node games/dota/tests/dazzle_match_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/damage_life_e2e.mjs
node games/dota/tests/support_ai_e2e.mjs
python3 -B games/dota/tests/spell_resistance_source_e2e.py
node games/dota/tests/spell_resistance_e2e.mjs
python3 -B games/dota/tests/native_exec_counter_source_e2e.py
python3 -B games/dota/tests/native_life_source_e2e.py
python3 -B games/dota/tests/summoned_units_browser.py
python3 -B games/dota/tests/sound_loop_browser.py
python3 -B games/dota/tests/sound_loop_source_e2e.py
python3 -B games/dota/tests/destructibles_browser.py
node games/dota/tests/model_sound_e2e.mjs
python3 -B games/dota/tests/model_audio_e2e.py
node games/dota/tests/attack_bounce_e2e.mjs
node games/dota/tests/match_victory.mjs skeletonKing
node games/dota/tests/match_victory.mjs lich
node games/dota/tests/match_victory.mjs luna
```

逐英雄状态、来源摘要和验收产物索引见 [hero-progress.json](hero-progress.json)。召唤物编队与技能、动态技能、隐身与反隐、自动施法、剩余英雄以及跨设备自然完整比赛均属于仍在推进的目标。
