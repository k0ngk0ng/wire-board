# 原触发器计数

对照为 Warcraft III 1.26.0.6401 的 `Game.dll`，SHA-256 为 `6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c`。以下是 REA/Rizin 的静态指令结论，不是原机计时观测。

| 入口 | 已确认行为 |
| --- | --- |
| 构造 `0x6f4464c0` | 触发器 `+0x58` 求值次数与 `+0x5c` 执行次数初始化为 0 |
| `TriggerEvaluate` | 注册 `0x6f3d5736` 绑定 `0x6f3c3f80`，转到 `0x6f448320`，直接调用条件链 `0x6f4480f0 → 0x6f447ba0`，不经过事件入口的计数递增 |
| 自动事件 `0x6f4482a0` | 先增加 `+0x58`，再求值条件；条件通过后，在 `0x6f4482be` 增加 `+0x5c`，然后调用动作入口 `0x6f4481a0` |
| `GetTriggerExecCount` | 注册 `0x6f3d57fe` 绑定 `0x6f3c1d00`，getter 读取 `+0x5c`；动作入口的 `+0x60` 不是该 getter 的字段 |

因此，剑刃风暴 VQ3 新建触发器后手动求值时 VP3 读到 0；计时器条件 1..19 继续伤害，条件 20 只清理，共二十跳、5000ms 清理。戴泽毒触没有手动执行，计时器首次动作 G05 读到执行次数 1；不能用求值次数替代执行次数，也不能把显式求值规则套到所有计时器的首次回调。

求值证据与四组回归保存在 `.local/dota/validation/native-clock/proof/`；动作计数的单独证据与复跑报告保存在 `.local/dota/validation/native-clock/exec-proof/`。

```sh
python3 -B games/dota/tests/native_counter_source_e2e.py
python3 -B games/dota/tests/native_exec_counter_source_e2e.py
```

原零计时器调度、同帧事件交错、触发器在当前事件中途订阅的行为，以及 Warcraft 数学函数和计时时钟精度仍需独立核对。静态入口顺序不能替代这些运行证据。
