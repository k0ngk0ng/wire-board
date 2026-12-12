# 原生 LIFE 属性、结算与精度

原生 LIFE 是经句柄解析的带时钟、速率和上下界的 real 属性。`unit+0x98` 是包装器，不能当成直接保存 HP 的 float 字段。该路径的加、减、乘采用整数软件运算；保存为 binary32 位模式不表示每一步使用 IEEE 最近偶数舍入。

伤害事件值与实际生命损失必须分开保存。外层伤害在同步回调返回后重新读取 LIFE，经过“目标值减当前值、重基、加差值、夹取”才写入属性，并在通知后再读一次。普通未变化的非零 LIFE 可使外层返回损失为负零。死亡另由属性事件处理，存在原生 `0.4f` 阈值、从原字符串 `0.005` 解析的窗口、方向判断及能力拦截，不能替换成 `hp<=0`。

本报告使用固定 DLL 的静态证据与明确条件下的整数推导。`nativeRuntimeObserved=false`，没有原机输入，没有修改 Match、HP、注册、资源、Go 或已冻结英雄。完整原生精度、整局行为和发布验收仍未完成。

## 原件与证据范围

| 原件 | SHA256 |
| --- | --- |
| Warcraft III 1.26.0.6401 Game.dll | `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c` |
| 英文 DotA 6.83d 地图 | `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495` |
| 原 `scripts\war3map.j` | `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347` |
| 已封存 Bash `result.json` | `839d144b70266b15c5b595f4c95f2e8fb8def0de36ef17f4857e3d86e7f418ed` |

地图、JASS 与微伤害事件来源沿用已封存的 [Bash 证据](native-bash.md)。新结论绑定同一 DLL。所有地址均为首选基址 `0x6f000000` 下的静态 VA。[完整清单](../../../.local/dota/validation/native-life-precision/result.json)保存每条 REA 记录的摘要、Evidence ID、原始指令检索和 PE 段映射字节守卫；复跑验证不调用 REA producer。

## 真实属性与读写链

`GetUnitState` 注册到 `0x6f3c5400`，LIFE 状态 0 经 `0x6f27ae90` 的 case 0 调 Unit 的 `+0x12c`。实际 Unit 构造器 `0x6f28ac90` 安装 vtable `0x6f931934`，该槽为 `0x6f28b2b0`；后者对 `unit+0x98` 调用 `0x6f4773a0`。包装器通过 `+8/+0xc` 句柄及 `0x6f03fa30` 解析属性对象，而不是从包装器本体读一个生命 dword。

具体绑定也有独立调用边：`0x6f26c440` 调用 `unit+0x98` 包装器 vtable 的 `+0x18`，实际为 `0x6f477250`，建立后续属性引用。该构造阶段传入的通用上下界是正负最大有限值。普通 Unit 设置 `0x6f2a0e30 → 0x6f2acde0` 随后经 `+0x140 → 0x6f28b0c0 → 0x6f477460` 设置下界 0，经 `+0x144 → 0x6f28b0d0 → 0x6f477400` 设置原单位定义中的上界，最后通过 `+0x124` 设置初始当前值。不能把通用构造阶段的界限当成普通单位最终界限。

属性 `0x6f477180` 的有限值计算为：

```text
growthBits = nativeMultiply(rateBits, elapsedBits)
valueBits = nativeAdd(baseBits, growthBits)
resultBits = nativeFiniteClamp(valueBits, lowerBits, upperBits)
```

属性对象的 `+0x78` 为基值、`+0x7c` 为速率、`+0x80/+0x84` 为下／上界，均以 32 位 real 位模式读取。`+0x70/+0x74` 保存原生时钟锚点。`0x6f497460 → 0x6f4885a0 → 0x6f483e70` 派生本次 elapsed；本报告没有把原生时钟直接换算成重建中的帧数。`0x6f4a90b0` 先将当前投影结果写回基值，再经 `0x6f497440 → 0x6f483430` 重置时钟锚点。

`SetUnitState(LIFE)` 经 Unit 的 `+0x124 → 0x6f28b1f0` 进入属性 setter。其入口将非正请求归到正零。`0x6f477350` 求 `nativeSubtract(desired,current)`，随后 `0x6f4a92b0` 重基、加差值、夹取并保存。它不是直接逐位赋值给 desired；例如零速率属性中，从 `0x3c23d70b` 请求设置 `0x30800000`，这条受限算术链可得到 0。

纯属性夹取采用严格大小比较，相等时保留输入位模式。因此纯夹取可保留负零；Unit setter 的入口归零，以及 getter 自身的加法，是另外两步，不能从纯夹取推断可见 LIFE 必然保留负零。

## 软件 real 算术

`0x6f6ef000` 加法、`0x6f6eeef0` 减法与 `0x6f6eee20` 乘法在这里采用整数指令。加／减取隐含位和尾数、转成有符号 32 位整数，再按指数差以 `SAR` 对齐。指数差达到 23 时直接返回指数较大的输入；小于 23 才进入对齐。相加后通过 `0x6f6eec00` 的 `BSR` 求规格化位数，右移截断，没有最近偶数进位。

乘法使用 x86 无符号 `MUL` 的高 32 位、规格化及右移取尾数；幂数和倒数也调用原生整数 helper。指数为零的快捷分支、乘法下溢归零不能套用 IEEE 非正规数规则。整数模型只验证清单内的有限输入及所述路径，没有声称覆盖所有溢出、NaN、异常控制字或全部 JASS VM 算术。

| 输入 | 原生静态推导结果 |
| --- | --- |
| `1f + 2^-22` | `0x3f800002` |
| `1f + 2^-23` | `0x3f800000`，小量被直接丢弃 |
| `1f - 2^-23` | `0x3f800000`，小量被直接丢弃 |
| `0x4a7ffffe + 0.5f` | `0x4a800000` |
| `0x4a800000 + 0.5f` | `0x4a800000`，指数差达到 23 |
| `0x4a800001 + 0.5f` | `0x4a800001` |

因此 Roar 等“正 half-integer 乘整数后加 0.5 再转整数”的等价整数域必须包含 helper 的指数差约束，不能只检查结果是否能用 binary32 表示。上表是 helper 输入输出边界，不代替其他能力自己的转换及输入域证明。

## 伤害事件与最终 LIFE

已封存 Bash 证明 `GetEventDamage` 原位返回 `event+0x30` 的 32 位缓存，条件同步执行于外层生命扣除之前。原始 FORCE `0.01` 是 `0x3c23d70a`；防御、矩阵和能力回调之后的事件值是否仍为该值，必须另证。

原 `0x6f2a40d0` 在 `0x6f2a45eb` 调 `0x6f29b730` 送出事件。之后在 `0x6f2a4686` 取保留的 amount，翻转符号位，在 `0x6f2a46a8` 调 Unit `+0x128 → 0x6f28b230`。该函数重新读当前 LIFE，再用软件加法求目标值，走上述 setter，通知后重新读 LIFE，最后以软件减法返回 `after-before`。外层再翻转符号位得到返回损失。同步条件的嵌套附伤或 LIFE 修改发生在这次重读之前；不能沿用事件发生前缓存的 HP。

以下仅为固定 amount `0x3c23d70a`、零再生、同一时钟、普通有限上下界、无回调更改 LIFE、无死亡介入时的静态算术结果：

| 结算前 LIFE | 属性链保存值 | 返回损失位模式与精确值 |
| --- | --- | --- |
| `1000f / 0x447a0000` | `0x4479ff5c` | `0x3c240000`，`0.010009765625` |
| `5000f / 0x459c4000` | `0x459c3feb` | `0x3c280000`，`0.01025390625` |
| `65536f / 0x47800000` | 原值不变 | `0x80000000`，负零 |

在这些相同条件下，对第三行重复 1000 次仍不改变基值；所选算术与保存路径没有每次另存的微伤害余数。这不是有再生、时间推进、防御变化或嵌套回调时的原机观测。事件缓存仍独立于返回损失，不能由该表推出最小扣 0.01、退款或补足余数规则。

## 死亡事件与原生窗口

`0x6f28caa0` 调 `0x6f277370`，在 LIFE 包装器上请求事件 `0xd019f`、operator 0 和阈值全局 `0x6faae4c4`。初始化器 `0x6f84ddc0` 将该全局设为字面 `0x3ecccccd`。事件构造链为 `0x6f477550 → 0x6f480fb0 → 0x6f480e90`；实例保存 event ID 于 `+0x48`，operator 于 `+0x54`，threshold 于 `+0x50`。属性的特定高位状态可覆盖 operator 为 2；本报告对 operator 0 的结论限定于该覆盖未发生的路径。

原始栈偏移已核准：`0x6f4a92b0` 将新基值指针与保存的旧值指针交给 `0x6f4a9230`；事件记录 `+0x10` 是新值，`+0x14` 是旧值。`0x6f4a9170/0x6f4a9190` 分别读取两端，经 `0x6f4a9d80 → 0x6f4a9cf0` 进入 `0x6f4a9940`。

有限输入下，令 `near(x)` 为 `abs(nativeSubtract(x,threshold)) < nativeTolerance`。operator 0 先要求旧值在阈值之上；旧值在 near 窗口内时改用事件实例 `+0x1c` 是否非零。新值在 near 窗口内或严格低于阈值时，向下跨越谓词成立。

窗口来自 `0x6f8608e0` 对原字符串 `"0.005"` 的解析。`0x6f6f0520` 走整数数字、`0x6f6ef350`、原生幂及除法，不是宿主 `strtod`。对该输入，原生 `10^3` 为 `0x447a0000`；倒数表 index 976 的相邻值为 `0x3126f/0x301aa`，得到 `0x3a83126f`，乘 5 后的 tolerance 为 `0x3ba3d70a`。本报告没有把源字符串直接替换成宿主浮点常量。

从旧值 `1f` 向下测试，新值 `0x3ecf5c28`、`0x3ecf5c29` 通过该谓词，紧邻的 `0x3ecf5c2a` 不通过。阈值自身及相邻位模式也有固定向量。此处证明的是指定谓词；不是把整个死亡系统定义为一个固定 `0.405` 比较。

Unit 事件处理器 `0x6f2a7e60` 的该分支调用 `0x6f2a7d80`。后者先检查已有死亡位，再调用 `0x6f076950` 按优先级 1..4 扫描能力 `+0x274/+0x278`，允许其拦截。普通未拦截分支置 `unit+0x5c & 0x100`，经 LIFE setter 写零并发送后续通知。能力类别、完整事件 owner 投递、速率导致的定时越界和实际同刻重入顺序仍未闭合，死亡 claim 保持 `partial-static`。

## 共用实现的接入边界

共用层后续应保留独立的 `nativeEventDamageBits`、属性 `baseBits/rateBits/lowerBits/upperBits`、原生时钟锚点，以及结算时的前／后读取与返回损失。用 uint32 保存 real 位模式；需要精确数值比较时，将有限位模式解成以 HP 乘 `2^149` 为单位的整数。百分之一或百万分之一 HP 只可作为明确舍入后的派生值，不能回写事件或代替权威属性。

属性读取、delta、setter、通知和死亡观察者需要共享同一调用上下文；检查点还须保留属性时钟、观察者状态及嵌套事件上下文。先实现并证明软件 helper 及原生时钟接入，再迁移调用者。Backtrack 的 JASS action 加法、GetWidgetLife 独立入口、完整防御矩阵与死亡拦截能力需要各自补证；本报告不把这些调用者标记为已集成。

## 可重复验证

关键证据如下；其余引用与全部原始记录列入封存清单。

| 记录 | Evidence ID |
| --- | --- |
| `native-fidelity/numeric-helpers.json` | `ev_1f77f838f06e06716dcbbd2a53a368a74fa2521df71b2ef57278a02b8a9ebe7c` |
| `life-delta-and-getter.json` | `ev_9cb4082a4200710917cac341f2c2305e9cb9640552b3a9705314d00b4f515c62` |
| `life-property-stack-and-delta.json` | `ev_dd8f1c6b23940642747705a1d28bf876d92741b49912a3c7353ffd43177adccd` |
| `actual-life-death-event-registration.json` | `ev_b8b930666676a69c08b092e3d7a4c181ed48fb324ba325a802d8c1b422263100` |
| `life-death-crossing-and-native-tolerance.json` | `ev_57802d485f87ffbe6a9b4d989718c4dd64c5d1aa93a523898e4c679fcb27eacd` |
| `native-reciprocal-and-integer-power.json` | `ev_cca2a1c89251a49df484b1e019fe26edb92b8b8c2975d48c29c07099faf17651` |

先保存缺少 result 的红灯，再编写模型与封存器；夹取负零回归也先红后改。两者均留有 JSON／日志。推导模型与脚本没有原机执行；验证仅检查保留证据、原件字节、固定边界与模型输出。

```sh
mkdir -p .local/dota/validation/native-life-precision
python3 -B .local/dota/validation/native-life-precision/verify_findings.py
python3 -B games/dota/tests/native_life_precision_source_e2e.py
```

检查范围仅限此研究的文档、source E2E、受限整数模型及封存器。清理仅删除本目录自建的 config/cache/tmp 和不再需要的清单生成器，保留原始 REA 记录、场景、清单、验证器及红绿结果。
