# 复活特效

复跑 `python3 -B games/dota/tests/respawn_source_e2e.py` 和 `python3 -B games/dota/tests/level_up_browser.py --label final --devices pc`。结果分别写入 `.local/dota/validation/respawn/` 与 `.local/dota/validation/level-up/browser/final/`。

- 核对英文地图 I5O、BG2、SQ2 中 ReviveHeroLoc 的特效标志，以及 1.26 的 Arev 与 Aque 的 Targetart 列表、单位种族、原始动画时长、材质、音频和加载清单。防止把升级、牧师群体复活或恶魔复活用于普通英雄。
- 让敌方英雄实际击杀本方英雄，走过完整死亡计时。检查镜头回泉水的同一帧出现原图复活模型、位置和可见像素，复活仅播放一次，买活沿用同一入口。死亡、重连或无视野不能重播。肉山盾原地复生另走自身的效果。
