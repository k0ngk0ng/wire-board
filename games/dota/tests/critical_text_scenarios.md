# 暴击与战斗飘字

## 可能失败的场景

- 误用菜单或浏览器字体、浏览器合成粗体、模糊光晕，或者换成黑色底板。验证原图 TextTagFont 与已有字体子集同源，检查已加载的字形、阴影方向、计算样式和缩放后截图。
- 原生暴击的颜色、上升速度、字号、高度或寿命与游戏数据不符。渲染器错误显示倍数、生命实际扣减、未取整的小数或没有感叹号。
- 剑圣、骷髅王、幻影刺客、混沌骑士、赏金猎人、酒仙等英雄分散触发，武器与英雄被动同时触发会重复。装备、召唤物、变身和特殊指令也必须沿同一路径显示。检查多级、重叠、负面效果与分裂。
- 只发出了攻击、取消前摇、普通攻击、致盲、闪避、高地落空、弹道被躲、空目标、无敌和二次攻击都可能误报。远程弹道尚在飞行时不能凭掷骰提前显示。致死一击要与金币各出现一次。检查攻击者移动、弹道飞行中重连、重演一致、不给操作包添加字段。
- 摄像机缩放、宽屏、手机、平板、视野、切换本地玩家、换局、第二次同步、过期与首次渐隐的边界。攻击者头顶显示原生伤害，幻影刺客窒息之刃沿用原图自定义的目标飘字，两者不能重复或混用。
- 沉默术士的智慧之刃、窃取智力增减缺少显示。薄葬倒计时出现两次或向敌人泄漏，巫妖的魔法值提示异常。原图要求目标可见的飘字不得暴露雾中单位。保留单人奖励、反补和旁观规则。

## 证据与复验

以用户提供的英文 6.83d、原生 1.26 客户端及其补丁资源为对照。原生伤害在 0x6f1a3590 乘以倍率，近战和远程分别在 0x6f1cc530、0x6f1cc770 处理攻击者坐标和整数值，0x6f19aa90 用 `%d!` 格式显示。UI/MiscData.txt 与 UI/MiscUI.txt 决定颜色、字号、速度与寿命。UI/War3skins.txt 的 TextTagFont 与 MasterFont 同源，使用已打包的字体数字子集。0x6f4e570b 到 0x6f4e5737 提供黑色阴影和两个方向的偏移。投影基于平台当前逻辑画面高度。以上为静态证据，未通过原版客户端逐帧测量。

从仓库根目录运行下列命令。对局测试保留攻击起手、命中、伤害、原始暴击值、显示文本和重演校验，浏览器检查真实点击、模拟触屏、位置、实际字体和可见性。详细结果和截图保存在 `.local/dota/validation/critical-65/`，原版证据在其中的 `native/`。

```sh
python3 -B games/dota/tests/critical_text_source_e2e.py --registered
node games/dota/tests/critical_text_match_e2e.mjs
python3 -B games/dota/tests/critical_text_browser.py --devices pc phone-landscape phone-portrait pad-landscape pad-portrait
python3 -B games/dota/tests/alchemist_source_e2e.py
node games/dota/tests/alchemist_audience_e2e.mjs
python3 -B games/dota/tests/alchemist_browser.py --devices pc phone-landscape pad-portrait
node games/dota/tests/evasion_e2e.mjs .local/dota/assets/combat.json
node games/dota/tests/uphill_match_e2e.mjs
node games/dota/tests/blind_match_e2e.mjs
node games/dota/tests/attack_passives_match_e2e.mjs
python3 -B games/dota/tests/full_roster_e2e.py
node games/dota/tests/unit_buffs_roster_e2e.mjs
node games/dota/tests/hero_progress_e2e.mjs
```
