# Slardar 原生 Bash 与伤害事件

固定版本的 `A0JJ → AHbh → CAbilityBash` 使用继承的 PRD 消费器。Slardar 的实际近战路径先安装或刷新 `B0GG` 眩晕，再产生原始值为 `binary32(0.01)` 的独立伤害包：`Spells 0 / FORCE 17 / flags 0`。这条包跳过普通数值护甲公式；不能把它当作 `NORMAL 4` 的普通攻击附伤。

原 `GetEventDamage` 返回伤害事件缓存的 binary32 原位，条件同步执行于外层微伤害的生命扣除之前。实现需要单独保存该事件值，才能忠实执行 `0 < damage <= binary32(0.02)`。生命存储、舍入、余数累计及死亡阈值没有在本研究中闭合。

本报告是原图、原脚本和 Game.dll 的静态证据，`nativeRuntimeObserved=false`，没有发出原机输入。地址均为 DLL 首选基址 `0x6f000000` 下的静态 VA。它不构成 Slardar 的完整游戏验收或上线结论。

## 固定来源

| 原件 | SHA256 |
| --- | --- |
| Warcraft III 1.26.0.6401 Game.dll | `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c` |
| 英文 DotA 6.83d 地图 | `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495` |
| 原 `scripts\war3map.j` | `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347` |

[original-source.json](../../../.local/dota/validation/native-bash/original-source.json) 保留真实 `CombatData(AssetStore(ROOT))` 读取的能力行、AbilityMetaData、common.j 常量、CA5–CG5 原文和成员摘要。A0JJ 四级明确提供 `DataA=10/15/20/25`、`DataC=0.01`、`BuffID=B0GG`、`HeroDur=1`、`Dur=2`；DataB、DataD、DataE 缺少，不凭缺少推定完整运行默认值。UC91 第一武器为 `normal`，射程 128。

原加载器 `0x6f2657a0` 按 `%s%d` 读取级别字段：DataA 写入级别记录 `+0x20`，DataC 写入 `+0x28`，记录步长 `0x68`。`0x6f02e9e0` 和 `0x6f02eac0` 分别从这两个位置取当前等级值；这条绑定来自原加载器及 getter，未从编辑器显示名猜测。

## Bash 自身的概率链

`0x6f1a06e0` 将 AHbh 注册到 generator `0x6fab2890`。初始化函数 `0x6f857220` 将 generator 指向 `0x6f8faf00`，其 allocator `0x6f1d0020` 调用完整构造器 `0x6f1cd770`；后者在 `0x6f1cd7e0` 安装 vtable `0x6f90a414`。名称 getter 与 RTTI 均为 CAbilityBash，代码 getter `0x6f196e10` 返回 AHbh；RTTI 层级含 CAbilityCriticalStrike。

Bash 的 vtable `+0x124`，即 `0x6f90a538`，实际指向 `0x6f1b2ec0`。因此可以复用既有 Critical Strike 的共享随机函数证据，依据是 Bash 自身的消费边。`0x6f1a3470` 从当前 DataA 取得系数，再乘能力实例的 `+0x84` 计数。四级系数表的整数来源为 `[147,320,547,819]/10000`，不是每次独立掷 10/15/20/25%。原表和运算仍经过原生 real 路径；表的分数记法不声称消除了原 binary32 运算细节。

`0x6f1b2ec0` 以 channel 3 调用 `0x6f2853d0`，经 `0x6f01fd60` 作包含相等边界的比较。成功置 `ability+0x20` 的 `0x200` 位并把计数置 1；失败递增计数。Bash 的 `+0x80` 初始化方法 `0x6f1a3440` 在公共初始化后也置计数为 1。构造先清零与后续初始化置 1 是不同阶段；本证据没有覆盖每一种升降级或移除／重加生命周期。

## UC91 近战伤害包

普通近战分支 `0x6f0cf90a → 0x6f2764c0` 依次处理优先级 27–41，在 `0x6f276523` 调用能力 `+0x154`。Bash 的该槽 `0x6f90a568` 指向 `0x6f1cc530`。

该处理器先按英雄／普通单位读取 HeroDur／Dur。已有 CBuffStun 时调用其 `+0x360` 刷新；没有时创建、初始化并在 `0x6f1cc627` 附加。随后才在 `0x6f1cc6be` 读取当前 DataC，并在 `0x6f1cc6fe` 通过 `0x6f2556e0` 构造微伤害，在 `0x6f1cc71b` 调用目标的 `+0x120`，即 Unit 的 `0x6f2a40d0`。

| 字段 | 原生值 | 来源 |
| --- | --- | --- |
| amount | `binary32(0.01)`，位模式 `0x3c23d70a` | 当前 A0JJ DataC |
| source | 原攻击者 | 构造器 source 参数 |
| attack type | `0`，引擎矩阵名 Spells | 构造参数；common.j 名 `ATTACK_TYPE_NORMAL` |
| damage type | `17`，FORCE；mask `0x20000` | Bash `+0x348 → 0x6f1c6880` |
| flags | `0` | 构造参数 |

`0x6f2a4448` 只有 mask 等于 `0x10` 时才进入 `0x6f26d270` 数值护甲公式；本包的 `0x20000` 跳过该分支。攻击类型与防御类型矩阵、抵抗／免疫和入伤能力回调属于其他处理阶段，不能从“跳过数值护甲”推成完全无视防御。

处理器还检查来源单位原始字段 `+0x5c & 0x40000000`，非零会抑制这次微伤害；本报告不把该位擅自命名为幻象标记。处理器返回 0，普通武器伤害沿外层攻击流程继续。已探索的远程 CMissileCriticalStrike 路径没有完整闭合，不把上述近战包推广到任意远程 AHbh。

## B0GG 与刷新时钟

`0x6f042b20` 经 `0x6f02ee20` 取当前 BuffID 的第一个值。原 A0JJ 对应 B0GG。原生 CBuffStun 类型代码为 BPSE，vtable 为 `0x6f8b3884`，其 `+0x324 → 0x6f0d4d60` 将传入 alias 写入 buff `+0x34`。

刷新路径 `0x6f0d5d50 → 0x6f0d5190 → 0x6f0d4ef0` 在 `0x6f0d4f19` 无条件调用该 alias 初始化槽，然后才比较请求时长与已有剩余时长。新时长不大于原剩余时长时保留已有时钟。故 Bash 刷新较长的现有眩晕后，alias 已为 B0GG，时钟仍可超过 Bash 自身的英雄 1 秒；不能无条件在 1 秒清除 B0GG。

## 事件数值与同步阶段

`0x6f2a40d0` 经过防御及修正，在 `0x6f2a45eb → 0x6f29b730 → 0x6f296d10` 生成伤害事件。事件类型为 `0x80234`，与 `TriggerRegisterUnitEvent` 的原值 `52 + 0x80200` 相合。

事件类还有独立闭合的构造链：`udat` 注册 `0x6f26ffc0`，generator `0x6fab44ec` 经 `0x6f85a9e0` 初始化到 allocator `0x6f2920a0`，后者调用 CUnitDamagedEventData 构造器 `0x6f28f2e0`。构造器把 real-cell vtable `0x6f876d38` 写入 `event+0x2c`；slot 0 的 `0x6f021d50` 将传入 dword 原样写到 cell `+4`，即 `event+0x30`。`0x6f296d10` 通过这个 setter 写入当前伤害值，source 引用位于 `+0x34`。

GetEventDamage 的原注册绑定为 `0x6f3c3c40`，签名 `()R`。getter 取得 scope 5 的事件对象后，在 `0x6f3c3c55` 直接返回 `event+0x30` 的 32 位。此处没有向百分之一 HP 或百万分之一 HP 的整数截断。

`0x6f296df2 → 0x6f285e10` 同步通知 Unit observer。Unit `+0x10 → 0x6f629a90 → +0x14 → 0x6f62a7b0 → 0x6f62a5d0` 直接调用监听器。CUnitEventReg 的 `+0xc → 0x6f435af0` 将匹配事件交给 CTriggerWar3，其 `+0xc → 0x6f448360` 安装 scope 5，调用 `0x6f4482a0 → 0x6f4480f0 → 0x6f447ba0` 执行 bool condition，然后恢复上下文。CB5 在原图中注册为 condition，位于这条同步调用链；不是等待稍后执行的 action。

外层到 `0x6f2a46a8` 才调用 Unit `+0x128 → 0x6f28b230` 处理生命差值。GetEventDamage 因而是当前防御处理后的入伤事件值，不是 HP 前后差。CB5 先 DisableTrigger，再调用 CA5；嵌套附伤有自己的事件上下文，返回后恢复外层事件。

## 可实施的整数契约

事件保留 `nativeEventDamageBits: uint32`，其含义是原生事件值的 IEEE 754 binary32 位模式。以整数执行 `0 < nativeEventDamageBits <= 0x3ca3d70a`，即可表达原正值且不大于 binary32(0.02) 的条件；符号位、零、无穷及 NaN 自然不通过。不得先把正微伤害截到百分之一或百万分之一 HP，再执行条件。

需要完全整数的数值形式时，可另存 HP 乘 `2^149` 的 BigInt。对非负有限 binary32，令指数为 E、尾数为 M：E=0 时 q=M；E>0 时 q=`(0x800000 | M) << (E-1)`。此形式对最小正非正规数仍精确。百万分之一 HP 可作派生显示／兼容字段，不能代替事件权威值。位模式只保存事件值；若重建防御运算，仍须另证其运算及量化顺序。

进入已获准的近战 proc 后，保留次序：PRD proc 标记；B0GG 眩晕初始化／刷新；FORCE 微伤害事件；CB5 同步判断并禁用 watch；CA5 按当时 A0JJ 等级计算 `40+20*rank` 的物理附伤；外层微伤害生命结算；普通基础武器伤害。原 CB5 接受任意同一来源、`0<damage<=0.02` 且目标具有 B0GG 的事件；不能额外要求 `nativeAbility===A0JJ`。CA5 自身的目标保护判断仍按原文保留。

这份契约不修改现有 HP 单位，不发明退款、逐次向上取整、最小 0.01 扣血或累计余数机制。原生最终生命精度、舍入／累计、致死及最小生命阈值仍待证明；完整抵抗／免疫矩阵、原始来源位的含义、远程分支、计数器全生命周期、零值事件发射条件及原机时序也保持待验。

## 证据与复跑

完整引用、摘要、字面指令检索和 PE VA→文件偏移字节守卫写入 [result.json](../../../.local/dota/validation/native-bash/result.json)；选取的关键 REA 记录如下。复用记录来自原验证目录，没有重跑其 producer。

| 记录 | Evidence ID | 范围 |
| --- | --- | --- |
| `bash-class-and-vtable.json` | `ev_5f260f313028f34ab0e91eb8ab8207da0247cb8cbd5c730d2bb4c0ecd8633036` | Bash factory、vtable、真实 PRD 槽 |
| `bash-constructor-field-and-event-binding.json` | `ev_a8fd4b42168e8bbac21f2226e4a9cb82ec527a0d22c525905c18430dde8df66a` | 当前等级、计数、眩晕先于微伤害 |
| `native-chance/critical-roll.json` | `ev_72147ca339d0b3a6605873dfb7730c39d11fd42d003e82c8f4cb16571b056545` | 已连接到 Bash 的 PRD 消费器 |
| `native-fidelity/elapsed-clock-and-ability-record.json` | `ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0` | DataA／DataC 的原加载位置 |
| `melee-bash-stun-microdamage-order.json` | `ev_33d1b997bbfa2fe61aee3c01aae01a13cff506600ab9c19f892ddbcb0ec62d87` | 普通近战能力回调与 BPSE |
| `stun-refresh-alias-and-duration.json` | `ev_441e757c5c28d946522882e1d6cdedb5b935b3fb160182168acfeb7581b65485` | alias 更新先于保留较长时钟 |
| `get-event-damage-native.json` | `ev_ae38bc5e62b929ca101876c27392e68ae0b5ea9b30a4e3e2930210d452dd5e03` | getter 原位返回；尾部未支持 psz 不用作证据 |
| `damaged-event-real-cell-constructor.json` | `ev_24ea34fa11a0fe3819cc8ff3f6cdb58a7c8588612075467ae7718f6f0fb3ea96` | 事件特定 real-cell 绑定 |
| `damaged-event-real-cell-setter.json` | `ev_5b5573042d22aa7fa04c698d04172f623a06ec0cb7b278401a38918c168c088d` | 事件值逐位复制，无数值转换 |
| `trigger-damaged-condition-order.json` | `ev_3f19a49ca155bf5853652aab9a3c79f80a6d4a4c4a783fa071b051400312c6b8` | scope 5 安装、condition 同步调用与恢复 |

`get-event-damage-native.json` 和 `damage-event-accessors.json` 的函数输出在末尾被拒绝的 `psz` 之前已完整保留；验证只引用已出现的完整函数与字节守卫，不把未执行的后续字符串命令当成功证据。一次已终止的有界发现扫描记录在 `bounded-scan-timeout.json`，不支持任何结论。临时 config/cache/tmp 在封存后清理。

先列失败场景、先保存缺少 result 的 red 记录，再建立此报告及封存器。以下命令只验证已保留证据、原件摘要和边界向量，零网络请求、零 REA producer 重播；结果为静态 source E2E，不冒充原机运行测试：

```sh
mkdir -p .local/dota/validation/native-bash
python3 -B .local/dota/validation/native-bash/verify_findings.py
python3 -B games/dota/tests/native_bash_source_e2e.py
```

[source.json](../../../.local/dota/validation/native-bash/source.json) 保留 green 结果；16 个位模式向量覆盖零、最小正数、非正规／正规边界、0.01、0.02 相邻值、最大有限值、符号、无穷和 NaN。检查范围仅限本研究，Slardar kit、共用 Match／HP、注册及资源均不在本次改动内。
