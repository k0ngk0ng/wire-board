# Tidehunter 6.83d 验收场景

先原图、失败场景与测试，再实现。原地图、JASS与Game.dll摘要固定；所有数值比较使用生命百分之一、fixed256、微秒或basis points。原生未观测项保持显式profile，不把source/hooks/独立Match标成发布或原机通过。

## 原英雄与资源

- Ofar、Leviathan，原SeaGiantGreen与原酒馆[0,0]。学习槽按原Buttonpos为A046/A04E/A226/A29I，不能照heroAbilList原存储顺序把Ravage排第一。
- 四技分别Gush、Kraken Shell、Anchor Smash、Ravage；本版Ofar无神杖替换，不套现代AOE Gush或Ravage参数。
- 只使用原WaterElemental、NagaDeath、FrostArmorDamage、CrushingWaveDamage、WarStompCaster、ImpaleHitTarget、ImpaleMissTarget、BPSE与原SND依赖。缺原文件、原函数或原表字段必须失败。

## Gush

- 原ANab单体有机敌方/中立地空目标，700射程、120魔法、12s。友军、结构、机械、ward、Locust、死亡、真无敌、不可见与魔免拒绝；不能把native有机过滤与脚本枚举混为一谈。
- F05/ FI5在SPELL_EFFECT以原Blizzard.j UnitDamageTargetBJ立即结算110/160/210/260魔法伤害，并立刻在目标chest播放原NagaDeath；伤害不等待水元素弹道。
- 原native WaterElemental1400速度、0.1弧、homing；原ANab的BNab/FrostArmorDamage与40%移动减速、2/3/4/5护甲减少在原生弹道命中阶段模拟，持续4秒。原始DataD/E伤害字段缺失，不补造DOT。
- spell-block抑制脚本立即伤害/特效；native弹道在阻挡/失效时的精确显示单列profile。移动、disjoint、免疫变化、目标/施法者死亡、捕获等级、驱散、4秒截止和逐帧恢复分别验收。

## Kraken Shell

- 原Assk四级DataA=100%、DataC=10/20/30/40，远程DataD和近战DataE均1。原A04E独立mapSLK行的DataB1..4确实缺失；已闭合的静态链按alias=A04E、无w3a覆盖、精确空cell返回B/0、real getter仅接受F/I而返回0，推导四级最小伤害均为0，不继承基础Assk行DataB1=3。保留字段缺失与静态推导两种事实；静态已核不等于原机已运行。
- 不与Stout/Poor Man's Shield/Vanguard直接相加；原native能力顺序、概率与混合格挡仍由共用机制验证。原phase5/Normal4 mask0x10分类保留，不能用type physical或ordinary origin代替原native门。满足该门时A04E分支为D<=C置B=0、否则D-C，覆盖D=C前后各一个生命百分之一；禁止在已结算armor后反推原raw减伤。
- 证据固定引用[独立静态说明](../research/stone-skin-defaults.md)与`.local/dota/validation/stone-skin-defaults/result.json`：source验收检查地图SLK成员、A04E行672/列24、44、64、84、无w3a对应记录、报告与REA摘要和ev引用。不得由本worker重写该封存目录，缺原证明或摘要不符必须失败。
- 注册后的真实Match先保留缺消费者的红：四级100伤害在护甲前分别减10/20/30/40；四级D=C前后一个生命百分之一同时覆盖正、负护甲。回调不写入任何权威状态，不能将raw入口补成回血、生命期回调或测试替身。
- 四级均验脚本Normal4且attack=false、Spells攻击类型、ranged=true/false/未声明；原DataD/E均启用时，未知ranged也不改变结果。Cold、Magic、Divine、组合mask48和缺失native伤害类型不得借physical标签进入格挡；来源友军不额外拒绝。未学习与原能力移除必须不格挡。
- 每次伤害读取当前A04E等级；明确的nativeAbilityLevels覆盖学习槽，包括0级关闭，不能捕获第一次学习的等级。显示type变化不替代已声明native mask的准入；保留公共结算管线对type的既有处理。
- 现有平台没有能力+0x3c/+0x268、宿主+0x5c原0x40000000或source0x6f02e000的通用语义字段；这些门逐项保留未闭合，不把illusion、hex、伤害packet flags或测试fixture字段冒充对应原位。原生概率通道和混合格挡顺序仍单列未验收。
- 实际Sniper普通武器经合法编码操作发射，在回调只包裹并调用真实消费者以捕获raw金额及native上下文；断言mask16、attack=true、ranged=true、raw先减后护甲。checkpoint恢复后以相同操作再次结算，并逐帧比较checksum。
- 仅真实单位第一次学习一级且非illusion时注册FO5。只累计T2I原十位玩家所有的伤害源：hero actor、召唤物ownerActor有效；普通阵营兵/塔/中立不能用team误当actor。友方玩家所有源也符合源码，不额外要求enemy。
- 当前等级阈值600/550/500/450HP，严格大于才清零并净化。恰等于阈值及相邻百分之一、学习升级后阈值变化、零伤害、伤害致死与重生后保留触发分别验收。
- 上一次合格伤害+6s严格小于当前时间才先清计数；恰6s不清，6s+1us才清。非玩家来源既不累加也不更新时间；不增加每秒清零计时器。
- BNdo Doom存在时不净化，也不清掉已超过阈值的计数；Doom去除后须等下一次合格伤害再触发。保留source事件在扣生命前的顺序，不能把清buff当回血。
- EO1只移除原main中EI1注册的SN白名单。DU1在FUI[1]==0时直接返回；其四组40个Sticky Napalm减速能力与原单独buff，只有原WF1第96英雄Batrider O016初始化TM1后才启用。不能在无Batrider的对局假装已初始化。正面buff及不在名单的script pause/状态不能笼统清空，清理stun、root、hex、sleep、slow须与原buff实际删除一致。

## Anchor Smash

- 原无目标Aroa，额外200ms Cast，魔法30/40/50/60，冷却7/6/5/4秒；SPELL_CAST播放slam且时间倍率2，在300ms或死亡恢复1，不因普通订单取消提前重置。
- 原CH1半径375+25=400，有敌方、非结构、非A04R、非死亡过滤，但不额外排除远古、魔免、机械、隐藏或空军；Locust原枚举限制单列。
- n00L Roshan完全不受伤害/减益；原BJ1的n027 Forged Spirit、六类Familiar与六类Stone Form跳过负伤害光环但仍走P6I2伤害，不能把BJ1错误泛化成所有ward。75/125/175/225是原固定physical脚本伤害，不进行当前普攻、暴击、吸血或on-hit。
- 原A228/A2Y7/A2Y6/A2Y5包含A2Y8/A227/A2Y9/A2YA的AOac self负45/50/55/60%基础伤害；不削减平铺装备额外伤害。原四个不同buff、同源/跨源重复和native叠加规则必须明确profile，不把buffID偷换成统一假ID。
- FA5记录target共享715字段为当前时间+5.9秒；每次独立6秒或死亡回调按共享字段严格小于当前时间才移除全部四book和四buff。覆盖刷新、交叉等级、旧timer到期不能早清新技能、施法者死亡、目标死亡、精确截止。
- 原Casterart与每个原目标chest CrushingWaveDamage必须可见，不画自制圆圈。

## Ravage

- 原ANht无目标，150/225/325魔法、固定150s，不按过时研究文本扩大每级半径。
- F75创建16条22.5度间隔的DS1射线，长度800、半径250、速度775、62500us采样步长fixed12400；首样点先移动，不在原点零延时命中。共享命中group，10秒后F65释放；不能用一个瞬时圆形代替射线扩散。
- CA1非A04R/结构/死亡、敌方、远古CI1例外；DV1还拒绝魔免和native4253=1。隐藏单位仍能命中，原机械/ward可被脚本抛起但native有机AHtb晕准入独立。真无敌的script抛起与native伤害失败分开。
- 每个目标只处理一次：DG1先PauseUnit和原ImpaleHitTarget，26个20000us子步，height=375-(n-13)^2，原RNI四类单位不改高度。第26步先解除pause并恢复原默认飞行高度，再P6I1魔法200/290/380，最后DD1目标所有者e00E施放A0X6零伤害原BPSE，1.5/1.8/2.25秒。
- 单位原渠道/订单在pause中保留，stun在落地才按共同规则打断。施法者死亡不取消波或lift；目标死亡/移除、落地前免疫变化、共享多射线/多cast重叠、250/1050边界相邻fixed整数和光效间距都覆盖。
- DD1/DB1的原AHtb浮点持续时间按声明舍入量化；原计时器同帧顺序、枚举/碰撞与 native event顺序保持未观测说明。

## 可复跑产物

- `PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/tidehunter_source_e2e.py`：私有原图缓存、source/data/source-functions证据。
- `node games/dota/tests/tidehunter_hooks.mjs`：包含失败边界、捕获状态和每帧恢复的hooks报告。
- root注册后才用source入口`--candidate`在自有candidate写完整combat，再运行`node games/dota/tests/tidehunter_match_e2e.mjs <candidate/combat.json>`。英雄编号始终heroes.indexOf("tidehunter")，普通输入不超过20B。
- 原模型浏览器、PC/触屏、原机与完整房间/网络最终验收继续分开；不修改主assets、registry或公共renderer。
