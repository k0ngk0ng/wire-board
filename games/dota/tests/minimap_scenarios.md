# 小地图完整地形、薄雾与真实视区验收

先失败场景与真实浏览器红E2E，再实现独立模块。只读原`war3mapmap.blp`、原迷雾与真实相机；不重画地形，不改规则、共享构建、主资源或其他文件负责人的代码。

- 原BLP缺失、摘要不符或只画已探区域必须失败；选人和对局均应始终保留整张原地形，不因无视野变成黑块。
- 原`FoggedTerrain`/`BlackMaskedTerrain`ARGB与`maskedAreasPartiallyVisible`保持来源，薄雾alpha上限32/64明确为本次用户要求的preview profile，不能称为原机像素值。可见处无遮罩，不可见处的原地形亮度保留至少7400 basis points；四象限都必须有可辨地形。
- 地形可见不等于敌人可见：未知敌军、隐身、Aloc不得泄漏；保留原队友/敌人颜色和Phantom Assassin minimapHiddenForEnemies的观察者差异。
- 视区来自真实主相机的当前projection/world矩阵与地形投射。不能使用固定框、只围英雄或把整个含HUD画布当战场。
- 原1600×1200等比逻辑保持；原HUD实际alpha及固定HUD DOM遮挡须排除。边界在有效帧内侧取样，避免`groundAt(1600,0)`等右边界被拒绝使边框消失。
- 把原屏幕边界投到世界再用真实相机投回，整数fixed256屏幕误差上限1024，即4逻辑像素；HUD边界样点不得位于原HUD有alpha的像素内。对低地、高地、非整比例窗口、letterbox分别记录。
- 缩放后视区面积应变化，移屏后中心随世界移动，北向y必须正确翻转；尺寸变化在4:3等比逻辑下可保持世界范围，但须重算并对齐实际变换后的窗口，不能套设备假框。
- 地图边缘部分视区应裁剪到地图内，不能放弃整个边框、连出画布或画固定替代矩形。
- PC原鼠标连续拖小地图、真实CDP触屏touchStart/move/end/cancel均须连续定位镜头，松开/取消后移指不再拖镜头，不发送单位指令。小地图输入与本模块绘制独立，不写client/input。
- 纯绘制/inspect不改Match checksum或可见/已探状态，不触发网络。启动完成后清空并扩容resourceTiming，游玩请求和下载量必须为0。
- 记录同一场景60次小地图独立绘制耗时，冻结平均3000us预算；原HUD遮罩/投影可缓存，不能每帧反复读取整张HUD像素或重载原图。
- 沿河连续移屏，逐帧以独立视锥筛选对照所有原始静态模型的实例顺序、变换和可见数量。剔除所有实例、恢复遮挡树木、同一位置重复刷新时不允许残影或重复上传未变化的矩阵。已绘制视野在单纯移屏时不得重复扫描 65,536 格，切换阵营或恢复检查点后必须刷新。小地图边框仍逐帧跟随镜头，地图内容与规则校验保持一致。
- 封存原baseline红截图、原图对照、薄雾四象限像素、边框同帧隐藏差分、真实投影回验、PC/手机/Pad截图及源码摘要。只把独立Three.js原图浏览器夹具作为本项范围，不冒充原版WC3运行或全平台发布。

入口：`PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/minimap_browser.py`。产物写`.local/dota/validation/minimap/`。`battlefield.mjs`由Dragon接线，`client/input/targeting`由Bane负责，模块仅新增`web/minimap.mjs`。
