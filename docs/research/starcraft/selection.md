# 原版选圈与状态条

当前候选修正选中单位的选圈、生命、护盾、能量和限时生命条，规则版本继续使用 `broodwar-1.16.1-turrets-stage-27`。这次是呈现修正，没有改变单位生命、寿命、命令、动画程序和八人协议。

103 类对象的状态条宽度、选圈编号与垂直偏移读取公开明文 UnitsDAT、FlingyDAT 和 SpritesDAT。十种选圈读取原始 GRP 图案，按单位世界中心绘制在身体下方。增强图像、炮塔偏移和完整图集尺寸不再改变这些锚点。

Windows 1.16.1 坦克运行截图提供独立对照：完整生命条为 52×5，位于单位中心左 26、下 29 像素；完整生命与本方选圈的已观测绿色为 `(36,152,36)`，分隔和边框为 `(8,8,8)`。原始截图、主体定位和选圈像素计数保留在 `.local/starcraft/research/graphics/native-tank/`，没有用本地实现的几何自证原版一致。

生命向上取整到整点后计算百分比，护盾和能量向下取整。状态条保留三像素分段、33／66 颜色边界和附加条位置。只有所属席位能看见能量和限时生命；旁观者不能把中立所有者视为自己。未选中、死亡、隐藏、运输中和不可选择对象不保留状态条。

| 可重复入口 | 已通过范围 | 结果目录 |
| --- | --- | --- |
| `node games/starcraft/tests/selection-assets-e2e.mjs` | 103 类对象映射、十种独立选圈解码、三类变造输入拒绝 | `validation/selection/assets.json` |
| `node games/starcraft/tests/selection-e2e.mjs` | 十组整数边界、锚点、护盾、能量隐私、寿命和隐藏对象检查 | `validation/selection/rules.json` |
| `node games/starcraft/tests/selection-browser-e2e.mjs` | 两种画面、五种视区的 30 条真实输入流程及完整状态条像素对照，桌面包含 DPR 2 | `validation/selection/browser/` |
| `node games/starcraft/tests/selection-meters-browser-e2e.mjs` | 16 条本方能量、敌方隐私、幻象与巢虫附加条流程 | `validation/selection/meters-browser/` |
| `node games/starcraft/tests/selection-circle-browser-e2e.mjs` | 24 条原始选圈像素、身体遮挡与世界锚点流程 | `validation/selection/circle-browser/` |
| `node games/starcraft/tests/animation-browser-e2e.mjs --selection` | 八条持续动画与身体像素回归 | `validation/selection/animation-browser/` |
| `node games/starcraft/tests/turret-browser-e2e.mjs --selection` | 24 条独立炮塔、队色和点击回归 | `validation/selection/turret-browser/` |

结果路径相对于 `.local/starcraft/`。失败场景及实现前失败日志分别保留在 `games/starcraft/tests/selection-scenarios.md` 和 `validation/selection/red/`。浏览器触屏是 CDP 信任事件模拟，不是实体设备记录。

本阶段也重新执行 Big Game Hunters 八席规则、八账号平台和五视区浏览器流程，覆盖第八席命令、主机接替、同盟结算、经济隔离及就绪后零素材下载，详见[经典地图](classic-maps.md)。Lost Temple 仍明确标为 iCCup 2.4、四个原始出生点；没有为八人改写经典地形。

完整原版状态条调色表仍未取得。公开全黑 PCX 是合成测试输入，已显式拒绝作为原版调色证据；绿色和边框之外的颜色没有标记为原版像素已验证。公开 1.17 研究只作为算法旁证，不冒充 1.16.1 实机结果。

另一次正常 Windows 菜单观察没有补齐其他颜色，未据此扩大结论。原版已正常退出，临时角色通过原版界面删除；一次性任务、观察目录和此次生成的回放均已清理，11 个原安装文件摘要保持不变。原始取回证据与清理结果在 `.local/starcraft/research/ui-selection/native-run/second/cleanup-evidence.json`、`cleanup-final.json`。完整动画、原版命中与尺寸通行、正式网络和生产发布继续跟随[完整交付核对](delivery-plan.md)。
