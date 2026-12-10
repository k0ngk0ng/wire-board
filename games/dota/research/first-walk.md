# Sven 第一轮行走

2026-12-10，在 `feat/dota` 分支完成原版资源提取、Three.js 场景、Sven 选入泉水与行走。浏览器使用原版 MDX 网格和材质，骨骼旋转按原模型的 SQUAD 轨迹计算。场景含 120 个脚本静态单位和 5,198 个装饰对象，地形、悬崖、水纹与 NightElf HUD 均来自本图引用的原版资源。

## JASS 与路径依据

地图 JASS 的 `DC0[6]` 对应 `H001`。`JR2` 的选人创建与 `T52` 的英雄移位使用矩形 `O4=Rect(-7040,-6912,-6688,-6656)`，中心为 `(-6864,-6784)`。Sven 的基础移动速度为 295，单位碰撞半径为 24。

原始 `war3map.wpm` 的 512×512 通行网格没有包含全部树干。构建器从原版路径纹理叠加存活装饰和建筑的标志，保留原网格全部位，新增 49,164 个阻行格。运行时按 24 单位圆检查阻行矩形，用整数成本寻找路径。位置采用每世界单位 256 的定点整数，每规则步 50 ms。模板旋转取相对默认朝向的最近四分之一周，具体碰撞边界仍需原生走位回放。[路径构建](../build/pathing.py) · [行走规则](../shared/movement.mjs)

## 同步与字节

普通操作用二进制传输。公共头为 12 字节，包含操作、席位、保留位、序号和规则帧。移动另含两个 32 位整数坐标，共 20 字节。选择和停止为 12 字节。每秒的帧确认是 12 字节。浏览器先预测本人输入，再按服务器确定的帧重演，历史窗口有界。

初次连接或显式恢复时传检查点，检查点绑定通行地图 SHA-256。慢接收连接的缓冲有上限。双连接测试只靠操作与帧确认重演到相同坐标，常规状态快照数为 0。现阶段采用回环开发服务，同步规则与编解码器由浏览器和 Node 服务共用。[协议与重演](../web/synchronization.mjs) · [网络 E2E](../tests/network_e2e.mjs)

## 浏览器验收

桌面用原生鼠标点击酒馆、选出 Sven、右键行走和按 S 停止。横屏触控用 Chrome 的原生触摸事件在空地发令，再点停止。保留 960×480 的酒馆、出生和行走截图，以及 844×390 的触控截图。已确认场景没有未解析依赖，行走后新增素材网络请求为 0，帧中实际绘制了 Sven 的动态网格。

资源正文去重后为 17,802,848 B，包含当前场景所需的模型、贴图、字体、地图数据和合并通行图。其余场景入口和脚本单独计量，本轮开发脚本为 736,310 B。触控验收使用 Chrome 模拟，真机性能待测。操作到绘制响应的本次样本和消息长度见[验收记录](first-walk.json)。

```sh
node games/dota/tests/lint_e2e.mjs
node games/dota/build/lint.mjs
python3 -B games/dota/tests/assets_e2e.py
python3 -B games/dota/tests/pathing_e2e.py
node games/dota/tests/movement_e2e.mjs
node games/dota/tests/network_e2e.mjs
python3 -B games/dota/tests/browser_e2e.py
```

测试会在 `.local/dota/validation/` 下按用途生成结果。浏览器测试创建独立开发服务与浏览器目录，结束后关闭自己的进程并清理 profile。源码 lint 覆盖当前 DotA 的 Python、JavaScript、JASS、HTML 和 CSS，检查命名、目录、代码注释、资源载荷和即时游戏 WASM 禁用规则。
