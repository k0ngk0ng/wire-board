# 原物品栏与控制台布局

经典 Warcraft III 1.26.0.6401 的六个物品按钮采用两列三行，每格是正方形。在 1600×1200 基准画面中，首格左上角为 `(1032.5,976.25)`，尺寸为 `62.5×62.5`，横向步长为 80，纵向步长为 76.25。横向空隙为 17.5，纵向空隙为 13.75，六格外接矩形为 `(1032.5,976.25,142.5,215)`。

这些数值来自原 Game.dll 的 `CInventoryBar` 构造与父框锚点，不是从当前 CSS 或现代版本资料倒推。Game.dll SHA-256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`，地图 SHA-256 为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`。本次没有启动原游戏；静态指令、源文件、换算与原贴图对照保存在 `.local/dota/validation/native-ui-layout/`。

## 六格坐标

Warcraft UI 基准宽高为 `0.8×0.6`，x 从左向右、y 从下向上。下表的 UI 坐标表示按钮左上角；像素坐标从画面左上角起算。两轴使用相同的 2000 倍比例：`left=2000*x`、`top=1200-2000*y`，宽高均为 `2000*size`。

| 原槽位索引 | UI 左上角 | 1600×1200 左上角 | 画面 0..1 左上角 |
| --- | --- | --- | --- |
| 0 | `(0.51625,0.111875)` | `(1032.5,976.25)` | `(0.6453125,781/960)` |
| 1 | `(0.55625,0.111875)` | `(1112.5,976.25)` | `(0.6953125,781/960)` |
| 2 | `(0.51625,0.07375)` | `(1032.5,1052.5)` | `(0.6453125,421/480)` |
| 3 | `(0.55625,0.07375)` | `(1112.5,1052.5)` | `(0.6953125,421/480)` |
| 4 | `(0.51625,0.035625)` | `(1032.5,1128.75)` | `(0.6453125,0.940625)` |
| 5 | `(0.55625,0.035625)` | `(1112.5,1128.75)` | `(0.6953125,0.940625)` |

每格 UI 尺寸为 `0.03125×0.03125`。在画面 0..1 坐标中，宽为 `5/128`，高为 `5/96`；两个归一化数字不同，换成 1600×1200 后仍是相同的 62.5 像素。不能把两轴都设成相同百分比，也不能让一个任意比例的 CSS 网格分别分配行高和列宽。

任意视区按用户要求容纳完整基准画面时，使用单一比例 `s=min(W/1600,H/1200)`，再居中平移 `(W-1600*s)/2,(H-1200*s)/2`。按钮位置、尺寸、背景和指针坐标共用该变换。这是本项目的等比显示换算；本次未推断原引擎的宽屏重排。

## 原生锚点链

`0x6f3606d0` 在 `0x6f360714` 写入 `CInventoryBar` 虚表 `0x6f93eeac`，源文件字符串为 `UI/CInventoryBar.cpp`。构造明确创建六个按钮，并依次写入 `inventory+0x130` 数组；索引 i 的列为 `i&1`、行为 `i>>1`。按钮宽和高分别交给 `0x6f605d90`、`0x6f605db0`，两次均读取 `0x6f939f28` 的 binary32 常量 `0.03125`。

`0x6f3607f3..0x6f36085e` 计算偏移并调用 `0x6f606770`：按钮 point0 相对于父信息面板 point2，横向偏移为 `.01875+col*.04`，纵向偏移为 `-.0021875-row*.038125`。`0x6f629490` 保存相对框、相对点及偏移；其坐标求值 `0x6f6294d0/0x6f6295d0` 的分支对应 point0 左上、point2 右上、point6 左下。

父信息面板构造 `0x6f371390` 在 `0x6f3713dd..0x6f371443` 将自己的左下角挂到父框左下角，偏移 `(.309375,0)`，宽 `.188125`、高 `.1140625`。所以其右上角为 `(.4975,.1140625)`，再加上述偏移得到六格坐标。调用 `0x6f371585` 将该信息面板传给物品栏构造。

外层 `CGameUI.cpp` 的 `0x6f2ff57b` 以 `GameUI+0x428` 为信息面板父框；`0x6f2ff1b4` 保存该控制台框，`0x6f2ff212 → 0x6f6067f0` 将其 point0 与 point8 同时挂到外层基准框，两个偏移均为零。

原 literal 字节与完整值保存在 `layout.json.constants`。例如 `.309375` 的原 binary32 值为 `0.30937498807907104`，`.01875` 的原 binary64 值为 `0.01875000074505806`。报告按半微 UI 单位量化给出上述可读坐标，不声称重现了原 x87 与所有 binary32 中间舍入的逐位执行。

主要指令证据：`inventory-six-slot-native-layout.json`（`ev_31d6e9601787ed69312e5fff831b04d6efb421dbf488a6d325983606b24831d0`）、`info-panel-construction-and-parent.json`（`ev_9ffdd7e363bf0f794d484f374a3ff8ea8b617a5dd1ba03299503203a52562414`）、`frame-point-evaluation.json`（`ev_e56f9416e227a2320d04917c547990527695cb1f316dd442001175620412b29e`）、`info-panel-game-ui-caller.json`（`ev_31994a0aa80f0b896413c7f2599dedf7be9d73879b443e29d50f608cca69d5e9`）、`console-frame-screen-anchor.json`（`ev_c5a70b661ee66fbc5b081e642ac27273a102f8730742d7f121c7e8978c483bfe`）、`console-frame-all-points.json`（`ev_a69864844dc92cc4b061921a38c31d76f578639d68d9d3c2bf09ac9d90b1c336`）。E8 原字节扫描只用于选择候选，最终链以以上反汇编为准。

## 原控制台 FDF 与贴图

原 `UI\FrameDef\UI\ConsoleUI.fdf` 实际存在于 War3Patch.mpq。成员长 1963 字节，SHA-256 为 `76a3208eef2cbfa8e77f3926c8df035b3c9e7338d30271ef6c24627ed09cfcdd`。先前几个路径的否定查询不能代表该成员不存在；本次从原 MPQ listfile 确认名称后按覆盖顺序读取。`source-inventory.json` 保存原包摘要、成员来源、提取文件和经过认证的 MPQ 字节范围 Evidence。

原皮肤定义 `UI\war3skins.txt` 将 NightElf 的 ConsoleTexture01..04 绑定到 NightElfUITile01..04。四张原 BLP 的解码尺寸分别为 `512×512`、`512×512`、`512×512`、`64×512`。原 FDF 底栏映射如下，各部分均按基准像素一比一绘制。

| 纹理 | 原纹理裁切 x,y,w,h | 基准画面目标 x,y,w,h |
| --- | --- | --- |
| NightElfUITile01 | `0,160,512,352` | `0,848,512,352` |
| NightElfUITile02 | `0,212,512,300` | `512,900,512,300` |
| NightElfUITile03 | `0,160,512,352` | `1024,848,512,352` |
| NightElfUITile04 | `0,160,64,352` | `1536,848,64,352` |

原定义没有 `[0,300,416,620,1024,1600]` 分段横切与中间压缩。物品按钮的装饰外框已画在原 HUD 纹理上；62.5 方形表示原生按钮布局框，不能把装饰外框的整个像素范围重复缩成按钮图标。

`images/original-fdf-bottom.png` 是按原 FDF 重组的底栏，`images/inventory-original.png` 是其未标记物品栏裁片，`images/inventory-native-frame-overlay.png` 在相同裁片上叠加六个原生按钮框。六框与贴图边框内沿目视吻合。原图摘要、解码器摘要和 RGBA 摘要保存于 `hud-tile-digests.json`。该图像对照是静态交叉核对，没有代替原机截图或原机鼠标命中测试。

## 复跑与检查边界

在仓库根目录执行：

```sh
mkdir -p .local/dota/validation/native-ui-layout/config .local/dota/validation/native-ui-layout/cache .local/dota/validation/native-ui-layout/tmp .local/dota/validation/native-ui-layout/source
XDG_CONFIG_HOME="$PWD/.local/dota/validation/native-ui-layout/config" XDG_CACHE_HOME="$PWD/.local/dota/validation/native-ui-layout/cache" TMPDIR="$PWD/.local/dota/validation/native-ui-layout/tmp" python3 -B .local/dota/validation/native-ui-layout/inspect_ui_source.py
node .local/dota/validation/native-ui-layout/decode_hud.cjs
python3 -B .local/dota/validation/native-ui-layout/verify_layout.py
```

每份原生 JSON 的 `parameters.command` 保留独立 REA 复跑命令。需要反汇编的函数在同一次调用中包含 `af` 与 `pdr`，不跨 CLI 继承分析状态。图像解码只读复用已提取原 BLP，核对原清单摘要；新 RGBA、PNG、配置和缓存均写在本验证目录。

本次检查了 12 份完整 Game.dll 静态记录、源常量、六格正方形与排序、原纹理摘要、PNG 压缩往返和本页 Evidence 引用。验证产物为 `layout.json`，`verification.passed=true`。未检查完整原生输入消费路径、不同单位容量／禁用状态、按下图标的内缩动画或宽屏引擎行为；没有把原生按钮布局认定成经过原机实测的完整命中区域。此前封存的 native-fidelity 文档和 91 份记录未修改、未重跑。
