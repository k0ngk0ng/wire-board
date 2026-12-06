# 红色警戒

《命令与征服：红色警戒》第一代的 2～8 席遭遇战，游戏 ID 为 `redalert`。真人与电脑共用席位，支持盟军／苏军、自由混战和自选队伍。默认进入平台全屏，支持鼠标键盘、手机触屏、主动托管、手动接管、断线恢复和只读旁观。单人战役、影片与原版背景音乐不在当前接入范围内。

默认房间最多容纳 8 人，至少 2 名实际参与者准备好且分属至少两队即可开始，空席不参战。席位设置每人一行。新对局默认按原版联机上限每秒 60 个规则帧运行，已有对局保留记录中的速度。

## 规则与联机

完整原生规则固定于 [Vanilla Conquer 9103a8e5](https://github.com/TheAssemblyArmada/Vanilla-Conquer/tree/9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a)。约 250 个 C++ 编译单元构建为 Wasm，浏览器 V8 和 Go/wazero 使用相同核心。此来源包含兼容修复，不宣称与 1996 年首发二进制逐帧等价。

常规实时链路仅同步操作、执行帧、接收／执行确认和原版 CRC。选兵、编组与镜头在本地处理，完整规则在各端计算，服务器独立裁定。初始接入与失步恢复通过鉴权 `/sync` 读取检查点；旁观只读取席位可见投影。锁步规则内存包含隐藏世界状态，与原版操作同步模型一致。

点击单位时记录目标身份，在执行帧按该席位视野解析当前位置，避免把移动目标的旧坐标解释为地面指令。目标已消失或不可见时不执行该指令；地面移动仍传坐标，常规同步不增加位置广播。

快捷键、编组、地图中心确认与生产导航接入平台统一操作方案，可独立改键并使用标准手柄预设；实体型号兼容性只以实际硬件验收为准。

原版侧栏、雷达、生产图标、位图字体、按钮与 311 段音效来自固定原版素材；封面使用原版 Windows 数字封面。错误固定显示在战场下方，不覆盖战场。手机保留原版图片并扩大按钮触控区域。操作和胜负条件见平台内「玩法速查」。

侧栏入口使用中文「生产面板」，移除无功能的 OPTIONS。桌面端左键点击战场锁定鼠标并显示原版像素光标，移至屏幕边缘按原版八向箭头滚屏，左键拖动默认框选（Shift 追加），右键或中键拖动平移，触摸板支持双指滑动平移与双指捏合缩放，按 Esc 释放锁定。建筑放置遵循原版邻接与实际占地地形规则，允许伸入未探索黑幕并支持矿石精炼厂等非零锚点占地，落成后揭开迷雾。维修、出售显示原版动态光标，右键或取消恢复普通光标。手机轻点选兵、下令，单指拖动平移，长按后拖动框选，双指缩放，双指轻点取消；生产面板可收起，放置建筑时自动收起。触屏浏览器仿真与实体手机、Pad 实测须分别记录。

基地车须在原版规则允许的开阔平地展开。选中后再点车身发出展开指令；等待后仍未展开时，在固定状态区提示换位置重试，不通过额外复制规则内存预判建造条件。

规则恢复最多保留 2 个空闲实例，直接解压到完整规则内存，避免每次恢复重复分配整块内存。每次恢复仍覆盖完整检查点，关闭的引用不能操作复用实例；外层 SHA-256 和原生 CRC 保持独立校验。性能、关闭和隔离边界见 [性能验收](tests/performance-scenarios.md)。

## 构建与验证

源码清单位于 `native/source-manifest.json`，发布核心和资源身份位于 `build/runtime-manifest.json`。`build/production-manifest.json` 将已验证核心绑定到原生适配与构建源码；任一输入变化都要求重新构建与验证。

完整原生构建需要固定提交的完整 Git 检出、Go 1.26、Python 3 和 WASI SDK 34 的 `clang++`。编译器只读引用；所有本地输出在 `.local/redalert/`。

```sh
mkdir -p .local/redalert/reference .local/redalert/verification

git clone https://github.com/TheAssemblyArmada/Vanilla-Conquer .local/redalert/reference/vanilla-conquer
git -C .local/redalert/reference/vanilla-conquer checkout 9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a

REDALERT_WASI_CXX=/path/to/wasi-sdk/bin/clang++ python3 -B games/redalert/tests/world_build_e2e_test.py
```

源资源按平台统一清单恢复。普通 CI 从 GitHub 缓存读取，不访问 OSS/CDN 正文；缺失或损坏即失败。以下入口核验发布核心、素材、生产加载、真实 HTTP／WebSocket、跨端重演和电脑自然对局；前端单独改动使用 `--frontend-only`。

```sh
python3 -B games/redalert/build/check_ci.py
python3 -B games/redalert/build/check_ci.py --frontend-only
python3 -B games/redalert/build/check_ci.py --extended
python3 -B games/redalert/tests/production_package_e2e_test.py
python3 -B games/redalert/tests/source_package_e2e_test.py
```

浏览器验收由 `internal/server/redalert_browser_e2e_test.go` 提供真实平台夹具，运行 `games/redalert/tests/browser_e2e_test.mjs`。原生重编译、素材原始像素对照和真实浏览器验收独立于缓存 CI，范围与记录见 [VERIFICATION.md](VERIFICATION.md)。

每款游戏的 CI 任务最多 30 分钟，包含准备步骤。红警执行器另设 27 分钟整体预算，为任务准备和结果归档留出时间；预算耗尽或任一检查失败均返回失败。常规检查保留全部规则、2～8 人开局、鉴权网络、跨端重演与竞态，完整自然对局选 2 人、8 人混战和 4v4。`--extended` 恢复 3～7 人的完整对局矩阵，最多两项内部并发，仍受同一预算约束；报告明确列出执行与延后场景。

## 发布与许可

生产启动从 `REDALERT_RULES_DIR` 或程序相邻的 `redalert/` 加载规则包；核心、规则、来源、大小与 SHA-256 不匹配时拒绝启动。客户端程序和媒体通过不可变 CDN 地址发布，服务器包只保留计算所需核心及无像素规则数据。

原生代码按 GPLv3 及 EA 附加条款提供，完整文本见 [LICENSE.upstream](native/LICENSE.upstream)。本项目的桥接和构建代码在仓库内，完整固定上游源码及适配构建包通过 Release 的 `redalert-source.zip` 提供。生成命令为 `python3 -B games/redalert/build/source_package.py`；保留原始法律声明并明确标记了平台适配。

地图、美术、音效、封面和商标的权利仍归原权利人，源码许可不改变原版媒体的权利。来源与摘要见 [第三方声明](../../docs/THIRD_PARTY.md)及资源清单。媒体不进入 Git、服务器包或容器镜像。
