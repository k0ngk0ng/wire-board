# 引导期间电脑决策验收

先写失败场景和真实入口测试，再修改共用电脑逻辑。测试读取当前完整原图 combat.json，通过真实 DotaMatch、computerOrder、platform-rules、PlatformStream 和二进制操作接口执行；临时为 Sven 安装的引导钩子仅验证共用契约，不代表沙王已注册或原机已观测。

- 共用 channel 早退不能遮住英雄显式提供的 channelAiOrder；没有钩子或返回 null 时必须继续引导，不能落入普通 aiOrder、低血回家或攻击推进。
- 专用钩子只在有效英雄正在引导时调用；前摇、排队施法、死亡、眩晕和非 playing 阶段继续遵守原拦截。钩子查询不修改规则状态。
- 钩子返回普通 stop 等合法操作，actor 强制使用请求席位。覆盖十席 actor3、阵营0，不能用 hero.team 或钩子伪造的 actor9 取得另一席位权限。
- 返回命令经过 encodeOperation/decodeOperation、apply、正常帧推进及 ENDCAST；包长不超过20B，不能直接清 channel 或私写伤害。保存可复跑的脚本、包内容、校验和与检查点重演结果。
- 真正 platform-rules bot 返回操作，再由 input 接受和 advance 执行；同席已有 pending 时不重复下令，重复序号被拒绝。测试明确不把 Node 源模块结果当已更新的 Go 嵌入规则包。
- PlatformStream 接收正常 automated 视图时阻止人工输入；取消托管只恢复输入权限，不重置英雄、帧、序号或引导。手动 stop 通过原二进制入口取消，自动决策不放在 onTick。
- Warlock Upheaval、Crystal Maiden Freezing Field、Bane Fiend's Grip 使用真实原图施法进入引导，未选择专用策略时保持原行为和检查点重演。
- 沙王只为 Sand Storm 提供专用决策；可见、有效、550范围内的敌人使其继续，等于550及相邻fixed256整数分别验证。隐藏、死亡、友军、结构、A04R、非例外远古、无敌、魔免与locust不构成有效目标，机械与空中敌人仍有效。
- 不读取不可见敌人的坐标来决定去留；无目标时返回正常 stop，查询本身不取消人类引导。Epicenter和Burrowstrike引导不由该策略提前终止。

共用产物保存在 `.local/dota/validation/sand-king/channel-ai/`；沙王隔离和完整候选测试继续保存在 `.local/dota/validation/sand-king/`。完整候选、浏览器与原机验证各自记录，不互相替代。
