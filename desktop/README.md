# 乐境桌面客户端

正式版 1.0.2 面向 Apple Silicon Mac 和 Windows x64。Rust 程序用 Tao 管理窗口，用 Wry 调用 WKWebView 或 WebView2。游戏在平台提供的同一运行环境中打开。普通玩家不需要安装开发工具、Docker 或每款游戏的浏览器内核。

## 安装与运行

- Mac 解压后运行 `Joyverse.app`。Windows 已安装 WebView2 的环境解压整个目录后运行 `Joyverse.exe`，保留同目录中的 `WebView2Loader.dll`。应用程序、游戏内容和开发 SDK 分开分发。
- 本地开发包按构建配置访问乐境站点，首次需要单独登录。游戏、账号、房间和存档仍使用现有服务。大厅顶栏和侧栏固定。应用内的下载管理、版本清单与安全更新时机需要配套的前后端。开发包本身不会部署站点或上传更新。
- 本版使用两个独立的 Ed25519 密钥签署更新清单与应用包。Mac 额外校验应用完整性。没有 Apple Developer ID 公证或 Windows Authenticode 证书，系统可能提示开发者未验证。官网的「下载客户端」提供平台、架构、SHA-256、签名和公钥。
- 应用窗口只允许站点内导航。客户端限制新窗口、外部下载及页面权限。网页不能传入本机文件路径、任意更新链接或系统命令。

## 系统菜单与全屏

macOS 和 Windows 的系统菜单提供商店、游戏库、窗口操作、更新、设置和退出。F11、Windows 的 Alt+Enter 和 macOS 的 Control+Command+F 可切换显示器全屏。客户端响应游戏的自动全屏配置，自动进入时记住原来的窗口模式，离开后恢复。手动退出全屏后同一局不强制重新进入。网页房间仍使用页面内全屏。

## 构建

在仓库根目录执行。开发时使用 Node.js 24、Go 1.26、Rust 2024 Edition、macOS Xcode 命令行工具。Mac 交叉构建 Windows 时还需要与 Rust 工具链匹配的 `x86_64-pc-windows-gnu` 标准库和 MinGW-w64。构建脚本优先采用工作区 `.local/_common/desktop-client/tools/sysroot/` 中的交叉标准库，也支持工具链已配置的目标。

```sh
work="$PWD/.local/_common/desktop-client"
export CARGO_HOME="$work/cache/cargo" CARGO_TARGET_DIR="$work/cache/target"
export TMPDIR="$work/tmp" CLANG_MODULE_CACHE_PATH="$work/cache/modules"
mkdir -p "$CARGO_HOME" "$CARGO_TARGET_DIR" "$TMPDIR" "$CLANG_MODULE_CACHE_PATH" "$work/reports"
node desktop/scripts/package.mjs --local
node desktop/scripts/package.mjs --local --windows
node desktop/scripts/inspect.mjs
```

`--local` 读取本机 `.local/business.json` 的 `PUBLIC_ORIGIN` 与 `CDN_ORIGIN`。构建时可用 `JOYVERSE_SITE`、`JOYVERSE_FEED` 指定独立的 HTTPS 来源。程序运行时不能用命令行更换服务。默认版本来自构建脚本和 Cargo 配置，可在构建时设置 `JOYVERSE_VERSION`。归档在工作目录的 `build/local/<平台>/<版本>/Joyverse.zip`，校验值在 `build/local/SHA256SUMS`。

本地渠道首次生成独立 Ed25519 密钥，保存在工作目录的 `local-signing-key.pem`。只把公钥编入应用。保管私钥，禁止提交或分发。丢失私钥后，无法为使用原公钥的客户端生成新更新。测试渠道在每轮验收中生成临时密钥，与本地和正式渠道完全分离。

## 项目签名发布

正式包在本地通过 GitHub CLI 读取仓库变量 `PUBLIC_ORIGIN` 和 `CDN_ORIGIN`。GitHub Actions 使用工作流注入的同名变量。站点必须通过无重定向的 HTTPS 健康检查。缺少站点、资源来源或签名配置时停止打包。

在受保护的签名环境中保留首次发布使用的密钥对。`.local/_common/desktop-release/` 下的 `manifest.pem` 和 `application.pem` 对应清单与应用。`JOYVERSE_PUBLIC_KEY` 和 `JOYVERSE_SIGNER` 分别为两个公钥的原始 32 字节十六进制编码。私钥不得提交或随包分发。

```sh
export JOYVERSE_VERSION=1.0.1
node desktop/scripts/package.mjs --project
node desktop/scripts/package.mjs --project --windows
node desktop/scripts/sign.mjs
node desktop/tests/distribution.mjs
```

核对 `web/src/releases/desktop.json` 的签名和版本，将两份 ZIP 和 Windows 更新用的 EXE 分别发布到配置的 CDN。路径为 `/bga/_common/<SHA-256>.zip` 和 `/bga/_common/<SHA-256>.bin`。回读摘要、大小和 MIME 一致后，再发布包含签名清单的网站。官网和启动器使用同一份不可变元数据。

## Mac 官网安装盘

官网为乐境和工作室分别提供 Apple 芯片 Mac 的 DMG。打开安装盘，将左侧应用拖入右侧的「应用程序」文件夹。安装盘沿用项目独立签名，系统可能提示开发者未验证。保留安全浏览与系统保护，遇到拦截时记录版本、文件名和具体警告。

在 Mac 上用已经签名的正式 ZIP 生成候选。安装盘发布与自动更新分开，更新继续使用原有 ZIP 和独立签名的更新清单。从仓库根目录运行以下命令。

```sh
export work="$PWD/.local/_common/desktop-client"
mkdir -p "$work/tmp" "$work/tools/dmg"
export TMPDIR="$work/tmp/"
python3 -B -m pip --isolated --disable-pip-version-check install --no-cache-dir --only-binary=:all: --require-hashes --no-compile --target "$work/tools/dmg" -r desktop/scripts/dmg-requirements.txt
PYTHONPATH="$work/tools/dmg" node desktop/scripts/installers.mjs
node desktop/tests/installers.mjs
```

候选文件位于 `build/installer-candidates`。验收覆盖镜像、项目签名、只读挂载、实际复制和应用内容逐字节比较。上传前核对原 ZIP 的版本和摘要，按安装盘摘要发布到配置的 CDN，类型为 `application/x-apple-diskimage`，使用清单中的文件名作为附件名。用正式 Chrome 验收实际保存并比对字节。测试通过后将同一批次的 `installers.json` 复制到 `web/src/releases/mac-installers.json`，执行 `node sdk/studio/tests/distribution.mjs`。不要在回读后重新生成已验收的文件。

## SDK 独立分发

SDK 预览版在网站「游戏 SDK」页面分发，与两种直装包分开签名和校验。使用 `JOYVERSE_SDK_VERSION=0.1.0 node desktop/scripts/package-sdk.mjs` 生成仅包含开发工具、规则示例、测试和许可的 ZIP。用 `node desktop/tests/sdk-archive.mjs` 在独立目录验签、检查内容和运行示例。归档按摘要上传到同一个公共资源命名空间，回读通过后再发布 `web/src/releases/sdk.json`。

## 自动更新

在桌面端商店点击「客户端更新」，或登录后从「设置」进入。1.0.1 及以上版本提供版本号、手动检查、下载进度、失败重试和重启操作。手动和定时检查复用同一个原生任务。网页端只显示安装包和 SDK 的下载入口。

启动后在空闲时检查，常规检查间隔为 30 分钟。主进程读取 `/desktop/<渠道>/<平台>/latest.json`，先验签，再校验渠道、平台、严格递增的版本和大小。更新文件使用正文 SHA-256 命名。先准备并验证更新对象，再发布清单。不要把私钥、测试配置或未发布的候选包放入公开清单。

等待、加载、对局、观战、重连或状态不明确时不切换应用版本。空闲时正常退出标记待启用版本，下次启动由原启动器加载已验证的新版本。启动自检失败时保留可用版本并记录失败摘要。启动器所在目录与用户数据分离。应用更新保留游戏库和会话，账号权限仍以服务端为准。

系统证书渠道不传 `--project`。除站点和更新源外，还需提供 `JOYVERSE_PUBLIC_KEY` 和 `JOYVERSE_SIGNER`。前者是 32 字节公钥的十六进制文本，后者是 Mac 签名团队 ID 或 Windows 证书指纹。Mac 还需 `JOYVERSE_SIGN_IDENTITY`，Windows 需要本机 MSVC、资源编译器、签名工具、由图标构建步骤生成的 ICO 和 `JOYVERSE_TIMESTAMP_URL`。签名和公证验收后，使用隔离的签名环境和 `JOYVERSE_UPDATE_PRIVATE_KEY` 指向的私钥生成正式元数据。当前脚本不自动公证、不发布到 CDN、不创建正式 Release。

## 游戏内容和版本

玩家先在商店免费购买，再进入游戏库下载、暂停、继续、验证、清理或启动游戏。账号保留曾经玩过的游戏。网页和客户端各自保存本机文件，均支持「已下载」筛选。内置游戏可用 `games/<id>/version.json` 的 `version` 字段指定三段数字版本，未声明的历史模块从 `1.0.0` 起步。内容清单由 `GET /api/games/{kind}/content` 提供，显示版本附加本游戏内容摘要的前 12 位。只更新公共入口不改变本游戏版本。公共组件单独按内容复用。

本版通过独立 WebView 存储区的 IndexedDB 保存已验证文件和版本索引。Service Worker 使用相同的本地对象响应程序导入、原生图片和媒体范围请求。内容更新逐文件校验，完成后切换索引。清除 HTTP 缓存和 Cache Storage 后仍能重新建立映射。删除整个客户端用户目录、清除全部站点数据、存储空间不足或文件损坏会影响复用。切换页面不影响下载任务。暂停后已保存的完整对象可以继续复用。后台队列和独立于 WebView 配额的原生文件库仍待后续验证。

## 本地验收

先读[失败场景](tests/scenarios.md)。使用仓库内的前端依赖与匹配版本的本地资源。需要可见桌面，锁屏时系统可能暂停画面初始化。复跑下列步骤前先执行上面的环境变量与目录准备。

```sh
export HOME="$work/home" GOTOOLCHAIN=local GOTELEMETRY=off
export GOCACHE="$PWD/.local/go-build" GOMODCACHE="$PWD/.local/go-mod" GOTMPDIR="$TMPDIR"
mkdir -p "$HOME" "$GOCACHE" "$GOMODCACHE" "$GOTMPDIR"
node desktop/scripts/lint.mjs
node desktop/tests/sdk.mjs
node desktop/tests/submission.mjs
go test -count=1 -json ./desktop/tests > "$work/reports/content-http.jsonl"
node web/node_modules/typescript/bin/tsc -p web --noEmit
cargo test --manifest-path desktop/Cargo.toml --features preview,project --locked
cargo clippy --manifest-path desktop/Cargo.toml --features preview,project --locked --all-targets -- -D warnings
for version in 0.1.0 0.1.1
do
  JOYVERSE_VERSION="$version" node desktop/scripts/package.mjs --preview --project
  JOYVERSE_VERSION="$version" node desktop/scripts/package.mjs --preview --project --windows
done
node desktop/tests/site.mjs --prepare
node desktop/tests/native.mjs --prepared --library
node desktop/tests/native.mjs --prepared --updates
node desktop/tests/native.mjs --prepared --peer
node desktop/tests/native.mjs --prepared --cross
```

`--peer` 使用 `JOYVERSE_PLAYWRIGHT` 指向本地 Playwright 模块，`JOYVERSE_CHROME` 指向 Chromium 可执行文件。追加 `--windows` 时使用已授权的 `JOYVERSE_WINDOWS_SSH` 调试机，需要已登录的交互式桌面和已知 SSH 主机密钥。调试驱动仅在本次授权的用户目录 `JoyverseDebug` 下使用随机子目录，创建当前用户的临时任务，测试后清理。没有工作区外写入授权时不得启动远端调试。

`--library` 逐对象验证重启复用、单文件等长替换、仅版本号变化和清理。`--updates` 验证对局中延后、恢复原局、退出启用更新以及错误版本恢复。`--peer` 验证真实客户端与浏览器账号同桌落子和结算。`--cross` 同样需要 Windows 调试授权，通过 Mac 和 Windows 两个原生客户端同桌验证操作、主机重启恢复和双方结算。原生窗口报告和截图位于 `.local/gomoku/verification/desktop-client/<平台>/`。通用检查位于工作目录 `reports/`。所有测试使用回环地址与临时数据库，不访问正式站点。
