# 原头像视口与资源数字布局

原 `CPortraitButton` 的 1600×1200 基准框为 **`(415,967.55,180,171.2)`**（左上原点）。WebGL 左下原点写法为 **`(415,61.25,180,171.2)`**，相机使用该框宽高比 **`225/214`**。原 NightElf 贴图的头像透明孔洞约为 `(435,970,144,168)`，两者是不同对象和不同几何，不能用孔洞宽高替代原生头像框。

对照为 Warcraft III 1.26.0.6401 Game.dll，SHA-256 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。本页是静态布局证据，没有启动原机。新记录、红验、原图对照和检查结果位于 `.local/dota/validation/native-portrait-layout/`；已封存研究未修改。

## 实际头像框

| 项目 | 原 UI 单位（0.8×0.6） | 1600×1200 |
| --- | --- | --- |
| 左下角 x | `.2075 = 83/400` | 415 |
| 左下角 y | `.030625 = 49/1600` | 61.25 |
| 宽 | `.09 = 9/100` | 180 |
| 高 | `.0856 = 107/1250` | 171.2 |
| 左上角 y | `.114575` | 967.55 |
| 宽高比 | `.09/.0856` | `225/214` |

两轴按 2000 像素／UI 单位统一换算。WebGL bottom-origin 的 y 保留 61.25；DOM／Canvas top-origin 的 y 为 `1200-61.25-171.2=967.55`。任意外部视区继续使用已建立的完整 1600×1200 等比缩放与留边，头像、HUD 与输入共用该变换。

原 RTTI 将 `CPortraitButton` 绑定到主虚表 `0x6f9401e4`，其布局 frame 位于对象 `+0xb4`，虚表为 `0x6f9401bc`。实际构造函数为 `0x6f36f8d0`：

- `0x6f36f986..0x6f36f9a3` 分别读取 `0x6f939fc0=.09`、`0x6f939fc4=.0856`，通过 `0x6f605d90／0x6f605db0` 设置该 frame 宽高。
- `0x6f36f9b6..0x6f36f9d5` 读取 `0x6f939fb8=.2075`、`0x6f939fbc=.030625`，将自己的 BOTTOMLEFT 挂到传入父对象 `+0xb4` frame 的 BOTTOMLEFT。
- `CGameUI.cpp` 的 `0x6f2ff116..0x6f2ff11f` 传入 `GameUI+0x424`，构造结果保存在 `GameUI+0x3f4`。
- 该父框在 `0x6f2ff0e8` 调用 `0x6f6067f0` 填满 screen ebx；已封存的 ConsoleUI `GameUI+0x428` 同样在 `0x6f2ff212` 填满同一个 ebx。因此二者共享已建立的 0.8×0.6 屏幕原点。

`CPortraitMask` 有独立 RTTI 与构造 `0x6f36ade0`，主虚表 `0x6f93fcbc`、frame 虚表 `0x6f93fc90`。它加载 PortraitMask 资源，不能把该 mask 或 NightElf HUD 的透明孔洞当成 `CPortraitButton` frame 的尺寸。相机比例应与实际绘制 viewport 的 180×171.2 配套；本页不重新校准原模型相机的 FOV、近远裁剪或动画。

原 binary32 字节完整保存在 `geometry.json.literals`。例如 `.0856` 的原值为 `0.08560000360012054`，报告将源常量明确量化到 1/1000 基准像素，不宣称复现原 x87 的每一位中间舍入。

## 血蓝数字的独立 frame

`0x6f357d20` 在创建 `portrait+0x240／+0x244` 时，将两个 TEXT frame 的 TOPLEFT 挂到 ConsoleUI 的 BOTTOMLEFT。它们不沿用头像 viewport，也不沿用贴图孔洞。

| frame | 原 UI 左上角 | UI 宽高 | canonical 左上原点 x,y,w,h | canonical 中心 |
| --- | --- | --- | --- | --- |
| health 数字 | `(.214375,.0283)` | `(.078125,.011875)` | `(428.75,1143.4,156.25,23.75)` | `(506.875,1155.275)` |
| mana 数字 | `(.214375,.01375)` | `(.078125,.011875)` | `(428.75,1172.5,156.25,23.75)` | `(506.875,1184.375)` |

原函数为两个文本设置 horizontal flags=2、vertical flags=16。`0x6f60daf0／0x6f60db50` 已验证对应的原旗位写入；本轮没有继续闭合 FDF token 到垂直旗位语义名称的转换，也没有校准原字体度量或 glyph baseline。因此四边与 frame 中心是源几何正证，不能把新增 CSS line-height 的选择另称为已验证的原生字体实现。

本次没有闭合 CStatBar 填充条的完整 frame 和进度绘制。下方的孔洞数据仅用于交叉核对，不是填充条 native rect。

## 原图孔洞与当前红验

按已封存 ConsoleUI.fdf 的正确四 tile 映射重组原 RGBA，以 alpha=0 的独立连通区域得到：

| 原图区域 | 透明像素 bbox x,y,w,h | 证据类型 |
| --- | --- | --- |
| 头像孔洞 | `(435,970,144,168)` | 原贴图 alpha 区域 |
| health 条孔洞 | `(437,1146,140,22)` | 原贴图 alpha 区域 |
| mana 条孔洞 | `(437,1173,141,20)` | 原贴图 alpha 区域 |

`texture-apertures.json` 保留区域像素数、裁片范围与连通性；图像输入与解码摘要只读复用 `native-ui-layout/hud-tile-digests.json`。绿色框是 native portrait frame，蓝色／青色框是 health／mana 文本 frame；它们均由原生源常量计算，孔洞只用于交叉核对。

![原头像框与资源数字框](../../../.local/dota/validation/native-portrait-layout/images/portrait-native-geometry.png)

当前旧 World rect 按 canonical top-origin 换算为 `(331.2,920.4,160,230.4)`，相机比例 `160/230.4`。它与原生框的位置和宽高均不符。`regression-red.json` 绑定了主代理的 1280×960 回归截图与 1600×1200 生产截图摘要，并明确保存 `passed=false`。红色旧框与绿色原生框的对照图为 `images/portrait-old-versus-native.png`。

HUD 的四 tile 一比一源映射保持正确。另一个具体遮挡来自黑底：旧 `fillRect(0,910,1600,290)` 后只清空 `(331,900,169,252)`，导致实际头像孔洞 x500..579 仍留有黑色 underlay。修正时应让真实头像 viewport 透过这层黑底，再绘制原 FDF tile；不能把四 tile 压回旧位置来掩盖错位。

## Evidence 与复跑

主要新记录：

| 文件 | Evidence ID |
| --- | --- |
| `portrait-button-and-mask-class-binding.json` | `ev_ec3bc25c9b8768e08fc4a71627401f60a7b6b6f6086f3e05b3caf2fc17c91788` |
| `portrait-button-and-mask-constructors.json` | `ev_6b0e685d2bdfe5eee00f706130ef4c9b10a4d40c48b4acd082f46988bc04b189` |
| `portrait-game-ui-parent-and-rect.json` | `ev_09efa56dddadb89f0cbaf365c503faae4dfc3a2a406af4b54713389048d7b892` |
| `portrait-status-text-frames.json` | `ev_47d4d46d304c894ce47fcad922d189bd2e414f75017e2bc73afe94ee086f3dab` |
| `text-justification-setters-and-rejected-ctor.json` | `ev_526063df80711014ba14fda83788cf9486ae63e44e2f23bf950edc61d354b1fd` |

父屏幕复用 `native-ui-layout/console-frame-screen-anchor.json`（`ev_c5a70b661ee66fbc5b081e642ac27273a102f8730742d7f121c7e8978c483bfe`）、`console-frame-all-points.json`（`ev_a69864844dc92cc4b061921a38c31d76f578639d68d9d3c2bf09ac9d90b1c336`）和 frame 宽高 setter 的 `inventory-six-slot-native-layout.json`（`ev_31d6e9601787ed69312e5fff831b04d6efb421dbf488a6d325983606b24831d0`）。早期 CQuestItemList 候选已通过 RTTI 排除，不作为头像几何证明。

在仓库根目录执行：

```sh
python3 -B .local/dota/validation/native-portrait-layout/verify_geometry.py
```

该入口只写本验证目录，核对 Game.dll 摘要、实际 RTTI／构造／caller、原常量、整数化坐标、旧框红验、原 RGBA 摘要、PNG 往返与本页引用，保存 `geometry.json` 和对照图。新 REA JSON 的 `parameters.command` 保存独立复跑命令；重放时先显式创建本验证目录内的 config／cache／tmp，并设置 XDG_CONFIG_HOME、XDG_CACHE_HOME、TMPDIR 到这些子目录。

`geometry.json.verification.passed=true` 仅表示源几何检查通过。World／style／HUD 的实现与修正后生产浏览器验收由对应负责人执行，本页不代替该验收，也没有将当前半脸截图标成通过。
