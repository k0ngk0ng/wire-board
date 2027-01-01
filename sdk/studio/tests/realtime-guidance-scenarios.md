# 即时工程指导的失败场景

- 新建即时工程没有随包分发同步 skill，外部 AI 只能得到普通接口说明。
- AGENTS、即时规则或开发、修复、测试提示词未引用固定 skill，换入口后遗漏约束。
- 原生工作室和网页生成的提示词要求不同，复用工程时退回等待 ACK 的实现。
- skill 只要求帧率或 ACK，没有原生输入到实际画面、连续画面推进和快慢连接并存的指标。
- 工程自报流畅度通过被当作可信审核结果，或性能报告没有绑定源码和构建产物摘要。
- 回合制工程被错误要求遵循即时动作的预测与显示预算。

先运行 `node sdk/studio/tests/realtime-guidance.mjs` 与 `go -C sdk/studio/native test . -run TestRealtimeInstructionsRequireFluencySkill -count=1` 验证缺失，再修改生成实现。真实审核门禁另由隔离宿主的流畅度 E2E 验证。
