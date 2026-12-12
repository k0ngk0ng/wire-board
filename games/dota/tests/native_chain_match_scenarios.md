# 先知原生链服务与转换接入验收

先写失败场景与E2E，保留模块缺失和旧转换规则的红记录，再实现独立服务。仅支持每次新建e00E上的一次A07X/A0AL；不修改正在发布的39版Match、registry、Go、资源清单或公共数值核心。

- e00E原UnitWeapons行省略castpt时，须先连接264289/260880的字段地址+5fc、原25f7a0 profile/SLK getter、4c9060/4c8ff0缺格返回aae470零实数，并证明原Profile也未设置castpt；不得将构建器get默认0当原值。
- 原source/profile缺少e00E castpt、AOcl 250000us请求、原DataC bd8f5c29/factor3f88f5c2或Spells0/Lightning10/flags1信息时失败。普通3等级16目标与神杖3等级18目标逐个匹配已封raw位序列，不能用每次10700basispoints近似替代。
- 从proxy effect初始化起首击与每跳请求250000us；推进终点前一整数/相等/后一整数、一次跨多期限推进、每次callback从自身deadline续建下一跳，不能从本次frame终点续加。
- DataB包含首发；0/1仍发首次，2/16/18分别停止在对应总数。visited包括首目标，禁止回访；最近以fixed256平方距离比较，等距保持宿主枚举先后。
- 首发raw在effect创建时捕获；下次发射读取proxy当前rank与DataA/DataB/DataC。英雄升级或神杖切换不自动改写已建代理。相同proxy重复施法拒绝；不同新proxy并行独立。
- 每次impact先选中并发出下一跳，再处理当前保护与伤害；当前目标消失停止当前与后跳；死亡但仍有原引用/位置的当前目标仍先选后跳，当前伤害由Combat归零。当前目标发射后失视仍按已捕获包结算，后跳重新读取可见性。原英雄死亡不取消有效代理链。
- 支持正常可见有机敌军/中立；结构、古代、ward、Locust、死亡/移除目标按明确平台准入排除。native ultimate魔免准入与最终魔法伤害免疫分开，魔免候选可以占一次访问并继续后跳。完整native flags与ANcl载体特殊矩阵不称已闭合。
- rawDamageBits在唯一交接点按floor(raw×100)量化为整数hundredths，再调用真实DotaMatch.damage；携带Spells0、Lightning10/mask1024、attack=false、ranged=true、原proxy源和英雄credit。保留最终LIFE精度不同的声明，不另写LIFE或护甲规则。
- 在真实DotaMatch对象中逐帧验证伤害、同期限顺序与checkpoint恢复；技能隔离场景验证所有普通/神杖rank、源英雄死亡、目标移动、状态、事件及可序列化状态。没有注册的全英雄输入验收保持独立红门。
- AEfn通过统一queryNativeCircle接收fixed256 point/radius、targetMask64与alive；不能自行改成RJI whitelist或树中心圆。处理所有返回的真实树后，按min(DataA,count)生成，0/1/少于/等于/多于DataA分别覆盖。
- Treant创建请求均使用原目标点，砍树发生在第一次spawn前；不逐树位置生成，不以DataA限制砍树数。候选的native rad与ghost由空间owner处理，CreateUnit最终pathing继续复用原召唤入口并保留unknown。
- B005静态/临时树视觉交给共用destructible renderer；先知visuals不再重复输出B005。Sprout、Teleport与原Treant主人/颜色/控制/60秒期限和现有行为必须回归。
- 保存JSON结果、red/green、输入摘要、raw traces、checkpoint摘要及限定lint结果。nativeRuntimeObserved始终false；完整静态consumer与完整英雄上线验收不能由本服务绿色结果代替。
