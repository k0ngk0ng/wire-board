# 原生命值上限与伤害阶段

对照为 Warcraft III 1.26.0.6401 的 `Game.dll`，SHA-256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。以下上限结论来自 REA/Rizin 静态指令；原机伤害事件和计时器顺序仍未观测。

原 `common.j` 定义 `UNIT_STATE_LIFE=0`、`UNIT_STATE_MAX_LIFE=1`。`SetUnitState` 注册入口 `0x6f3c5ea0` 调用 `0x6f27af20`；LIFE 分支通过单位虚表 `+0x124` 转到 `0x6f28b1f0`，写入单位 `+0x98` 的生命属性。该路径先限制非负值，再经 `0x6f477350 → 0x6f4a92b0` 按内部 `+0x80/+0x84` 边界钳制。

最大生命 getter 的虚表 `+0x130` 指向 `0x6f28b080`，同样读取单位 `+0x98`，再由 `0x6f4773e0` 返回内部 `+0x84`。因此 LIFE 写入使用的上界就是原最大生命，而不是可任意增加的临时生命。

复跑以下测试会保存原枚举摘要、完整静态 Evidence 和报告：

```sh
python3 -B games/dota/tests/native_life_source_e2e.py
```

产物位于 `.local/dota/validation/life-phase/clamp-proof/`。这项证明只覆盖该生命写入路径及其最大值；不覆盖完整攻击／伤害矩阵、原 `EVENT_UNIT_DAMAGED` 与生命扣减的全部交错、零计时器时刻、死亡标志、治疗／反伤重入或多次薄葬的注册顺序。

独立规则另提供所有已选英雄共同接收的 `onBeforeLifeDamage`：普通免疫、抗性和已有入伤修正完成后，回调读取完整归一化伤害与扣除前生命，然后才扣生命；既有 `onDamage` 仍收到完整数值并在死亡检查前执行。该模拟边界保留伤害事件与生命保护的区别，不能用减少事件伤害伪装薄葬。测试夹具与原生静态证明分别标注。
