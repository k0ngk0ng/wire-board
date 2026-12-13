# 游戏版本验收场景

先核对旧版房间、旧存档、省略字段、默认建房、经典版电脑、旧投影和像素尺寸。检查重复或未知字段、错误版本、越界人物与反应档位、借版本切换改写他人席位、非房主权限、切换后选人和队伍丢失、随机重抽和等待状态泄漏。

增强AI版对局覆盖双人、三人、四人、二对二和一对三。检查同角、编号或颜色混用、越界输入、托管仍调用原版电脑、机器人只会走位或卡死、追逐队友、换线停滞、受击后保留指令、手动接管残键、未记录真实按键、加载空转、重连后控制状态丢失、和局计分错误和帧重放摘要偏离。

画面检查真实输入流、恢复校验、回滚中间帧、镜像翻转、比例、锯齿、文字和血条、手机横竖屏、平板、画布丢失上下文及降级。回放检查首帧加载、重叠和缺失窗口、重复输入、错误跨局、进入或退出回放污染权威状态、旧声音、终局丢帧和未释放会话。创建弹窗检查所有游戏使用原有封面卡，卡片不出现版本按钮。点击封面一次即按默认配置建房。准备区选项的显示名称和协议值须分别对应「经典版」与 `classic`、「重制版」与 `remastered`、「增强AI版」与 `modern`。房主进入准备区后可在三版之间切换，非房主不能改动。普通游戏保持原行为。验收脚本和输出位置随实现记录。

清晰度复测使用相同输入记录和同一渲染帧，比较普通桌面、高分屏和全屏。检查画布实际像素尺寸是否跟随显示区域变化，角色边缘和头像是否仍按最近邻放大，缩放后是否发生裁切，显卡不可用时是否仍能对战。

## 复跑

从仓库根目录执行。沿用开发环境已有的 Go 工具链、前端依赖和游戏资源。Go 的内嵌资源需要本地常规文件。使用 Chromium Headless Shell 时，先将 `CHROME_BIN` 指向其可执行文件。浏览器用真实对局输入和当前构建的浏览器模块，测试页独立提供账号外壳及网络投影。真实房间和接管测试另经 HTTP、SQLite 与四个独立会话执行。

```sh
out="$PWD/.local/yuyuhakusho/modern"
mkdir -p "$out" "$out/tmp" "$out/cache" "$out/telemetry"
export TMPDIR="$out/tmp" GOTMPDIR="$out/tmp" GOCACHE="$out/cache" TEST_TELEMETRY_DIR="$out/telemetry"
YUYU_MODERN_TRACE=1 YUYU_MODERN_SERIES=1 go test -count=1 -v ./games/yuyuhakusho/server > "$out/final-server.log"
go test -count=1 -v -run '^Test(ModernRoomInputReplay|OneVsThreeRealCheckpointClientReplay|RandomOneVsThreeRealRoomPersistence)$' ./games/yuyuhakusho/platformtest > "$out/room.log"
go test -count=1 -v -run '^Test(SharedTickCompleteWorldAndAutomationReplay|ModernLayerOutput|ArenaIndexedAgainstOriginalVideo|PredictionAdvanceMatchesRealRulesWithoutPixels|PredictionAdvanceKeepsActualTerminalAndRollback)$' ./games/yuyuhakusho/sessiontick ./games/yuyuhakusho/presentation ./games/yuyuhakusho/runtimebridge > "$out/layer-regression.log"
go test -race -count=1 -v -run '^Test(ModernAutomationReclaim|ModernRoomEdition|ModernRoomInputReplay|OneVsThreeRealCheckpointClientReplay|ModernLayerOutput|SharedTickCompleteWorldAndAutomationReplay)$' ./games/yuyuhakusho/server ./games/yuyuhakusho/sessiontick ./games/yuyuhakusho/runtimebridge ./games/yuyuhakusho/platformtest > "$out/race.log"
node --input-type=module -e 'import {prepareYuYuDelivery} from "./games/yuyuhakusho/build/runtime-delivery.mjs"; prepareYuYuDelivery(process.cwd())'
node games/yuyuhakusho/tests/modern-browser.mjs
node --experimental-strip-types --test games/yuyuhakusho/tests/*.test.mjs > "$out/web.log"
node games/yuyuhakusho/build/lint.mjs > "$out/lint.log"
node web/scripts/room-ui-lint.mjs > "$out/room-lint.json"
node web/scripts/platform-source-lint.mjs > "$out/platform-lint.log"
web/node_modules/.bin/tsc -p web/tsconfig.json --noEmit
```

- `YUYU_MODERN_TRACE=1` 写入双人实战、经典版对照和四人混合席位的浏览器测试输入。对局使用开局随机种子，胜者和帧数可能变化。同一份记录回放至终局时，规则与呈现摘要必须都一致。
- `YUYU_MODERN_SERIES=1` 将固定种子的增强AI版大师与经典版最高档对照从默认场地扩大到全部 8 个场地。每个场地 11 名角色分别对阵同角色，双方交换出场位置。此项衡量本组对局，不代表真人胜率或跨角色胜率。
- `browser.json` 记录视区、键盘和触屏按键、资源请求与终局摘要。触屏采用 Chromium 原生事件模拟。浏览器测试覆盖创建、准备、增强AI版对战、本局回放、降级和经典版重进。手机和平板真机帧率、网络延迟、实机控制手感需独立测量。
- 本局回放只保留在该页面的对局会话内。重连后能接续的窗口合并到原记录，真正缺帧时从恢复检查点开始记录片段。回放不向服务器发送操作，也不重新触发旧声音。
