# 红色警戒验收范围

所有本地记录位于 `.local/redalert/verification/`。源码、构建核心、服务端与浏览器资源分别绑定摘要；本地测试通过不等于已发布或已更新服务器，部署结果另行记录。

| 范围 | 可重复入口 | 主要产物 |
| --- | --- | --- |
| 完整原生规则及两次重编译一致 | `tests/world_build_e2e_test.py` | `world-build/result.json`、`core/world-build.json` |
| 原始图像与解码／原版界面像素 | `tests/assets_runtime_e2e_test.mjs` | `client-assets/result.json`，黄金摘要 `tests/original-frames.json` |
| FLAC 无损音效 | `tests/audio_e2e_test.py` | `audio/result.json` |
| 原版封面与裁切 | `tests/cover_e2e_test.py` | `cover/result.json`，来源 `.local/redalert/covers/` |
| 原生经济、战斗、阵营、队伍、生产与恢复 | `build/check_ci.py` | `ci/result.json`、逐项日志、`world/` |
| 原生核弹及强制攻击、超时空两阶段 | `engine/special_e2e_test.go`、`engine/chrono_e2e_test.go` | `world/nuclear-launch.json`、`world/chronosphere.json` |
| Go 与 V8 的完整规则及 CRC 重演 | `tests/lockstep_e2e_test.mjs`、`tests/special_replay_e2e_test.mjs` | `lockstep/v8-replay.json`、`special-replay/result.json` |
| 预测、回滚、拒绝输入与恢复窗口 | `tests/prediction_e2e_test.mjs` | `prediction/result.json` |
| 八席连续下令、拒绝、提前确认与 60 / 90 / 120 Hz 播放 | `tests/eight_seat_playback_e2e_test.mjs` | `eight-seat-playback/playback-*.json`，含逐次战场帧变化间隔、跳帧、位移和回滚次数 |
| 正式八席页面连续按键 | `tests/browser_e2e_test.mjs` | `browser/playback.json`，一名浏览器玩家和七个电脑席位，记录刷新时刻、画布帧号、按键到绘制耗时和实际执行数 |
| 温带与雪地阴影、正常队色和贴图缓存隔离 | `tests/assets_runtime_e2e_test.mjs`、`tests/waiting_e2e_test.mjs` | `client-assets/result.json` 的 `shadowChecks` 和 `waiting/browser-result.json` 的 `shadows`，含画布白底合成像素 |
| 真实八席鉴权 HTTP／WebSocket | `TestRedalertAuthenticatedEightSeatStreamE2E` | `platform/http-stream.json` |
| 8 席房间以实际 2～8 人开局、准备与队伍边界、最快时钟 | `TestRedalertUnfilledRoomStartE2E` | `waiting/http-start.json` |
| 原生首击后基地存活与迷雾 | `TestOriginalConstructionYardFirstHitE2E` | `world/construction-yard-first-hit.json` |
| 对象目标按执行帧解析、目标失效不误下令及 Go／V8 对照 | `TestOriginalObjectTargetCommandE2E`、`tests/prediction_e2e_test.mjs` | `world/object-target.json`、`prediction/result.json` |
| 有界实例复用、关闭引用及新增内存分配 | `TestOriginalWorldRestoreAllocationE2E`、`TestOriginalWorldCheckpointIsolationE2E` | `world/restore-allocation.json`、`world/checkpoint.json` |
| 八真人每人每秒两次命令的实际双向链路 | `TestRedalertEightSeatNetworkBudgetE2E` | `network/eight-seat-wire.json`；上限 4096 B/s/客户端，初始化另计，未计 TCP/IP/TLS 头 |
| 私有规则时钟、普通模块兼容 | `TestRealtimePrivateClockPreservesCommandCursorE2E` | `platform/private-clock.json` |
| 常规 2 人、8 人混战及 4v4 自然完局；显式全量补齐 3～7 人 | `build/check_ci.py`／`--extended`；`TestOriginalEightBotsNaturalGameE2E` | `ci/bots-*/eight-bots.json`；`ci/result.json` 列出范围与预算，没有强制胜负 |
| CI 场景选择、两项并发、日志隔离、失败和整体预算传播 | `tests/ci_budget_e2e_test.py` | `ci-budget/result.json`；真实 CLI 子进程的隔离调度验收，不冒充原生对局 |
| 实际浏览器、全屏、320px、原生触屏与声音 | `tests/browser_e2e_test.mjs` | `browser/result.json`、桌面／手机／旁观截图 |
| 单行席位设置、未满员开局、维修／出售光标及实际出售 | `tests/waiting_e2e_test.mjs` | `waiting/browser-result.json`、320／768／1280 px 截图 |
| 手机触摸移动与展开基地；手机和 Pad 横竖屏的生产、放置、平移、缩放、独立松开与取消 | `tests/mobile_e2e_test.mjs` | `mobile/browser-result.json`、390×844／1024×768／768×1024 截图，注明 Chromium 仿真 |
| 全部 222 帧原版光标与损坏输入 | `tests/cursors_e2e_test.mjs`，`--reference` 可用固定上游 LCW 重建摘要 | `cursors/result.json`，黄金摘要 `tests/cursor-frames.json` |
| 原生场景中注入异常图像后保持建筑与迷雾绘制 | `tests/waiting_e2e_test.mjs` | `waiting/browser-result.json` 的 `rendering`；故障注入单列，不冒充自然战斗 |
| 无私有内存与资源的旁观 | `tests/observation_runtime_e2e_test.mjs` | `observation/result.json` |
| 生产包损坏、来源绑定、关闭与八席启动 | `TestProductionBundleIdentityAndLifecycleE2E`、`tests/production_package_e2e_test.py` | `production/bundle.json`、`production/package.json` |
| 完整对应源码与原始许可 | `tests/source_package_e2e_test.py` | `source-package/source.json`、`redalert-source.zip` |
| 命名、目录、注释、整数边界与禁用写法 | `build/lint.py`、`tests/lint_e2e_test.py` | `lint/result.json` |

首次资源准备保存完整正文并解码。浏览器验收统计对局期间静态资源请求，要求为零；不以普通 HTTP 缓存标记代替此检查。画面包含原始素材，移动端仅调整触控热区与滚动布局。

当前范围为固定地图的第一代遭遇战。完整原生引擎可复用不代表已验收全部战役、扩展包组合、影片、音乐或与每个历史发行版的逐帧一致性。

房间验收需要已恢复的游戏资源、Go、Node.js 和 agent-browser。以下命令均在仓库根目录执行。

1. 准备受控输出目录和环境，验证现有资源并构建页面。

   ```sh
   mkdir -p .local/redalert/cache/go-build .local/redalert/cache/go-mod .local/redalert/tmp/go
   export GOCACHE="$PWD/.local/redalert/cache/go-build" GOMODCACHE="$PWD/.local/redalert/cache/go-mod"
   export GOTMPDIR="$PWD/.local/redalert/tmp/go" TMPDIR="$PWD/.local/redalert/tmp"
   export GOENV=off GOTOOLCHAIN=local GOTELEMETRY=off
   python3 -B games/redalert/build/check_ci.py --frontend-only
   node games/redalert/tests/waiting_e2e_test.mjs --build
   ```

2. 清除上次夹具的停止标记和地址记录，再启动本地夹具。

   ```sh
   python3 -B -c 'from pathlib import Path; Path(".local/redalert/verification/waiting/stop").unlink(missing_ok=True); Path(".local/redalert/verification/waiting/fixture.json").unlink(missing_ok=True)'
   REDALERT_WORLD_WASM="$PWD/.local/redalert/verification/world-build/core/world.wasm" REDALERT_RULES_ASSETS="$PWD/.local/redalert/verification/rules-data/resources" WIRE_BOARD_REDALERT_BROWSER=1 WIRE_BOARD_REDALERT_WAITING=1 WIRE_BOARD_REDALERT_WEB_DIR="$PWD/.local/redalert/verification/waiting/web-dist" go test -count=1 -timeout=18m ./internal/server -run '^TestRedalertBrowserFixture$'
   ```

3. 在另一个终端的同一仓库目录运行 `node games/redalert/tests/waiting_e2e_test.mjs`。入口保存结果并通过停止标记结束夹具。

移动端使用同一流程，将页面构建和 Node 验收入口替换为 `games/redalert/tests/mobile_e2e_test.mjs`，用途目录替换为 `verification/mobile`，夹具开关替换为 `WIRE_BOARD_REDALERT_MOBILE=1`。缺少资源、夹具启动失败或任一断言失败时，验收不通过，按输出日志处理后重新运行。

绘制故障注入使用夹具专用的开发脚本入口，不改变正式页面的资源驻留策略。性能 profile、常驻内存与累计分配分别记录，不能将本地结果当作生产主机的故障归因。服务器阻塞、磁盘读取及 OOM 的结论按实际证据区分。

本轮本地修复的源码身份、检查命令和产物摘要汇总在 `fixes/completion.json`，仅在相应检查全部通过后生成。CPU 与常驻内存的本机对比保存于 `.local/redalert/diagnostics/performance/resident-comparison.json`，重复测量入口为同目录 `benchmark.py`，运行时须使用上述受控 Go 环境及规则资源。对比的旧版为 15 规则帧／秒，修复版为 60 规则帧／秒，不能当作同速度压力上限或生产容量结论。


## 八席播放回归

完成规则资源准备后，先运行 `TestOriginalCommandReplayWithDifferentRenderSchedulesE2E` 生成八席检查点，再在仓库根目录执行 `node games/redalert/tests/eight_seat_playback_e2e_test.mjs`。常规完整 CI 已包含该步骤。独立实例按命令顺序推进，主客户端按不同显示频率接收同一组消息。提前到达的首包、时钟错位、延迟阶跃、重复摘要、命令拒绝和校验损坏均单独覆盖。

正式八席页面沿用上面的 waiting 构建步骤，保留 `WIRE_BOARD_REDALERT_WEB_DIR` 指向 `verification/waiting/web-dist`。不设置 waiting 和 mobile 开关，夹具输出和停止标记使用 `verification/browser/`，页面验收运行 `node games/redalert/tests/browser_e2e_test.mjs`。如嵌套 worktree 路径超过系统 Unix 套接字路径上限，可提前在当前仓库的 `.local/redalert/` 内创建较短的专用目录并设置 `AGENT_BROWSER_SOCKET_DIR`。

刷新回调次数和真正提交不同战场帧的次数分开统计。开局以首个推进包建立播放时钟，稳态统计排除初始缓冲。正常操作要保留即时选择、预测与服务器校正。浏览器测试的按键计时截至画布绘制提交，实际网络负载由八个鉴权账号的 WebSocket 测试单独测量。触屏仿真不代表实体手机及平板的性能结果。
