# 《母巢之战》可行性评估复核方法

[评估结论](feasibility.md) · [机器可读证据](evidence.json) · [逐局数据](replay-counts.csv)

核查日期为 2026-12-19。工作区约束见[通用规范](../../../rules/common.md#工作区)。复核所需的临时下载、缓存和编译输出放在 `.local/starcraft/research/` 下，使用前创建空的用途子目录。以下步骤显式区分原始输入、工具观测和推算结果。提交的材料只保留元数据和统计，不含游戏文件、地图正文、玩家聊天、账号或凭据。

## 文件身份

以 [Windows 版《母巢之战》1.16.1](../../../rules/starcraft.md) 为准。`selectedReference` 记录选定的对照目标，`source` 和 `versionStrings` 记录实际检查的赛事包。运行时仍需另行确认开局选择了 Expansion。战网启动器的结果单独保留。

1. 按 `source` 核对赛事资源页标注、文件长度和 SHA-256。检查 ZIP 中央目录与 CRC。目录含 143 个文件和 9 个目录。REA 的 153 个 occurrence 包含归档根节点。校验时不要把根节点算作包内文件。
2. 用 REA 6.5.0 的 `open_binary` 打开 ZIP，运行 `inspect_artifact` 的摘要视图并关闭归档。核对 `rea.inspectArtifact` 中的清单标识、图摘要与完整性冲突数。证据编号对应当次会话，换环境复核时以文件摘要、工具版本和观测字段为准。
3. 对匹配 `source.zipDirectory.selected` 摘要的主程序运行 `inspect_pe_resources`。复核 PE32、机器号 332、22 项资源，以及类型 16 的版本资源位置、长度与摘要。按该位置核对 UTF-16 版本字符串。REA 返回资源边界，版本文本来自单独读取。
4. 暴雪安装器和战网启动器按 `battleNet` 对照 Windows 的文件版本、`Get-FileHash` 和 `Get-AuthenticodeSignature`。下载入口会更新，摘要只代表当次文件。安装完成与否以游戏目录内的主程序、资源及实机启动结果为准。

## 录像统计

1. 对 `replayStudy.url` 请求 `extendedReplayStudy.httpRange` 指定的 16 MiB 范围。要求 HTTP 206，核对长度和 `sha256Range`。按 gzip 和 tar 的原始顺序流式读取。只收完整的普通 REP 文件，核对成员声明长度。尾部最后一个文件读不全，排除该文件。只有本次固定范围且摘要一致的末尾截断属于预期情况。
2. 按 `replayStudy.parser` 固定版本，用 `screp -computed=false -cmds -map -mapDataHash sha256 -indent=false -stdin` 逐份读取。对完整输入做两次独立解析，按成员序号比对元数据、命令统计和地图摘要。初查 5 份的文件名和地图摘要见 `replayStudy.matches`。完整样本共有 144 个不同的 REP 摘要，全部标为 `Brood War`、`Fastest`、`-1.16`。核对 `Commands.ParseErrCmds` 为空，命令帧号非递减且在 0 至 `Header.Frames` 内。
3. 用 `Header.Type.Name` 区分模式。人数取 `Header.Players` 中未标为 `Observer` 的项数，种族取对应 `Race.Name` 首字母并按字母排序。名单仅反映录像头的席位分类，尤其在自定义地图中不能直接断言每个席位都由真人操作。
4. 从 `Commands.Cmds` 移除 `Chat`、`Minimap Ping`、`Leave Game`、`Hotkey`、`Select`、`Select Add`、`Select Remove`、`Alliance`、`Vision`。这样做只为估计多指令并存的下限。实际游戏不能据此省略选择、编队或视野语义。
5. 过滤后以单局、`Frame` 和 `PlayerID` 分组。每组有 n 条时，若只保留最后一条，就少 n − 1 条。把全部组的差值相加得到 `filteredExtra`。不将重复记录解释成有效动作。逐局比对 CSV 及其 SHA-256。

| CSV 字段 | 含义 |
| --- | --- |
| `index`、`sha256` | 从 1 开始的归档内样本顺序和单份录像身份 |
| `type`、`players`、`match` | 游戏模式、非旁观席位数、录像头种族组合 |
| `frames`、`commands`、`filteredCommands` | 记录帧数、原始命令总数和排除九类后的总数 |
| `filteredGroups`、`filteredExtra` | 多条指令组数，以及只保留最后一条时少掉的记录数 |
| `filteredMax`、`distinctTypeGroups` | 单人单帧最多记录数，以及包含至少两种命令类型的组数 |

常规双人组取 `players = 2` 且 `type` 为 `One on One` 或 `Melee` 的行。另列其余 Melee 和全部 Use map settings。应分别得到 60、11、73 行，三组命令数之和为 1,829,118。常规双人组的 8,785 ÷ 310,182 约为 2.83%。以升序第 ⌈0.95 × 样本数⌉ 项为 P95，常规双人组每局总命令数 P95 为 18,516，总帧数 P95 为 59,160。两项为各自分位数，不能拼成一场实测对局。

## 独立状态样本

按 `sampledState` 的 URL、字节范围与摘要取首个完整 TCR 文件。它与上面的 144 份 REP 没有经过同局配对。用 Zstandard 1.5.7 解压后核对长度和 SHA-256。使用固定提交的 TorchCraft [记录格式](https://github.com/TorchCraft/TorchCraft/blob/8f09ba0a8425b172b1c2700f242afa24336e7237/replayer/replayer.cpp#L49-L103)、[长度前缀](https://github.com/TorchCraft/TorchCraft/blob/8f09ba0a8425b172b1c2700f242afa24336e7237/include/streaming_flatbuffers.h)和 [FlatBuffers 定义](https://github.com/TorchCraft/TorchCraft/blob/8f09ba0a8425b172b1c2700f242afa24336e7237/BWEnv/fbs/messages.fbs#L192-L249)。

本样本声明 1,884 条记录，关键帧间隔为 1,885。按 64 位小端长度读取，先验证 1 条 Frame，再验证 1,883 条 FrameDiff。对每条调用对应的 FlatBuffers 验证器，检查差分记录中的玩家标识数与单位分组数一致，并读取末尾统计直至文件结束。完整样本两次通过，截断到前 300,000 字节的副本被拒绝。

对完整帧累加各组的 `units` 长度，对差分帧累加 `unitDiffContainers` 下各组的 `units` 长度。根据[该格式的差分规则](https://github.com/TorchCraft/TorchCraft/blob/8f09ba0a8425b172b1c2700f242afa24336e7237/replayer/frame_diff.cpp#L82-L107)，计数包括当时帧中记录的单位条目。输出格式和摘要见 `sampledState.recordSummaryFormat` 和 `recordSummarySha256`。记录载荷长度不计长度前缀、地图及尾部数据，也不代表联机传输量。

## 平台现有测试

工作树基于 `9d8b212c`，所用入口文件摘要见 `platformReference.inputs`。本次在临时目录用 `go test -c` 编译测试，把二进制放在临时输出目录，并在隔离的相对目录结构中执行。Node.js 使用 `--preserve-symlinks-main` 和同一测试入口，现有资源只读，输出与项目已有验收记录分开。

| 测试入口 | 复核范围 | 本次结果 |
| --- | --- | --- |
| [Go 中继](../../../games/dota/server/browser_host_e2e_test.go) | 运行 `TestBrowserHostRelay`、`TestBrowserHostParallelRooms`、`TestBrowserHostPlayerInput`。检查换主租期前后、旧代次、操作去重、恢复、16 房间隔离和结算确认。 | 3 项通过。中继测试从第 1 代主机切换至第 2 代，最后确认帧为 11。测试使用预设摘要。 |
| [Node.js 主机压力场景](../../../games/dota/tests/host_pressure_e2e.mjs) | 需要仓库 DotA 的 `manifest.json`、`combat.json`、匹配的通行数据和 web 依赖。运行该入口，核对 `pressure.json` 中的用例、命令数、摘要和失败列表。 | 20 项通过。模拟延迟 0、450、1,000 毫秒时，本地每次更新耗时 P95 依次为 3,253、3,032、3,073 微秒。每组的末帧摘要均为 `af571c42`。 |

这些结果只证明现有模块在对应测试环境下的行为。宿主更新耗时不包含屏幕显示、真实网络和新游戏的寻路负载，不能作为手机帧率或输入响应承诺。
