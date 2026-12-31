# 热血格斗对战可行性评估

**现有平台能支持四人同场、18 人选角和 8 个场地直选。** 在用户提供的 FC 日版中，18 名固定人物已逐一进入全部 7 个常规场地，共 126 种开局。另已进入最终场，并验证双虎同时作为电脑对手出场。最终场在原版中有独立的开局流程，平台要将它开放给任意阵容。这是全场地直选需要重点验证的改动。

## 评估范围

评估对象为 FC《热血格斗传说》日版。[官方介绍](https://www.kuniokun.jp/famicom/ttl-comment/index.html#fighting)列出故事和对战两种模式，对战最多 4 人。按[平台约定](../../rules/common.md#游戏上架)，本次评估对战。原版故事流程仅用于核对最终场。首发要求见[游戏规范](../../rules/kakutou.md)。

| 内容 | 日版实测 | 平台要求 |
| --- | --- | --- |
| 固定人物 | 选人页 4 行 × 4 列，另可用隐藏输入选择虎一和虎二 | 18 人平级展示，真人与电脑均可选 |
| 对战场地 | 菜单有 7 个缩略图，第 8 格为「GAME EXIT」。最终战另有独立场地 | 8 个场地均可直接开局，最终场不绑定双虎、剧情进度或自建人物 |

自建人物功能单独评估，不计入固定人数。建议支持四人混战和二对二组队。本轮没有验证原版自由对战中能否自行组队。开发成本主要取决于人物动作、多人碰撞、场地机关和电脑决策。逐帧一致性和完整工期仍待评估。

## 可复用的能力与风险

| 范围 | 判断 | 核验重点 |
| --- | --- | --- |
| 选人和选场 | 可沿用[等待房间](../../games/yuyuhakusho/web/Preparation.tsx)的布局和[服务端权限](../../games/yuyuhakusho/server/options.go)设计 | 真人选自己，房主选场地和电脑角色。换场不覆盖选人，越权请求不改配置 |
| 输入与同步 | FC 双键、触屏和实体手柄有公共接口。优先评估服务端权威与本地预测 | 测单房和多房峰值再确定主机。测短按、双键同按、慢连接和恢复，分别记录按键到画面响应及网络往返时间 |
| 战斗和场地 | 风险最高。角色在画面上重叠时，可能仍有纵深或高度差 | 多人同时抓取同一目标、投技被打断、合击遇到地形伤害时，各端的命中、体力、落点和胜负须一致 |
| 电脑和托管 | 房间支持切换控制，战斗决策需独立实现 | 电脑能在有机关的场地完成比赛。托管、接回或重连不能改变角色、重置场地或重复结算 |

运行时遵循[复刻游戏规范](../../rules/recreation.md)，使用独立规则。浏览器可使用 JavaScript 或 WebAssembly。模拟器仅供开发对照。

## 建议怎样验证

先用一块平地和一块带机关的场地验证四人交互，记录固定输入、每次命中的状态和整局结果。将同一组输入在正常连接、慢连接和中途恢复后重放，核对已确认的状态。这一步用于估算后续工作量，首发仍须全员、全场地直接可选。

平台验收应覆盖 **144 种人物与场地组合**。逐项核对准备区选择、服务端接受和实际出场。最终场的 18 种自由选角组合需单独验证，尤其要检查没有首领的任意阵容能否开局、切换托管、重连并正确结算。队友搭配、不同对手和真人输入仍需另测。PC、手机和 Pad 要分别验证，不能用电脑完赛代替触控验收。

## 本次验证记录

### 原版对照前的失败场景

- 误选地图修改版、文件名相同但内容不同、归档成员损坏、文件头与实际分区不符，或把填充尾部当作游戏数据。
- 菜单动画未结束、输入未释放、长按连续翻页、选中随机项或只改变光标，导致重复计数。单次选角不能证明隐藏人物或双方可选。
- 选场预览与实际场地不同，重复进入同一场地，或者把同一场地的配色变化计为新场地。
- 不同运行复用了存档、按键时序不同、帧号偏差、只记录了开机画面，或把模拟器对照结果当作平台可玩性验收。
- 截图或状态记录不全、观察程序异常退出、超时未回收、输出超出工作区，或临时文件混入发布内容。

### REA 7.2.0 归档核验

源文件为 `~/Documents/nes/roms/12/热血格斗传说.zip`，与《热血篮球》同目录。使用访达复制到主工作区的 `.local/kakutou/research/source/`。未使用上级目录的地图修改版。归档内含 `Nekketsu Kakutou Densetsu (J).nes` 和 `disland.txt`。

| 输入 | 字节数 | SHA-256 |
| --- | ---: | --- |
| ZIP 副本 | 141,682 | `805f3cd48de57f50f8676c2deccee5307a55e9150d7810a698651e73a17cd7d7` |
| 完整 NES 文件 | 786,464 | `301f17b560b1c817c695de59102596066310efd99b01dfc76be5010797570a28` |
| 文件头和声明分区 | 262,160 | `197d501107ac9232ddbafc4a6a0e66a0d35c5c1adc3894dc9376b2119e81d674` |

REA 识别为 iNES，Mapper 4，128 KiB 程序区和 128 KiB 图形区。尾部 524,304 字节仅包含空格、回车和换行。完整文件和声明分区副本的 8 个程序单元、16 个图形单元逐一匹配。文件分区核验不包含运行时换页或战斗行为。证据保存在主工作区的 `.local/kakutou/verification/rom-rea.json`。

| 内容 | REA 证据 ID |
| --- | --- |
| 归档 | `ev_bf2ad887b2ba07d8a9066dec03eb0ced8b4d39d66f99b88d8b3831819ae97786` |
| 完整文件 | `ev_afe0ae95636d3740c111d8e66ad5cd55084ead175bd0fe376bd022e779c8d736` |
| 声明分区副本 | `ev_5d9e07bfb34ee5fafafae0a68d90a707d668827fbe068eabe47d940469bbcaa8` |

### 原版菜单和开局

在本机用 FCEUX 2.6.6 离线运行，关闭声音。每次从开机开始，只提交手柄输入，未修改内存或读取存档。使用[现有采集程序](../../scripts/contra/capture_reference.py)记录输入、逐帧内存和抽样画面。

| 场景 | 实测结果 |
| --- | --- |
| 常规对战 | 18 人分别以 1P 身份进入 7 个场地，共 126 种。每次运行 2,450 帧，核对人物状态页、场地选择与开战后的身份和场地 |
| 双虎电脑 | 虎一和虎二可在同一次常规对战中占用两个电脑位置 |
| 最终场 | 通过原版故事模式的隐藏入口进入最终战，记录 5,520 帧，已看到双方交手 |
| 文件尾部影响 | 另用声明分区副本重跑 18 种常规开局和最终战。19 组输入、49,620 帧内存和 128 张抽样截图与完整文件一致 |

观察到普通菜单的 1 至 7 号场地开战后对应数值依次为 `0、1、2、3、4、9、14`，最终战为 `19`。这些数值来自原版运行时，不能直接用菜单序号代替。第 8 格确认为退出项。虎一和虎二有不同的人物状态页和开战身份。

主工作区的 `.local/kakutou/verification/original/` 保存复跑说明、`results.json`、人物与场地截图。上述记录覆盖原版开局，尚未验证所有招式、机关判定、完整比赛、平台联网或触控。

### 既有前端构建
- 静态分析本地 `web/dist/assets` 下选定的 5 个 JavaScript 文件，另有 67 个文件未分析。根据 `game-load-manifest.json`，构建来源为 `333ba72dc570a36ae1a93aa87f2ca9e84c77d1c7`。《热血篮球》引用 FC 控制器，《幽游白书》引用 MD 控制器，两者都关联同一触屏组件。本次未运行浏览器。

主工作区的 `.local/kakutou/verification/rea-evidence.json` 保存了 14 条记录。可按以下证据 ID 查询。

| 内容 | REA 证据 ID |
| --- | --- |
| iNES 样本 | `ev_c113298378a1ab74069569285562efc15d99180623047c868616036ad504abd7` |
| 前端构建 | `ev_22eff539916de248c2a67b35b5c04797da6bc57a0303f9c268ee120639944c3e` |
| 热血篮球依赖 | `ev_ad4c3b6dbcfe42ac6c473e6213bb3e38ac876099789975172d6df720f4df494d` |
| 幽游白书依赖 | `ev_76f56134452fb2dd6ffe258cb5e6118f34b4b2cbaa3d4276e2204d43e64719d4` |

### 同类游戏服务端

在 `96832cae` 上使用 Go 1.26.2（macOS arm64）复跑 7 项现有测试，全部通过。日志位于主工作区的 `.local/kakutou/verification/room-tests.log`。下列结果只覆盖现有模块。

- [幽游白书](../../games/yuyuhakusho/server/module_e2e_test.go)完成 8 个场地 × 4 种赛制的 32 场电脑对战，检查中途恢复和胜者映射。另有 [256 次随机开局](../../games/yuyuhakusho/server/match_options_e2e_test.go)覆盖该游戏经典版的 11 名人物、8 个场地，恢复后选择保持一致。准备权限、托管接回和网络恢复检查通过。
- [热血篮球](../../games/basketball/server/preparation_http_test.go)通过两项本地 HTTP 测试，覆盖选人、选场、拒绝越权、重启保留和按选择开赛。

复跑前需备齐 Go 依赖和 `games/yuyuhakusho/data/` 下的 `chu-world-rules.json.gz`、`renderstate-metadata.json.gz`。本次使用主工作区现有文件，按 `runtime-resource-descriptor.json` 核对两份文件的摘要。可在已备齐上述输入的仓库根目录运行以下命令。

```sh
set -eo pipefail
out="$PWD/.local/kakutou"
mkdir -p "$out/cache/build" "$out/tmp" "$out/verification"
export GOCACHE="$out/cache/build" GOTMPDIR="$out/tmp" TMPDIR="$out/tmp" CGO_ENABLED=0
go test -mod=readonly -count=1 -v ./games/yuyuhakusho/server ./games/basketball/server -run '^(TestRandomSelectionsResolveOnceAtMatchStart|TestRandomAndOneVsThreePreparationAuthorization|TestModuleCompleteNewMatchesAcrossArenaModes|TestModuleHumanIdleExplicitAutomationAndReclaim|TestModuleWireAndRecoveryBoundaries|TestBasketballHTTPVisualPreparation|TestBasketballHTTPCompleteOriginalSelection)$' 2>&1 | tee "$out/verification/room-tests.log"
```
