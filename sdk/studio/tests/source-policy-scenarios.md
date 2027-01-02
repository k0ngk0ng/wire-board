# Studio 构建源码约束

实现前记录的失败场景包括：桥接模板无法按 Go 解析、模板跨游戏导入、源码移到未登记目录、命名包含错误下划线、添加注释、动态执行、容器路径逃逸、宿主默认临时目录、受保护环境变量改写，以及缓存软链接把编译输出带到工程外。

`source-policy.mjs` 明确登记独立 SDK 构建、桥接模板、原生编译、目录生成、同步示例及对应测试。TypeScript AST 检查 JavaScript；共享 Go/Python AST 检查器只作为解析工具调用，不修改或运行任何游戏。Go 模板使用虚拟正常 Go 路径，并分别指定 `main` 或 `server` 包。只有两份构建桥接模板允许 `games/SOURCE_ID/server` 占位导入；实际游戏名及其他游戏导入会失败。

容器构建只允许源码列出的固定 `/kit`、`/input` 和 `/tmp` 路径。宿主规则不继承此豁免。平台公共源码 lint 的路径规则保持原样。原生编译在用户已选工程的 `.local/<作品 ID>/studio-build` 创建本次目录，拒绝空或相对工程路径及缓存祖先软链接，退出只清理本次子目录。

新增文件检查完整源码。已有 `native/main.go`、`native/session.go`、`native/stage.js`、`catalog.py` 和 `contract.mjs` 的代码约束检查新增行，目录与文件命名始终检查。新增行基准默认 `HEAD^`，可通过 `SOURCE_POLICY_BASE` 指定受信比较基准，测试结果记录实际覆盖模式与源摘要。

CI 快检提供完整 Git 历史，并将调度计划核定的最后已验证祖先传给 `SOURCE_POLICY_BASE`，覆盖该祖先之后仍未验证的提交，不能只检查当前提交的父节点。缺少比较对象时继续拒绝，不用 `HEAD` 或空差异跳过检查。测试用真实浅克隆复现父提交缺失，核对补齐受信对象后可检查全部新增行；命名、目录、注释、动态执行与工作区的原有正负例保持。

两份流畅度诊断测试按普通 JavaScript 源码逐项登记，不开放整份测试的配置豁免。仅 host 诊断测试的非写入断言可包含固定的 `/kit/fluency-host` 字面量；同文件写入该路径、其他路径及 stage 诊断测试中的同一字面量仍拒绝，保留对应正负例。

```sh
node sdk/studio/tests/source-policy.test.mjs
node sdk/studio/tests/preview-source-policy.mjs
```

第一条保存 `.local/kakutou/latency/evidence/source-policy.json`：31 条正负例及当前登记的 31 份源码。每例包含预期结果与错误编号，方便核对负例是否按预期失败。第二条复用现有桌面语言规则检查原生 Preview 的 Swift、C# 以及可信 stage JavaScript，保存独立结果。

本机正式 Chrome 下载采集器与其离线测试也登记在同一 AST 范围。`node --test sdk/studio/tests/chrome-release.test.mjs` 另外核对两份实际源码和命名、注释、动态执行、任务输出路径的正负例。CI 只执行该离线测试，真实官网保存采集保留在 Mac 和 Windows 本机，不扩大 CDN 下载预算。

Studio CI 的必测命令已接入上述两条，同时包括 `realtime-guidance.mjs`、`browser-build.mjs`、`starter-prediction.mjs`、`image-runtime.test.mjs`、`render-sync.mjs` 和 `native-release-contract.test.mjs`。`scripts/ci/test_scope.py` 的新增测试验证这些入口不能遗漏。原生候选复验还必须用同一原包核心执行 `desktop-stage.mjs`，归档画面、输入、恢复及失败诊断。

这些源码检查不代替真实规则编译、鉴权、CSP、输入响应或设备验收。

发布画面缓存与对应真实HTTP测试登记在同一SDK检查范围，`studio.go` 按提交新增行检查，新增缓存和测试文件整份检查。三条额外正负例验证服务端包名、命名与禁用注释；当前合计49条正负例、4条历史行定位用例和41份实际源码。缓存上限、权限与正文绑定另由 `TestStudioFrameCache*` 的真实HTTP及并发测试验证。
