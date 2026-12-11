# 新注册六名英雄的浏览器技能验收

入口为 `python3 -B games/dota/tests/registered_hero_effects_browser.py`。先在工作区准备完整原版素材和候选 combat.json。结果写入 `.local/dota/validation/roster-thirty-seven/browser-effects/`。

| 英雄 | 操作 | 必须观察到的结果 |
| --- | --- | --- |
| Queen of Pain | 从酒馆选择，学习并对敌下达 Shadow Strike | 原生飞刀与目标毒镖状态分别有可见像素，减速和初始伤害生效 |
| Sand King | 学习并对地点下达 Burrowstrike | 原版穿刺特效可见，敌方落地后受伤并眩晕 |
| Tidehunter | 学习并对敌下达 Gush | 水元素投射物可见，弹道命中后目标减速并获得护甲减益 |
| Venomancer | 学习并向前方下达 Venomous Gale | 原版飞行毒雾穿过敌人，目标有持续原版效果和减速 |
| Silencer | 学习并释放 Global Silence | 不指定目标生效，敌方获得沉默，原版沉默模型跟随目标 |
| Earthshaker | 学习并对地点下达 Fissure | 实际法术命中并眩晕敌人，生成 24 个原版 B000 裂缝段，读取战场像素证明其可见 |

失败场景包括未注册、酒馆或法术格错误、无效目标、坐标映射错误、冷却遮罩失效、错用模型、模型未参与实际像素、状态未命中、检查点丢失、恢复重播，以及以鼠标事件冒充触屏。每条用例都经过真实客户端选择、学习和指令编码。使用 PC 与手机、Pad 原生 CDP 触屏输入，包含实际普通攻击命令。场景只安排等级、初始资源、单位位置、50 毫秒规则时钟及代替网络的指令回送。验证恢复后继续与原轨迹同帧校验，测试场景独立于原生 Warcraft III 运行与正式房间。

Earthshaker 另验收强化图腾的原武器挂点。场景在可见位置放置规则数据支持的 I00K 道具，鼠标右键或触屏拾取，检查头顶双倍伤害效果及源模型像素；自然神符生成器保持关闭。裂缝验收分别比对规则创建的 24 段和当前阵营可见段的渲染 ID。

使用 `--heroes earthshaker sandKing --devices pc` 可对比 Fissure 的 BSTN 与 Burrowstrike 的 BPSE 在目标头顶的实际像素。`--powerup-only --devices pc` 可独立复跑图腾与 I00K 的拾取流程。恢复比对覆盖原始状态与重新创建的 Match 在恢复当帧及随后五帧的完整检查点 SHA-256，并核对持续特效的原模型、对象和挂点。

在三个视区用真实鼠标左键检查地面 I00K 卡片，其原名、描述与候选 PowerUp 定义一致；核对已选道具 ID，随后重新选中英雄。PC 右键拾取，手机、Pad 使用真实 CDP 触屏轻点拾取。报告标明地面检查的鼠标输入，触屏轻点道具遵循游戏直接拾取的语义。
