# Studio 0.10.0 的本机 Chrome 下载门禁

`chrome-release.mjs` 只在真实 macOS arm64 和 Windows x64 本机运行。它不进入 CI、不关闭保护、不自动允许下载，也不安装或执行下载物。先行失败场景见 [chrome-release-scenarios.md](chrome-release-scenarios.md)。

## 运行前提

必须已完成双系统原生候选复验、签名和最终不可变对象上传。采集源码中的 `studio-apps.json`、`mac-installers.json`、`desktop.json` 必须绑定实际交付的 0.10.0 内容。可选择官网按钮或同一正式 CDN 不可变内容地址，报告明确记录模式；GitHub 草稿和本机镜像不代替该官方地址。

发布前优先使用 `--mode cdn`：先上传新对象，在两端正式 Chrome 核对完成保存，再切换平台最终分发元数据。它不要求官网已经展示新版本。保留的 `--mode website` 核对完整官网按钮流程，该模式要求页面版本和摘要与最终本地清单一致。

- Node.js 24 或更新版本。
- 系统安装的 Google Chrome 正式稳定版。Mac 核对 Google 签名团队和稳定版 bundle identifier；Windows 核对 Authenticode、稳定安装路径及对应 Google Update 稳定通道登记。来源不明、Beta、Dev、Canary 或未登记的便携副本拒绝。
- `PUBLIC_ORIGIN`、`CDN_ORIGIN` 从部署方已授权的私密配置加载到进程环境，只允许无路径、无凭据的 HTTPS origin。不要把实际值写进脚本、文档或日志。
- 可选 `JOYVERSE_CHROME` 指向已安装的稳定版可执行文件。默认使用 Mac 的系统应用位置或 Windows `PROGRAMFILES` 下的 Google Chrome。自定义路径仍须通过原生身份和通道核对。

在该系统的真实仓库中执行：

```sh
node --test sdk/studio/tests/chrome-release.test.mjs
node sdk/studio/tests/chrome-release.mjs --mode cdn --output <仓库绝对路径>/.local/kakutou/latency/evidence/release/chrome-0.10.0-<系统>
```

输出必须是本任务 `evidence/release` 内全新的空子目录。每次有效采集只导航一次绑定的 CDN 地址，或在官网模式点击一次对应系统的正式按钮；出现警告、保护状态不符或采集失败即结束。仅在查清原因或有可核实的外部变化后另建证据目录复测，不能从多次失败中挑一次绿色覆盖。采集器不接受自定义下载 URL。

## 实际采集与通过条件

脚本直接启动已安装 Chrome，传入新的仓库内 user-data-dir 和 disk-cache-dir，通过回环 CDP 只读观察设置并发送正常鼠标点击。仅设置本次下载目录，不设置 Safe Browsing、放行策略或 CDP 下载处理。TMPDIR、TMP、TEMP 指向本次隔离目录，不修改 HOME。

1. 从设置界面的标准／增强／关闭三个选择及实际生成偏好共同确认标准保护；从已加载策略表确认相关保护与下载策略明确未设置。字段未知也拒绝，不能按“新 profile 应该默认”推测。
2. CDN 模式用最终清单的摘要与文件类型构造唯一官方对象，通过 Chrome 普通导航开始下载；官网模式打开工作室下载页，核对实际主 frame 在配置官网 origin，未发生跨源导航，并核对显示版本、当前平台摘要及 Mac 最终 DMG 目的地。
3. Mac 的交付对象是 `mac-installers.json` 的 DMG，Windows 是 `studio-apps.json` 的 ZIP。官网模式的 Windows 仍通过页面验签后的 Blob 下载，CDN 模式不修改页面或构造替代 Blob。两端均要求同一不可变 CDN 对象的成功响应、无跨源跳转，以及 Chrome 原生记录中的实际来源相符。
4. 查看 Chrome 自身下载记录，要求安全类型为 `NOT_DANGEROUS`、状态为 `COMPLETE`，且目录内恰有对应最终文件。友好文件名和不可变摘要文件名分别允许；`.crdownload`、未知文件名或安全状态、警告及扫描中状态不能通过。最大观察 180 秒，不重试点击。
5. 读取真正落盘的普通文件，核对字节数、SHA-256 和项目签名，再复核标准保护、相关策略及官网来源。

通过报告同时要求 `passed: true`、`saved: true`、`signature: true`、`cleaned: true`。首次响应事件、HTTP 200、已接收完整字节、项目验签或截图本身均不单独构成通过。

## 产物、失败和清理

每端独立保存权限为 0600 的 `report.json`、下载前画面、Chrome 原生下载列表、前后安全设置及策略截图。私密报告记录 `sourceMode`、准确的 `finalURL`、origin 及原生记录的实际来源，同时绑定源码提交、采集器摘要、三份最终清单摘要和交付文件摘要；不保存 cookie、页面正文或无关策略值。公开命令输出仅包含通过状态、系统、模式、摘要及受控失败阶段，不输出 URL／origin。截图仅保存在本机忽略目录，不公开上传。

失败报告记录受控阶段及简短原因，保留可取得的失败截图，绝不点击 Keep／保留、关闭保护或修改策略。实际设置／下载字段随 Chrome 版本变化而无法识别时，先按真实界面补充可复跑失败用例并更新采集器，再重新采集。

退出 Chrome 后复核创建标记及真实路径，清理本次 profile、缓存和下载物，保留报告和截图。如果浏览器未退出或目录身份变化，清理标红并保留该隔离目录，不能扩大删除范围。

此脚本是发行下载门禁；不替代双系统原生程序、更新、游戏完整流程或系统公证验收。Chrome 信誉、系统签名／公证与项目签名分别记录。旧 0.3.0 的 Windows 保存成功和 Mac `saved:false` 都不能证明本次 0.10.0。
