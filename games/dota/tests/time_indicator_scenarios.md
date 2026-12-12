# 原版昼夜时钟

使用 `node games/dota/tests/time_indicator_browser.mjs` 在已提取的本地素材上运行。测试包含真正的 HUD、Three.js、地图导航和 DotaMatch。服务器只提供 HUD 所需的原文件。以受控帧设置时间和强制午夜，不代替暗夜魔王实际施法或原机比图。产物写入 `.local/dota/validation/time-indicator/`。

| 风险 | 检查 |
| --- | --- |
| 缺少原模型或图层未输出 | 核对原 NightElfUI-TimeIndicator 的摘要、两条序列、六张纹理、13 组网格及最终画布像素。 |
| 太阳与月亮反转 | 取 06、12、18、00 时以及日落和午夜的相邻帧。比较中心与时钟边框像素并核对原动画相位。 |
| 重叠或恢复时钟出错 | 从日落前使用强制午夜，检查最后有效帧、到期帧和下一帧。冻结时太阳时刻保持为零，对局经过时间继续。普通日夜使用 Stand，强制午夜使用 Stand Alternate。 |
| 残影、其他 HUD 内容受损 | 同一时刻反复绘制应得到同一像素摘要。前进、回退和恢复后检查静态区域和时钟之外的像素。 |
| 原版叠加发光贴图写入全黑不透明底色 | 在时钟底部边框之外采样透明度和 RGB，不允许不透明黑块遮挡战场。停钟时的全图层像素不变，不重绘静止画面。 |
| 布局错位或多建 WebGL 上下文 | 共用自动施法和冷却渲染器。检查 1600×1200、320×568 和 1024×768 等比缩放后原版时钟与文字无重叠。释放后检查共享资源生命周期。 |

Game.dll 1.26.0.6401 的静态证据保存在上述产物目录。构造入口 `0x6f36bf42` 读取 TimeOfDayIndicator，注册回调并读取 DayHours 和 ScaledAnimTime。回调 `0x6f3659a0` 取实际时刻，先除以 24，再乘以 60。AIct 在安装和到期时通过 `0x6f332890` 分别传入 1 和 0，随后经 `0x6f33c770` 设置 `+0x1b4`。动画分派 `0x6f33c6f0` 根据该标志选择两项标签 2、4 或单项 2。原模型只有两种待机序列，故将双标签映射为 Stand Alternate。这个对应关系是静态分析推断。

| 记录 | REA Evidence |
| --- | --- |
| clock-init | `ev_f13041d18411a3c8f838570fa5a5f058fc904a45849b57b4a5cf840e2e467a39` |
| clock-update | `ev_0f7258f774dd6e5c9a5eae00c4baa90363ff34d0bd0316d01416af13c819560a` |
| clock-read | `ev_c1c39a0f0ad6f386b6425dc579581e8d7d936a5def07fbb0eb80cdcbdf879552` |
| night-stalker/clock-install | `ev_8449cc33c02b80b9f0aa72f04cdf7eb8086b2ed68b5f848e02e899f0d8d50b80` |
| clock-pause | `ev_2007dcbe08d31e185ddbd7f2af0e9748a5bdc68de5b92febfd32ea5789407161` |
| clock-transition | `ev_d93887656cb43f480f664429e0ee283b88601f203010f7f11bc6ec1012e15bf4` |
