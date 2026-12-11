# Ogre Magi 6.83d 验收场景

测试与可能失败场景先于实现，保存初始红记录与修复前回归产物。只读认证JASS、对象表、原模型/音频，不替换为现代Dota机制。

## 原对象与指令

- Hmkg、Aggron Stonebreaker，n0GJ酒馆[0,0]；原heroAbilList A011,A04W,A083,A088,Aamk，四学习槽按按钮排序A04W/A011/A083/A088。
- 原OgreMagi模型、1.4缩放、295移速、128近战、1700ms BAT、300ms攻击点、450ms施法点、510ms backswing、INT主属性；23/14/17与3.2/1.55/2.4成长，白色顶点，原Ogre声音。
- 原A088是ANeg逐级替换三个主动技能。Fireblast变体A04W/A089/A08A/A08D，Ignite A011/A007/A01T/A00F，Bloodlust A083/A08F/A08G/A08I；保持学习槽而在当前等级查询原变体字段，升级不擅自重置冷却。
- 声明的共用前摇契约捕获已接受的rank/nativeAbility。三个主动技能前摇中学习A088时，原订单费用、CD、命中数值、主施法与额外请求的ability身份都沿用捕获的旧变体；SPELLEFFECT时的多重概率仍读取此时已学的A088等级。覆盖新旧技能身份混合、只修主命中未修重复、旧AOE却挂新id与嗜血术主/额外grant分歧；原机ANeg替换能否取消原前摇仍单独待验。
- 神杖A2KT是空Aspb，FVO显式添加A2KQ并显示；FWO只隐藏，不Remove或清冷却。aux command5映射A2KQ、rankSlot0、cooldownSlot5、fixedRank1，无神杖隐藏/不可用；火焰爆轰与多重施法都未学习时仍可用该一级技能。
- A2KQ原Name内文Fireblast，实际按钮Tip为Unrefined Fireblast、D键、[2,1]，命令说明必须读第一个Ubertip的275伤害/60%当前魔法，不能显示其残留Fissure研究文本。

## Fireblast 与 Unrefined Fireblast

- 普通AHtb四级55/110/165/220伤害、1.5秒眩晕、475射程、空Missileart与5000速度字段；保留FireLordDeathExplode4834ms出生与BPSE原头顶模型，不造火球。
- Multicast等级0/1/2/3分别使普通Fireblast冷却12/10/8/6秒，费用[75,85,95,105]+20*Multicast等级；每种普通技能等级/Multicast等级组合都验证。
- 本体原450ms施法点后的原生AHtb命中采用声明的距离/速度时序；每次命中独立眩晕/防御/目标死亡与移除检查。地空、organic、机械、ward、结构、魔免、真无敌、主目标spell-block、可见性、disjoint/移动分别记录。
- KS3每400ms额外请求一次，r-1次后第r次只清理；捕获施法时的实际变体和技能等级，目标为原handle，每次载体出生在目标当前位置，无源码可见性/施法者存活门槛。重复的原生订单准入与初始玩家准入分开，不能只拿一次总伤害假装多次施法。
- A2KQ是ANcl一级原命令，Cost1缺失；NNI通过后KN3在目标位置创建e00E、施放A2KR AHtb275伤害/1.5秒，并把施法者当前Mana乘0.4。阻挡时不扣此60%，零/很低魔法的行为按源保存，定点量化声明明确，不伪称原生f32已核。
- 神杖多重重放把A2KQ替换为A2KR；只有最初一次KN3扣玩家魔法，额外载体不重复扣玩家魔法，独立6秒冷却。
- 原对象表e00E没有显式TimedLife/Avul，原KS3也未自己设置限时；main注册的AF2/AG2在单位进入原可玩rect后真实执行隐藏、pathingfalse、invulnerabletrue与BTLF20秒。保持Aloc/不可控与真实主人；禁止注入Avul或额外无条件隐形。覆盖注册前存量不追溯、创建/跨界进入、原fixed256边界、20秒到期及null killer无奖励死亡与检查点；共用Locust定向准入和原脚本枚举保持各自规则。

## Ignite

- ANab酸性炸弹四档26/34/42/50每秒、5/6/7/8秒、移动降低20/22/24/26%，95/105/115/125魔法、15秒冷却；原DataD/E分别保存primary/secondary伤害，DataF=1秒，缺失DataB/C默认值不冒称已观察。
- Multicast0/1/2/3变体AOE0/150/300/450、射程700/850/1000/1150，伤害/持续/费用按原变体不擅自改变。
- 原BatTrollMissile1000速度、0.4弧度、homing，出生34/stand834/death1334ms；命中后重新枚举范围与原organic/地空分类，空模型/失效目标、真无敌/魔免、移动与disjoint需要独立结果。
- B03J原LargeBuildingFire1，六个原附着点hand,left、hand,right、foot,left、foot,right、chest、mount；stand967、death7767ms；不画自造燃烧圈。
- DoT、移动减速、原buff存在、外部驱散、目标死亡/移除与截止清理要一致；同B03J的本地单实例刷新/强弱/时钟配置明确记录，原生ANab叠加和首次/最终tick时序继续待验，不能把声明配置称原机结果。
- KJ3每400ms先在施法者当前位置1425内选目标，再检查是否终止；KY3优先非B03J且非上一目标，没候选回退CF1。原生A04R等级==0、可见、敌方、非结构/存活/非魔免、远古例外保留，不能额外加organic或“未重复访问”门槛。
- extra r-1次，终止事件第r次仍枚举、随机选目标、更新目标再清理，会消耗随机；候选为空仍按原创建/尝试订单，不擅自提前结束。caster死亡不自动取消，随机结果、空候选与1425相邻fixed256边界进入检查点。
- 原兼容A17V/W/X/Y与旧Single/Mass Ignite只记录来源，不把它们当本英雄新增手动技能。

## Bloodlust 与原自动施法

- Ablo四档攻击速度20/30/40/50%、移动10/12/14/16%、30秒，600射程与75魔法；Multicast0/1/2/3冷却20/15/10/5秒。
- 原目标旗air,friend,ground,mechanical,neutral,organic,self允许原友方/中立机械与organic，禁止未许可结构/ward；原魔免友军准入、真无敌与native默认字段保留为明确待验，不加源码没有的敌方施放。
- 同Bblo按声明的最强/刷新令牌只增益一次，重复、驱散、死亡与过期恢复移动/攻速和modelScaleBasisPoints。
- DataC四档0.10/0.15/0.20/0.25对应身体显示倍率11000/11500/12000/12500；只作用body与原附着点，不能改collision/radius/range/pathing/实际视野，头像保持独立原模型。每档体积恢复与物理不变都验证。
- 原Bblo两个Targetart（BloodlustTarget/BloodlustSpecial）和两个hand附件、birth/stand/death667ms分别保留，关联矩阵的本地显示配置与原生效果分配未知分开记录，不画额外红角或火焰。
- L03达到proc后KU3的SUI在r减1之前捕获，实际执行r次额外请求；不要擅自改成r-1。每次e00C 1秒、原Bloodlust变体与等级、pathingfalse/invulnerable/Aloc是原显式设置。
- KQ3只选友方Life>0且Bblo==0；阵营电脑单位限定八种原小兵，英雄可选，自家其他单位可选，其他席位召唤物不自动纳入；若原目标不是caster，GroupAddUnit(caster)即使已buff也保留。无放回选择，空组仍执行原请求数量。
- 主目标buff应用与SPELLEFFECT事件顺序、native瞬时订单/效果生效时刻仍待验，本地声明配置不能替代原机。
- 原默认auto为_未开，bloodluston/off订单、On/Off图标与原右键提示保留。autocastOn/Off普通12B操作不耗蓝、不改CD、不触发SpellEffect/Multicast，不中断当前order/channel。
- autocastState/onAutocastOrder纯查询/明确状态变更；实际自动施法由确定性onTick使用正常cast管道，正常耗蓝/冷却/多重。忙于移动/施法/频道/控制时不抢令，完成后仅恢复自己保存且未被用户替换的旧合法命令；原生自动目标AI/间隔配置待验。
- 桌面右键、触屏长按由父代理接入；短按仍手动施法，无多余辅助文字。

## Multi Cast 的原概率与提示

- KW3先GetRandomReal(0,100)，Scepter检查后强制CK3=false；神杖不启用旧分支，绝不使用PRD或现代概率。
- rank1：r<40为2次，否则不额外；rank2：r<20为3次，20<=r<50为2次；rank3：r<12.5为4次，12.5<=r<25为3次，25<=r<60为2次。严格阈值的等于/相邻整数全覆盖，抽样单位与RNG端点明确。
- Fireblast/Ignite的NNI检查通过才抽取；target原4322整数==1仍抽取/更新统计但不创建多重请求。Bloodlust无此目标4322门槛。神杖的最初KN3与多重随机顺序按源保留。
- D8I/D4I/D5I/D6I/D7I统计按主人席位记录，不把actor当阵营，原-stats文本只保存来源。
- 原n0K7/n0JT/n0K8的2x/3x/4x MULTICAST文字与大小、255/0/0/255、height64、velocity0.0355、lifespan5秒/fadepoint2秒及本地可见/观察者条件保留；5x分支不可达但原字符串记录。禁止增加自创连击说明。

## 完整验收

- 实际DotaMatch四学习槽、aux5固定一级、所有普通技能等级与Multicast变体、神杖有无/移除/CD保留、2/3/4次结果、原自动施法订单/真实自动cast和检查点逐帧一致。
- 十席actor3阵营0，代理ownerActor、primary/extra击杀归属、友方席位与电脑小兵类别分开。AI支持全部手动技能、神杖额外技能与已启用自动施法；普通操作最大20B、autocast切换12B。
- 所有HUD/VFX/autocastState/abilityAvailable/modelScale查询纯，来源/headless/lint通过不代表原机、PC/触屏像素就绪或全部112英雄完成。
- 运行 `python3 -B games/dota/tests/ogre_magi_source_e2e.py`、`node games/dota/tests/ogre_magi_hooks.mjs`、`node games/dota/tests/ogre_magi_match_e2e.mjs .local/dota/validation/ogre-magi/candidate/combat.json`，六文件逐一现有lint，研究、红绿报告与候选摘要只在本validation目录。
