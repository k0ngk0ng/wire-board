# 原地形波纹

对照为 Warcraft III 1.26.0.6401 的 Game.dll，SHA-256 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。以下为 REA/Rizin 静态指令与 Three.js 场景验收，不是原机运行观测。

拉席克 NP4 调用原 `TerrainDeformationRippleBJ`。原 Blizzard.j 把本次调用换算为 300ms、半径 300、深度 100、次数 1、空间波数 30、时间波数 1.5、初始半径比例 0、不限制正向起伏。伤害和眩晕有独立 350ms 延迟，不能把地形动画当成已经命中。

原 JASS 注册 `0x6f3d94da` 将 `TerrainDeformRipple` 绑定到 `0x6f3b3f00`，它经 `0x6f014060` 打包 `ripp` 参数。另一个注册表的 `0x6f71d9d0` 是通用空处理入口，不能据此认定没有实现。

`0x6f014060` 保留中心、半径、深度、初始半径比例和限制标记，将空间、时间波数分别乘以 `0x6f876608` 的 π 常量后存入 float 字段。该常量是 float32 π 扩展到 double。`0x6f013ed2` 为 `ripp` 注册真正的位移回调 `0x6f00d460`。

回调先计算顶点到中心的距离。设原半径为 R、初始比例为 s，查询结构的进度字段为 p，则当前作用半径为 `R*s + (R-R*s)*p`。超出该半径返回零；空间相位仍使用 `clamp(distance/R,0,1)`，并非除以当前作用半径。位移为负深度乘正弦相位，再乘 `1-p`。限制标记启用时只保留非正位移。查询结构另外一个时间字段参与时间相位；其生成与重复次数仍未完全追踪。

当前只处理本图所需的单次波纹，两个进度字段采用明确的归一化经过时间配置，并限制显示插值最多一个 50ms 规则帧。原生时钟、重复次数、顶点落地和单位随地形高度变化仍待原机校准。保留这些未知，不能把位移回调的静态证明扩大成整条原生动画管道已经完全相同。

渲染直接修改原地面网格的 Z 坐标；未新增圆盘、贴图或额外资源。按局部网格索引更新，结束及场景重置恢复原 Float32 顶点。原地形高度、导航、视野高度、UV、贴图编号与照明属性保持独立。实际裂地指令的浏览器验收记录包含同帧 GPU 差异、检查点恢复和 300ms 终点恢复，游玩资源下载为零。

完整 Evidence 保存在 `.local/dota/validation/terrain-ripple/native/`。关键记录：注册 `ev_6c78318844c47ab58ee70dda6b6191dd25bc38a5dd5cba612d3a0e7ecf15afac`，参数打包 `ev_f0d1ab5fd9876faa286be4ccc4843a57c8878a631056e2e93ed3a170452544b2`，回调注册 `ev_2e8dee0487883088acc4327a2a2ddab4b5ebcf875ac4c188b411318a3432970f`，位移函数 `ev_2a5960d32fdbff89d379508d3a0c3f767ad3961dd7f25908e012069e4f64d7a8`。复跑入口为 `python3 -B games/dota/tests/leshrac_source_e2e.py` 和 `python3 -B games/dota/tests/leshrac_browser.py`。
