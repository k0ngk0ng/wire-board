# Aven 毒刺的原生周期与伤害输入

A0MY 的 Aven 路径使用 `DAMAGE_TYPE_POISON=11`，攻击类型为 Spells，普通 PoisonAttack buff 的首个伤害事件约延迟 10ms，后续周期为 1 秒。能力向 DOT 提供原 DataA 的 3／7／12／15；已追踪的金额链没有按来源是英雄或守卫将它折半的分支。这里证明的是能力层金额输入与原生伤害包，守卫最终生命伤害是否还受全局规则修改仍待核对。

对照为 Warcraft III 1.26.0.6401 Game.dll，SHA-256 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`；原地图 SHA-256 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`，JASS SHA-256 `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`。本页没有原机运行观察。所有新记录、源快照和检查结果位于 `.local/dota/validation/native-poison-sting/`，没有修改已封存研究或游戏实现。

## 原始字段与守卫复制

原对象 A0MY 的 code 为 Aven，DataA1..4 为 3／7／12／15，DataB 为 .10／.11／.12／.13，DataD 均为 8，Dur 与 HeroDur 均为 6／9／12／15 秒，BuffID 均为 `Bpoi,Bpsd`。其 tooltip 的 5／10／15／20 是另一组字符串数值，不能覆盖原 DataA。

HO5 对召唤单位添加同一个 A0MY，并复制召唤者当前技能等级；该函数没有除二。原四个 o00T／o00U／o00V／o00W 的 `UnitData.targType=ward`、`UnitBalance.type=summoned`。原 A0MS 字符串确有 50% DPS 说明，但它与原生金额消费者分别记录，不能由文案推出引擎进行了 0.5 倍计算。

`source-selection.json` 只读复用 Venomancer 负责代理的原始表与函数报告，保存原成员摘要、相关原字段、HO5／H25 文本、函数摘要和四守卫完整原生行。HO5 不含文件末尾换行的函数 SHA-256 为 `16e6e4ba7c88241e0cca27cba90659e85cd18436b4f8baf8a164b6a86f644ad0`。

## Aven 到 DOT 的最小链

Aven 绑定 `CAbilityVenomSpear`，虚表 `0x6f8da24c`，命中消费者 `+0x34c → 0x6f13f2f0`。该函数读取 DataA/B/C，按目标选择 Dur／HeroDur，再把 DataD 拆成低三位与 bit8。A0MY 的 `8&7=0` 选择普通 `CBuffPoisonAttack`，不是叠加 DoT 分支；bit8 原样传给 DOT 初始化。

普通 PoisonAttack buff 的虚表为 `0x6f8bdc04`。新建路径 `0x6f13adc0`、初始化 `+0x378 → 0x6f128c20 → 0x6f0d5390 → 0x6f0d5250` 把 DataA 交给金额属性 `+0xe8`，来源交给 `+0xf0` 引用。伤害 getter `+0x360 → 0x6f0adc30` 读取金额缓存 `+0xec`。DataD bit8 令 `0x6f0d5390` 设置 buff flags `0x100`；这一步没有乘法或除法。尚未遍历该 buff flag 的所有其他消费者，不能擅自为它添加语义。

在这条金额提供路径中，已观察到宿主原标志 `+0x5c & 0x40000000` 会使 DataA/B/C 读取为零；没有把该原标志解释为 ward 分类。也没有观察到来源 ward／hero 的 0.5 倍分支。同 A0MY、同等级、未触发上述原标志例外时，英雄与守卫向这条能力层链提供同一 DataA，倍率为 10000 basis points。

刷新另走 `0x6f113ba0 → 0x6f0d53c0`，代码在更新来源、金额与时长前比较旧金额乘剩余时长和新金额乘新时长。它不是“每次命中无条件采用最新来源／等级并重启一秒钟”的正证。本页不将该局部比较扩成完整的叠加、覆盖与刷新验收。

## 周期与伤害包

| 项目 | 原生消费者 | 已闭合值 |
| --- | --- | --- |
| 首事件间隔 | `+0x358 → 0x6f0adbd0` | 读 `0x6faae480`，初始化 binary32 `0x3c23d70a`，约 .01 秒 |
| 后续间隔 | `+0x35c → 0x6f0adbe0` | 读 `0x6faae4f4`，原值 1 秒 |
| 调度 | `0x6f0d5250 → 0x6f0d52d0` | 首事件 `0xd01e2`，之后 `0xd01c1` |
| 伤害回调 | `+0x364 → 0x6f0d54b0` | 共同原生 DOT 流程 |
| 伤害类型 | `+0x374 → 0x6f1000b0` | 掩码 `0x800`，原 common.j 为 POISON 11 |
| 攻击类型 | `0x6f2556e0` | 新伤害包 `+0x20=0`，ATTACK_TYPE_NORMAL／Spells |
| 伤害 flags | `0x6f0d54b0` | 首跳 0，后续 2 |

事件处理先安排下一次 1 秒事件，再调用伤害回调；首事件调用后清除 buff 的首跳标志。对新建且未刷新的 buff，采用整数微秒换算后的候选时刻是 `10000+n*1000000`。在无提前移除、无过滤、无额外到期补跳的条件下，6／9／12／15 秒时长分别包含 6／9／12／15 个这样的候选时刻。本次没有排除到期补跳、死亡／驱散取消或同帧事件排序，故不能把这些条件次数写成已观察的原机总跳数。10,000µs 是对原 binary32 间隔的明确量化，不声称逐位复现原时钟。

POISON 11 与 MAGIC 14 不能混写。此包的 Spells 行、入伤修正、魔免、原生事件与地图 JASS 观察者属于后续处理；本次没有用类型名称推成纯伤害或固定抗性比例，也没有证明最终守卫生命伤害必然等于英雄。

## ANic 的字段消费者附记

本轮额外只追到 Sand King A0FA 的 ANic 字段传递。ANic 为 `CAbilityIncinerate`，虚表 `0x6f89f134`。`0x6f0b8d50` 按 DataF、DataD、DataE、DataB、DataC、DataA 顺序读取，交给 `0x6f0b8c80`；新 buff 交 `CBuffIncinerate`（虚表 `0x6f89f48c`）的 `+0x354 → 0x6f0a0f30` 初始化。

| 字段 | buff 属性位置 | A0FA 原字段 |
| --- | --- | --- |
| DataA | `+0xe0` | 缺失，最终缺省未在本项闭合 |
| DataB | `+0xf0` | 90／130／170／220 |
| DataC | `+0xe8` | 四级均 400 |
| DataD | `+0x100` | 缺失，最终缺省未在本项闭合 |
| DataE | `+0xf8` | 缺失，最终缺省未在本项闭合 |
| DataF | `+0x108` | 四级均 .2 |

这些是字段读取与存储证据，尚未绑定完整死亡范围伤害、叠加、来源保留与延迟消费者。因此不能仅据 DataF=.2 把它写成已验证的 .2 秒爆炸延迟，也不补 DataA/D/E 的缺值。

## 证据与复跑

Aven 主要新 Evidence：`aven-vtable-and-poison-buff-bindings.json`（`ev_0b4fa63f77b6808a7834611063863eb33ce49fd2cb74fb033127ecafd6cf7bca`）、`poison-buff-vtables-and-aven-impact.json`（`ev_4d7d90a4382507abe0ac694344f0f060e1e5f67b53d49c2bafec209f2290a688`）、`poison-buff-initialization-refresh-and-period.json`（`ev_56633f0ccf1619e963819a8b79aa5b7a665bc779eb1583856c5935b1d8ac3b70`）、`dot-amount-initialization-and-flag8.json`（`ev_fc36ab611a68343c38d306437e7c5e47d455c59971a0bc63af1636d14665ae00`）、`dot-amount-and-duration-setter.json`（`ev_16e7dc235cf76371f2a8120975f8cc668eb83739b048b14125840f274a283bfe`）。

共同 DOT、事件处理、伤害包和常量初始化复用旧 `native-dot-methods.json`（`ev_70ea5c434397c344188fe16f10cbc76102c41f1f011f049176dd22ebc2e5af27`）、`aml-base-handlers.json`（`ev_27759d1e49452b77aa3641bf0cf1d572cf5d8129157f30b20b7a13972d99647d`）、`aml-cast-and-damage.json`（`ev_1da45fba33e9e66e3e261dd290d187bd09c4da73ebc3cec3b4130bed104a930f`）、`hero-int-rounding-constant-seed.json`（`ev_db41844d6f1aaea46463272ad37e3889b15e2e59ab2c3db94f685b865d400b2f`）。

ANic 字段新 Evidence：`incinerate-field-consumers.json`（`ev_e5098587bddc68262213eb71ba67bbbe9f758f4da082bf74724ff7207d2feb9d`）、`incinerate-field-packet-and-buff-layout.json`（`ev_0c8ca7a5906458e1302abcb9f920b132d13a5aa30441d8065d6b831b6eca0b34`）、`incinerate-buff-field-storage.json`（`ev_e850d5ccbbe4515aaa781872b4035a154299bda6fffb3de2ad18b6e2ddc80fab`）。

新 REA JSON 的 `parameters.command` 保存独立命令，完整输出与摘要校验一并保留。在仓库根目录运行以下针对性检查：

```sh
python3 -B .local/dota/validation/native-poison-sting/capture_source.py
python3 -B .local/dota/validation/native-poison-sting/verify_findings.py
```

`capture_source.py` 只读原负责代理的源报告并在本目录保存选定字段；`verify_findings.py` 核对原 DataA/D、时长、HO5 摘要、新 REA 完整性与固定 Game.dll 摘要、原 common.j 枚举、本页引用和脚本语法／无注释约束。`result.json` 保存通过结果与全部 pending。复跑原生命令时将 XDG_CONFIG_HOME、XDG_CACHE_HOME、TMPDIR 显式指向本验证目录中创建的 config／cache／tmp 子目录；没有原机启动、安装或远端写入。
