# A04E 的 DataB 缺省

钉住的经典 DotA 6.83d 中，Tidehunter 的 A04E 四级 DataB 静态初始值均为 **0**。地图为 A04E 提供独立的 SLK 行，空 DataB 单元格经原生 real 读取链得到 0。原 Warcraft 基础 Assk 的 DataB1 为 3，属于另一个对象记录；它不是 A04E 的缺省来源。

此结论来自原地图与 Warcraft III 1.26.0.6401 Game.dll 的静态链，没有原机技能运行记录。Game.dll SHA-256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`，地图 SHA-256 为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`。新产物位于 `.local/dota/validation/stone-skin-defaults/`，封存的 native-fidelity 文件保持原样。

## 地图行与基础行

| 来源 | 行／记录 | DataB | DataC |
| --- | --- | --- | --- |
| 地图 `Units\AbilityData.slk` | alias A04E，code Assk，4 级 | DataB1..4 均无单元格 | 10／20／30／40 |
| War3Patch.mpq `Units\AbilityData.slk` | alias Assk，code Assk，1 级 | DataB1=3 | DataC1=12 |
| War3x.mpq `Units\AbilityData.slk` | alias Assk，code Assk，1 级 | DataB1=3 | DataC1=15 |

地图 SLK 成员 SHA-256 为 `78177bba2a5d9ec8cce9a626287ba14d79daf99af0a5af312de1fa6c093cf1ef`。War3Patch 对应成员为 `ddc360800784f808219bbc2518b16b0f12413082aada2755cc00944adcc31cec`。地图表没有 Assk 行，A04E 的目标行是自己的 `alias=A04E`；其中 `code=Assk` 选择原生能力类。

原 `war3map.w3a` SHA-256 为 `7795e7e64ea51a1bac05fceeff61a1584dedc089ab309194f7795b99ddf75a1e`。两表数量分别为 1364 与 0，遍历全部记录后，A04E 和 Assk 都没有对象修改／自定义记录。因此这里不存在一条 w3a 自定义 A04E 继承 Assk、再从 Assk 补 DataB 的记录。原元数据把 Ssk2 绑定为 DataB、unreal、按级重复；元数据中的编辑器最小值或 canBeEmpty 不作为运行时缺省值证明。

原表、选定行、元数据、w3a 全表遍历结果和已认证的 MPQ 字节范围引用保存在 `source.json`。`result.json.a04e.cells` 另保留四项 DataB 的原 SLK 行／列、缺失状态及对应原生读取值。

## 原生读取链

1. Assk 的初始化 `0x6f054860 → 0x6f052b10` 调用 `0x6f262a70` 取得 alias，以该 alias 查询 `0x6f265ed0`，并把它写到能力实例 `+0x34`。A04E 的缓存键因此是 A04E。
2. 记录装载 `0x6f2657a0` 对每级构造 `DataB%d`，在 `0x6f265b7b` 调用 real getter `0x6f262760`，随后在 `0x6f265b85` 写到该级记录 `+0x24`。这里没有把 DataB 钳成 1 或补成基础 Assk 的 3。
3. 描述符构造 `0x6f25f5c0` 分别绑定 SLK 表、对象行和对象修改存在状态。`0x6f25b200 → 0x6f6fa490` 查询对象修改条目；无相应条目时，`0x6f262760` 走直接 SLK 读取。该函数只在实际对象修改条目触发的路径中调用 `0x6f25b1d0` 查询对象基底；这不是依据 SLK code 的无条件继承。
4. `0x6f25f570` 选择 `Units\AbilityData`，`0x6f4cb790` 以 `.slk` 分支建立数据库。构造 `0x6f4cb210` 写虚表 `0x6f954a08`，其 `+0x14` 精确单元格读取指向 `0x6f4cb3f0`。后者校验行列边界后调用 `0x6f4cb320`，按行列取对应文本；这段没有读取 code 或改到 Assk 行的分支。
5. `0x6f4cb33b..0x6f4cb345` 将空格返回为 type `B`、payload 0。`0x6f4c9060 → 0x6f4c8ff0` 的 real 转换仅接受 `F` 与 `I`；空格的 `B` 进入 `0x6f4c903e..0x6f4c9049`，返回原零常量 `0x6faae470`。零常量初始化 `0x6f84dc70` 清零 edx 后交给 `0x6f6ef350` 写入。
6. DataB getter `0x6f02ea50` 以 `rank*0x68+0x24` 读取已经装载的值。Assk 回调 `0x6f1ea080` 将它原样交给 `0x6f255790` 的伤害写入分支。

据此，A04E 四级都得到 B=0、C=10／20／30／40。结合已封存的 `0x6f255790` 分支，在满足 Assk 类型与来源门槛时，其结果可写为 `max(0,D-C)`。这只闭合最低值缺省，不扩大已经证明的伤害类型范围，也不增加对多件格挡叠加、随机序列或原机事件顺序的声明。

## 证据与复跑

新主要 Evidence：

| 文件 | Evidence ID | 用途 |
| --- | --- | --- |
| `ability-slk-load-and-entry-binding.json` | `ev_984848559a42ee092ff22d02e375c30b7707df3d50491b666df9367b9b0a2404` | 初始化 alias 与实例 +0x34；HDB 行绑定 |
| `ability-override-presence-and-slk-table.json` | `ev_29c2b896b38061495c0cb6a512aa00e1ece8075087610b73cf107dc1a8697294` | 对象修改存在谓词；AbilityData 表选择 |
| `ability-database-binding.json` | `ev_aa4d10a2a5872048182f2f054fb35cb09b12e14124b42bd6f73028b8c68c9799` | `.slk` 数据库分支 |
| `slk-database-constructor-and-indexes.json` | `ev_e26203873db19ec28be2bd6ea02ec798ae0979482dac383075d00f3dcd7094fc` | 具体 SLK 数据库虚表 |
| `slk-exact-cell-reader.json` | `ev_cad6a70d760a4ec8cdc1b2e638d512d774b70bc2c8d73ad6bbc167ac1a005e51` | 虚表 +0x14 与精确行列读取 |
| `slk-cell-matrix-selection.json` | `ev_f281395dc267493b04d2cdb69a80d6983c1814feb4864d472533398f5e20eece` | 空格返回 B／0 |

复用旧静态记录：能力装载 `elapsed-clock-and-ability-record.json`（`ev_23a5167ac012cf47dd45e2d129068c6955e27b1abbb642a9a7a7f4d02808d8b0`）、real 字段读取 `ability-default-and-clock-duration.json`（`ev_f3a444b202e2b7b0d8f54ee0802680956e9f71a6fa3613eb5194de4abda1a14b`）、real 转换 `real-cell-default.json`（`ev_8db04424f31670bd65b59fd7549a8d33802c24fb37b042262415ab19ab654166`）、`cell-default-and-unit-base.json`（`ev_dfd8f86209effb182f5f6d5d82b67e15c57d5494e006c9b35b76bc047ed1e30d`）、rank DataB getter `ability-field-getters.json`（`ev_0f489a4190a38e7e5b22209f54fb3fc952d607ea414ca2b552d5e517944d3149`）、原格挡分支 `assk-block-floor-and-ranged-fields.json`（`ev_55301fd5661a0d21316610335536a89baac1acbcd0b91e03b275a94b399f9fc7`）、零常量初始化 `hero-int-regen-and-rounding-initialization.json`（`ev_8e1b6abeef957e14ebc564c2c89e91fdfc1b2f04ddfbb33b481241e50054b033`）及整数转实数 helper `hero-int-rounding-constant-seed.json`（`ev_db41844d6f1aaea46463272ad37e3889b15e2e59ab2c3db94f685b865d400b2f`）。旧记录仅作读取与引用，没有重新生产整套证据。

在仓库根目录复跑：

```sh
mkdir -p .local/dota/validation/stone-skin-defaults/config .local/dota/validation/stone-skin-defaults/cache .local/dota/validation/stone-skin-defaults/tmp .local/dota/validation/stone-skin-defaults/source
XDG_CONFIG_HOME="$PWD/.local/dota/validation/stone-skin-defaults/config" XDG_CACHE_HOME="$PWD/.local/dota/validation/stone-skin-defaults/cache" TMPDIR="$PWD/.local/dota/validation/stone-skin-defaults/tmp" python3 -B .local/dota/validation/stone-skin-defaults/inspect_source.py
python3 -B .local/dota/validation/stone-skin-defaults/verify_findings.py
```

新 REA JSON 的 `parameters.command` 保留逐函数独立命令。验证检查源行、四个空单元格、w3a 没有相应条目、新记录完整性与 Game.dll 摘要、本页引用及研究脚本语法／无注释约束，产物为 `result.json`。低优先级 war3.mpq 的旧 SLK 格式超出复用解析器支持，错误已保留；本结论使用成功解析的地图行与更高优先级 War3Patch 行，不靠该解析失败推断数值。没有修改英雄、公共规则或发布资产，没有原机执行、安装或远端写入。
