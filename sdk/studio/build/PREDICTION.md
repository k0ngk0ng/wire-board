# Studio 客户端完整规则构建

新提交或重新送审的即时工程必须在 `studio.json` 声明 `"prediction": true`，并在 `Module()` 提供 `ClientRules func(json.RawMessage) (any, error)`、增量流与恢复检查点。声明与回调必须同时存在。其他工程不能启用此能力。历史已发布的未声明包继续按原有读取、加载和回滚链路运行；编辑与可信迁移不强制提前补齐实现。

受控构建器从同一份 Go 游戏规则生成两份 Wasm：服务器的 WASI 规则程序，以及浏览器的 `js/wasm` 规则程序。浏览器桥接模板属于固定 SDK；玩家源码仍不能导入 `syscall/js`。浏览器产物记录在 `Output.Browser`，参与产物身份核对，随发布负载加载。固定 Go 工具链的 `wasm_exec.js` 进入经过摘要保护的 Board 程序。

浏览器桥接导出 `globalThis.studioClientRules`。它接受一个 JSON 字符串，返回 `{ "data": ..., "error": "" }` JSON 字符串。请求与响应各限 2 MiB。参数不合法、规则报错、编码失败及规则 panic 均返回错误。规则环境在连续请求之间保留，游戏须通过自己的 `restore`、`fork`、`step`、`replay` 和 `dispose` 操作管理有界会话。SDK 不把客户端计算结果发给服务器结算。

固定桥接保留 `__studio_handshake__` 操作，只在实际即时模块提供非空 `ClientRules` 时返回 `{ "protocol": 1 }`。可信容器在开放规则端口、连接父页面和挂载界面前主动核验；仅存在同名全局函数不能通过。握手不调用作者的操作分派器，也不证明全部玩法的语义完整性。正式规则一致性、连续呈现及输入响应仍由同源审查和可信真实房间验收覆盖。

客户端会话调度器只需进入浏览器程序和原生规则测试。`Module.ClientRules` 可以引用一个非空入口：编译期常量 `runtime.GOOS == "wasip1"` 分支返回明确错误，其他目标调用完整客户端调度器。Go 链接器可据此裁掉 WASI 服务端不使用的客户端会话及反射类型，原生 `go test` 与浏览器继续测试同一实现；运动、碰撞、AI 和胜负等共享规则仍由同一份代码实现。服务端没有客户端规则 RPC，此入口不在服务端执行；元数据仍核验非空回调和原声明，浏览器启动与完整检查继续验证真实实现。规则源码对 `runtime` 仅允许命名导入后读取 `GOOS`，不能调用运行时方法或使用点导入。

游戏界面只通过宿主的 `rules.request` 同步调用规则。游戏 TypeScript 的 lint 继续禁止网络、Worker、动态执行及直接调用 `WebAssembly`、`Go`、`studioClientRules`。初始化、资源装入和经过认证的检查点请求由可信宿主完成。

启用客户端规则的即时工程可声明 `StreamView` 和 `SyncSnapshot`。WASI 桥接的 `stream` 请求携带 `Match`、`Actor`、`Cursor`，`sync` 请求携带 `Match`、`Actor`。常规流与完整恢复检查点分开；游戏负责输入历史、确认摘要、丢帧恢复及可见信息边界。`StreamViewOnState` 在元数据中保留。

原生工作室使用随工具链分发的 `lib.json` 与 `lib-browser.json` 分别编译两种目标，复用相同桥接模板与 `wasm_exec.js`。未启用此能力的旧包保持原构建路径，不增加浏览器 Wasm。

构建端可重跑验证：

```sh
node sdk/studio/tests/browser-build.mjs
```

此脚本在 `.local/kakutou/latency/` 保存结果，使用真实 WebAssembly 连续调用规则，验证错误后可继续执行、请求和响应限制，以及玩家源码 lint 的正反例。`browser.bridge-contract` 明确标为源码核对；实际清单准入、摘要与鉴权由平台测试覆盖。原生双目标编译 E2E 使用 `KAKUTOU_LATENCY_ROOT` 显式启用 `TestBrowserNativeCompiler`，测试中的缓存及临时目录须设到同一任务目录。

这些构建测试不能代替真实房间、实际 CSP、手机触屏、原生输入到首次可见响应及完整对局的验收。
