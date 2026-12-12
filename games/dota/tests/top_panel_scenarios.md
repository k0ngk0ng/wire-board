# DotA 6.83d 顶栏

本地复验先运行 `python3 -B games/dota/tests/top_panel_source_e2e.py`，再运行 `node games/dota/tests/top_panel_match_e2e.mjs --candidate`。完成主包注册后去掉 `--candidate` 验证正式资源。结果写在仓库内 `.local/dota/validation/top-panel/`。

已有原机截图时运行 `python3 -B games/dota/tests/top_panel_reference_e2e.py` 比对图标中心、数值右缘、版本和计分条的纵向中心。主包和 HUD 接入后运行 `python3 -B games/dota/tests/top_panel_browser.py`，验证鼠标、仿真触控、计分板展开与折叠，按视口保存截图及操作记录。

## 对照和失败场景

- 读取用户提供的英文地图。核对 War3Patch 和 War3xLocal 的 ResourceBar、Multiboard、War3skins 与地图自定义皮肤的优先级。误用木材、人口、维护费或错误字体会破坏右上角的原版外观。使用原始 BLP 与字体字形，禁止取截图像素生成运行时素材。
- 对照原机 1920×1080 的 `original-map-first-hud.png` 和 `runtime-live-spawncreeps-open.png`。前者右上金币 4375、分钟 0、秒数 14、版本 v6.83d。后者分钟 2、秒数 45，第二行出现可展开的个人计分条。校验四个栏位在 1600×1200 逻辑坐标中的锚点和字体，不能覆盖中央昼夜盘、复用旧左侧时间显示或添加自制按钮。
- 校验 U51 在选人前的半秒采样和初始倒数，IU2 的读秒与发兵起点。验证 59 秒到 1 分钟、第 1 秒、第 10 秒、长局和重连，区分太阳时钟与对局时间，不能自动补零秒或显示冒号。
- 计分条按 PXO 读取本玩家击杀、死亡、助攻、正补、反补与可靠金。测试 5 对 5 不同席位、死亡倒计时、观看者、隐藏敌方金钱和技能冷却、缺失或清零的统计、折叠展开、重置与用户原版按钮贴图。不能以首两个席位冒充两方比分。
- 检查受限资源集、图标未加载、字体异步就绪、错误对象或缺失版本字段、图集单位误换算、重复绘制、重进后残留上一局显示和销毁后的交互回调。测试应保存原机参考图的摘要与实际运行的原始资源摘要，单独记录未执行的浏览器或原生验收。
