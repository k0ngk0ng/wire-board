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
| 真实八席鉴权 HTTP／WebSocket | `TestRedalertAuthenticatedEightSeatStreamE2E` | `platform/http-stream.json` |
| 八真人每人每秒两次命令的实际双向链路 | `TestRedalertEightSeatNetworkBudgetE2E` | `network/eight-seat-wire.json`；上限 4096 B/s/客户端，初始化另计，未计 TCP/IP/TLS 头 |
| 私有规则时钟、普通模块兼容 | `TestRealtimePrivateClockPreservesCommandCursorE2E` | `platform/private-clock.json` |
| 2～8 席及 4v4 电脑自然完局 | `TestOriginalEightBotsNaturalGameE2E`，`REDALERT_BOT_PLAYERS`／`REDALERT_BOT_TEAMS` | `ci/bots-*/eight-bots.json`，没有强制胜负 |
| 实际浏览器、全屏、320px、原生触屏与声音 | `tests/browser_e2e_test.mjs` | `browser/result.json`、桌面／手机／旁观截图 |
| 无私有内存与资源的旁观 | `tests/observation_runtime_e2e_test.mjs` | `observation/result.json` |
| 生产包损坏、来源绑定、关闭与八席启动 | `TestProductionBundleIdentityAndLifecycleE2E`、`tests/production_package_e2e_test.py` | `production/bundle.json`、`production/package.json` |
| 完整对应源码与原始许可 | `tests/source_package_e2e_test.py` | `source-package/source.json`、`redalert-source.zip` |
| 命名、目录、注释、整数边界与禁用写法 | `build/lint.py`、`tests/lint_e2e_test.py` | `lint/result.json` |

首次资源准备保存完整正文并解码。浏览器验收统计对局期间静态资源请求，要求为零；不以普通 HTTP 缓存标记代替此检查。画面包含原始素材，移动端仅调整触控热区与滚动布局。

当前范围为固定地图的第一代遭遇战。完整原生引擎可复用不代表已验收全部战役、扩展包组合、影片、音乐或与每个历史发行版的逐帧一致性。
