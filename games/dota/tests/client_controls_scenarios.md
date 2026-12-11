# 桌面框选、编队与技能点 E2E 失败场景

本页先于本轮输入／HUD 实现保存。浏览器加载真实生产 client、原资源与真实规则；fixture 通过原 spawnSummoned 建立两只本席位可控 courier，操作仍经实际输入、二进制流和 authority 执行。

- PC 左键拖动错误地移动镜头，或只画选择框却没有真正选择多个单位。
- 仅单击不再选择单位；右键指令、A/M/S/H、原边缘移屏或 NumPad 物品键回归。
- Shift 单击不能追加／移除；Shift 框选把原选择丢弃，或选中敌方、不可控友军、隐藏、死亡单位。
- 多选后只有主英雄或一只召唤物收到指令，或将本席位编号当成阵营编号。
- Ctrl+0..9 编队写入权威或丢失真实单位 ID；数字召回不恢复选择、不居中，或与 NumPad 物品键混淆。
- 空编队、单位死亡／消失、重开回合后沿用无效单位引用。
- 点击中下头像只选择不切镜头，或误覆盖血条、魔法条、命令格位。
- 未分配点数大于零时红色加号不显示数字、学习后不更新；给技能学习图标／冷却遮罩添加自定义数字。
- Shift 指令丢失 queue:true，或错误地给 pick/learn/buy/sell/restart/autocast 配置操作附加 queue。
- 客户端篡改 authoritative order、命中、路径或伤害来实现队列；多单位网络操作仍须原控制权验证。
- 失焦、取消、松开到黑边、布局变更后残留选择框或 pointer capture；触屏被误识别为框选。
- 宽屏 letterbox、手机横竖屏或 Pad 等比缩放后，框选命中仍用物理画布 backing 尺寸。
- A 准星图集透明，或在 HUD／不可反补友军处错误地切成禁止图标；合法性应复用 match.canAttack。

验收分别保存红记录、原 source/FDF 摘要、PC／手机／Pad 截图、可信 mouse/touch 输入记录、实际 authority 操作与单位位置。Shift queue 协议遵循 root 分配的可选 boolean 与最高 opcode bit 合同，权威执行由 Match owner 实现。
