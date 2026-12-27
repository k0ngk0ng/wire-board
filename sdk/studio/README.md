# 乐境工作室 0.2.1

## 玩家创作

在平台的「工作室」里选一款工程，点「创建副本」。要交给自己的 AI 或外部编辑器，可以下载完整工程。工程保留游戏的 Go、React、测试、素材和许可，附有只读的宿主类型定义。作品名称、作品 ID、版本、人数和默认选项都保存在 `studio.json`。修改同一作品时保留作品 ID，并在上次提交后提高版本号。

在 Windows 或 macOS 上点击「下载工作室」，无需安装。解压 ZIP 后双击 `Studio.html`，即可在浏览器里离线创建副本、改代码、添加图片、写提示词、保存草稿和导出工程。草稿保存在当前浏览器。换设备前请先导出 ZIP。

「AI 提示词」提供实现需求、修复错误和补充测试三种任务。输入本次目标后，工作室会加入当前工程的接口、改动路径和最近一次验证诊断，供你复制到自己的 AI。工作室不会替你发送内容或索取模型密钥。复制前请检查自己的输入，自动脱敏只能识别常见凭据格式。

在线验证和审核入口只在连接构建节点后开放。未开放时可以继续下载、编辑和导出。服务可用时，在平台工作室里导入 ZIP，登录后点「验证工程」。验证会把原包传给隔离构建服务。失败时可下载报告，修复后重验。通过后可以试运行，轮流操作各席位或让电脑走一步。点击「提交审核」后，平台使用同一 ZIP 独立复验。审核员可查看验收依据、下载原包、试运行、退回或批准。批准后的作品可直接创建房间。修改代码或素材会撤销当前编辑器中的通过状态。

## 工程范围

当前目录以已登记的 11 个工程为限，还会按平台的游戏可见性过滤。缺少源码或素材分发许可的游戏不提供工程。目录含完整工程的下载权限，平台是否接受当前规则还取决于宿主能力和验证结果。

| 工程 | 当前宿主验收 |
| --- | --- |
| 五子棋、九球对决、中国象棋、国际象棋、围棋、军棋 | 原工程通过平台初验。修改后的每个版本独立验证 |
| 乒乓球、绿茵足球 | 即时同步接口尚未开放 |
| 星垒 | 原界面使用浏览器存储，隔离窗口禁止该接口 |
| 征服时代、斯诺克 | 当前原版分别超出构建测试和电脑决策的时间预算 |

宿主第 1 版接受支持电脑玩家、交还控制和可重演规则的非即时对战，按非计分场次运行。自定义准备、存档、即时帧同步及自定义计分等能力会被拒绝。Go 规则在服务器的受限 WebAssembly 实例中运行。尚未实施房主设备计算的即时同步方案。多尺寸验收使用 Chromium 的桌面、手机横竖屏、平板视口和触摸模拟。五子棋另有真实点击、确认和双人房间操作测试。其他工程的画面检查只覆盖页面加载、界面控件和图像，电脑对战覆盖规则和结算。人工审核仍需检查玩法、来源、授权和内容。

新增文件放在本游戏的 `server` 或 `web` 目录。图片放在 `games/<source>/assets/public/<source>/studio/` 下并在工程清单中登记授权、字节数和 SHA-256。图片添加按钮会完成登记。保留已有素材、许可、测试夹具和平台接口。ZIP 上限 24 MiB，解压后合计上限 48 MiB，每个文件上限 8 MiB，源码上限 1 MiB。导出的外层文件夹如需重新压缩，请将 `studio.json` 放在 ZIP 根目录。

## 本机验收

仅平台维护者自测时需要本机验收程序。使用 Mac 上的 `Joyverse Studio Lab.app`，或解压 Windows 验收包后打开 `Studio-Lab.exe`。本机验收需要 OrbStack 或 Docker Desktop，首次准备构建镜像需联网。普通玩家使用已启用工作室服务的平台时，无需安装 Docker、Go、Node.js 或编译器。

1. 点「启动隔离验证」，保持控制页打开。
2. 用作者身份进入工作室，创建副本、编辑并提交。
3. 关闭作者标签页，回控制页用审核员身份进入，打开「提交与审核」。
4. 选择通过或退回。再用作者身份进入查看结果。
5. 导出希望保留的 ZIP，回到控制页点「结束验收」。本机账号、提交和对局为临时数据。平台网站不会收到这些提交。

## 平台接入

平台只配置 `STUDIO_URL` 和 `STUDIO_TOKEN`。构建节点通过 `cmd/studio-builder` 独立启动，读取 `STUDIO_BUILD_ADDR`、`STUDIO_TOKEN`、`STUDIO_CATALOG`、`STUDIO_WORK` 和 `STUDIO_IMAGE`。构建节点需要独立的 Docker 环境，平台主容器不需要 Docker 套接字。节点默认仅绑定回环地址，跨主机须通过受控网络和 HTTPS 接入。使用不可变的 `sha256:…` 镜像 ID，并关闭公开的构建管理端口。正式便携包通过 `node sdk/studio/package.mjs --release` 构建，平台地址使用发布环境的 `PUBLIC_ORIGIN`。本机预览包没有正式站点地址。签名环境用 `node sdk/studio/sign.mjs` 签署正式便携包和全部模板，签名公钥须与桌面安装包一致。`web/src/releases/studio.json` 仅保存签名和元数据，归档由发布流程放入 CDN 的 `_common` 命名空间。`node sdk/studio/tests/distribution.mjs` 会核验原始字节、签名和工程对应关系。设置 `STUDIO_DISTRIBUTION_TEST=1` 运行隔离服务并将其回环地址填入 `STUDIO_SITE`，可复验无构建节点时的下载、下架过滤和损坏文件拒绝流程。

平台保留 ZIP、构建产物及验收凭据。复验绑定原包、产物、作者、宿主、镜像和检查项。审核后加载已验证的版本，旧局保持原版本。凭据中的消息认证码使用服务密钥，已上架的数据需要保留对应密钥。轮换前需先在隔离环境完成迁移和复验，避免旧记录校验失败。外部上线前还需独立构建节点、正式发行签名与部署验收。

## 开发者复验

以下是维护者复验入口。运行目录为仓库根目录，需要已恢复的本地素材、项目依赖、Docker、Go、Python 3、Node.js 和本地 Playwright。所有结果都放在 `.local/_common/studio/results`。使用独立测试镜像名的环境执行，保留已有镜像。失败场景见[验收清单](scenarios.md)。

```sh
. scripts/env.sh
export STUDIO_CATALOG="$PWD/.local/_common/studio/catalog"
export LAB="$PWD/.local/_common/studio"
mkdir -p "$LAB/tmp" "$LAB/results"
export TMPDIR="$LAB/tmp/" GOTMPDIR="$LAB/tmp"
python3 -B sdk/studio/catalog.py
node sdk/studio/tests/contract.mjs
node sdk/studio/package.mjs
node sdk/studio/tests/site.mjs
node desktop/scripts/lint.mjs
web/node_modules/.bin/tsc --noEmit -p web
python3 -B sdk/studio/image.py
export STUDIO_TEST_IMAGE="$(docker inspect --format '{{.Id}}' joyverse-studio-compiler:1)"
export STUDIO_HOST_MATRIX=yes
go test -count=1 -timeout=15m -v ./internal/studio ./sdk/studio/tests
go test -race -count=1 -run 'TestReviewBinding|TestStudioConcurrentPublication' ./internal/server
python3 -B sdk/studio/local.py darwin windows
```

`sdk/studio/tests/browser.mjs` 使用 `STUDIO_SITE` 指向本机的隔离平台。`sdk/studio/demo` 在 `STUDIO_TEST_IMAGE`、随机 `STUDIO_INVITE` 和随机 `STUDIO_REVIEW_PASSWORD` 就绪时启动该平台，输出回环地址。浏览器测试与平台使用相同的临时测试配置。`JOYVERSE_PLAYWRIGHT` 指向本机 Playwright Core 的 `index.mjs`，`JOYVERSE_CHROME` 指向测试用 Chromium 或 Edge。`tests/portable.mjs` 接收两个路径，分别是含便携包、解压文件和 `kit.json` 的目录，以及证据输出目录。

验收程序的自动化模式使用 `STUDIO_LAUNCH_TEST=1`，不设置 `STUDIO_TEST_IMAGE`。将本次生成的临时入口写入 `$LAB/tmp/local-url`，再运行 `node sdk/studio/tests/launcher.mjs`。该入口只供本次本机测试使用，结束后删除。`tests/windows.mjs` 用于验证没有 Docker 的 Windows 环境能阻止验证并正常退出。复验完成后关闭测试服务，清理本次临时文件、容器及临时镜像，保留验收报告。
