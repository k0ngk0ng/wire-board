# UC01 普通攻击弹速缺省

UC01 缺少 `Missilespeed` 时，原配置与 `Game.dll` 静态链支持普通攻击读取 **1500**。这个值来自原生初始化程序，没有采用百科数值。现有读取器把缺字段转成 0，不能据此认定原生弹速为零。本次只新增研究与验证产物，没有修改读取器、英雄或规则实现。

这里已经区分缺字段与已解析的数值零：前者是空数组并取默认值，后者保留数组元素零。显式零进入后续飞行层后的完整行为仍待验，不能由此称为瞬时命中。

## 对照身份

| 原件 | SHA-256 |
| --- | --- |
| Warcraft III 1.26.0.6401 `Game.dll` | `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c` |
| `DotA v6.83d.w3x` | `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495` |
| 原 `scripts\war3map.j` 成员 | `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347` |

下列地址采用 DLL 首选基址 `0x6f000000`。全部原生结论来自静态读取，没有启动原游戏或观测原生比赛。

## 原配置覆盖

逐项读取 Human、Orc、Undead、NightElf、Neutral、Campaign 六份 UnitFunc，并保留 MPQ 来源、原字节摘要、UC01 完整节和重复节计数。UC01 只在地图覆盖的 `Units\UndeadUnitFunc.txt` 出现一次，包含：

```ini
[UC01]
Art=ReplaceableTextures\CommandButtons\BTNBlueDemoness.tga
Buttonpos=1,2
RequiresCount=0
Requires=
Requires1=
Requires2=
Specialart=Objects\Spawnmodels\Undead\UndeadLargeDeathExplode\UndeadLargeDeathExplode.mdl
Attachmentanimprops=medium
ScoreScreenIcon=ReplaceableTextures\CommandButtons\BTNBlueDemoness.tga
Missileart=war3mapImported\KnifeMissile.mdl
```

该成员 26733 字节，SHA-256 为 `db440ae3193afd70560f0c17453f7a3ace360dcfbc8ab29d872cb36e00274d4f`。六份 UnitFunc 没有 Default／Defaults／Misc 节；没有第二个 UC01 弹速声明。

原 UnitWeapons 的 UC01 行存在，`weapTp1=missile`、`weapsOn=1`、`rangeN1=550`。UnitWeapons 和 UnitUI 没有导弹速度列。原 `UnitMetaData.slk` 将 `ua1z/ua2z` 指向 Profile 的 `Missilespeed`，索引分别为 0／1；`canBeEmpty=0` 是编辑器元数据，本身不能证明运行时默认值。

原图没有 `war3map.w3u`、`w3q`、`w3t` 或 `w3h`。存在的 `w3a/w3b/w3d` 原字节均没有 `UC01` 四字节序列，因此没有这些对象修改记录提供的 UC01 继承／覆盖项。完整来源与范围 Evidence 索引保存在 `source-verification.json`；首次读取器快照保存在 `source-objects.json`，其中两项普通攻击弹速均为 0。

## 从缺字段到原生默认值

单位 Profile 装载函数从有效入口 `0x6f321cc0` 开始，先把单位 ID 转成节名。在 `0x6f321ec6..0x6f321ed2`，它把 `Missilespeed` 装入记录的 `+0x5c` 数组，调用 `0x6f31cd60`；相邻 `Missilearc` 使用另一个 `+0x68` 数组。

`0x6f31cd60 → 0x6f314300 → 0x6f310240 → 0x6f30b970` 读取字段元素计数。通用查询先检查对象覆盖，再落到 Profile 文本。`0x6f30b890` 的基底节名替换要求对象管理器存在对应自定义记录；`0x6f2519f0 → 0x6f6fa510 → 0x6f6fa2d0` 按记录的自定义 ID 查询，不能把任意已有 SLK 行当成继承声明。

文本计数末端为 `0x6f4d20e0 → 0x6f4d1e80`。缺少字段节点时计数为 0；已有节点时沿 `+0x1c` 链计数，数值内容不会因等于零而被排除。数组装载函数对计数零清空容器；对正计数逐项调用数值解析并保留结果。结合上述 UC01 源覆盖，它进入缺字段的空数组分支。

普通攻击查询函数 `0x6f32d1d0` 使用诊断名 `rangeMissileSpeed`，取得单位 Profile 缓存后：

- 缓存存在且 `cache+0x60` 元素计数大于零时，从 `cache+0x64` 的元素表取值。武器索引超过末项时使用末项；这里没有把元素零改成默认值的判断。
- 缓存不存在或计数为零时，`0x6f32d207` 读取全局 `0x6fab593c` 并返回。

全局值不能从磁盘初始零值推断。其初始化入口 `0x6f85ca20` 执行 `mov edx,0x5dc`、`mov ecx,0x6fab593c`，再跳入整数转引擎实数函数 `0x6f6ef350`，即精确的 binary32 1500。相邻 `0x6faae470` 是另一个零值常量，不能与这个弹速默认值混用。

关键 Evidence：`missile-getter-default.json`（`ev_3ead9be369a67e5d9f8a0dcf2067e83fbf1ad8a23c295c61e81aeabaf93ea804`）、`missile-default-initializer-and-profile-parser.json`（`ev_40cf9e62fe70edb864861b0695a526016d732c6d2a0695c46dab9f71b7f1b987`）、`missile-profile-count-and-value-core.json`（`ev_3415c46ce0d38c179f3a1c7fa464dce474cd39c60146453ac1a26756bc8c432d`）、`missile-count-and-create-consumers.json`（`ev_1b609f48f39f9e9d2ef0f504e1efb3625bb889b7f85179db0249e742284f2ae9`）。

## 普通攻击的实际消费链

RTTI 定位器 `0x6f99fce4` 指向 `CAbilityAttack` 类型描述符 `0x6fa592cc`，相应虚表为 `0x6f8b252c`。其 `+0x2c8` 槽是 `0x6f0c68c0`，该函数取宿主单位 ID 与当前武器索引 `attack+0x2b8`，调用上面的 `0x6f32d1d0`。它与技能对象的标量 `CAbility::GetMissileSpeed` 缓存路径不同。

原武器字符串解析 `0x6f262d30` 将 `missile` 映射为枚举 2。普通攻击函数 `0x6f0cf660` 按武器类型分支；表 `0x6f0d0228` 的第二项进入 `0x6f0cf9fe`：

1. `0x6f0cfa1e → 0x6f0408b0 → 0x6f040830` 准备普通攻击投射物描述符。
2. `0x6f040887..0x6f040891` 通过上述 `+0x2c8` 槽取得弹速，原值传给 `0x6f02e260`，在 `0x6f02e28c` 写入描述符 `+0x4c`。
3. `0x6f0cfade` 调用真实投射物发射函数 `0x6f2c3f70`。该函数在 `0x6f2c40e8` 读取描述符 `+0x4c` 参与发射计算，随后在 `0x6f2c42be` 调用 `0x6f2c3cf0`。
4. `0x6f2c3cf0 → 0x6f2c3c40` 初始化投射物；`0x6f2c3c90..0x6f2c3c94` 把描述符 `+0x4c` 的地址交给投射物 `+0x50` 属性的 setter。

这条链证明默认值用于普通攻击的真实投射物发射与属性初始化，而非只用于编辑器或提示文本。已检查的描述符构造路径没有额外的“零转 1500”处理。

关键 Evidence：`missile-create-wrappers-and-initializer.json`（`ev_17aae0764c6d50ff008f467d6835fc9eaca6eee7b3c3e779e3225fa3401c69f9`）、`ordinary-attack-launch-and-base-map-gate.json`（`ev_a7a83509e25e1d4e1ce9bb15b60bb8728ea7d984afdd1911470c1a9768254ddc`）、`ordinary-missile-consumption.json`（`ev_28d21e8e6e29642130f79b0857fb690004e24044748ef4aedb6d08b30e91d8d4`）、`weapon-missile-enum-and-final-speed-consumer.json`（`ev_860fa77d4033fbd227e4f90826844a6b60b9115ee353457894bc5a899ab7e089`）、`missile-movement-speed-field.json`（`ev_40a801df32a0cb3fd83cc57abbf5a50fd34e316a43c2b2435d4491bf176b651c`）。

## 结论的适用范围

普通攻击读取器需要保留字段存在性：缺失 `Missilespeed` 的单位 Profile 可采用上述原生默认 1500；已经解析出的 0 不能被 truthy 回退覆盖。这个结论不能直接推广到技能弹速标量、空字符串、占位符、负数或其他字段的缺省。

本次没有闭合显式零经过属性 setter 后的完整运动、碰撞、命中与清理行为，也没有观测 UC01 原机飞行时间、逐帧位置、追踪或命中同帧顺序。这些继续为 pending。1500 的配置缺省静态链与普通攻击发射消费已经闭合，不将它们与原机实测混写。

## 可复跑产物

目录为 `.local/dota/validation/native-weapon-defaults/`。先运行 `python3 -B .local/dota/validation/native-weapon-defaults/inspect_source.py`，再运行 `python3 -B .local/dota/validation/native-weapon-defaults/verify_evidence.py`。前者核对原 MPQ 覆盖并生成源记录，后者重新认证原件摘要、15 份完整 REA Evidence、关键指令和虚表字节，生成 `verification.json`。

已保存 6 组通过的静态验证：源覆盖、缺数组默认 1500、Getter 保留显式零、普通攻击虚表绑定、missile 类型分支、真实投射物描述符与属性入口。`nativeRuntimeObserved` 明确为 false。

每份 REA JSON 的 `parameters.command` 保存可独立重放的完整命令。重放前显式创建本目录的 `tmp/config/cache`，分别设置 `TMPDIR/XDG_CONFIG_HOME/XDG_CACHE_HOME` 到这三个目录，再使用同摘要的 Game.dll。每个需要完整函数的调用都需在同一 REA 进程内执行相应 `af` 与 `pdr`。部分早期探索保留了从指令中间开始的窗口；尤其 `0x6f321e00` 与 `0x6f021660` 不是本页采用的函数入口，不能把那两处输出当成完整函数证明。原始字节候选只用于发现目标，结论使用后续已验证指令与字节。
