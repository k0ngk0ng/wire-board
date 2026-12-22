# RuneMaster Puzzle 交付与验收

已接入初代《RuneMaster Puzzle》的单人目标挑战，默认使用经典 Easy I-1。棋盘为 5×7，初始精神力 15，目标 500 分，保留 3 次继续机会及首关空道具栏。达到目标结束本局，不推进章节或接入商店、付费续命和对战。

游戏保留八方向自由交换、横竖斜四连、同色多线计分、下落连锁、Spirit 五步寿命、冰风暴、免费提示、生命继续及存档和托管。采用原版符石、羊皮纸与木卷轴棋盘、位图字体、原曲及音效。资源处理保留 372 张无损图片、45 份原音及 7 份字体的来源摘要。417 个逻辑文件复用 415 个不可变 CDN 对象，已校验正文摘要、大小、MIME、CORS 和音频 Range。

## 画面、交换与设置精修

2026-12-22 根据玩家反馈修正绿／紫底石映射，按原包恢复常驻光纹与加法边缘光，分层处理 Spirit 出生动画。交换改为拖进相邻中心即本地启动，采用原版 160 毫秒五次 EaseInOut，服务器确认不重播，拒绝平滑恢复；下落逐颗按实际距离计时。重连、托管和身份变化会使旧请求失效，权威复位直接落位，慢帧不会缩短实际生成和终局文字等待。取证与原版边界见[精修记录](research/runemaster/visual-refinement.md)。

创建及等待房间支持 Easy／Normal／Hard 和 100～1,000,000 的整数目标，Hard 一次继续，其余三次。MENU 提供确认重开、保存退出、独立音乐／音效设置与玩法；声音偏好遵守平台静音，刷新遭遇自动播放限制后在可信交互恢复。

| 本轮验证 | 结果与证据 |
| --- | --- |
| Go 与持久化 | 50 项公开 Module／认证 HTTP／SQLite 回归通过，新增配置和重开 14 项竞态回归通过，证据 `refinement/reference-difficulty/backend-result.json` |
| 前端、媒体与边界 | 98 项回归通过，覆盖五色、输入、原生缓动、预测、重连代次、迟到响应、慢帧期限和音乐恢复，记录 `refinement/verification/node-final.tap` |
| MENU 真实浏览器组件 | PC、320px 手机、Pad 47 项通过，移动按钮和滑条使用可信触屏，证据 `refinement/menu-tests/` |
| 创建配置真实浏览器组件 | 23 项通过，覆盖两端边界、普通游戏快捷创建、等待编辑与创建失败重试，证据 `refinement/options-ui/` |
| 真实 CDN 完整游戏 | 5 种视区、136 项断言通过，三档与自定目标均达标，包含 Normal 10000 分和 Hard 5000 分，报告 `verification/browser-refinement-cdn/report.json` |
| 延迟与拒绝 | 桌面 300ms、手机 1000ms 延迟时已在抬手和确认前完成本地移动；确认不重播，300ms 拒绝后恢复权威，记录随同一浏览器报告保存 |
| 原音与资源 | 真实 MediaStream 录音解码 PCM 非零，五色常驻光纹／164×166 边缘光的 URL、比例及加法混合通过；五局游玩新增媒体下载均为零，资源错误和运行时异常均为零 |
| TypeScript 与 lint | 项目 TypeScript、57 份本游戏源码及本次公共创建相关源码检查通过；不代表其他工作区改动的全仓检查 |

以上本轮相对证据路径从 `.local/runemaster/` 解析。本轮尚未发布时的截图和报告是本地真实平台、认证 HTTP、SQLite 与 CDN 验收，不冒充生产或实体 iOS 运行截图。正式发布及生产更新另记录精确提交与版本。

## 验收结果

| 检查 | 结果与证据 |
| --- | --- |
| Go 规则及接入 | 37 项通过，含公开 Module、真实认证 HTTP、SQLite 重启、保存续玩、托管和正式注册。记录为 `.local/runemaster/verification/go-final.jsonl` |
| 自然完整对局 | 30 局电脑全部完成并获胜，逐步确定性重放为 `verification/module/replay.jsonl` |
| 前端与 lint | 23 项行为回归、13 项 lint 正反例及 1 项注册 lint 回归通过，结果为 `verification/node-final.log` |
| 资源处理 | 6 项图集与字体处理测试通过，原图逐像素核验、原音字节与 PCM 摘要保留 |
| TypeScript | 整个当前前端工作区检查通过，`verification/typescript.log` 无错误 |
| CDN 浏览器矩阵 | 5 种视区、87 项断言通过，5 局均自然达标。报告为 `verification/browser-cdn/report.json` |
| 手机全屏补充回归 | 320×780 视区的 22 项检查通过，原比例舞台位于 `(0,150,320,480)`，游戏根为 `(0,0,320,780)`，背景 `#080604`。报告为 `verification/browser-cdn-fullscreen/report.json` |
| 原声播放 | 原曲时长 66,667 毫秒，原生播放器非静音并持续推进。音效经平台现有 MediaStream 录制，解码得到非零 PCM，证据随浏览器报告保存 |
| 资源驻留 | 观测页面和 Service Worker 的真实网络请求。全部游玩阶段图片及音频新增下载为 0，资源错误和运行时异常均为 0 |
| CI 接入 | 自动发现 3 个前端测试入口及游戏 Go 测试，证据为 `verification/ci-scope.json` |

上述相对证据路径均位于仓库 `.local/runemaster/`。完整五视区构建为 `8396373842bb06eeb6815c5c60fb2424bce8edeaaa969ec644c331f58c4aee6c`。最后手机全屏高度与背景修正的构建为 `d8c7cb61fb1ff823baf7d93e18f06330d3a7328d9211f4741ea9e16742fc7d8d`，以单独回归保留证据。检查了真实鼠标、键盘、触屏、多指所有权、独立取消、全屏退出、重连、统一静音、MENU 和 HINT。

旧参考图的原木底与额外金色覆盖层经过固定取样和曝光拟合，均方误差分别为 18.137 和 324.9442，已按原木底修正。可运行 `node games/runemaster/tests/classic-reference.mjs` 重复核验，原始对照图及摘要保留。手机全屏留白使用 `tests/fullscreen-letterbox.mjs` 检查实际 PNG 像素，修正前白底与修正后深色记录均保留。

注册入口的合法游戏模块导入曾被公共 Go lint 误判。已在共享 AST 检查中仅为 `games/registry.go` 的 `games/<id>/server` 导入保留组合入口例外，其他游戏之间的实现导入仍被拒绝。该行为有实现前红灯及正反例，不执行其他游戏规则。

## 实际画面

- [手机竖屏](../.local/runemaster/verification/browser-cdn/phone-portrait-game.png)
- [手机全屏最终画面](../.local/runemaster/verification/browser-cdn-fullscreen/phone-portrait-fullscreen.png)
- [手机横屏](../.local/runemaster/verification/browser-cdn/phone-landscape-game.png)
- [Pad 横屏](../.local/runemaster/verification/browser-cdn/pad-landscape-game.png)
- [桌面对局](../.local/runemaster/verification/browser-cdn/desktop-game.png)

## 对照边界

资源来自初代应用的 Android 3.3.3／3.5.5 包，核心图集和原音在两包中逐字节一致。经典界面、首关参数及木底对照采用早期样式教程截图，动态规则与时长同时参考同代后期原生程序的静态证据。尚未取得 2011 年 iOS 首发安装包进行逐帧运行对照，不能据此宣称首发应用的所有细节完全相同。具体证据见[原版规则记录](research/runemaster/original-rules.md)及[素材来源](research/runemaster/media.md)。

浏览器验收使用 Chrome 真实引擎与 CDP 触屏仿真，覆盖 PC、手机和 Pad 横竖屏视区，未执行物理 iPhone／iPad 或 Safari 真机验收。原版章节、解锁、道具经济和购买系统按单目标范围未接入。

初版已作为 v1.94.0 发布并部署；当前生产后续版本及本轮精修的发布状态以独立发布记录为准。已保留工作区原有的其他改动。临时站点、构建缓存、浏览器 profile、服务二进制、转译文件、下载失败正文及不再使用的研究中间件清理后，结果登记在 `verification/cleanup.json`。原版来源包、必要素材及可复核的报告、截图、原声采样和重放继续保留。
