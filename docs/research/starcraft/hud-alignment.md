# 命令图案居中修正

用户指出右下角命令图案偏在按钮左上角。原有验收只核对按钮与画布矩形，没有检查画布中的可见图案，因而未发现偏移。

对照了[经典画面截图](https://www.lowyat.net/wp-content/uploads/2016/08/Starcraft-Screenshot.jpg)与[维基百科的经典控制界面](https://en.wikipedia.org/wiki/File:Zerg_colony_(StarCraft).png)：图案位于框内中央。两张网络截图的具体主程序版本未核验，只用于经典界面外观对照；布局与原始资源仍取已固定摘要的 1.16.1 样本。

`unit\cmdbtns\cmdicons.grp` 的全局画布为 36×34，390 个帧的实际尺寸各不相同。移动图案为 27×28，基础建造图案为 22×20，原始帧头偏移均为 (0,0)。提取器原先直接保留该偏移，导致图案贴在画布左上角。现在仅对命令图集按声明的帧宽高居中，整数偏移向下取整；不缩放图案，不改动三族按钮框位置与触屏命中区，也不改变单位线框图集。生成的 `hud.json` 同时保存原始帧矩形与绘制矩形。

先扩展素材检查与浏览器 E2E，再修改提取器。旧实现分别报告可见边界 (0,0,32,31) 与 (0,0,27,28)，独立期望分别为 (2,1,32,31) 与 (4,3,27,28)。修正后的素材检查覆盖 17 个固定尺寸图案；浏览器直接读取已绘制画布的 alpha 像素边界，覆盖三族、五种视区和建造页，保留实际截图。原始与新图集的全部 390 帧另逐像素比较，确认仅发生平移，图案尺寸、颜色与透明像素均未改变。

可重复执行：

```sh
python3 -B games/starcraft/build/extract_assets.py
node games/starcraft/tests/assets-e2e.mjs
node games/starcraft/tests/hud-assets-e2e.mjs
node games/starcraft/tests/hud-e2e.mjs
```

当前结果保存在 `.local/starcraft/validation/hud-assets.json` 与 `.local/starcraft/validation/hud/result.json`。修改前失败结果、图集、原版截图裁切、前后对照图及摘要保存在 `.local/starcraft/research/hud-alignment/`；网络来源与图片摘要保存在 `.local/starcraft/reference/hud/`。`before-after-terran.png` 左侧为修正前，右侧为修正后。这次验证不代表原版程序运行对照、真机触屏或完整游戏上线验收。
