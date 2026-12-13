# 英雄验收索引

运行 `python3 -B games/dota/tests/full_roster_e2e.py` 和 `node games/dota/tests/unit_buffs_roster_e2e.mjs`，再运行 `node games/dota/tests/hero_progress_e2e.mjs`。结果在 `.local/dota/validation/full-roster/progress.json`。每轮以当前战斗数据、技能注册表和真实对局报告核对英雄索引。

- 防止旧版预览的英雄数、内部代号或技能栏顺序被当成当前配置。用英雄类型 ID 关联 112 个原图单位和当前注册表，按四个真实命令格核对技能顺序，尤其要区分深渊领主学习列表与面板顺序。
- 拒绝缺席、重复、引用了旧战斗数据或只运行部分用例的报告。逐项校验脚本和实际日志的 SHA-256。斯温与火枪手另有双英雄对局和扩展用例，不能把这些列为另外两名英雄。
- 448 个技能槽的样本仅代表各选定场景下接受的命令。被动槽会下达普通攻击。未逐项对照原机时不能根据这批计数标记完整还原或具备发布条件。
