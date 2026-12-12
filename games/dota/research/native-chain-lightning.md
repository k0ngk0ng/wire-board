# AOcl 与 AEfn 原生消费者

本研究固定 Warcraft III 1.26.0.6401 的 Game.dll，SHA256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。英文 DotA 6.83d 地图与 JASS 分别为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`、`0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`。所有 VA 以首选基址 `0x6f000000` 表示。

当前是消费者静态调查，完整 source 验收仍保持红。下列指令事实不等于全部原生目标矩阵、最终 LIFE、原机执行或英雄完成；`nativeRuntimeObserved=false`。此静态里程碑当时未修改冻结的先知六文件、Shared、Match、registry、assets 与Go。后续经主代理授权，在先知六专属和独立native-chain服务/测试内落实有限接入；正在发布的39版既有共用文件不动，接线由主代理协调。

## 证据范围

原 class/factory 发现的8份记录与17个 PE 守卫封存在 `.local/dota/validation/natures-prophet/native/discovery.json`，没有重跑。Zeus、Leshrac 的原 source 与其 pending 清单同样直接复用。新分析只使用 target-free REA 6.5 CLI Rizin，私有 TMPDIR/XDG 都在本任务 native 目录，不切共享 active binding。

失败场景和 source 测试先于新增消费者证据：`tests/native_chain_lightning_scenarios.md`、`tests/native_chain_lightning_source_e2e.py`。测试要求全部必需分项有完整静态证据；缺少 `consumer-result.json` 或残留 unknown 时不能转绿。每份下述文件都保留完整 REA 命令、原件摘要、Evidence ID、原指令与生产限制。

| 类型 | 类 | 原分派 |
| --- | --- | --- |
| AOcl | CAbilityChainLightning，vtable 0x6f8b0e74 | +0x424 → 0x6f1cb550 |
| XOcl | CEffectChainLightning，vtable 0x6f8fbd74 | +0x0c → 0x6f1a2210；+0x84 → 0x6f1c3360 |
| MOcl | CMissileChainLightning，vtable 0x6f8fbe24 | 已证 class/factory；未把它当本次 damage clock |
| AEfn | CAbilityForceOfNature，vtable 0x6f8af504 | +0x418 → 0x6f0b9ce0 |
| BEfn | CBuffForceOfNature，vtable 0x6f8a0d34 | +0x31c → 0x6f0d67c0 |

AOcl 的 +0x418 是基类 ret8，不能作为实际 unit effect；AEfn 的 +0x418 才是实际 point effect。+0x38/+0x3c 序列化与 +0x100 AI 建议订单不属于实际施法事件。公共 spell effect 分派 `0x6f05c3a0` 在 `0x6f05c4af..0x6f05c4b8` 调用 +0x424；证据 `native-cast-primary-target-and-type-bits.json`，`ev_e64dba3ccd0dd728142a983da56e3c80031163176d91983e9a4978d5bc93aa15`。

## AOcl 的发射、时钟和次序

`0x6f1cb550` 将 count(+0x124)设0、coefficient(+0x12c)设1，然后无条件进入 `0x6f1c2f50` 发射首次 effect。每次发射读取当前 ability+0x50 的 DataA，先以当前 coefficient 计算本次 raw，再读取当前 DataC，以 `coefficient × (1−DataC)` 更新下一次系数；随后 count++ 并保存目标 ref。`0x6f1c3200` 在下一次选择前重新读取当前 DataB，count>=DataB 即结束。因此16/18包含首发，DataB0或1也已有首发；不能把它改成额外跳数。

`0x6f1c2f50 → 0x6f1b09c0` 给 XOcl 使用原全局 `0x6faae4b8` 作为 impact timer 请求。复用 `native-damage/critical-attack-flow.json` 的 `0x6f84dd90` 将它写为 binary32 `0x3e800000`，恰为1/4。effect+0x7c 安排 `0xd01d2`；另一个1秒 timer `0xd01d3` 负责清理。`0x6f1a2210` 将 d01d2 分派到 +0x84，即 `0x6f1c3360`。这条damage clock不读取Missilespeed，不能由1500速度推导。05c3a0在+424前调用的029160是条件零伤害Normal包helper，而AOcl +38c/0c08c0返回0，所以正常AOcl不进入该零包分支；029160不是SPELL_EFFECT emitter。

调度器 `0x6f477ff0` 选择正常世界 clock(+0x40)，检查该 clock 的上限(+0x48)，超出时取该上限减去原aae47c，再交给 `0x6f477f80` 先按全局aae478钳制最小delay，再用 soft-real add 将delay加到当前clock+0x40后入队。这里闭合了相对时钟请求与入队前的delay计算。正常clock全局由471960→470a60→46da10创建；46da10为+0x40/+0x44两条队列都传入aae594，46c590将其值写入queue+0x48。84e100以整数300经6ef350初始化aae594，原位为43960000。下限aae478已由复用hero-int-rounding-constants证为38d1b717，epsilon aae47c为3a83126f。native/clock_vectors.py保留负数、零、上下限相邻位和quarter共9个向量；上限相等也触发softSub得到4395ffdf，quarter3e800000不变。clock_vectors_test.py先红后绿，以独立Fraction核对位边界。它只闭合delay钳制；普通heap的有限局部执行边界如下，真实frame delta、300回绕和脚本/native交叉次序仍unknown，不能用声明的250000us替代。全局下限的字面38d1b717不能与native除以10000得到的38d1b718合并；二者来源不同，后者可复用native-bash-runtime/reference.json。

`0x6f1c3360` 先用当前目标调用 ability 的下一跳选择/发射，再对当前目标运行 `0x6f077110(ownerPlayer,order,ability)` 保护回调，最后应用当前 damage packet。保护回调阻挡当前伤害时，下一跳已先发射。目标 ref 不能解析时不再跳跃且无当前伤害；ability ref 丢失只抑制后跳，当前 effect 仍持有已捕获 raw。此处没有直接检查原英雄 HP；代理移除、通用引用寿命与全局伤害观察者仍须分开证明。

正常owner入口470c70读取全局ab7368+0x40，经46e9d0→46e520推进，实际due分派为46e370→46c9c0(pop)→46d520→CAgentTimer+0x0c/477d70。477d70再从node+0x1c读取event并经宿主+0x0c发出原事件；AOcl的d01d2继续走已封XOcl回调。此前探索的46e910/46e480是+0x48 observer分支，不能作为普通CAgentTimer证据；46a0f0是数组增长，并非heap移除。文件名保留发现过程，不据文件名定性。

46a030与真实pop46c9c0均以deadline(node+0x04)为主键，有限相等值时以node+0x14无符号序号为次键；该序号来自queue+0x50的原32位加1。node+0x1c是event，不能误标为序号。due比较包含deadline等于推进终点；调用callback前将queue+0x40设为该deadline，处理完成后恢复推进终点，因此callback新quarter从事件deadline软加，不能从帧终点续加。原32位序号回绕时小无符号值先出，不笼统承诺FIFO。native/queue_vectors.py与先红后绿的queue_vectors_test.py保留8个向量：due相邻位、deadline优先、等值序号、序号回绕、混合heap子树及callback续建quarter。此分项仅限有效未取消请求、有限正deadline且未跨clock300；原帧步长、暂停/重复/取消、300回绕和JASS共同入队关系仍未闭合。

普通heap证据见queue-vectors.json，绑定native-timer-heap-insert-and-constructor、native-agent-timer-dispatch-and-frame-tail、native-clock-update-owner-and-dispatch-variants与native-world-clock-normal-owner-step等8份记录及原摘要。

上限初始化证据：`native-world-clock-owner-allocation.json`、`native-world-clock-owner-constructor.json`、`native-world-clock-pair-initialization.json`、`native-world-clock-queue-and-frame-callbacks.json`与`native-world-clock-upper-limit-constant.json`（`ev_5f6efc035250fd8c5b31f252b98f87673491db30ad4e558c184b6782317ad695`）；精确输入、9向量与原记录摘要见`native/clock-vectors.json`。

证据：`native-effect-clock-and-missile-setup.json`（`ev_2a6d0bd9fe788ab5a1f3adf0e92be8435b4e4d18aa1beb86644bdb5976e00dad`）、`native-tree-classifier-and-chain-event-dispatch.json`（`ev_c08ed6896129a9e02ca04607a255466ab2061defbcbde85dcdb23a52a2cf49ae`）、`native-selection-circle-and-timer-enqueue.json`（`ev_48c3424e258e6199c46e03c69c31e858f0948afdcbb7f86fb3aca178acf5cfe7`）。

## 正常 SPELL_EFFECT 的有限调用顺序

`native/inspect_chain_scripts.py`另复取固定原War3Patch.mpq的Scripts\common.j，原文件SHA256为9cb04da1c75dd30025d96fec12b4302c2f6a1f1a8c864b66d6cf52c65ecde924；原player SPELL_EFFECT=274、unit SPELL_EFFECT=291。原ConvertPlayerUnitEvent/ConvertUnitEvent为identity，注册函数3d1dd0与复用3d23b0均给event加0x80200，对应内部0x80312与0x80323。原GetSpellAbilityId注册为3c32a0，识别这两组spell事件并读取对应ability上下文；常量出现本身不替代发出路径。

真实发出入口29a410先检查unit/owner-player是否有相应listener，保存源unit与ability，先经41ed80/416ba0分发player0x80312，再经285e10分发unit0x80323。AOcl vtable+0x0c=075040（复用native-fidelity/aml-base-handlers.json），转入074c60；其D01bc分支调用063760。后者先运行原施法gate，成功时调用29a410，返回后才调用05c840；05c840再经+0x3c0=05c3a0，后者最终经+0x424=1cb550建立native链。因此本地native直接调用顺序已经连接到正常AOcl，不需要借pickup或PowerUp Roar旁支。

06c180读取原cast-delay相关字段；正延迟安排ability+0xbc的D01bc，零延迟分支直接调用063760。这里没有把e00E的cast point假定为零，也没有把SPELL_EFFECT等同于玩家指令抵达。29a410与actual effect间仍有公共gate，事件后的状态变化不能被静默抹去。player/unit observer进入JASS条件、action、等待或其他重入的完整顺序尚未闭合；本分项仅声明native调用先后，不能据此宣称Static Field或Leshrac的所有动作已在raw捕获前完成，更不能决定两种0.25 timer同期限的次序。

证据为native-spell-event-api-registration、native-spell-event-context-and-player-registration、native-unit-and-player-spell-effect-event-dispatch（ev_e0caf8311e365f32322f835ad2ef769f3852bab78cb4f4fca8a6ed23b930b40f）、native-common-spell-effect-stage-and-chain-vtable、native-chain-base-cast-phase-helpers与native-chain-cast-timer-entry-and-player-dispatch。原始常量及零producer复取范围封在script-event-constants.json。一次组合探索重复读取已有075040，记录在investigation-repeated-fragment.json；普通验证不重跑REA生产者。

## AOcl 选择与原生包

`0x6f1b6f30` 以先前目标的原位置为下一次范围中心，Area 经 `0x6f02e900` 读取。正常 AOcl 的 +0x434 返回0、+0x438 返回1，所以 `0x6f1b0780` 走距离分支，未走后面的生命值排序分支。距离由 `0x6f476860(...,1)` 计算，使用原空间坐标和 clock/速度时间外推；它不是根据碰撞边缘投影出的最近点。`0x6f00c110` 是严格较小比较，等值保留先枚举的候选，不擅自改成较小 unit ID。`0x6f1a2110` 扫描所有已记录目标 ref，排除 pointer-equal 已访问单位。

每个候选先经 `0x6f1b06f0`：原 owner-player 视野判断 `0x6f284ee0`、能力 +0x3f0、`0x6f28d750` 保护/免疫、visited 集合和首目标记录的原 flags。共同查询再使用原 target mask、存活和空间过滤。原 `IsUnitVisible` 注册为 `0x6f3c7af0`，注册指令已封；不能把平台 hidden/invisible 单字段当这整条原视野链。

A07X/A0AL 的 reqLevel=6，AOcl 继承的 +0x20c 为原 `reqLevel>1` 判据。复用 native-fidelity 已封的 `MagicImmunesResistUltimates=0` 与 `0x6f28d610` 后，不能一概称魔免目标不准入；后续 Lightning damage 的免疫结算是另一条链。原地空、有机/机械、ward、Locust、远古、结构、同盟与中立的完整具名矩阵仍保留未闭合。

`0x6f021650` 建 effect 参数，`0x6f1c2f50` 将 primary mask 改为0x400，`0x6f2bf7f0` 复制 raw。`0x6f2bfaa0 → 0x6f2556e0` 构造包并进入目标 +0x120。包的 attack type 默认0=Spells，damage type 为 Lightning10/mask0x400，flags1=远程且非普通攻击，weapon type getter `0x6f052930` 返回0。源为原 e00E，原英雄归因与最终 LIFE 不在这份 raw 包事实中补造。CAbilitySpell 的 +0x348 在这里是 order getter，不能套用其他分支里同槽的伤害类型含义。

选择证据：`native-chain-nearest-and-effect-wrapper.json`（`ev_c4745b4e2ba53fbc6e9433236a5f0559f4a9b836868c24258cdc761a1e30e317`）、`native-destructable-constructor-and-shape-projection.json`（`ev_01a583bd0dbbfaa8318b524e4fbf832b64f80d9d82fccff67ade157c9cf24563`，文件名保留早期假设，实际指令是 clock/速度计算）。包复用 native-fidelity 的完整2556e0和 native-damage 的 UnitDamageTarget flags 证据。

## 原实数与等级

运算使用原 `0x6f6eee20` 乘法和 `0x6f6eeef0` 减法的整数位 helper；不是宿主 double，也不是逐次 IEEE round-to-nearest。给定 DataC binary32 输入 `0xbd8f5c29` 时，原 `1−DataC` 得 `0x3f88f5c2`，与普通最近舍入的 `0x3f88f5c3` 不同。

`native/numeric_vectors.py` 可零网络、零 REA 重播地复跑位运算；`numeric-vectors.json` 保留六组原 A07X/A0AL 三等级16/18发射 raw bits、18个系数、DataB0/1/2/16/18向量，并以独立 Fraction 正数截断核对乘积。该产物同时记录原SLK负数解析的整数/十进制幂/reciprocal中间位值；原SLK经4cb320的F分支调用6f6f0520，将-0.07转成整数-7和小数位2；6f6f00e0以soft乘法算10平方100，6ef100使用原LUT在977dc8的0023d70b得到reciprocal100=3c23d70b，soft乘法最终得到bd8f5c29。该原解析结果已用PE表字与逐位中间值复跑证明。它未把原 raw 转为平台生命百分之一，也未替代最终 LIFE 舍入。

count、visited与coefficient存放在ability实例字段，未证明同实例并发/重复施法是否克隆、共享或重置这些字段。先知每次创建新e00E的一次施法可先限定范围；不能据此将Zeus/Leshrac直接迁移成互相独立的per-cast链。

各次发射读取 live proxy 等级，当前 raw 在该次 effect 创建时捕获；每个 impact 回调先捕获下一次 raw，再处理当前伤害。原 HE3 在英雄 effect 时把等级写入新建 e00E 的 A07X/A0AL；后来英雄升级或神杖切换不自动改写已建代理。原 AG2 给 e00E 隐藏、禁路径、无敌及20秒BTLF，不能由原英雄死亡直接取消它。

## AEfn 转换与边界

真实 effect 是 `0x6f0b9ce0`；未注册的 ForceOfNature_Main/HC3/HB3/H93 与空 XN1 不能提供活跃转换机制。effect 保存原施法 x/y，读取 Area，经 widget 查询2ae9e0 的 token0x25、class +w3d、target mask0x40进入 callback09df40。原静态目标词表0x6fa6f5e0把tree(0x6f92cb74)映射为0x40。新增26b1f0 loader进一步证实：读取原targType，经255250解析后取mask0x7c0写入destructible DB entry+0x1c；269630读取的正是此字段。这不等于地图RJI白名单。

2ae9e0/467570 的实际零 class 参数分支是 `0x6f47fb50 → 0x6f47f1f0`。空间叶以原spatial+0x78/+0x7c坐标计算平方距离，以query radius加spatial+0x90后平方，包含等于边界的情况；之后拒绝已移除的空间 owner。不是无条件只做树中心点的Area圆。CPoPos的原debug dump把+0x90明确打印为rad（4878b0，native-spatial-body-radius-arguments.json）；原树类型到该rad的实际赋值映射仍待闭合，不能由模型半径、selSize或pathing尺寸代填。查询追加的2ab830调用 +0x13c；CDestructable vtable0x6f92eaf4 的该槽是266bb0，经 +0x12c/2672e0读取 life，拒绝life<=0。

09df40 先转换 CDestructable(+w3d)，在实际 effect 分支调用081c80，通过目标 +0x124/26b100写life0，然后 count++。若不是 CDestructable，再尝试 CGhostImage(+wgh)，成功仅count、不kill。callback持续返回1，没有按 DataA 提前停止。整个原查询返回后，effect才取 `unsigned min(DataA,count)` 进入自身创建循环；所以DataA限制生成数，没有限制此前处理的合格真实 destructible 数。死亡回调等外部重入效应不在这个局部顺序中被抹平。

每个创建调用都传入最初的施法 x/y，而非树坐标。native Misc BuildingAngle按90度截齐后转弧度；无逐树随机朝向。正 duration 使用 creation flags2，零 duration用0x502；最终路径修正位置仍须沿通用 CreateUnit 初始化闭合，不能把请求点当无条件最终坐标。

证据：`native-force-effect-and-target-wrapper.json`（`ev_47fd3c4a94237111e71bcff6b49c037182705b6e62a74e15facab83254282574`）、`native-force-tree-callback-and-chain-events.json`（`ev_8e5256b2d7a59d4f317014e6a62b062edbf9817cd82a3db7154624bdcac0dede`）、`native-actual-circle-enumeration-leaf.json`（`ev_1d7df9e6783b7fe302c2087ca9500161b2ee8bb677609a59a7c962741c850d84`）、`native-tree-alive-and-force-buff-vtables.json`（`ev_510d9a055acd80c02f78bf9c25769d5889110c0ecf4c36d94aa4adc820decaa1`）。

## AEfn 字段与寿命

getter02e760读取rank record+0x08，复用原2657a0 loader的Dur写入；02edd0读取+0x44，来自UnitID字符串rawcode。effect使用Dur加ability+0x9c，读取BuffID描述后，为每个成功创建者取原BEfn factory（07ae30→081b60，CBuffForceOfNature），初始化别名、unit owner与duration，再附加到该新单位。主人来自原施法单位的native player；原先知Treant UnitID不是e00E/e022，不因这次召唤自动套用AG2。

BEfn +0x31c/0d67c0经0d28f0、+0x320/0d4cb0设置宿主及期限，标记新单位+0x248 bit4。正期限为buff+0x20设置bit0x80，并经0d30d0安排d01c4 timer；d01c4经0d3130请求宿主移除buff。已捕获的0d5f10移除回调在bit0x80存在时将宿主life写0。079cc0在079d30..079d3b调用被移除buff自身+0x1a8，已连接到该life0回调；普通消亡/驱散/死亡交叉顺序、公共CreateUnit路径、颜色和原机寿命仍保留最终核对范围。

字段与buff证据：`native-force-duration-unit-id-and-buff-alias-readers.json`（`ev_25d50051aa15c32f5bc28bb64555c9d7feaa5f2e47e4393fd7fe02f66a82073e`）、`native-force-buff-duration-and-expiry.json`（`ev_6df4da54583b6f66eee1b9964ebf8ead612bffa170f37e540415d7c8147e6a48`）、`native-force-buff-owner-timer-and-life-expiry.json`（`ev_ba3fc884ef70194878b3ae896c5af563582a1f55897d4754146f353fa9187348`）、`native-force-buff-timer-arming.json`（`ev_87a8e544fd73bf63b54064f92eac8ea3d76b29c1461df4361c8612ad8ce4cadb`）。

## 目前可评审的接入边界

以下为平台服务建议，不是原机已运行结论，也不授权修改公共数值核心。

- 保留现有`match.castNativeChain(request)->boolean`。source已是kit创建并赋等级的e00E，bridge不再造第二代理。request保留target、A07X/A0AL、rank、原definition/level、creditHero、carrier和原art。链状态保存整数deadline、count、visited、coefficientBits和每次capturedRawBits，进入checkpoint；使用Combat owner的既有damage入口，不在hero-kit另写LIFE。若入口承担原IssueTargetOrder，先走公共代理cast gate/clock；quarter相对+424 effect初始化，不能从玩家操作接收时起算。
- 树生命周期继续复用Razor的createTemporary/livingTrees/killTree。若新增`destructibles.queryNativeCircle`，point与radiusFixed256明确为fixed256整数，原分类与rad留在树owner内部；不要把地图RJI名单/简单中心圆当native query。返回真实destructible候选及有证明的其他native候选类别，不能把未知ghost可达性静默当0。Force本地消费者仅负责先处理所有合格真实树，再按min(DataA,count)从原目标点调用现有spawnSummoned。
- `match.isHelpDisabled(ownerActor)`为原LY139玩家状态的纯读口，使用可序列化的席位状态，actor不等于team。原toggle输入/状态尚未闭合时保持显式pending。

先知六文件保持冻结。下一次专属red-first修复须覆盖Force的sliceN砍树与逐树位置错误，并删除与共用renderer重复的B005输出。完整AOcl准入、原clock执行边界与同实例重入、源引用/共同幻象/最终LIFE、原树rad、CreateUnit最终位置/颜色与原事件交叉仍不能由这些服务存在而变成已验证。

复用原MPQ的4份已验证缓存范围，`native/inspect_chain_scripts.py`零REA重播复取原JASS并匹配Zeus/Leshrac既封函数SHA；产物为`script-callbacks.json`。JT1在SPELL_EFFECT注册CH4/CY4，Static Field是即时动作；KM1在同事件注册S54，后者经S44另建0.25重复S34，采用675范围、独立visited、live等级与SO4减速。它与native AOcl范围/visited/计数不是同一个链；同deadline原执行先后仍unknown。

## 剩余验收门

完整 source E2E 仍要求：AOcl 全目标准入与原flags具名映射、原frame delta/tick、300回绕和跨队列/脚本顺序边界、同ability重入/克隆、引用移除与共同幻象路径、Zeus/Leshrac脚本和native damage的完整事件先后；AEfn 公共创建后的路径修正/颜色、BEfn期限、驱散与死亡交叉的对应边界向量。任何一项未闭合，都不能生成closed-static-consumers或把 source 测试改成只验class名称。

复跑有界证据：先运行`python3 -B .local/dota/validation/natures-prophet/native/inspect_chain_scripts.py`，再运行同目录`seal_consumer_progress.py`。后者自动复跑数值、9个clamp与8个heap边界及其独立检查。完整入口仍为`python3 -B games/dota/tests/native_chain_lightning_source_e2e.py`，按剩余unknown保持红。原机、PC/触屏、浏览器和发布验收保持独立，未运行。

## 有限可玩服务接入

独立实现为shared/native-chain.mjs，导出castNativeChain(match,request)、updateNativeChains(match,creditHeroId,throughUs)与nativeChainVisuals(match,creditHeroId)。request沿已有先知kit传入新e00E、目标、A07X/A0AL、rank、definition、creditHero和原art；一代理只施法一次，重复请求拒绝。e00E原Profile和现有UnitWeapons行都省略castpt；264289/260880将该字段连接到DB+5fc，25f7a0在Profile缺项且原行存在时落到4c9060/4c8ff0，缺格返回aae470零实数，故raw castpt为0；不是构建器默认值证明。该字段值不代替整个下令/转向/施法启动路径。原BuildingAngle来自Units\MiscData.txt的270，未把地图自定义Misc缺项当缺少原默认值。

状态置于owner.skillState.nativeChains，含count/visited、coefficientBits、capturedRawBits、整数deadline/序号和原art；直接随现有DotaMatch检查点与checksum重演。多个owner的待执行项在独立服务内按deadline和无符号序号汇总。Nature onTick在英雄死亡后照常调用该服务，visuals汇总其原MFPB与LightningBolt。主代理仅需协调Match.castNativeChain代理和树空间API；不需要新增全局存档字段。

支持范围为活跃有效的新e00E、正常可见有机敌军/中立、原16/18目标及源20秒期限内完成。raw recurrence逐位匹配六组原位向量；唯一交接点使用floor(raw×100)转为平台hundredths，随后只调用现有DotaMatch.damage，传入Spells0、Lightning10/mask1024、attack=false、ranged=true、proxy源与英雄credit。不在此模块重写最终LIFE、护甲或免疫结算；finalNativeLifeEquivalent=false。原英雄死亡不取消；当前目标已死但引用仍存在时先选后跳，当前伤害由Combat归零；引用缺失才中止后跳。原目标矩阵、下令/转向到effect启动、强制源移除和脚本/action交叉等unknown仍保留。

AEfn kit改用queryNativeCircle(point,radiusFixed256,{targetMask:64,alive:true})，不再自行RJI/中心圆过滤；先kill全部合格真实树，再以min(DataA,count)从同一原目标点请求Treant。B005视觉已交给共用destructible renderer，kit不重复绘制。此处未关闭树rad/ghost可达性、最终CreateUnit路径或BEfn交叉。

验证入口为tests/native_chain_match_e2e.mjs、natures_prophet_source_e2e.py及natures_prophet_hooks.mjs，结果写入implementation/。原静态里程碑及其旧source-reference输入已保存在implementation/native-milestone-baseline，避免后续profiles覆盖历史收据；native/consumer-result.json仍不存在，完整consumer source仍保持红。
