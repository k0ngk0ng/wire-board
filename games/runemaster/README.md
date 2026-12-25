# 符文大师

初代 ATTOMEDIA《RuneMaster Puzzle》的独立实现，游戏 ID 为 `runemaster`。按用户指定采用单人给定目标，暂不接入对战。原版辨识、数值和函数证据见[研究记录](../../docs/research/runemaster/original-rules.md)，开发约束见[游戏规范](../../rules/runemaster.md)。

创建房间时可选择 Easy、Normal、Hard 和 100～1,000,000 的整数目标分数，按用户要求默认中等难度 Normal、5000 分。三档共用 5 列 7 行、五色符石与 15 点精神力，Easy／Normal 有 3 次继续机会，Hard 有 1 次。原版远端逐关数据与本平台自定目标的边界见[精修取证](../../docs/research/runemaster/visual-refinement.md)。允许八方向相邻交换，也允许不消除的布局。横、竖和双斜向至少四颗同色成线，按同色线数计算多重消除，下落连锁逐轮加成。发光符石保留五次交换寿命，连锁结算后生成。提示免费，允许先布局再消除。达到目标后结束本次挑战，原版章节、解锁和商店未接入。

画面采用原版棋盘、符石、发光与碎片帧。音乐为原版 `Music_02`，选中、交换、消除、下落、Spirit、多重消除和 Combo 均使用对应原音。全部声音通过平台音频通道，统一静音。PC 支持鼠标拖动或依次点击，键盘方向键与 Home／Page Up／End／Page Down 可选择八方向，Enter 确认，Escape 取消。手机和 Pad 支持触摸交换及平台全屏。拖进相邻符石的原版命中范围立即开始本地交换，服务器确认不重复播放，拒绝时平滑恢复。MENU 提供确认重开、保存退出、玩法与独立音乐／音效设置，音量偏好保存在当前浏览器并遵守平台静音。

## 资源

运行资源清单为 `assets/media-manifest.json` 与 `assets/audio-manifest.json`，来源摘要见 `assets/source-manifest.json`。源码不包含图片或音频正文。原版素材的第三方权利见[声明](../../docs/THIRD_PARTY.md)。取得的资源属于初代应用的 3.3.3／3.5.5 发行版本，尚未取得 2011 年首发安装包。

本地恢复当前资源使用平台入口。

```sh
python3 -B scripts/resource_store.py hydrate --game runemaster
```

研究包位于 `.local/runemaster/research/original-runemaster-3.5.5.apk`。从原包恢复提取目录后，可运行 `build/prepare_media.py` 和 `build/prepare-audio.mjs` 重建图片／声音清单。图片工具需要 `build/requirements.txt` 指定的 Pillow 和系统 `cwebp`，音频核验需要 `ffprobe`／`ffmpeg`。处理时逐张比较完整像素，音频验证原字节摘要和解码 PCM 摘要，不进行有损再编码。

## 可重复验收

失败场景在实现前记录于 `tests/failure-scenarios.md` 和 `tests/frontend-failures.md`。验收结果、重放和截图统一写入 `.local/runemaster/verification/`。

```sh
mkdir -p .local/runemaster/go-build .local/runemaster/go-mod .local/runemaster/tmp .local/runemaster/go-telemetry .local/runemaster/verification
export GOTOOLCHAIN=local
export GOTELEMETRY=off
export GOCACHE="$PWD/.local/runemaster/go-build"
export GOMODCACHE="$PWD/.local/runemaster/go-mod"
export GOTMPDIR="$PWD/.local/runemaster/tmp"
export TMPDIR="$PWD/.local/runemaster/tmp"
go test -mod=readonly ./games/runemaster/tests
node --test games/runemaster/tests/*.test.mjs
node web/node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit
node games/runemaster/build/site.mjs
node games/runemaster/tests/browser-e2e.mjs
node games/runemaster/tests/menu-browser-e2e.mjs
node games/runemaster/tests/options-browser.mjs
```

`build/site.mjs` 仅生成本地浏览器验收站点 `.local/runemaster/site`，显式启用本地资源路径，不能作为生产发布包。它复用真实平台页面、资源驻留、音频及全屏逻辑，避免运行其他游戏的资源准备器或覆盖公共 `web/dist`。正式构建仍走平台现有入口，并由配置的 CDN 提供资源。

真实 CDN 验收可为构建设置 `RUNEMASTER_VERIFY_CDN_ORIGIN`，取当前业务配置的 CDN 来源。构建会把该可信来源登记到验收站点的资源清单，程序仍从本地加载。浏览器设置 `RUNEMASTER_BROWSER_VARIANT=cdn` 保留独立结果，`RUNEMASTER_BROWSER_DEVICES=phone-portrait` 可执行单一视区回归。最终范围、截图和版本边界见[验收记录](../../docs/runemaster-verification.md)。

Go 测试覆盖公开模块、认证 HTTP、SQLite 重启、保存续玩、平台托管和自然完整对局，保留逐步 SHA-256 重放记录。浏览器测试覆盖 PC、320px 手机及 Pad 横竖屏的真实输入和完整挑战，记录图片／音频准备与游玩期请求，截图和报告区分本地验收构建与正式发布。

专属 lint 检查本游戏新增的 Go、TypeScript、JavaScript、Python、CSS 和 JSON 源码及对应目录、命名、无注释、平台音频、整数业务判断和输出路径，配有正反例。该入口不代表全仓 lint 通过，注册入口新增行沿用公共 lint。

初代 Android 3.5.5 原包另核对匹配反馈：10016 消息先启动符石抖动，约 150 毫秒后 10017 开始消除。抖动为 34 毫秒一段、五逻辑像素，68 毫秒周期十次，持续至消除结束。平台现保留这个阶段，不重复计分或恢复精神力。原包、LLVM 反汇编与桌面／320px 浏览器测量在 `.local/runemaster/original-comparison/`；此项未声称 2011 iOS 首发实机验证，远端 MissionInfo 完整关卡表仍缺失。

匹配反馈浏览器专项入口为 `games/runemaster/tests/match-browser.mjs`，运行前设置 `PLAYWRIGHT_CORE` 与 `CHROME` 指向现有本地工具，并先用 `RUNEMASTER_COMPARE=1 go test -count=1 -run ^TestRuneMasterOriginalAnimationFixture$ ./games/runemaster/tests` 导出自然操作夹具。专项验证匹配阶段仍用完整符石原图、没有碎片、输入锁定及 150 毫秒后进入消除；原图不会在反馈阶段提前切成爆碎图。
