# 原版致盲共用消费者验收

先列失败场景并写 source/hooks/真实攻击红测试，再实现 `shared/blind.mjs`。本轮只新增该模块及本专题测试，Tinker reader/kit归Razor，Match接线归combat唯一负责人；不改弹道、原有共享模块或英雄注册。产物放在 `.local/dota/validation/blind/`。

## 已证与待证

- 固定原图与JASS摘要分别为`326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`、`0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`。原A049/A2WB均ANdh，四级DataB=1、B02P，hero3s、nonhero6s；DataA/C/D缺失，不据此发明禁攻、减速或攻速效果。
- AbilityMetaData Nsi2是DataB、unreal miss概率；Nsi1是silenceFlags，与致盲值分开。B02P原FaerieDragon_Invis overhead模型与Laser图标由Tinker kit负责，不在共用模块另造状态模型。
- JG1注册SPELL_EFFECT，UD3限制两个Laser rawid并经NNI，UE3即时80*rank、attackHero/damageMagic原生伤害。原生ANdh自身buff施加和1536弹道时序由Tinker声明profile，不能把通用blind状态测试当原Laser完整施法验收。
- 同一Game.dll SHA`6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`既有ANdh静态链证明DataB送入CBuff+f4，尚未闭合miss随机消费者、PRD、全概率是否消耗随机、neverMiss及高地/evasion优先级。本模块只支持0与10000整数basis points；未核部分概率必须显式拒绝，不套用evasion均匀抽样或现代规则。
- 声明平台顺序为原kit攻击roll/critical后、原高地判定后、evasion前消费blind；保留已存在的miss和neverMiss，不额外消耗随机。该优先及全概率随机消耗均标native pending；不能用Node实现自证原生次序。
- 同stackGroup采用最后一次应用捕获来源/能力/期限，独立组查询最大值；当前Laser全概率无需猜多概率组合。不同来源的原生覆盖优先和buff实例身份仍待验。

## 失败场景

- 真实AntiMage普通攻击带B02P全概率状态时，必须发出正常strike与miss，不能掉目标生命或法力、触发依赖命中的ManaBreak。不能只在Tinker kit.onAttackRoll中置标志，因为当前Match后续miss赋值会覆盖。
- 致盲不禁止下令、不取消已存在攻击前摇、不改移速/射程/攻速；状态在攻击释放时采样。前摇内施加/驱散分别影响释放结果，施法和直接魔法伤害保持原路径。
- 远程miss保留真实原武器模型、速度、launch/impact及targetGeneration；释放后清除buff不能把已捕获miss改成命中，释放后才施加blind也不能追改已在飞行的正常攻击。disjoint仍按既有逻辑丢弃弹道。
- hero3s为60帧、nonhero6s为120帧；等于截止及前一帧、毫秒向50ms取整边界分别覆盖。目标死亡或buff被移除立即查询不生效，定期清理记录与标记；复活不恢复旧盲。
- 重复同组刷新不叠出多次随机，不同组同时存在时清理一个不能移除另一个仍需的buff。来源死亡/移除不提前解除目标已获得的原buff；目标死亡则清理。
- 参数必须为整数帧/毫秒、整数basis points、合法来源和字符串能力/buff；空目标、死目标、无敌/魔免默认准入、非法开关、溢出期限、未支持部分概率等无效请求不修改状态。
- neverMiss保留现有旁路，已经高地miss的原因不被blind覆盖；低地到高地真实原图攻击和有evasion的目标都验证。critical PRD仍按原onAttackRoll时点更新，满概率blind不额外推进随机，也不提前调用evasion抽样；这些是显式平台profile，不宣称已证原机优先。
- 阵营/席位、近战/远程、英雄/普通单位、机械/空中原目标准入由施加调用方保持；共用模块不把buff存在等同全地图敌方目标选择，也不引入新网络命令。
- 使用完整当前combat数据和真实encode/apply/advance，保留16B攻击、20B上限、完整检查点与逐帧校验。直接状态fixture与临时neverMiss测试钩子必须注明；Tinker实际Laser、浏览器与原机分别验收。

## 合同

`applyBlind(match,target,durationMs,buff,{source,ability,missBasisPoints:10000,stackGroup:buff})`写目标`skillState.blinds`及原buff标记，不清订单；`isBlinded`和`blindMissBasisPoints`纯查询；`rollBlind(match,attacker,hit)`保留已有miss/neverMiss，只返回是否本次因blind落空；`updateBlinds(match)`每帧在单位攻击释放前清理死亡、驱散与到期记录。`allowMagicImmune`/`allowInvulnerable`仅显式准入，不替代原能力目标过滤。

Match在既有高地判定后、evasion之前调用`rollBlind`，成功时写`hit.miss=true; hit.missReason="blind"`。已存在弹道及impact逻辑不变。所有状态只在unit.skillState，通过现有checkpoint/checksum保留；优先级和随机未决项保存在`blindProfile`，后续新概率必须补原证与红测试后再扩。
