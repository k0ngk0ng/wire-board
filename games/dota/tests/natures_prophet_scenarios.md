# Prophet / Furion 6.83d 验收场景

先核对原112目录、原对象与完整JASS，再冻结失败场景和红测试，最后编写独立实现。原目录Emns，index20，runtimeKey为空；本模块key采用`naturesProphet`。不得以prepared代替注册、实际Match、浏览器或原机通过。

- 原名Prophet、Furion，原MalfurionNoStag模型与portrait，原酒馆[2,1]，技能槽必须是A21E/A01O/AEfn/A1W8。所有原对象字段、模型、材质和函数均须留下摘要；缺原始依赖应失败。
- Sprout必须来自H23/H33/H43/H63及其共享辅助函数。覆盖单位与地面施放、友军/敌军、自身、地空、有机/机械、魔免、Locust、死亡、无视野与spell-block的实际源码门。树木必须用原始destructible及蒙版产生真实寻路/LOS，不能只画环或施加假root；覆盖生成位置、数量、朝向、生命周期、砍树、技能转换、重叠、地图边缘及检查点。
- Teleportation的XM1在SPELL_CHANNEL注册H83；H83只在两端DestroyEffect原FurionTeleportTarget并向盟友发出3秒白色ping。真正等待来自AEbl的Cast字段3/2.5/2/1.5秒，不能在onCast后再加同样channel。保留平台500ms原英雄castPoint相加的声明模拟profile，原native两者关系待观测。覆盖未探索拒绝、已探索无当前视野、不可通行落点修正、停止/移动/受控/死亡取消、effect前无费用/冷却、两端原特效在取消后继续其原模型生命周期、重放和精确完成帧。
- ForceOfNature_Main/HC3/HB3/H93均为未注册旧代码：WF1第20英雄调用空XN1，全文无ForceOfNature_Main引用。必须保存完整源证据，不将旧方形d=125+75rank、C2I<=SUI、RGBA175/255/175/175当实际游戏机制。活跃AEfn原对象Area150/225/300/375、DataA2/3/4/5、efon、BEfn60秒、射程750、160魔法和37秒。原DLL静态消费者已证所有合格真实树先处理，查询结束后只以min(DataA,count)限制生成；所有CreateUnit请求使用原目标点。接入统一queryNativeCircle fixed256/targetMask64/alive，kit不作RJI whitelist或中心圆二次过滤；原树rad/ghost可达性、最终pathing和BEfn交叉仍unknown，不能称原机已证。覆盖活树/死树/临时树/非树、树不够与无树、主人席位/颜色和可控制性、主人死亡后保留、原efon白色255顶点/550HP/21-23普通攻击/A12G可驱散标记、砍树/pathing/LOS/原复活时钟及检查点。
- Wrath of Nature必须追踪HF3/HE3/HD3与原代理真正拥有的native链能力，不把候选枚举当native跳链。覆盖原起点单位/地点、全图候选、最远/最近优先、可见性、目标过滤、初始伤害和7%增长、16跳与神杖矩阵、首目标与后续候选、无目标、目标死亡/失视/免疫/位移、spell-block、代理归属/等级、跳跃间隔/速度、每目标一次和重放。声明native尚未观测的精确行为，不用现代版本数值补空白。
- 所有业务边界均使用生命百分之一、fixed256、毫秒/微秒或basis points，覆盖边界等于及相邻整数。source/hooks测试只验证来源和独立回调；真实Match必须先由根代理注册，初始注册门保持红，不私改registry/build/assets/Go。
- Sprout共享合同需要统一活树查询与按id的KillDestructable，涵盖静态树与B005临时树，单树死亡只释放自己的蒙版/LOS并保留原回生或OA1 Remove时钟；没有公共实现时回调必须明确拒绝，隔离夹具不代表公共集成通过。玩家LY[139] disable-help入口也保持明确合同，默认false不能冒充完整玩家设置支持。
- 本轮经root新授权新增独立native-chain服务与E2E，先给合同后实现；Match、原树空间口与公共数值接线由root协调，正在发布39版保持冻结。此前六文件准备范围扩展为六个独占文件、上述独立服务/测试及`.local/dota/validation/natures-prophet/`；不改小地图、公共模块或他人文件，不创建下级代理。缺共享能力时先提出精确合同。

入口：`PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/natures_prophet_source_e2e.py`、`node games/dota/tests/natures_prophet_hooks.mjs`、`node games/dota/tests/natures_prophet_match_e2e.mjs`。原机、完整场景、PC/触屏与房间发布验收继续分开。

## 正式树木查询

- 从用户提供的 6.83d 英文地图和原始 DestructableData 表读取树类目标、半径与原始类型。原地图六种树的字段半径均为 0，模型、选圈和寻路贴片不能被拿来反推额外范围。原生 CPoPos 的实际半径仍须原机验证。
- 实际 DotaMatch 覆盖原始静态树与临时 B005 的重叠、在树中心开始的零半径、半径内外相邻 fixed256 整数及斜边界。改变查询返回值不能改变树实体，错误目标掩码和非树装饰不得命中。同一位置砍掉一棵仍保留另一棵的寻路与视野，死亡树不能重复转换。
- 检查点必须保留临时树身份、死亡与定时移除。查询不主动复活树木，场景恢复时不得遗漏挡路或视野遮挡。真实树列表必须遵循现有 `livingTrees`、`killSquare` 契约，技能转换由各自的原生命令判定。
- 先知不存在活跃树圈时不得每帧扫描整张图。树圈在场时仅核对已创建的树木。砍断事件须写入对应树的死亡帧并保留定时移除。
- 大招直接施法须使用英雄技能 A1W8 或 A1W9，A07X 与 A0AL 只属于代理。魔法消耗从无缺蓝的初始状态测量，生命损失在首击结算时测量，避免一秒一次的恢复污染断言；其后继续回放到原定 500 帧。

## 原版传送小地图信号

- H83 的 `PingMinimapEx` 仅对施法者盟友生效，使用目标坐标、3000 毫秒、白色与非特殊标志。通过 UI 的 MinimapIndicator 找到实际 Minimap-Ping 模型，读取原始四张 BLP。原机静态分支表明白色、非特殊信号使用普通 Stand，3000 毫秒后进入普通 Death 333 毫秒，额外效果标志为真才会用名称含 AllyPing 的片段。不要绘制替代图案。
- 同阵营五人使用相同坐标，其他阵营与旁观者不得显示信号；取消传送也应保留信号到原定时点。检查点与刷新要从信号当前阶段恢复。验证首帧、阶段转换边界、终点前一帧及终点、重复施放和重播。浏览器必须看到实际像素变化，开关信号不得影响小地图视野与相机边框。
