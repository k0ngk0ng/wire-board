# 建筑施工画面

当前实现补齐三族建筑的阶段主图像。规则为独立实现，施工阶段根据当前规则的剩余时间推进；尚未验证与原版逐帧等价。

| 种族 | 当前画面 | 图集 |
| --- | --- | --- |
| 人族 | 小、中、大型支架及建筑接近完成的主体程序 | terran-small、terran-medium、terran-large 与既有主体 |
| 虫族 | 初始变异、小中大变异循环及接近完成的主体程序 | zerg-small、zerg-medium、zerg-large 与既有主体 |
| 神族 | 原始211号图像程序的折跃主图像 | protoss-warp |

`web/construction.mjs` 只读取建筑类型、剩余时间和图像程序，不改写规则世界。阶段状态使用有界私有缓存，普通确认世界更换对象引用时继续使用同一建筑身份。取消或完工后恢复正常主体。绘制与点击命中采用同一份当前图集、帧和偏移；工人遮挡验收也读取施工图像身份，不能把成品图集当作施工图集。

虫族施工消耗工蜂时，原工蜂的选择转到对应建筑；已开工建筑取消后，选择转回同一ID的恢复工蜂。摧毁建筑不恢复工蜂。世界和控制台共用默认视区倍率，玩家相对缩放在居中、视口改变和旋转后保持。

## 来源与编译

来源和逐文件摘要固定在 `games/starcraft/build/construction-inputs.json`：

- 公开明文 GRP：msikma/bwmapgfx，提交 `997130ec718841ef74e0aafe29a193aa66bec975`。
- 已解码建筑 PNG：raydogg779/StarCraft，tree `e226434577e28b4f051c55f084f6f624a9e8de98`。
- 程序、原始建筑图像编号、地形调色板和队色沿用已登记数据。

离线编译器 `build/construction_graphics.py` 校验来源摘要、PNG格式与CRC、裁切边界、调色和输出摘要。截断的旧ZergBuilding.png未作为输入。编译不读取原版归档、不启动原版，也不提取进程内存。

运行交付新增16份输入，包含七套主图和队色、运行索引及校验清单；五份来源只用于独立资产验收。21份输入共748136字节，登记在 `build/runtime-inputs.json` 和全局资源表。普通CI依然只恢复GitHub资源缓存，正文下载预算为0；缓存缺失直接失败。

## 验证

| 命令 | 结果范围 |
| --- | --- |
| `node games/starcraft/tests/construction-assets-e2e.mjs` | 51种建筑的全部施工帧索引、七套图集、完成退出、规则读取不变，以及来源、裁切和路径损坏拒绝 |
| `node games/starcraft/tests/construction-browser-e2e.mjs` | 三族在桌面、390px手机和Pad的真实鼠标／触摸建造，四个阶段的实际画布像素与截图；三端虫族取消、原工蜂选择和继续移动 |
| `node games/starcraft/tests/presentation-browser-e2e.mjs` | 七种视区、世界与HUD默认同倍率、可见生产进度条、鼠标缩放与双指缩放后居中和旋转保持 |
| `node games/starcraft/build/check-ci.mjs --frontend-only` | 当前39项前端门禁，保留普通认证房间与八席对局；千单位压力仍按用户要求延期观测 |

可重复执行结果位于 `.local/starcraft/validation/construction/` 与 `.local/starcraft/validation/start-hud/presentation/`。画布比对保留95%的源图像素匹配门槛；指令反馈消失后采样，排除其他单位遮挡和队色，源纹素边界按4096倍率量化。首次采样错误与修正后的结果分别保留。设备为浏览器触控模拟，未记为物理真机。

## 当前差距

完整子图像、阴影与神族收尾材质仍未还原。已解码复合图存在量化和锚点差异；当前阶段按本实现的剩余时间映射，原版生命阈值、订单状态及完成时钟尚未等价。所有清单明确保留 `originalFrameParityVerified: false`，这些检查不等于完整原版模拟验收。
