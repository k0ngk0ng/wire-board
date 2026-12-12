# Riki 6.83d 验收场景

先记录失败场景并写source/hooks/真实Match红，再实现reader/kit。仅本英雄六个新文件与validation/riki；注册、主资源、Go、Match及已冻结blind/aggro模块归主代理。prepared不计完成。

## 固定原英雄与四槽

- 112目录原HC92，Stealth Assassin、Rikimaru，n01N[1,2]。原heroAbilList Aamk/A0DZ/A0K9/A00J/A0RG；原按钮顺序A0RG Smoke Screen、A00J Permanent Invisibility、A0DZ Backstab、A0K9 Blink Strike，不替换成现代技能。
- STR17+2、AGI34+2.9、INT14+1.3，AGI主属性；473HP、182Mana、38..42攻击、576百分位甲、290速度、128近战、1700ms BAT、300ms攻击点、400ms施法点、510ms backswing。原SatyrTrickster身体兼portrait、1倍模型/1.1选择、130/100/255颜色、Satyr声组和DSAT事件。
- 原属性加点保留；Backstab原AEev行DataA缺失，不凭原base默认赠送闪避。原辅助技能/残留四级字段与真实四学习槽分开，不凭空增加手动命令或多一级终极。

## Smoke Screen

- A0RG原AHbz、range550、CD11s、75/80/85/90mana、原Area250/275/300/325。S93在SPELL_EFFECT调用S73，真实e003位于原目标点，不跟随caster；脚本P32物品互动与原blizzard缺省原生波次/伤害/施法phase分开，不能把原base AHbz伤害读进本技能。
- e003原CloudOfFog模型，Aloc/A04R、100HP/1000mana、0视野、fly、0移动、原武器字段保留。BTLF6s，SetUnitVertexColor255/255/255/150，scale=(83+17rank)/100。不能用hidden、invuln、PauseUnit或随caster移动替代；死亡100ms与模型Birth334/Stand333/Death334ms各自保留。
- 原CloudOfFog MDX只有PRE2，没有GEOS/MTLS/ATCH。原unit vertex alpha经Mini/Uber最终507740，只遍历HGEOSET/CGeosetColor及可选child models；静态范围证据独立保存。保留150字段投射，不以“纯PRE2一定应额外变淡”为验收假设，不私加particle shader乘数；raw模型装载实例、整技能与原机像素仍单独验收。
- TOI天灾分支原A019，其余A0E7，均Aclf，DataA12、DataB40/50/60/70%、DataC-.25、Bhea、6s、范围250..325。A019原targs为friend,nonancient,organic，A0E7为enemies,nonancient,organic；原字段分别保存，不悄悄将friend改enemy。此差异的native过滤上下文必须闭合或保持blocked，不用现代描述补齐。
- 两阵营功能红独立于partial-blind公共门槛，覆盖天灾原A019作用近卫、近卫原A0E7作用天灾，caster与同队另一席均不受silence或slow。认证Game.dll原token表friend=0x6000、enemies=0x10000；CEffectCloudOfFog构造104字段0并由target predicate传递为无sourceUnit时reference player，新建Cloud初始化、专属回调及保存/载入路径的静态证据分别保存。原A019字段不变，以原player0所属近卫为关系参考，不能将静态路径闭合或hook结果当原机实测。
- 原Aclf使用Cloud area enter/leave和BuffCloudOfFog，不能凭空定250ms刷新或六秒离区残留。已有native单元进入/离开、同标记引用计数及字段124身份继续记录；原area边界、时钟和多云覆盖优先未闭合部分明确pending。
- 40/50/60/70不是已冻结blind模块所支持的0/10000。独立只读证据已追到CBuffSilence::CurseAttack、channel2 low23 uniform、原.001f比较常量，不能换成PRD或直接复用evasion无epsilon阈值。公共模块只能由主代理按新红测试接合同；本kit不得私造概率抽样或假装全盲。
- 准入分别覆盖organic/机械/结构/ward/ancient/空中、魔免、无敌、阵营两种raw行、同队真人席位共享视野；script云创建没有额外视野，native区域过滤与玩家选点可见性分开。Source40..70盲、12控制位和25%移动减速不得被揉成禁普攻或攻击减速。
- 真实区域内施加/离区/重入、6秒等于及前一帧、caster死/移除、proxy死/移除、Refresher重叠云、弱强顺序、buff驱散与重获、Bhea与其他silence/blind同存；没有native证据的重叠优先不标green。

## Permanent Invisibility

- A00J原Apiv四级fade8/6/4/2s、Binv；SC3添加A0MB被动图标和DUI辅助Apiv A2UR/A2US/A2UT/A2YU，保留原组合，不让辅助reqLevel6或三行旧描述改变真实一级可学A00J。
- YU1在真实非illusion学习时注册；首次rank1建立250ms SA3时钟。SB3来自EVENT_ATTACKED，记录全局E0I，再移除/重加原A00J和当前DUI。施法、物品与stop没有本段脚本的重置入口；不得照抄WindWalk的施法破隐或用命中代替攻击开始。
- SA3每250ms读取当前A00J等级，条件是global elapsed严格大于(10-2rank)+E0I，独立于探隐与实际可见性。原局部real表达式(SUI+3)/4和原tooltip4/5/6/7 HP每秒分别保留；JASS整数除法/real赋值上下文未由原VM闭合前，不伪称该歧义已证明。原E0I为全局，不擅自改成每Riki或每illusion独立计时。
- 已认证JASS编译器NodeMath仅在混合int/real操作数时插NodeCast；local real初始化器在整个整数表达式外包cast。NodeDiv发35号指令，原VM对应分支对type4执行signed idiv，23号cast随后转real。因此所有四级均为每250ms的1HP脚本治疗；等于global阈值不治疗，下一原250ms相位才治疗，原tooltip4/5/6/7HP/s冲突保留。reader元数据红和四级严格边界、提前于实际隐身的再生、真实事件/检查点场景先写；静态核实不冒充原机运行记录。
- 初学、学习中升级、攻击刚好fade边界、攻击取消/落空、幻象攻击重置、施法/物品仍隐身、死亡/复活、外部移除能力/buff、真视/direct sight/团队共享视野、HP满与低HP、严格大于及相邻帧、旧timer与当前rank都验证。
- NativeApiv初授、多个Apiv的fade/level变更和自身半透明像素为独立原生门槛；源逻辑、headless或普通icon不能代替原机/浏览器结果。
- 完整候选中的原地图敌塔须以原Adts和blueprint900范围发现Binv仍在的Riki，不注入侦测半径代替塔能力。英雄放在塔普通视野内650距离，真实Match继续重演；浏览器通过生产checkpoint切换至塔方席位，核验敌方可见Riki的原模型像素。900及相邻固定点、死亡和其他塔种由公共塔反隐专测覆盖，塔顶原眼标记不由Riki夹具私造。
- 原CAbilityPermInvis授予通过unit+114引用计数，只有0到1启动fade，已有来源时新增helper只通知刷新；SetUnitAbilityLevel的普通2e4增级更新等级与target mask，不移除/重授能力。故从一级初授后连续学习二至四级保留最初8秒fade；SB3确实移除两项再以当前helper先加入，攻击后才使用当前8/6/4/2秒。先写中途升级与全部四级原生操作红，再修订先前明确pending的模拟profile；静态证据与原机实测分别记录。

## Backstab

- A0DZ原AEev只是原学习壳。SJ3在EVENT_ATTACKED，非结构；敌人可进入，友军仅非hero且hp*2<maxHp，恰好50%不得进。无额外真实/illusion、organic、魔免、ward和可见过滤。
- SX3比较的是双方当前facing差，经360归一化后<=105度，或原bool332强制标记。不能改为基于双方位置的后方圆锥。0/105及相邻毫度、环绕0/360、负弧度投影、前方位置却同朝向、后方位置却异朝向分别覆盖；业务比较用整数，原朝向采样/量化仍另列pending。
- 平台普通unit.facing单位为毫弧度，须按round(facing*180/PI)先转整数毫度后再比较；1832/1833毫弧度跨越105度边界，源朝向非零、负值与6283接近一圈分别覆盖。原生毫度fixture只能验证原阈值，不能代替无override普通朝向的hook与真实Match操作。
- 通过角度或强制标记后先清332，再检受害者A04R==0，原chest StampedeMissileDeath，P6I2当前GetHeroAgi(true)*(0.25rank+0.25)。四级50/75/100/125%当前敏捷，含属性/装备增益；保留原物理/armor/attack type。
- 附加伤来自攻击开始，不能挪到onAttackHit、等普通攻击命中、加入暴击倍率或让Miss取消已经发生的背刺。覆盖致死先伤、武器前摇取消、blind/evasion、其他攻击/物理技能不冒充事件、多个来源、同帧死亡及免疫/无敌正常伤害保护。
- 原effect只有4400ms Birth及ASTH/FDFL/FDFR模型事件，DestroyEffect生命周期另列native门槛，不换成自造闪光或额外伤害数字。

## Blink Strike

- 原A0K9是三级终极、6/11/16可学；base30mana/20,15,10s行及残留四级字段保留来源，但真正施法为七个1rank ANcl EII[0..6]：A2YZ/A2YW/A2YV/A2YY/A2YX/A2Z0/A2ZL。有charge的原fee40、Cool1缺失、range800；不套base旧30费用/旧CD或tooltip50/70/90、30秒补充。
- SW3仅首次rank1调用SV3：初4、NPI35，1秒SZ3；cap=3+当前base等级，未满才递减，零时加1并重置35。满时冻结余计数，不在用charge后重置，升级只提高cap不白送charge；每rank真实35秒及冻结相位验证。
- 原按钮只占slot3，通过rank.nativeAbility/nativeRank1和原charge图标/描述投射；不添加七个额外命令、叠自制charge标签或把辅助一等级误当hero技能rank1。SPELL_CAST SH3旧点一次BlinkStrike；SPELL_EFFECT SF3新点一次，模型Death-only1000ms不重播Death。
- SF3读取当前828与当前A0K9等级；若有charge，SetUnitX/Y至目标位置减75*目标facing，匹配目标朝向。无路径修正、不偷偷disjoint，也不使用会清当前订单的SetUnitPosition替代。原世界边界/浮点投影量化单列待验。
- 仅敌人额外P6I1伤10+30rank=40/70/100、置bool332并正常attack订单；友军可Blink但无敌伤、无强制背刺/攻击。目标organic、非self、air/ground的native命令准入与脚本不做NNI分开；魔免/无敌/Linken、结构/机械/ward、移动目标、caster/target死亡/移除、施法前摇内升级或charge变化分别覆盖。
- 零charge原A2YZ Cancel图标、Cost1缺失，SF3不传送/不耗charge，原对象n0NY文字No more charges；不伪造现代强制禁用或隐藏原命令分支。PZI只向原主人席位显示两秒黄色文字、清除旧提示并播放原InterfaceError音，必须沿现有interfaceError/skillSound公开接口进入真实界面；不能以内部诊断事件代替可见提示，原机音画仍单独验收。真实施法等待跨越自然回蓝相位时，以同一检查点、不可变playerTeams和相同经过帧数的无施法轨迹对照魔法，不关闭回蓝或要求总魔法完全不变。原缺Cost/Cool默认准入仍需native gate。

## 完整运行与门槛

- source从认证完整对象/JASS/MDX重新读，缺省和旧tooltip冲突保留；hooks隔离原失败矩阵，actual只能用完整combat_data.build_data候选，经普通16/20B操作、真实学习/施法/攻击和match.playerTeams检查点重演。
- AI只使用己方可见信息、正常cast/groundCast/attack/stop，不偷写生命、伤害或charge来过局；四席/十席actor与阵营分开。所有展示/stat/蓝图/图标/charge查询纯。
- 未注册时保留真实actual红，不注入hero或裁掉其他reader；Smoke部分概率、原native过滤/覆盖、渲染alpha及原机等门槛未过时保持未就绪。source/hooks/prepared不是完整英雄交付或112完成。
