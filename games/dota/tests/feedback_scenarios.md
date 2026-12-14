# 对局反馈回归

先检查原图字段、资源和触发器，再通过同一套对局、操作包和检查点验证以下失败场景。

- 药膏、净化药水和魔瓶会恢复数值却没有附着物。给队友使用可能挂在施法者身上，重连后消失或叠加。零伤害可能误打断。死亡、打断和自然结束可能残留状态或多跳，最后一跳丢失或死亡后回血。未计入校验可能掩盖失步。
- 首杀只发声音和金钱。单人和军团多人分金可能显示错误名字、颜色和金额，双方或观战缺字，被其他操作提示覆盖，断线后重播，十秒后不消失。平台按实际席位传入双方公开昵称。核对换边后昵称和阵营颜色，用户名须按纯文本呈现。
- 近战和远程兵在强制索敌期内错误转火，期满后无限追击。野怪被近处单位攻击仍追逐走远目标。塔抢换仍可打的当前目标，目标死亡时忽略有攻击动作的英雄，或选中已经撤走、隐身、尚未进入射程的英雄。保留前摇、强制指令、路点和营地回巢。
- 电脑出兵后越塔追人，没兵也独自进塔。兵线耗尽、被塔锁定或前一攻击尚在起手时不撤，撤退期间反复取消。追逐打不过的敌人，没考虑血量、等级、伤害、护甲、人数、己方支援。另一风险是过度保守，放弃安全收割、有人承伤的推进和终局。敌人私有技能冷却、隐身或迷雾敌人不可影响决策，重连后操作须一致，不能改变战斗状态或增加同步字段。

## 来源与边界

GetDota 首页与 AI 页本次请求均返回 HTTP 522。参考用户提供的英文版地图 `DotA v6.83dAI PMV 1.42 EN.w3x`。读取 A87 的低血和低魔条件、AF7 的残血目标判断、E8G 的受塔攻击处理、DSG 的建筑附近支援人数、GZG 的治疗状态和 D8G 的求援。只把这些判据用于独立的电脑策略。敌我战力估计、接近路线和撤退时机是平台实现的近似，未引入 AI 图的经济和战斗规则。

正式地图的 CV2、CX2、CH2、CA2 和 CE2 提供军团保护触发与释放条件。普通索敌参考原图 UnitWeapons。塔丢失目标后的分组优先级另参考早期社区的[塔目标顺序](https://gaming.stackexchange.com/a/73236)和[切换条件](https://gaming.stackexchange.com/a/197777)。两份问答讨论的是 DotA 2，不能证明 Warcraft III 1.26 每一帧的行为。首杀检查 BIO、UM1、QRI、QTI 与原图字符串。恢复道具从原始 AIrg 状态获取模型和挂点。

## 本地复验

在仓库根目录运行以下命令。对照组需要本地保留 v1.86.1 对应提交。两组使用同一份本地地图数据、战斗规则、选人和操作间隔。每组进行三场 12000 帧的加速对线，每场覆盖 10 分钟游戏时间。统计英雄死亡时击杀者为塔的次数、塔弹道到达英雄的次数和摧毁的塔数。每次对照仅更换房主调用的电脑决策函数。另跑双人和十人对局到摧毁遗迹。

```sh
python3 -B games/dota/tests/opponent_source_e2e.py
node games/dota/tests/opponent_safety_e2e.mjs
node games/dota/tests/opponent_lane_e2e.mjs --previous-policy
node games/dota/tests/opponent_lane_e2e.mjs
node games/dota/tests/retarget_match_e2e.mjs
node games/dota/tests/lane_aggro_match_e2e.mjs
node games/dota/tests/neutral_guard_match_e2e.mjs
python3 -B games/dota/tests/unit_buffs_source_e2e.py
python3 -B games/dota/tests/kill_announcement_source_e2e.py --registered
node games/dota/tests/feedback_match_e2e.mjs
python3 -B games/dota/tests/feedback_browser.py --devices pc phone-landscape phone-portrait pad-landscape pad-portrait
node games/dota/tests/browser_host_victory_e2e.mjs
node games/dota/tests/platform_scene_e2e.mjs
python3 -B games/dota/tests/platform_duel_browser.py
```

本轮专项结果与截图保存在 `.local/dota/validation/feedback-64/`。其中 `ai/` 为决策和两组对线记录，`retarget/` 为兵塔与野怪，`regen/` 为状态和一血。浏览器测试使用 Chromium 的触屏输入模拟。另见[攻击装备](attack_passives_scenarios.md)、[目标操作与商店](interface_targeting_scenarios.md)。
