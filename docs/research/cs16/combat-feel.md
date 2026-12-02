# 战斗手感、受击方向反馈与电脑交战走位对照

## 固定原版样本静态证据

对照同一既有第三方归档中的服务端 `cs.so`（SHA-256 `608904a0357af349466c7b34e69f224268090e3b553b5d46bf13b180001c9d8c`）与客户端 `client.dll`（SHA-256 `2dad31c59dabbddfaae5c9df0577899fda5f3f68bce6b492ef3d280faf34e5e7`），以 Apple LLVM `objdump` 读取关键指令，未运行原版游戏。

| 机制 | 原版静态位置与规则 | 本平台实现 |
| --- | --- | --- |
| 受击减速与大硬直 | `cs.so` `CBasePlayer::TakeDamage`（`0x110730–0x11076c`、`0x11124a–0x11135e`），大硬直武器位掩码 `0x1d64e108`（`scout/aug/sg550/galil/famas/awp/m3/m4a1/g3sg1/deagle/sg552/ak47`）。非蹲姿、非腿部命中且目标速度 `< 300 u/s` 时叠加沿远离攻击者方向 `170 u/s` 击退并设 `m_flVelocityModifier = 0.65`；其余武器（含 MP5 等冲锋枪）及蹲姿／腿部命中设 `0.50`、无击退。 | `Player.VelocityModifier` 以整数 `0..99`（`0` 代表正常 100%）保存，仅在非致命玩家命中时触发，保持原死亡抛动规则不变；自席位投影与 `motion.wasm` 同步重演。 |
| 减速恢复 | `cs.so` `CBasePlayer::PreThink`（`0x1127d2–0x112832`）：仅在着地时每帧将 `m_flVelocityModifier` 递增 `0.01` 并乘以当前速度，直至恢复 1.0。 | `movement.go` 在着地分支首段按每 100 FPS 帧 `+1`、乘 `next/100`、满 100 归零处理，空中不推进恢复。 |
| 无甲受击晃屏 | `TraceAttack` 规则：未戴头盔头部受击 `punchangle.x = max(-12°, -damage/2)`；无护甲胸腹受击 `max(-4°, -damage/10)`。 | `combat.go` 在无甲出血命中（`fx == 1`）时以定点角度施加 `RecoilPitch`，保留既有的两倍视角晃动射击公式。 |
| 停火精度重置 | 停火后 `m_bDelayFire` 转入延迟衰减：连射计数截断至 15，0.4 秒后每 0.02 秒减 1，归零后恢复枪械基础 `m_flAccuracy`；手枪松键后归零计数。 | `WeaponState` 增加 `DelayFire` 与 `DecreaseShotsAt`，归零后按 `baseWeaponAccuracy` 恢复步枪与冲锋枪基础精度。 |
| 受击方向指示 | `client.dll` `0x194a4e0` 与 `0x194a850`：距离 `<= 50 u` 点亮四向，否则用前向与侧向点积阈值 `0.3` 独立判定前／后／左／右四边。 | 服务端在 `hit` 事件记录 `dir`（`1..16` 为 22.5° 世界方位扇区，`17` 为近身全向），投影层仅发给受击者本人；前端 `damage-indicator.ts` 纯整数换算为四边红色光晕、中心红弧与短闪。 |
| 客户端插值帧对齐 | `renderer.ts` 远端插值晚于最新权威帧约 70 ms（7 帧）。 | `BattleRenderer.displayedFrame` 向 `InputChannel` 提供夹逼在 `[frame-8, frame]` 的视觉渲染帧作为 `viewFrame`，与服务端历史命中回溯对齐。 |
| 电脑交战走位 | 平台独立策略（非官方电脑样本运行证据）：仅通过常规 `BotInput` 队列和可见目标／公开受击方向驱动。 | 按武器类型在视野内主动左右横移、管理距离、换弹退避、障碍与落差检测及偶发规避跳跃；视野外受击时仅依公开 `dir` 转向索敌。 |

## 验证入口

- 失败场景清单：`games/cs16/engine/combat_feel_failures.md`
- 引擎与服务端测试：`go test -count=1 ./games/cs16/engine ./games/cs16/server`
- 前端方向指示器测试：`node --experimental-strip-types --test games/cs16/tests/web-damage-indicator.test.mjs`
- Chromium 布局与受击红边 E2E：`CS16_CLOCK_REPORT=current node games/cs16/tests/clock-audio-browser.mjs`
