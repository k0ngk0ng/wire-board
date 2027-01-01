# 密封初始检查点画面探测

实施前真实浏览器失败：受控 Go Wasm 和实际 Studio frame 已初始化，Board 的 `command("sync")` 因测试父宿主没有声明反馈能力而返回「不支持此操作」。失败记录保存在 `.local/kakutou/latency/evidence/render-sync/before.json`。

`build/check.mjs` 仅向当前密封窗口提供一次 `ProbeResult.Sync` 初始检查点。保留原窗口来源与 opaque origin 检查；请求必须具有三项固定字段、正安全整数请求号和当前房间版本，且处于 Board 阶段。只有声明 prediction 的即时包可读取本次 Probe 的固定初始内容。准备区不开放输入窗口，转入 Board 后启用反馈与有界输入窗口。这个父宿主没有网络或平台 API，也不推进规则、不产生结算或伪造输入 ACK。

```sh
node sdk/studio/tests/render-sync.mjs
```

可用 `JOYVERSE_PLAYWRIGHT` 指向已安装的固定 Playwright 模块，`JOYVERSE_CHROME` 指向已安装浏览器。CI 使用受信依赖与系统浏览器，不安装或下载新浏览器。临时编译、浏览器 profile 和缓存均放入 `.local/kakutou/latency/`，测试结束删除本次 fixture。

测试使用实际 `frame.tsx`、实际 `Shell` 和真实 Go WebAssembly。直接进入 Board、经过准备区后进入 Board 两条路径各跑桌面、手机竖屏、手机横屏和平板共八个设备场景。每个场景必须成功恢复一次固定检查点；伪造未来版本不能抢占该次恢复。未声明 prediction、缺少检查点两个负例必须得到同步拒绝。检查保留全部四设备图像与界面断言，验证没有外部资源请求。

Linux 长工作区的浏览器启动失败另有真实记录：绝对临时路径生成的 `SingletonSocket` 为 119 字节，超过 Linux Unix socket 路径的 107 字节有效载荷上限。浏览器 profile 路径仍可保持绝对长路径；仅 Chromium 子进程的 `TMPDIR` 使用 `.`，checker 的工作目录必须解析为所属工作区内的物理 fixture 目录。Go 和父 Node 的临时目录保持原有绝对路径，浏览器参数、探测文件、模块及可执行文件路径不变，不使用仓库外临时目录。

`node sdk/studio/tests/pipeline.mjs` 保留纯 Node 的长物理路径、短符号链接别名、越界与相邻前缀拒绝、逃逸符号链接，以及真实 checker 转译后的启动环境检查。Linux 兼容回归仍执行上面的完整浏览器入口，保留两个准备阶段、六个正负变体、八个成功设备画面和全部原断言；源码路径长度检查不能代替实际浏览器执行。

输出明确标记 `sealed-initial-render`。这只验证初始装入和恢复桥接，不证明真实房间操作、流畅度、规则进度或完整对战。正式流畅度验收继续使用独立可信宿主与真实游戏原包。
