# 可信流畅度入口

本入口只负责把真实账号当前房间连接到正式 `StudioRealtimeBoard`。房间创建、购买、准备、开始和复制由独立可信 runner 通过真实 API 完成。入口不接收房间编号参数，不提供游戏世界修改、帧推进或自报通过接口。

## 实现前的失败场景

- 使用另一套仿造 host、复制消息合并逻辑或绕过正式 iframe 的包摘要、大小和 MIME 校验。
- 仅收到 HTTP 状态或 WebSocket open 就开放输入；尚未收到首个 WebSocket state 时输入被发送，或者断线改走 HTTP action。
- load_begin、load_ready 没有使用当前房间的真实加载 token/build/client，资源尚未绘制就提前确认，或旧比赛的异步加载回调确认新比赛。
- 账号切换、重连或旧版本推送破坏正式 mergeStreamState/mergeStreamGame 的版本与身份检查；断线销毁仍可复用的 iframe。
- 同步包错误、正文损坏或 frame 摘要不匹配仍继续确认加载；通过 URL 参数读取他人房间。
- 游戏可以修改诊断数据、自行标记通过，或者通过入口修改权威状态。诊断只能由可信外层收集真实网络元数据并以只读快照暴露。

## 集成与验收

`image.py` 把唯一的 `fluency-entry.tsx` 交给固定 esbuild 打包至 `artifacts/studio-fluency-web`；HTML 提供 `<div id="root"></div>` 并引用产物。该目录由真实隔离平台作为根页面提供。入口沿用正式 `StudioFrame` 的 readPublication 和隔离窗口，不预取全平台内置游戏或依赖生产 CDN。

可信 runner 从 `STUDIO_FLUENCY_ORIGIN` 进入根页面，浏览器 cookie 绑定账号当前房间。实际 HTTP/WebSocket E2E 同时验证加载握手、首个 state 前禁用输入、原生输入到真实 ACK、断线恢复、真实 iframe 与损坏包拒绝。画布、原生事件、RAF 和网络性能由 runner 独立测量，入口不生成流畅度结论。

`window.studioFluency` 是只有 getter 的诊断快照，包含连接、输入窗口、当前房间版本、加载状态、错误及有界的实际网络接收/ACK 元数据；不暴露规则内存、控制方法或通过字段。

独立入口契约 E2E 为 `internal/server/studio_fluency_entry_e2e_test.go` 与 `sdk/studio/tests/fluency-entry.mjs`，以显式 `STUDIO_FLUENCY_ENTRY_E2E=1` 启用。它在实际隔离平台装入封存原包及已编译规则，注册、购买、准备和开始真实房间后进入本入口，验证七个上述边界；不生成可送审的流畅度报告。正式性能门禁仍由唯一可信 `fluency.mjs` 执行全部测量。
