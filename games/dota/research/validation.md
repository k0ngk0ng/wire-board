# DotA 6.83d 原版实机记录

2026-12-08，用 Windows 安装中的原版 `War3.exe` 和 `Game.dll` 在隔离 Wine 环境运行已核对 SHA-256 的经典地图。玩家通过近卫力量酒馆选出 Sven，1 级界面显示 587 点生命、182 点魔法。开局、选中酒馆和英雄面板的画面位于 `.local/dota/validation/native/original/`。[引擎与原图身份](validation.json)

第一版观察副本保留其余 1,297 个地图成员，在 JASS 中加入场景控制与原生事件记录。55 条事件包含 Sven 正补与反补、Sniper 主动取消暗杀与第二次施法命中。原版记录的伤害为 266.25 点，从开始瞄准到生效相隔 20 个标称 100 ms 的采样步。购鞋时金钱从 1,000 变为 550，但 Sven 此前已阵亡，无法据此确认活体英雄收货。完整轨迹保存在 `.local/dota/validation/native/run1/DotALaneTrace.pld`。

原版验证已暂停。第二版在第 10 步留下检查点，第二距离施法、高低地换位和购鞋入包均待复核。副本构建和观测命令见[原生观测说明](native/scenarios.md)，Sven、Sniper、装备及中路兵线的静态数据见[地图字段](lane-data.json)。
