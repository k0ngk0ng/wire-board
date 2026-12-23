# 浏览器验收工具与平台路径

发布候选新增等待区人数与经典地图的独立浏览器验收，当前统一枚举 29 个入口。新增入口同样使用公共浏览器环境解析，错误显式路径在启动页面前被拒绝；29 个入口及当前 Mac 的实际启动检查通过。历史接受批次的数量与源码身份仍按下文原记录区分。

23 个星际浏览器测试原先直接覆盖 `AGENT_BROWSER_EXECUTABLE_PATH` 为 Mac Chrome 路径。Linux CI 即使已准备浏览器，也会被入口覆盖而无法启动。本次统一使用 `games/starcraft/build/browser-tools.mjs`，不改变游戏规则、检查点、素材或主机身份。

解析顺序是显式环境变量、PATH、当前操作系统的常见安装位置。显式路径按调用方工作目录转为绝对路径，保留空格；不存在、不可执行或为目录时直接失败。其余查找只接受可执行普通文件，没有安装、下载或缓存扫描。完整环境继续传给原测试。

失败场景与测试先于实现编写，分别在 `tests/browser-tools-scenarios.md`、`tests/browser-tools-e2e.mjs`；未实现时的失败记录在 `.local/starcraft/validation/browser-tools/preimplementation.json`。定向检查已通过 24 项，包括 23 个旧入口的实际子进程错误配置拒绝，以及独立本机 Chrome 会话中的页面结果和截图。Mac、Linux、Windows 的路径分支另用隔离输入核对；真实浏览器目前仅在本机 macOS 运行，不据此声明 Linux CI 或 Windows 整局已通过。

新增 lint 正负例防止入口重新覆盖固定路径。完整房间入口加入同一工具检查，原有 69 组全部保留，成为 70 组；本轮全部通过，用时 1,521,913 毫秒，绑定 182 份游戏源码及 5 份共享源码，汇总核对 705 份产物。总预算仍为包括准备阶段在内的 30 分钟，规则预算仍为 30,000 微秒；本轮电脑峰值周期 P95 为 29,440 微秒，所有旧断言保留。

运行期间另一个平台改动在共享 lint 配置中增加全屏文件登记、补丁检查路径及 RuneMaster 临时目录。星际源码没有变化；保留该改动并按当前配置重新核对四份星际集成输入。初始和最终源码清单及补查记录分别为 `source-freeze.json`、`source-freeze-final.json`、`shared-policy-followup.json`，不以本游戏验收代表其他平台改动通过。

前一轮接受的源码、703 份产物及研究文档先核对摘要再归档到 `.local/starcraft/validation/browser-tools/baseline/stage24-render-accepted.tar.gz`，其 SHA-256 为 `1f5bec9d94b7fd9127fbd477d29301f7ba2fb76e85d3d90f5aff7e8e1cf81eba`。本轮 187 份源文件的可重复快照为 `source-snapshot.tar.gz`，620,111 字节，SHA-256 为 `7201f41226650f035e3aee5ea2afa0f6e3e0113602ba77354a03b8be1bcbcbbb`。

本次工具检查保留 `validation/browser-tools/result.json` 和 `local-browser.png`。fixtures 已删除，完整入口结束后确认没有仍使用这些 profile 的进程，清理 25 个 profile、15,276 个文件、1,173,709,510 字节，见 `cleanup.json`。本地 11611 预览进程保持运行，HTTP 读取与现有构建逐字节一致；共享平台改动使当前包为 2,147,156 字节，不能据游戏规则身份不变宣称整个前端包字节不变。该准备项不等于生产 CI 已接线或游戏已上线。
