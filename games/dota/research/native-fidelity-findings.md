# 原生技能伤害、格挡与永久智力

对照为经典 Warcraft III 1.26.0.6401 的 `Game.dll`，SHA-256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`；地图 SHA-256 为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`。本页的指令、对象字段与公式均来自静态分析，没有执行原生比赛。完整 REA Evidence、指令、生产命令与局限保存在 `.local/dota/validation/native-fidelity/`。

## 共同的魔免目标准入

已观察到原 `Units\MiscGame.txt` 的 `Misc` 节设置 `MagicImmunesResistUltimates=0`。该成员来自 `War3Patch.mpq`，成员 SHA-256 为 `2228cf869991d6ec5133e6115c3457903c2f0da9f0d70acc3d2518fe91e5f5bf`；地图 `war3mapMisc.txt` 没有覆盖该键，另显式设置 `MagicImmunesResistDamage=1`。对象、成员摘要、原 `common.j` 枚举与复用的 REA 字节范围 Evidence 索引见 `objects.json`。

原生对象记录载入函数 `0x6f2657a0` 在 `0x6f26588d..0x6f26589b` 读取 `reqLevel` 并写入记录 `+0x40`。`0x6f02e5a0` 读取该字段；三个能力共用的虚表 `+0x20c → 0x6f0529f0` 判断其是否大于 1。原魔免目标过滤函数 `0x6f28d610..0x6f28d6cd` 在相关免疫计数为正时读取 `MagicImmunesResistUltimates`；键值为 0 且上述判断为真时返回 0，否则返回错误 `0x36`。这里的判据是 `reqLevel > 1`，不能把比较常量改写成 6。

据此，A02Q／A1D9 与 A080／A1UZ 的 `reqLevel=6` 通过这项终极技能例外；A00P 的 `reqLevel=1` 不通过。结论只涉及这项魔免准入门，仍须满足死亡、无敌、阵营、目标类型、距离等其他门。它也不等于伤害穿透魔免；下述持续伤害函数没有读取 `reqLevel`。

证据：`elapsed-clock-and-ability-record.json`（`ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0`）、`shadow-impact-and-buff-clock.json`（`ev_e31be3a6769f3e19aa3c0ee730952e21fbd4b84ff0617957776c4414ee8efe0a`）、`shadow-missile-and-ultimate-selector.json`（`ev_714ada6327a7ec6635d9c907e94dd50be64f4ab46a58adfe13d140cf41d593b1`）、`ultimate-core-and-missile-vtable.json`（`ev_7d54a45bbec4fd7f058789dbd6484940b1f9563a42c90a4644e9e6e651887365`）。

## Amls：Fiend's Grip 与 Shackles

已观察到 Amls 对应 `CAbilityMagicLeash`、`CBuffMagicLeashCaster` 与 `CBuffMagicLeashTarget`。能力虚表为 `0x6f8de714`，施法效果 `+0x424 → 0x6f13ca60` 建立双方 buff。目标 buff 虚表为 `0x6f8d32f4`。

- 目标 buff `+0x374 → 0x6f131590` 固定返回 `0x4000`，即原 `DAMAGE_TYPE_MAGIC=14` 的位掩码。
- `+0x364 → 0x6f0d54b0` 取得金额与类型，在 `0x6f0d55de..0x6f0d561b` 通过伤害构造器 `0x6f2556e0` 和目标虚表 `+0x120` 送入普通伤害流程。构造器将攻击类型 `+0x20` 初始化为 0，对应原 `ATTACK_TYPE_NORMAL`，即引擎的 Spells 行；不能把这个名称当作普通物理普攻。
- `0x6f0d5250` 使用 `+0x358 → 0x6f0adbd0` 的 `0x6faae480` 安排首次 `0xd01e2`。初始化函数 `0x6f84dcb0` 写入 `0x3c23d70a`，是约 0.01 秒的 binary32 值。
- 随后 `0x6f0d52d0` 使用 `+0x35c → 0x6f0adbe0` 的 `0x6faae4f4` 安排每次 `0xd01c1`。`0x6f84de80` 通过整数转 binary32 函数 `0x6f6ef350` 将该全局初始化为 1。每次金额来自原 DataA，不能将其静态描述成每 50ms 等分。

静态推导：持续 5 秒的未打断通道在约 0.01、1.01、2.01、3.01、4.01 秒安排五次完整 DataA，7 秒通道对应七次。原机调度、提前打断、结束同帧顺序与存活条件尚未观测。

复用的 `native-damage/unit-damage-virtual.json` 显示，单位伤害函数 `0x6f2a40d0` 的数值护甲分支只在伤害掩码为 `0x10` 时进入 `0x6f26d270`；Amls 的 `0x4000` 不进入该分支。攻击类型与防御类型的 `DamageBonusSpells` 矩阵、入伤 buff 回调仍是不同阶段，不能据此将 Amls 称为完整已校准的纯伤害。`0x6f0d54b0` 另依据 `MagicImmunesResistDamage`、原伤害类型过滤表及单位免疫计数提前跳过伤害；该路径没有终极技能例外。B014 的全部计数激活路径与完整魔抗／虚无矩阵仍待核对。

Caster 与 Target 分别采用 BuffID 的两个位置已经出现在施法路径，但尚未闭合两种 buff 的原模型显示、附着和解除生命周期，不能将 caster 上重复 B04B 的画面当作已验证。

### 百分比抗性与免疫计数的补证

AIsr 原生类为 `CAbilityItemSpellReduction`，虚表 `0x6f8bc4cc`。其 `+0xf8 → 0x6f0ff910` 返回伤害处理类别 6，`+0xfc → 0x6f0f5730` 是百分比抗性回调。该回调在伤害对象非空、宿主 `+0x5c` 没有 `0x40000000` 标志、伤害 flags 没有 `0x10` 且攻击类型 `+0x20=0` 时读取 DataB，再由 `0x6f255800` 将伤害金额乘 `1-DataB`。它没有为 DAMAGE_TYPE_MAGIC=14 提供额外豁免。Amls 初跳 flags 为 0、后续 flags 为 2，均不含 `0x10`，所以在未被更早免疫门拒绝的正常路径中，AIsr 百分比抗性能够处理它。单位伤害主循环按类别枚举原回调；多 AIsr、道具与先天抗性的选择／排序仍不能直接当成已校准的全部叠加规则。

因此，普通单位和英雄的数值护甲均不进入 Amls 的数值护甲公式；原护甲类型对应的 Spells 系数与 AIsr 回调属于另外的阶段。当前平台统一英雄 25% 基础抗性不是这条证据得出的数值。本次已保留原数据中的 `DamageBonusSpells`，尚未闭合所有运行时配置来源、护甲类型索引与地图伤害观察者的影响，不据此改写英雄基础抗性，也不将 Amls 称为纯伤害。

Bams 原生 buff 的虚表为 `0x6f8d28dc`。挂载 `+0x354 → 0x6f110750` 调用 `0x6f07a3a0(target,0)`，令单位 `+0x15c` 增加 1；解除 `+0x338 → 0x6f1107d0` 调用 `0x6f077320(target,0)`，令同一计数减少 1。Aams 的零容量分支创建 Bams 类，并使用第一个 BuffID；A08V 的第一个 BuffID 为 B014。故在目标实际已挂上 B014／Bams 的条件下，该计数与 Amls 的免疫伤害门已对接：地图 `MagicImmunesResistDamage=1`、MAGIC 掩码与 `0x033ee700` 相交，且 `+0x15c>0` 时，`0x6f0d5544` 跳过该次 DOT。这里没有 `reqLevel` 例外。A08V 缺 DataB 的最终默认仍单列未知，不能仅据缺失声明它必然选择零容量分支。

Amim 原生类为 `CAbilityMagicImmunity`，虚表 `0x6f8d8bac`。挂载 `+0x80 → 0x6f110730` 调用 `0x6f07a3a0(target,1)`，同时增加 `+0x15c` 与 `+0x160`；解除 `+0xa4 → 0x6f110700` 调用带参数 1 的对应递减函数。原 A0S6、A179、ACmi、A0SU、A0H3 都以 Amim 为 code。这些能力实际挂载时，同样经过 Amls 的 `+0x15c` 伤害拒绝门。BKB 的具体授予脚本、4252 整数标记与能力生效时刻尚未在此闭合，不能把脚本标记本身当作引擎计数。

这些静态链支持三个分开的结论：终极技能可能合法选中魔免目标；控制和地图的吸蓝脚本可能继续存在；Amls 原生 DOT 仍可能被魔免计数拒绝。它们没有建立原机执行记录。

新增证据：`aisr-vtable.json`（`ev_97ef9a1033c31e9626507b20227775af7cc5c9fd1c5e8cceabfafb4c5415e823`）、`aisr-damage-reduction-core.json`（`ev_a5076e9c0ec65cdb878c58861f24179073c6697541f62543b86d105141d0e8ce`）、`bams-lifecycle-vtables.json`（`ev_ba7bc526115a3a21ab88fcdfbad63de635447e69f2ffd98e2e5f1a407ea22a4c`）、`bams-immunity-and-damage.json`（`ev_f88b8d396f2f31c0dd7e9df9adc8c302ae55fcc66847714e9a9e7b9fdf238967`）、`magic-immunity-counters.json`（`ev_65eaee67c4eaeed869646b1a03ed9b26992050c761eedf5bb3fb22b42e3df81b`）、`amim-vtable-and-defense-type-seed.json`（`ev_b0f2e5d6ebd0a3f12e36243ea3462c22dd7c47a3da0d8343269b09be998bb6c2`）、`amim-lifecycle-and-defense-field.json`（`ev_711c220d6f1be45842dd47bae10d7c75cd8f1aa4632d328aae235eb25d741b20`）。

证据：`aml-vtables.json`（`ev_95c3ef917d9f5762b03253ea5cfc53bb6017255249936c359604a808262cde13`）、`buff-tail-slots.json`（`ev_6bb4d382bbced8905b1fd017554a4fb9832300d8efb7a441af7f2c7a8ccaacf2`）、`native-dot-methods.json`（`ev_70ea5c434397c344188fe16f10cbc76102c41f1f011f049176dd22ebc2e5af27`）、`aml-base-handlers.json`（`ev_27759d1e49452b77aa3641bf0cf1d572cf5d8129157f30b20b7a13972d99647d`）、`dot-data-and-slow.json`（`ev_5c00938830a9fea9202819079139881947f564a9ecd16046a1983c64bb9ebb53`）、`shadow-curve-helpers.json`（`ev_0df94ffa2f26978763fd27652183b9ccea02f5ab01a06917a9eaadb6daf8e327`）、`purge-apply-and-dispel.json`（`ev_aad073969994871ed61b77c44d6f290b95f2a912ddb8ca1ceb66b249f4e3a6e2`）、`purge-movement-dispel-core.json`（`ev_6218acb21e335b3bf5ea9f275ba742fccaf27ac010e414d4b76c3839a8706d24`）、`damage-type-filters.json`（`ev_456cffcc465a9dcd1c7eb9e9fd7297f4e65159dd34eaaec335dbddeadddf23ec`）。

## AEsh：Viper Strike

已观察到 `CAbilityShadowStrike` 虚表 `0x6f91f8d4`、`CMissileShadowStrike` 虚表 `0x6f916cfc` 与 `CBuffShadowStrike` 虚表 `0x6f91fd04`。能力施法 `0x6f1f2670`、弹道初始化 `0x6f1d5490` 与命中 `0x6f1fb760` 将原 Cast、DataA..D 和目标时长传给 buff 初始化 `+0x388 → 0x6f1d51e0`。

已闭合的字段关系为：buff `+0x12c=Cast`、`+0x134=DataD`、`+0x13c=目标 Dur/HeroDur`。首次伤害间隔 `+0x358 → 0x6f1f61b0` 与后续间隔 `+0x35c → 0x6f1f61c0` 都读取 `+0x12c`。因此 Cast1..3=1 是首跳和 DOT 周期；5.1 秒 buff 安排命中后 1..5 秒的五跳。

减速另有固定 1 秒的 `0xd01c3` 周期，由 `0x6f1d53b0` 更新。初始系数 `+0x144` 为 1；每次通过 `+0x390 → 0x6f1dd190` 求新系数，再由 `+0x37c → 0x6f11bbf0` 调整移动与攻速减速。静态公式为：

`factor(t) = abs(t - D)^p / D^p`，其中 `D=目标时长`、`p=DataD`、`t=该 buff 时钟已过时间`。

时钟 `+0x84` 的虚表为 `0x6f8784d8`。其 `+0x1c → 0x6f4775d0` 计算总时长 `+0x10 → 0x6f477710` 减剩余时长 `+0x18 → 0x6f477b80`；剩余时长函数读取定时节点的 deadline 与当前时钟。原数值 helper `0x6f6f0810` 实现幂，`0x6f6eee20` 为乘，`0x6f6eeef0` 为减，`0x6f6efe10` 为除；`0x6f1d2a10` 另有约 0.001 的接近零归一化。

静态推导：A080／A1UZ 的 `D=5.1`、`p=1`，初始系数 1，每个整秒事件 n=1..5 更新为 `(5100-1000*n)/5100`，事件之间保持，5.1 秒解除。DataB/C 的 40%／60%／80% 乘该系数。独立规则使用整数有理式与明确舍入，是复刻的量化选择，不能声称和原 binary32 每一位相同。

目标 buff 的 `+0x374 → 0x6f1f6190` 返回 `0x2000000`，对应原 `DAMAGE_TYPE_SHADOW_STRIKE=25`。`+0x364 → 0x6f1d5450 → 0x6f0d54b0` 使用共同 DOT 伤害流程，攻击类型初始化为 0。完整魔抗、B014 入伤及同帧 DOT／减速事件顺序仍待核对。

DataE 是施法路径中另读的初始伤害字段，但 A080／A1UZ 的 DataE1..3 缺失。原基础 AEsh 存在 DataE1..3=50／70／70，通用读取函数 `0x6f262760` 又存在对象基底回退和文本读取路径。尚未证明这三项缺失在最终引擎记录中取零还是回退值；零初伤只能继续作为显式待验 profile，不能由缺失字段直接推成原生事实。

证据：`purge-and-shadow-cast.json`（`ev_8be701c896ede9f37f09d0bcacdb4fec2a13757fbb63751368cb189a0498db37`）、`shadow-missile-and-ultimate-selector.json`、`shadow-impact-and-buff-clock.json`、`shadow-raw-bindings.json`（`ev_7051f56690a935f141a4b169f1a3bfec682bb517b0fb4821f33d1cc7bd1b8622`）、`native-filter-and-constants.json`（`ev_6bfeb6e2c5e1859d1ac4ed3703ee86cbdd17f46b374d40a221ebb2432ca6b0c8`）、`slow-raw-flow.json`（`ev_57805068ddad08cb6e1697a83d64331c8c5c656f6d78164b96e642362035d531`）、`numeric-helpers.json`（`ev_1f77f838f06e06716dcbbd2a53a368a74fa2521df71b2ef57278a02b8a9ebe7c`）、`elapsed-clock-and-ability-record.json`、`ability-default-and-clock-duration.json`（`ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b`）。

## Aprg：Razor Unstable Current 的 A18D

已观察到 `CAbilityPurge` 虚表 `0x6f8c46cc` 与 `CBuffPurge` 虚表 `0x6f8b87fc`。施法 `0x6f107e10` 经 `0x6f107cc0` 将目标时长、DataA/B、DataD/E 传给 buff 初始化 `+0x354 → 0x6f0ef400`。

DataA/B 是两种恢复事件的分母。非零时，移动／攻速初始减速量分别为 1，单次恢复量为 `1/DataA`、`1/DataB`，事件间隔为 `duration/DataA`、`duration/DataB`。移动事件 `0xd01c1 → 0x6f0d9ee0`、攻速事件 `0xd01c3 → 0x6f0d9f80` 将当前量扣减，并将差额返还相应属性。A18D 的 A=B=1 因而在完整 0.5／1／1.5／2 秒内保留 100% 原生减速量，到该时长末恢复；不能把 300ms 暂停结束解释成减速也结束。原最小移动速度、最低攻速及实际调度仍是另一层规则。

DataD/E 是单位／英雄暂停时长两种选择。初始化在 `0x6f0ef5a8..0x6f0ef5b3` 判断英雄，选择 `+0xf8` 或 `+0x100`，随后安排一个 `0xd019c` 恢复事件。该路径只操作单位 `+0x1ec` 移动控制器：暂停 `0x6f2031d0` 增加计数并在首个暂停时更新移动状态；恢复 `0x6f2030e0` 递减并在归零时恢复。没有观察到调用 JASS PauseUnit，因此不能用会封禁施法、物品和所有指令的全单位暂停代替。它对已开始攻击／施法的完整边界仍待原机验证。

消费链补证：`0x6f201d50` 调用 `0x6f201c60`；后者在移动控制器 `+0x7c` 非零时直接返回原零值，只有计数归零才调用 `0x6f2019f0` 计算移动量。该暂停是独立计数，不能与 DataA/B 的慢速量合并。新增证据为 `purge-pause-consumption.json`（`ev_0ea872f5f039d9c3b3dcbd0150bd30d6f57dc3864f9b00e5180d54e15f5c849a`）。

驱散来自 `0x6f107e10 → 0x6f0eef00 → 0x6f079fe0`。最后一项遍历单位 `+0x1dc` 原 buff 链，只移除符合过滤条件的 buff 对象。对照原 `common.j` 的 `UnitRemoveBuffsEx` 声明与其包装函数 `0x6f3c8410` 的原始栈参数，内部九个参数顺序已闭合为 `physical, magic, timedLife, aura, autoDispel, positive, negative, source, include`。对应分类为：`+0x1dc` physical、`+0x1d8` magic、`+0x32c` timedLife、`+0x1e8` aura、`+0x330` autoDispel 回调；`+0x1e0/+0x1e4` 分别为负面／正面极性。

Aprg 的这条调用传入 `[0,1,0,0,0,1,1,source,1]`：它要求原 magic 谓词 `+0x1d8` 为真，允许正面与负面，排除 timedLife 与 aura，不启用 autoDispel 回调。physical=0 使引擎不额外要求 `+0x1dc` 为真；它没有再检查该谓词必须为假，因此不能写成无条件排除所有 physical 分类。这里分别保留两个原谓词，不假定它们互斥。此前将 `+0x1d8` 泛称为“可驱散门”不够精确；目前绑定的是原 API 的 magic 参数及相应谓词。Amls 目标束缚的 magic 谓词固定为 0，因此被跳过。此证据不支持清空全部脚本私有状态，也不支持把 Aprg 简化成只清正面效果。每个原 buff 的谓词仍须单独登记。新增证据为 `attack-ability-discovery-and-dispel-abi.json`（`ev_efaa6e1bff81a5407300285c226ab41bb685377e13834805d8a0203bf8e197f7`）；声明与源摘要保存在 `objects.json.commonJ.nativeSignatures`。

证据：`purge-cast-and-event.json`（`ev_6c7045f240b90f10684dfb42a63dce5907c1073448a9cf2bc758c1f8395402c9`）、`purge-update.json`（`ev_bee1f9187010990ebc888033eed6bff23156688b41cac87a3362ba01547f849c`）、`purge-and-shadow-cast.json`、`purge-apply-and-dispel.json`、`purge-movement-dispel-core.json`。对照复用 `.local/dota/validation/omniknight/native/native-dispel-api.json`（`ev_55639efeedfb69b7c065e083b1fdb759c5170bc9923ffb3cc1b338fa3a7372cf`）。

## Assk：Tidehunter Kraken Shell 的 A04E

原对象 A04E 的 code 为 Assk，四级 DataA 均为 100，DataC 为 10／20／30／40，DataD/E 均为 1，DataB 四级均缺失。这里 DataA 是触发概率，固定格挡值来自 DataC。原字段与其他 Assk 派生对象保存在 `objects.json.stoneSkinAbilities`。

原生类 `CAbilityStoneSkin` 的虚表为 `0x6f9295a4`，`+0xf8 → 0x6f1f8e80` 返回处理类别 5，`+0xfc → 0x6f1ea080` 为回调。单位伤害主循环 `0x6f2a4350..0x6f2a43ef` 先枚举类别 1..8，数值护甲分支位于 `0x6f2a4448..0x6f2a44c1`，攻击类型与护甲类型矩阵查询／相乘位于 `0x6f2a44d5／0x6f2a44f4`。因此这条静态顺序为 Assk 固定格挡、数值护甲、攻击类型与护甲类型矩阵。

回调要求伤害类型掩码 `damage+0x14` 恰为 `0x10`，即原 `DAMAGE_TYPE_NORMAL=4`；没有比较攻击类型 `+0x20`，也没有要求普通攻击标志 `0x100`。其余条件包括能力未禁用、虚表 `+0x268` 门通过、宿主没有原 `0x40000000` 标志、来源有效且 `0x6f02e000` 来源过滤返回 0。伤害 flags 的 bit0 选择 DataD 的远程门或 DataE 的非远程门，两项在 A04E 均打开。因此不能把此能力限定成普通攻击；满足其他门槛的脚本 Normal 类型伤害，即使攻击类型是 Spells，也可进入这条回调。此结论没有把其他伤害类型泛称为可格挡的物理伤害。

成功判定后，回调读取 DataB 与 DataC 并调用 `0x6f255790`。令进入回调时的伤害为 D、DataC 为 C、DataB 为 B：若 C 恰为零，先以 D 替代减少量；D 不大于减少量时直接把伤害写成 B，否则只减去该减少量。后一个分支没有再与 B 取最大值。因此 B=0、C>0 的条件下才可简写成 `max(0,D-C)`，不能把一般形式写成 `max(B,D-C)`。A04E 缺失 DataB 的最终原生缺省仍未闭合，B=0 必须继续标成 profile 条件。

概率读取 DataA，并经 `0x6f1d21f0`、能力 `+0x80` 的失败计数和随机通道 29 判定；成功重置计数为 1，失败递增。这里只记录调用和状态更新，不声称已验证原机随机序列、多件格挡的选择或完整叠加规则。

证据：`assk-and-int-discovery.json`（`ev_f74601ba63955994db96fbd659c4791823509f269e9fa2b9f6df9b68a4f023f2`）、`assk-registration-int-xrefs.json`（`ev_6f16ed51daa8fa773c601772179e842c5733d41105ad90a9fe9f0586b70f9de7`）、`assk-vtable-and-int-registration.json`（`ev_c4cfe7b5d7b3552344f37b09cae75140fdb01f0f9e08c63792dbb8ecfc7f179b`）、`assk-damage-callback.json`（`ev_faf38a72ada244d1cd239119a8a3d45477e33e5a0dc75614f4fb72ac61439351`）、`assk-block-floor-and-ranged-fields.json`（`ev_55301fd5661a0d21316610335536a89baac1acbcd0b91e03b275a94b399f9fc7`）。顺序复用 `.local/dota/validation/native-damage/unit-damage-virtual.json`（`ev_e8353d96e8ad4308fe05646922e45b2d1f77eea1f86d075eebda926292c577d7`）。

## SetHeroInt：Silencer 永久窃取的属性更新

原 API 注册将 SetHeroInt 绑定至 `0x6f3c6710`，GetHeroInt 绑定至 `0x6f3c68c0`。两者先验证有效英雄记录，排除原 `unit+0x5c` 的 `0x40000000` 标志。SetHeroInt 经 `0x6f277980` 取得 `GetHeroInt(unit,false)`，计算请求值与该基础值的差，再调用英雄组件 `0x6f20a260(delta,permanent)`。

GetHeroInt 的单位 getter `0x6f277850` 在布尔参数为真时返回总智力 `0x6f0db3a0`；为假时，减去 `0x6f077fa0` 遍历能力链所得的智力加成（第一个聚合结果 `+0x58`）。组件 setter 将 delta 加入英雄 `+0x7c` 的受保护整数。底层 `0x6f473140` 直接写整数 `+0x78` 后通知 `0x6f4a8980`，这条已闭合写入链没有将属性限制为至少 1 或至少 0 的分支。不能把缺少这一钳制扩写成所有溢出输入与外部属性监听器均已原机验收。

智力更新会重算主属性攻击力与最大魔法。`0x6f207f40` 在主属性枚举为 2 时读取总智力并乘 `Misc.StrAttackBonus`；`0x6f2087b0` 将新旧整数差交给攻击组件 `0x6f0c6bd0`。`0x6f208270` 计算总智力乘 `IntManaBonus`。另已证明 `0x6f2082c0` 计算总智力乘 `IntRegenBonus` 的回复贡献公式，但它经 `0x6f2092a0` 的使用包含共享文本／提示更新，实际魔法回复属性的最终消费链仍未闭合，不能把提示更新当成实际属性写入。原图 `war3mapMisc.txt` 将这两个值覆盖成 13.0 与 0.04；原 `Units\MiscGame.txt` 为 15 与 0.05。StrAttackBonus 原值为 1.0，地图未覆盖。上述字段、原成员摘要与范围证据已保存在更新后的 `objects.json`，针对性检查结果为 `attribute-source-before.json`／`attribute-source-after.json`。

`0x6f209210` 根据新旧智力魔法贡献计算 deltaMana，调用 `0x6f278f50(deltaMana, permanent ? 2 : 1)`。入口先通过 `0x6f6ef330` 将差值取整；该 helper 先加原 0.5 常量，再执行向下取整 helper `0x6f6ef170`。模式 1 先保存旧当前魔法与旧上限的比例，修改上限，再把新上限乘旧比例的结果取整后写回当前值。模式 2 将相同的取整 delta 加入上限和当前值：正 delta 先改上限，负 delta 先改当前值。故 Silencer 使用 `permanent=true` 时不能复用“只改变上限”或“保持当前百分比”的实现。

当前魔法经 `0x6f275c00 → 0x6f477350 → 0x6f4a92b0` 写入，其内部当前值仍受 `+0x80/+0x84` 下限和上限钳制。最大魔法经 `0x6f477400 → 0x6f4a9390` 改边界，同时将当前值夹回新边界。因此“同加 delta”描述的是正常边界内的更新规则，不能省略不足魔法、负上限或已有边界的处理。此处尚未绑定所有魔法属性初始化边界和极端负智力状态；已追踪的直接智力派生项没有生命字段写入，外部事件对当前／最大生命的影响没有在本次排除。

证据：`hero-int-native-setter.json`（`ev_162909d45bdb5ba0c22449512629284d97d370de710d4e729ad0159cd5ddff8a`）、`hero-int-unit-set-get.json`（`ev_6f80cc54fe336db5834917898780b595ca91c93a05298df9f29c2254e0bb9361`）、`hero-int-base-and-permanent-core.json`（`ev_56ba6b6578f9bbe91c13d850d6dc8da7f2c6e48f5caf96a0ceb5e9d2959bfb0b`）、`hero-int-protected-value-and-recalc.json`（`ev_665a0cf36d6b1b61c74a39e44675b011b3fc0bdf5b6722576ef240caaaed01ed`）、`hero-int-mana-and-attack-derived.json`（`ev_f5fc74252152051beddec441c1a18fcafa1cdf112add45a6dbbc48a81a8c8870`）、`hero-int-mana-modes-and-primary-attribute.json`（`ev_99f6d5eedf0c29e525e6f3ede63a45a2e75e1adc921aedaf8c855abb694c9e72`）、`hero-int-mana-clamp-and-rounding.json`（`ev_87ce2436444256b0ff19064b23c9d84acc888b0aea0d804aecb7a006f59d00ac`）、`hero-int-rounding-constants.json`（`ev_18ef8f3d59f0f9b57fd8ab4a819471b7d7dadea56e9733fc88a7f58e2e751e33`）、`hero-int-regen-and-rounding-initialization.json`（`ev_8e1b6abeef957e14ebc564c2c89e91fdfc1b2f04ddfbb33b481241e50054b033`）。

## weapsOn 的后续静态范围

复用先前 `native-weapons/enable/` 的注册证据后，已从 `0x6f260820` 找到字段值读取：它取描述符 `+0x5d8` 并调用整数 getter `0x6f25f640`。可执行段中唯一匹配的直接 E8 调用候选位于 `0x6f2a6ab1`，原指令窗口验证了该调用与 `0x6f2a6aba` 将返回值直接写入单位类型缓存记录 `+0x9c`；这处没有零值转成 1 的替代。记录分配路径是 `0x6f2a6190` 与全局缓存 `0x6fab445c`，不能把这个 `+0x9c` 与攻击组件中相同偏移的投射物向量混用。

整数 getter 先查询对象覆盖；无覆盖时，`0x6f25bbd0` 仅在 SLK 行指针为空时尝试基底回退。有行时交给 `0x6f4c8790` 读取单元格，该函数对空值或非 I/F 类型返回 0。原 e00C／e00E 的 UnitWeapons 行存在，含 2 伤害、900 射程与 artillery，均缺 `weapsOn`；原图不含 `war3map.w3u`。这些源事实已经保存，尚未闭合该运行时行映射与缓存 `+0x9c` 值的最终武器启用消费路径，因此没有据此修改共用武器缺省。

证据：`weapons-value-reader.json`（`ev_dba79f060dc910783a3fcb3266b1587e65f57d9b18d75d2ce3586fc6382d07ae`）、`weapons-int-getter.json`（`ev_b9003b816b7913fa2611369d1d08ee0362db798ea25ce567ab580edbd9be86ea`）、`weapons-unit-initialization.json`（`ev_a87dfda8ec88dc17c08fd8ce0eca9c630645ce503eac1f1d95b54ea372bafc61`）、`weapon-initialization-context.json`、`cell-default-and-unit-base.json`（`ev_dfd8f86209effb182f5f6d5d82b67e15c57d5494e006c9b35b76bc047ed1e30d`）、`objects.json`。`weapons-call-candidates.json` 只是带源摘要的分析候选，不等于完整原生 xref 清单。

## 原机环境可用性

2026-12-11T11:34:41Z 的授权只读查询观察到原 Windows 主机没有常用 Warcraft 进程，也没有活动用户会话；PATH 中没有已安装的 Frida、Rizin、CDB 或 WinDbg。完整查询命令和结构化输出保存在 `remote_inventory.ps1`、`remote-inventory.json` 与对应 stdout／stderr。此次没有启动原游戏、创建远端文件或修改系统；环境清点不能作为任何技能的原生运行结果。

## 复跑与剩余范围

原源摘要可复跑 `python3 -B .local/dota/validation/native-fidelity/inspect_source.py`。该入口显式创建自己的缓存目录，只读复用已认证的共享 MPQ 范围；必要的新范围保存在自己的 `objects/` 子目录。

每个原生 JSON 的 `parameters.command` 保存完整独立 REA CLI 命令，`raw_result`／`normalized_result` 保存完整输出与 SHA-256 检查。重放时设置 `XDG_CONFIG_HOME`、`XDG_CACHE_HOME`、`TMPDIR` 到本目录已显式创建的相应子目录，使用原 Game.dll；不能跨 CLI 继承分析函数状态。每个需要函数分析的生产命令在同一次调用内包含 `af @ address; pdr @ address`。完整记录已有时直接读取，不能为扩大预览重复生产者。

当前仍未闭合 DataE／Assk DataB 缺省与回退、B014 的所有原生激活分支、完整魔抗矩阵、原机时钟与死亡／驱散／结束的事件次序、精确施法与模型画面、极端负智力的魔法属性初始化边界、实际魔法回复消费链，以及 weapsOn 缺省／启用的最后一段。额外请求的 AUsl 初始保护窗口、负普攻最小伤害、TerrainDeformRipple 时间归一化及 TriggerEvaluate 父事件继承没有在本次路径中得到新结论。
