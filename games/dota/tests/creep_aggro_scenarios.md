# 原图小兵仇恨验收

先列失败场景和 source/hooks/真实 Match 红测试，再实现独立 `shared/creep-aggro.mjs`；Match 由共用框架唯一负责人接线。本轮不修改电脑策略、英雄注册或主资源。研究和可复跑红绿产物放在 `.local/dota/validation/creep-aggro/`。

## 已证来源和边界

- 固定原图 SHA256 `326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495`、JASS SHA256 `0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347`。CV2/CX2→CH2、CC2/CB2/CD2、CE2/CA2、CY2/CJ2/RRI构成原图显式行为。
- CJ2在地图进入注册RRI真实英雄；RRI排除幻象和H00M/N0MM/H00Y/H07G/H0B8。CV2仅响应目标订单851983 attack、851971 smart；目标须真实敌方英雄，进攻者对目标主人可见。未要求进攻者已到攻击距离或已造成伤害。
- CH2以进攻者坐标枚举500范围，CC2只选敌方BO[0]/CO[0]阵营电脑单位且userdata为0，排除ebal/e026/umtw/u00R四种攻城车；没有另加可见、organic、机械、无敌或结构筛选。脚本会尝试给结构下令，不能把目标集合误写为全体敌方英雄或玩家召唤物。
- 原分组锁定属于被攻击英雄，RC0保存本次进攻者；只有空、等于被攻击英雄、或当前进攻者已死/移除才可重开。CH2创建两秒一次性计时，活动期间重复A不延长，不存在本段脚本证明的三秒或2.3秒冷却。
- CE2清RC0，CA2清userdata并按A06G/O2原路线下attack点订单。换进攻者前先释放旧组；CD2只在现订单0且已离开原acquire范围时移出组。UnitWeapons原acquire为esen/ugho500、edry800、unec600、四攻城车800。
- CX2来自被攻击英雄的EVENT_UNIT_ATTACKED，处理所有非BO[0]/CO[0]进攻者；它不是伤害事件。手动法球施法订单不走CV2是脚本事实；AEpa/orb是否另发原生ATTACKED尚无原机或完整二进制事件链证明。平台暂用显式`nativeAttackEvent:false`区分手动技能攻击，不宣称已验证该原生事件次序。
- war3mapMisc的GuardDistance600、MaxGuardDistance600、GuardReturnTime3，与CH2的500/2秒分开；基础CallForHelp600也不覆盖本段脚本。GroupEnum/IsUnitInRange原生碰撞边界、原生下令失败细节及同刻订单/计时调度仍待原机，平台声明使用fixed256中心距离包含边界、50ms整数帧且到期清理先于本帧新订单。

## 失败场景

- 远处A真实敌方英雄时附近敌兵立即放下旧目标转火进攻者；不等待伤害、攻击前摇或命中。十席/四席的actor与两阵营不可混用；来源是进攻者，不是被攻击英雄周围500。
- 500中心距离等于、前一个fixed256整数、后一个整数；己方兵、中立、玩家召唤物、已占userdata、四种普通/强化攻城车分别排除。阵营电脑结构按原集合保留，下令成功与集合归属分开。
- 目标地面attackMove、move、stop、hold、法术cast、反补己方兵、攻击敌方非英雄，不经过CV2；普通右键映射的attack目标操作与smart目标订单同义。幻象进攻者不走英雄订单入口；幻象目标、原排除辅助英雄和不可见进攻者不触发。
- 重复A同一英雄仍是一条新接受订单；活动两秒不刷新，正好到期后可再次拉。不能被Match已有same-target早退吞掉，也不能无条件覆盖另一个活进攻者的目标锁。
- 两个被攻击英雄分别计时，但同一小兵userdata不可同时归两组。当前进攻者死亡/移除后新进攻者可替换；释放旧组后重新以新进攻者位置枚举，不能留下旧保留或删除另一组的单位。
- stop、移动、取消原进攻者攻击，不直接解除脚本已发的转火订单；第39帧仍保留，第40帧释放并恢复原兵线路径。被攻击英雄死亡不提前销毁已设置计时；已死/移除小兵清理安全。
- 普通攻击开始事件可以补触发，不等待生命伤害；阵营电脑单位攻击不递归呼救。手动法球显式false事件不伪装普通攻击；自动法球仍跟随普通攻击订单/事件入口。
- 旧攻击前摇须被不同目标订单取消，相同强制目标不重复重置前摇；无效玩家订单、重复序号或越权席位不能制造呼救。新的内部规则不增加网络包种类、不直接改生命或分数。
- 状态只保存整数目标ID、截止帧和组员ID，放在unit.skillState，由现有检查点与校验和携带；双方使用match.playerTeams恢复。普通目标包16B、地面包20B，保留完整命令、事件、检查点与逐帧校验和，不能把隔离hooks或Node源码当原机观察。

## 模块与接线合同

`notifyCreepAggroOrder(match, issuer, order)`只在真实接受的目标订单后调用，包括same-target接受早退；`notifyCreepAggroAttack(match, attacker, defender, context)`在原攻击开始事件调用，手动技能攻击传`{nativeAttackEvent:false}`；`updateCreepAggro(match)`每帧在新订单前处理已到期的组。普通cast/groundCast/attackMove无需额外通知。

英雄`skillState.creepAggro`保存`{target,until,units}`；受控单位`skillState.creepAggroOwner`保存组所属英雄ID，0表示未占用。已有`nativeUserData`非0时不接管。平台阵营电脑映射为creep/structure或显式`nativeOwnerKind:"faction-computer"`，玩家召唤物保留原ownerActor区别。模块用现有`forceAttack`/`clearOrder`和`laneOrder`操作普通订单，不写伤害。

Source核对原脚本/原生表和导出配置，hooks覆盖隔离失败矩阵，actual必须经现有encode/apply/advance调用。仅完整Match实际通过后再交浏览器试玩回归；原机证据另列。

## 普通索敌、转火和失去目标

运行 `node games/dota/tests/lane_aggro_match_e2e.mjs`。使用实际出兵、防御塔和英雄，复核普通索敌与 CH2 两个不同的范围。

- 普通及强化近战、远程和攻城单位使用各自 UnitWeapons 的 acquire。覆盖两方和固定点边界的前后一个整数。攻城车排除于英雄呼救，仍可自主攻击。普通目标进入 500 至 700 之间时不能抢走塔的现有有效目标。
- 敌方英雄在 500 以内点人后塔立即转火，英雄跑出有效攻击距离、死亡、完全隐藏或失去视野时不能一直盯着旧目标。塔不得寻路追人或离开原地。正在攻击的其他目标不会在旧组计时结束时被清掉。
- 隐藏目标不能继续被自动索敌或在攻击前摇结束时作为新弹道的目标。已离手弹道走原命中流程。普通兵失去自动目标要继续索敌或回到原路线，不能追踪迷雾内坐标。双方视野、队伍、碰撞半径、有效攻击距离、两秒再触发、攻城车例外和逐帧重演须保留。
- 原图 DO2 的 600 范围注册位于 C2 观战席特殊处理路径，不能覆盖常规对局的 CV2、CX2 和 CH2。遗漏原生引擎的未观测排序时须说明，不凭空添加目标优先级。
