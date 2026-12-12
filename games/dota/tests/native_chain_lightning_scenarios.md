# 原生 AOcl / AEfn 消费者静态验收

先列失败场景、保存缺少闭合报告的红记录，再扩原生消费者证据。只读固定Warcraft III1.26.0.6401 Game.dll与已封原6.83d源；不进行原机输入，不修改共享Match、registry、assets、Go或冻结先知六文件。

## 来源与证据边界

- 原DLL、地图、JASS摘要改变，PE静态VA映射不唯一、literal字节不符，必须失败。
- 已封class/code/factory/allocator/constructor/vtable边直接复用，不重播生产者；Zeus/Leshrac原source索引先核对，不能把它们标注的pending当已闭合。
- 每份REA记录必须完整、未截断、退出成功、artifact未改，记录SHA和Evidence ID精确匹配。原生调用只使用独立CLI target-free Rizin，TMPDIR/XDG缓存均在本任务native目录，不切共享active binding。
- 类名或rawcode出现、邻近getter、未分类vfunc、常量命中、现代版本文档、模拟器代码均不足以证明consumer。直接与间接调用、继承槽及回调均须连接到原类的实际消费边。
- 只将闭合static事实写为closed-static；未知保持unknown，不把静态分析称为原机观测。最终source E2E须因任何必需consumer残留unknown而失败。

## AOcl

- 首击与每次跳跃的真实clock来源、初始化/更新/终止条件、单位及binary32表达；核对是否固定timer、按距离、命中后timer、Missilespeed字段关系，禁止猜0.25秒或用1500全图距离代替。
- 独立验证正常clock由471960/470a60/46da10/46c590连接到aae594的300上限；下限38d1b717、epsilon3a83126f与quarter3e800000保留原位。覆盖负数、零、下限前一位/相等/后一位、上限前一位/相等/后一位；上限相等也触发softSub，下限相等保持输入，quarter不被任一clamp更改。只证明delay请求，不能把它当实际tick执行与同deadline顺序。
- 首目标与后续目标准入分别核对：存活、死亡、已移除、结构、地空、有机/机械、ward、Aloc、远古、阵营/中立、无敌、魔免、可见性及原flags；不能把原HE3 CA1选择直接当native AOcl准入。
- 当前单位中心/碰撞半径、技能Area/Rng作用、等距和枚举优先、最近/随机、候选刷新、一次访问/允许回访/同目标多次、无新目标时终止均需沿真实回调闭合。
- 原DataB的16/18包含首目标还是额外跳数，0/1/最大边界、减计发生位置与原代理等级关系须证实。
- 原DataA、DataC=-0.07的负号、1减/1加和递推次序、binary32存储及x87中间值、最终伤害raw包attack type/damage type/flags必须闭合。不能只用tooltip的7%或整数10700basis points代替原consumer。
- SLK的K-0.07须沿原F-cell解析闭合：负整数7、小数位2、soft10平方、原reciprocal LUT和soft乘法得payload，不调用宿主atof代替原解析。原977dc8字0023d70b对应reciprocal100的3c23d70b，最终DataC为bd8f5c29；验对原字节与所有中间整数位值，再验1减DataC的3f88f5c2。
- 同一ability实例的重复/并发施法可能共享或重置count、visited与coefficient；必须证明原重入/克隆策略后才能推广独立per-cast状态。先知每次新e00E代理的一次施法范围可独立限定，不能据此替Zeus/Leshrac闭合。
- 首次与每跳对rank/字段读live还是captured；升级、神杖载体切换、幻象原source位、caster死亡/移除、原e00E20秒TimedLife、目标失视/免疫/位移/死亡的影响均需分开。
- 原native链事件与Zeus/Leshrac静电/减速script回调的顺序和上下文单列，不把这些script计时器当native计时器。
- SPELL_EFFECT必须复取固定原Scripts\common.j并核对原摘要、ConvertPlayerUnitEvent(274)与ConvertUnitEvent(291)，再连接原API注册和消费者的内部event映射；不能凭现代常量或只见push80323/80312就标注真实emitter。
- 原timer heap单列到期前一位/相等/后一位、同deadline先后序号、相邻uint32序号与序号回绕、callback内新建quarter timer、进入callback时clock为deadline还是本次推进终点。先连接正常queue的实际pop/dispatch，再验证向量；其他observer/signal队列相同布局不能替代normal CAgentTimer路径。时钟300回绕、暂停与JASS timer同队列关系未闭合时明确排除，不把局部heap先后当完整脚本/native时序。

## AEfn

- 从活跃AEfn consumer读取DataA、Area、UnitID、BEfn、Dur/英雄Dur的实际字段；原未注册ForceOfNature_Main/HC3/HB3/H93不能作native转换依据。
- 树分类器对原destructible targs、生命、死亡/移除、位置、空间枚举和边界的消费须连接。原RJI白名单与native tree分类不能未经证据等同。
- 单树、少于DataA、恰DataA、多于DataA的生成只数及砍树数；全区域砍树还是最多N棵；圆/矩形/中心/碰撞、最近/遍历优先、目标点与树坐标的生成位置、路径修正、生成/杀树先后均需闭合。
- 原新单位主人/颜色、原TimedLife/BEfn、原生标记、创建回调AG2是否适用、caster死亡后状态必须分别说明。

## 封存

保留原REA记录、完整函数段、原件/源码/字节守卫、字段与调用边清单、边界向量、red/green和限定lint。普通验证只读封存证据、固定原件及source快照，零网络、零producer重播。

入口：`PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/native_chain_lightning_source_e2e.py`；产物仅写`.local/dota/validation/natures-prophet/native/`。
