# 原武器目标与弹跳

对照为经典 6.83d 地图及 Warcraft III 1.26 原表，地图 SHA-256 为 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`。原资源经 REA 读取，目标、数值和字段存在性由 UnitWeapons／UnitData 建立；以下规则验证没有执行原生比赛。

单位按实际启用的武器编号读取 `targsN`。普通武器准入现在区分敌友、英雄／非英雄、原 ground／air／structure／ward 等目标类别，以及有机／机械限制。原 UnitData 已声明 ground／air 时，模型高度或移动表现不改变该声明。未声明目标字段的旧定义保留原有行为；尚未完成全部原生目标矩阵。

死亡守卫的 o000／o001 使用普通 missile，o00A／o00X 使用 mbounce。四者均为敌方英雄目标、chaos 攻击、700 射程、225 发射高度、1000 原弹速及 SerpentWardMissile。原表不含 `cool1`、`damageLoss1`；保留其缺失状态，不能把缺失字段描述成已验证的原生零值。UnitData 的 death 为 10 秒，与模型死亡序列长度分别保存。

mbounce 读取 `targCountN`、`FareaN`、`splashTargsN`、`damageLossN`。o00A／o00X 的目标总数为 2／5，范围 650。当前独立规则采用包含首目标、最近可见合法目标、同距离按单位 ID、已命中者不重访的配置；缺失衰减字段时暂保留全部伤害，落空停止该链。原枚举、重访、落空、碰撞半径、缺失值默认及实际攻击时序仍需原生核对。

每次弹跳通过共用 `launchAttackBounce` 排入真正的 attack 弹道，从上一命中位置出发，沿用原模型、速度和高度，进入普通护甲、伤害、死亡和主人归属流程。每条弹道独立保存访问集合，次级命中不重复触发仅限主攻击的效果；新命令仍为普通 20 字节单位攻击。

复跑入口：

```sh
python3 -B games/dota/tests/native_weapon_source_e2e.py
node games/dota/tests/native_weapon_e2e.mjs
python3 -B games/dota/tests/toggle_presentation_browser.py
```

前两项保存十种原定义和九组实际对局流程，覆盖两／五目标、护甲、650 定点边界、落空、合法目标、独立并发、死亡归属和检查点。第三项使用明确的测试展示回调，在实际 Sven HUD 上验证原 BLP、格位、快捷键、同槽位点击和开关签名；它不能代替巫医的真实开关及原生时序验收。
