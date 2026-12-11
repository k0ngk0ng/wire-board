# Sand King 6.83d 验收场景

先列失败场景并写来源、隔离逻辑和真实DotaMatch测试，再实现reader/kit。只读认证原图、JASS、对象表和MDX；原生默认值、调度次序及实际Warcraft运行未证部分明确保留，不用说明文字或现代机制补齐。

## 原英雄与学习槽

- U00K、Crixalis、n0LJ酒馆[3,0]，原heroAbilList为A06R/A0H0/A06O/A0FA/Aamk；学习槽按原按钮排序A06O/A0H0/A0FA/A06R，原E/R/L/C热键与原图标、研究格位保留。
- 原ArchnathidGreen身体/portrait、1倍模型与1.85选择倍率、CryptFiend声音、300速度、128近战、1700ms BAT、530ms攻击点、0ms表内缺省施法点和510ms backswing。18/19/16三维与260/210/180百分位成长，STR主属性；公共原属性公式导出492HP、208Mana、43..59攻击与266百分位护甲。
- 属性加点沿原Aamk；不把被动槽当可手动施法，不给神杖凭空增加额外按钮或在未学地震时授予一级地震。

## Burrowstrike

- A06O是ANcl unit-or-point，原range350/450/550/650与说明400/500/600/700分别保存，11秒CD与110/120/130/140费用。地空/organic/机械/ward/结构/友方和中立的直接原生命令准入与CA1/DV1脚本枚举分开；不能给脚本额外加地面、organic或可见性筛选。
- 原生费用/频道参数沿共用accepted-rank契约捕获，BJ5伤害则在SPELLEFFECT读取当前A06O等级。前摇内学习时不能把两个阶段混为一份rank；C55的A0HO授予等级也读取当时A0H0等级，随后C35每pulse继续读当前等级。
- BJ5捕获原目标坐标。BY5按原距离/2000秒独立SetUnitPosition并播放Morph ALTERNATE；DS1方向仍指向原目标，长度小于150时把波终点延长至150。零距离、149/150边界、移动目标、不可走目标位置、施法者死亡/移除与两条时钟不能混成瞬间传送后一次总伤害。SetUnitPosition保持当前共用中断订单语义，不注入disjoint或用新命令序号保护旧的原BY5回调。
- DS1/DW1每62500us前进100世界单位，175中心半径逐采样，不在起点先采样、不擅自改为扫掠命中。NN=150，A21对长度/150按0.5向上取整后决定原ImpaleMissTarget间距；终点不足一次间距时不补造特效。
- NNI只把真实非illusion主目标预放入已命中组；该目标不受穿刺，但传送与旁人仍正常。illusion主目标、碰撞边界、魔免RKI、A04R、原4253整数、远古例外、空气单位、无碰撞及同一目标只命中一次分别覆盖。
- DG1先PauseUnit并放原ImpaleHitTarget，Amrf仅用于非RNI四原类型。26次20ms DE1，前25次高度375-(n-13)^2，第26次恢复默认高度/解除pause，再P6I(type1)伤害100/160/220/280并DD1友方载体A0X6(level9)1650ms BPSE。覆盖apex、落地、叠加pause、飞行默认高度、目标中途死/移除、落地时免疫变化、原float字段量化与每阶段检查点。
- DD1载体由受害者原玩家拥有；保存主人席位与阵营区别。e00E真实全局AF2/AG2进入原rect后的隐藏/不可寻路/无敌/BTLF20秒规则保留，不能为方便加Avul、伪造击杀归属或省掉原生失败的订单尝试。

## Sand Storm

- A0H0是ANcl，20/40/60/80秒频道、40/30/20/10秒CD、60/50/40/30费用。C35每500000us读取当时技能等级并造成rank*25/2伤害，脚本半径550；说明525保留来源，不覆盖脚本值。
- C25/CA1枚举敌方、存活、非结构、A04R0与原远古例外，没有organic、魔免或可见性脚本过滤；正常伤害保护另行处理。覆盖550相邻fixed256边界、机械/空中/不可见目标、免疫改变与同帧多个来源。
- C55四个真实e00Q在原施法位置四角±150，原ImpaleTargetDust模型3倍、只有3000ms Birth、SetUnitTimeScale0；不能用PauseUnit、假无敌、全局隐形或随caster移动替代。Aloc/A04R、120HP、日视1000/夜视750、原0移动/武器字段保留，真实单位提供团队视野。
- 原e00E施放A0HO(Aivs)给caster，B04R HeroDur20/40/60/80；隐身buf/探隐/可见性与原缺失fade/default字段分开。声明原订单归一化为同SpellEffect帧授予，原生订单时延、Aivs默认值和打断隐身次序待验。外部驱散不停止频道伤害，也不自动重施隐身。
- 频道结束/移动/攻击/新施法/眩晕/死亡触发BU5，4299由1改2，1500ms后BQ5仅在4299不为1时移除B04R；始终RemoveUnit旧的四个cloud，不造死亡/奖励。新频道与旧清理交错、多个旧回调、Refresher重开、不在旧回调中误删新cloud必须覆盖。
- cloud保持原坐标，外部位移只使伤害中心跟随当前caster；结束后1.5秒cloud及其视野保留而伤害已停。隐身不能超过A0HO已授予的原生HeroDur；正常到期与提前停止的1.5秒上限分别验证。
- 正常结束边界采用声明的到期同刻最终pulse先于清理；玩家/控制打断先于同帧尚未执行的pulse。最初500ms无即时伤害，持续与伤害等级变化分开，原生timer/ENDCAST同刻排序仍待验。

## Caustic Finale

- A0FA是原生ANic，无本英雄自定义JASS死亡入口；B03F八秒，DataB爆炸90/130/170/220，DataC400，DataF0.2。DataA/D/E缺失，原base ANic另有DataA15/20/25/30；保留缺字段与默认值待验，不能拿base行或现代机制补值。
- 先覆盖真正普通攻击命中与miss/躲避/未命中、0伤害、目标无敌、被动失效/illusion、native organic/机械/ward/结构/英雄准入、orb与buff-placer优先级；不得让任意物理技能伤害冒充普通攻击。
- 首次普通攻击就致死仍需爆炸，非致死命中刷新后由其他单位/技能杀死、同帧死亡、空范围、伤害连锁、原单位主人和真正伤害来源都覆盖；爆炸不能重复结算或反复触发同一尸体。
- 声明配置为最后一次有效命中捕获等级/来源与八秒时钟，死亡时捕获坐标，200000us后执行一次400半径的原爆炸；buff自然到期/驱散只清理不爆炸。重复来源、强弱覆盖、目标/来源死或移除、满8秒等于/相邻边界与原生ANic默认、英雄准入、叠加/死亡事件次序分别列待验。
- 原B03F Targetart为胸口BottleImpact，SpecialArt为PlagueCloudCaster；原birth/stand/death和icon分别保存，不换成FireLordDeathExplode或自造毒圈。原生SpecialArt分配与寿命仍待验。

## Epicenter

- A06R原ANcl两秒频道；LN1注册的是SPELL_FINISH，完成前无pulse，移动/攻击/新施法/眩晕/死亡提前打断不产生脉冲。175/250/325费用与140/120/100秒CD在正常接受前摇时捕获，频道中学习技能或换神杖不回写已付费用/CD。
- BR5在完成时读取当前A06R等级；A06R0时改读原A1B4并增加两次。神杖原A1BC Aspb含A1BM及原K50物品别名；A1B4费用相同、CD120/100/80，不得只把一次总伤害乘8/10/12。
- 第一pulse在完成时立即执行，以后每350000us；普通6/8/10次，神杖8/10/12次，最后一次后仍有原独立清理回调。完成后的等级/神杖变化不改已捕获pulse数，完成前变化和Refresher双地震分别覆盖。
- 半径序列300/350/400/450/500/550/600/675/700/725/800/850；原模型按pulse<4、<8、其余选择EpiPulse_1_4/5_8/9_12，不能由文件名猜分组。三模型只有650ms Death与MFRB原音事件。
- 每pulse P6I(type1)110伤害，再由VBI中当前最新的阵营电脑e00E施放A17B slow。正常hero三秒、普通单位五秒、移动/攻击各30%，说明四秒单独保留。脚本枚举与原Aslo地空/机械/ward/结构/免疫/无敌准入、外部驱散、同B02V刷新和多个来源分别覆盖。
- BR5首次位置为完成时caster坐标；BS5只在caster存活时更新中心，死亡/移除后保持最后存活中心继续剩余pulse。不能死亡即取消，也不能追随已移动尸体。VBI最新载体被覆盖/移除/死亡只影响原订单成功，不取消伤害和波模型。
- OF1原30ms TerrainDeformRipple参数逐pulse保存：半径150+100*n、depth72、waveWidth512及同源换算；原地形方程/Warcraft像素待验，不能改导航、实际高度或伪造圈图。

## 完整运行与记录

- 所有rank、频道完成/取消、普通攻击被动、神杖有无及前摇/频道期间变化、原代理生命周期、10席actor3阵营0的操作/来源/电脑策略分别验证；重演使用match.playerTeams而非可变hero.team。
- AI通过真实合法操作使用穿刺、沙尘暴与地震，并在合适的可见目标/当前频道下继续整局；沙尘暴最长80秒，敌人离开可见有效范围后须用正常stop取消，不能被共用channel早退拦住而站满80秒。channelAiOrder只处理原A0H0英雄频道，Epicenter、穿刺和物品频道保持原判断；不存在钩子或返回null时保持所有旧英雄频道。有效目标须可见且可受伤，550等于/相邻fixed256、机械/空中、A04R/远古/locust/无敌/魔免排除分别验证。人类频道不由onTick擅自取消；不能以私写伤害/分数、透雾或把席位当阵营补行为。
- 共用真实computerOrder、platform-rules bot/input、PlatformStream托管视图/手动接管与Warlock、Crystal Maiden、Bane频道回归见[channel_ai_scenarios.md](channel_ai_scenarios.md)。原始红记录、操作包、检查点和重演保存在validation/sand-king/channel-ai；Node源码入口通过不代表Go嵌入规则包已经重建。
- integer hundredths生命/魔法、fixed256位置与半径、integer microseconds逻辑时钟、百分位/万分比、明确取整规则；边界等于值及相邻整数必须保留。HUD、VFX、蓝图、stat/presentation与可用性查询均纯。
- source/hooks/actual使用真实完整combat_data.build_data候选，无注册时保留真实红记录，不能注入新hero或裁剪其他reader。研究/缺失缓存/候选/红绿/cleanup仅在validation/sand-king；认证共享缓存只读。通过后交主代理统一注册、资源、PC/触屏/新UI/整局及原机验收，不以headless通过宣称就绪或112完成。
