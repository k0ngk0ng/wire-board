# Windrunner 6.83d 验收场景

测试与失败场景先于实现。认证地图和 JASS 摘要固定，原对象、原始指令、模型、BLP、SND 与脚本均可追溯。source/hooks/actual 通过不等于原机运行验收，nativeRuntimeObserved 保持 false。

## 对象与失败场景

- N0EG Alleria，四学习槽 A12J/A12K/A14I/A12P，原 SylvanusWindrunner、ArrowMissile、24 碰撞、600 射程、1500ms BAT、400ms 攻击点和原酒馆按钮。不能使用旧版同名技能或现代 Dota 2 参数。
- 所有普通操作不超过20B，英雄编号通过 heroes.indexOf("windrunner") 查找。主人 actor、单位所属 ownerActor、近卫/天灾 team 分开；同阵营第二真人的施法、伤害归属、视野和恢复必须保留。
- 原资料缺失、条件不匹配、资源缺失时 source 验收失败。业务边界使用整数 fixed256、微秒和 basis points，浮点角度在比较前量化为整数微度；声明取整和原生浮点/枚举顺序未观测边界。
- 验证入口先创建自己目录中的原图读取缓存；公共认证缓存只读，缺失、半写或摘要错误不能污染结果，改在私有缓存重新认证。地图摘要错误必须失败，不能退回其他地图。

## Shackleshot

- A12J 原 organic 地空敌方/中立目标过滤；友军、机械、ward、结构、无敌、魔免、死亡、隐藏/不可见和 Locust 拒绝。主目标费用90/100/110/120、12s冷却、800射程和原0.3s额外Cast字段。
- C04 无论 NNI 是否阻挡都创建 h077 ColdArrow。每33000us先向当前位置移动50，再以严格小于45判断；被绑定目标死亡立即杀箭，施法者死亡仍追踪，script箭不因disjoint自动消失。
- BT4 按施法原点至当前主目标的未环绕角度，候选方向从移动后的箭位置计算；600单位范围、严格小于26度、选最小角差，平角次序声明为稳定ID。CE1排除魔免、A04R、结构、死亡和不在CI1例外的远古，但不额外排除隐藏、机械或空军。
- BN4 从箭位置550半宽矩形扫描原生命严格大于1HP的树（大于100生命百分之一单位），严格小于21度；单位优先于树，树只在无单位时使用。覆盖角度相等及相邻整数、范围边界、矩形角落、死树、非RJI树、角度跨正负180度未环绕。
- 原 e00E 对目标施放 A12I AHtb：无绑定750ms，绑定1500/2250/3000/3750ms，0伤害、空弹道、BPSE原头顶状态；机械次目标可以先被脚本选中但原 organic stun拒绝。原 MFPB连接静态施法时坐标，蓝色[0.5,0.5,1,1]、连接寿命1000/1750/2500/3250ms，与眩晕持续时间不同。
- Roshan或被阻挡不产生晕和连接；移动目标、免疫变化、死亡、魔法阻挡、buff、重复施法与逐帧检查点均覆盖。

## Powershot

- A12K 原 ANcl 地点指令，90/100/110/120魔法、9s、2600射程。CHANNEL存原目标点与时钟，EFFECT后才允许ENDCAST发箭；合法stop、移动、施法、物品、stun和死亡结束channel，未生效取消不发箭。
- 蓄力 min(经过时间,1s)，120/200/280/360最大伤害；ENDCAST读取当前技能等级与施法者当前位置，原目标点决定方向。覆盖0/相邻50ms/1000ms/超时、学习变化、checkpoint恢复、施法者死亡后箭继续。
- h078 BallistaMissile65高度、0.8缩放、400飞行视野。每20000us移动60乘0.9^已命中单位数乘0.99^已毁树数，43次后死亡；前两次扫描75半径，此后150，位置按PTI/PUI限制在原可玩边界内缩50。
- 每次先按UPI的75半宽正方形摧毁RJI树并累计，再按CA1枚举单位；每个新目标的伤害和以后箭速都乘0.9，树每棵乘0.99。一次只命中一次，魔免仍占衰减次数，Bcyc目标不计数；结构、A04R、死亡、友军及非例外远古排除，机械/隐藏/空军不能凭空排除。
- 伤害保留真正h078代理来源及ownerActor并用主英雄领取奖励。只用原Tornado脉冲和原箭，不画自制风线。保留原代理死亡、视觉death序列、视野移除与连续重演。

## Windrunner

- A14I无目标、100魔法、15s；BOOK依次A135/A12O/A134/A139，含A12M50%移动、ACes100%闪避和A133/A131/A132/A13A的300范围8/16/24/30%敌方减速。
- AH1恰在3/4/5/6秒移除book；BY4每100ms先产生原Tornado地面脉冲，再以严格大于10*(2+rank)移除双手效果，因此视觉比规则多100ms。死亡同时清理。不能把A14I无目标的400/450/475/500字段当减速范围。
- 物品闪避保留，必中绕过原生闪避抽签；魔免/无敌/地空目标与原Aasl过滤、同B0A4多源最强及缺失native lingering字段均显式profile。查询不改状态，checkpoint保留全部能力/视觉时钟。

## Focus Fire

- A12P原600射程地空敌方/建筑指令，75/100/125费用、60s冷却；神杖A1D2包含A1DC ANeg替换A1D6，冷却15s、回补由50/40/30%变30/15/0%。原ItemData Permanent神杖别名，不按物品名称猜。
- NNI阻挡后不建状态；正常立即原attack指令并添加A12R含A12Q，DataB1=10即100000bp IAS。持续20s，不凭空加移动限制或channel；原生IAS最大值/叠加仍须原机确认。
- EVENT_PLAYER_UNIT_ATTACKED在攻击绑定目标时重加book并发原双手Tornado瞬发；攻击其他单位只移除加速，不取消绑定；返回目标恢复加速。stop/移动/其他技能不结束20s绑定。
- CA4监听绑定目标所有来自施法者的EVENT_UNIT_DAMAGED，不限普攻或当前加速状态，先以原RS2回补当前生命（上限maxHP）再扣完整已结算伤害。覆盖满血回补截断、非满血、法术伤害、其他来源、0伤害和致死，不能改为普攻乘法。
- 首个20s计时事件才注册本体SPELL_EFFECT，并在该事件末尾清理自身，因此20s以内重放保留旧绑定；神杖15s可与旧绑定重叠。多个监听按创建顺序处理攻击启动和生命回补；旧监听终止会移除共同book，之后攻击新绑定目标重新添加。相同目标可被多个绑定分别回补，不得直接替换旧绑定。原生监听枚举顺序仍须原机验证。死亡、目标死亡/移除、超时清理book/B09X/原reduction标记。

## 可重复执行产物

- `PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/windrunner_source_e2e.py` 写 `.local/dota/validation/windrunner/source.json` 与 `data.json`。
- `node games/dota/tests/windrunner_hooks.mjs` 写同目录 `hooks.json`，保留逐帧恢复一致性、参数及边界结果。
- 根代理注册后，`PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/windrunner_source_e2e.py --candidate` 把完整candidate只写 `.local/dota/validation/windrunner/candidate/`；`node games/dota/tests/windrunner_match_e2e.mjs <candidate/combat.json>` 写 `match.json`，检验真正DotaMatch合法下令、费用、冷却、原资源、命中、死亡、重演与20B协议。
- 原机及浏览器视觉、音频、触控和整局由根代理统一验收；未观测边界不能标记releaseReady。
