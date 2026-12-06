# 手雷操作、动态准星与喷射精度、观战切换及准星目标识别对照

## 固定原版样本静态证据

对照既有第三方归档中的 `client.dll`（SHA-256 `2dad31c59dabbddfaae5c9df0577899fda5f3f68bce6b492ef3d280faf34e5e7`）与 `cs.so`（SHA-256 `608904a0357af349466c7b34e69f224268090e3b553b5d46bf13b180001c9d8c`），通过 Apple LLVM `objdump` 读取指令与跳转表，未运行原版程序；参考重实现仅作结构对照。

| 机制 | 原版静态位置与规则 | 本平台实现 |
| --- | --- | --- |
| 手雷拉环与切枪取消 | `CBasePlayer::ItemPostFrame` 在 `m_flNextAttack <= 0` 且按住 `IN_ATTACK` 时直接调用 `PrimaryAttack()`（无上升沿限制）；`CHEGrenade::Holster` 清零 `m_flStartThrow` 与 `m_flReleaseThrow`。 | `grenades.go` 移除 `!p.Previous.Fire` 限制，掏出期间按住左键在 `NextAttack` 到点瞬间立即拉环；`combat.go` 与 `inventory.go` 在切枪、丢枪、购买／拾取自动装备及非手雷武器帧中统一调用 `CancelGrenade`；前端 `grenadeLocalFeedback` 不在未拉环或不足 500 ms 时提前触发 `throw`，`renderer.ts` 保留 360 ms 投掷收尾动作。 |
| 步枪／冲锋枪连射精度 | `wpn_ak47.cpp` 等武器公式 `((shots^3)/divisor) + base` 按逐发浮点累加并截顶。 | `combat.go` `spreadFor` 修正 `(power/divisor)*10000` 整数截断为 `int(int64(power)*10000/int64(divisor))`，使 AK47／M4A1／UMP45／P90 等连射逐发增大扩散。 |
| 动态准星扩张 | `client.dll` `CHudAmmo::DrawCrosshair`（`0x1941500–0x1941ae3`）：按武器跳转表 `0x1941be0` 查 `(iDistance, iDeltaDistance)`（MP5 `6/+2`、M4A1 `4/+3`、AK47 `4/+4`、M3 `8/+6` 等）；`GetWeaponAccuracyFlags` 按离地 `×2`、下蹲 `×0.5`、超速（手枪 `0`、步枪 `140`、P90 `170`）`×1.5` 及 USP／M4A1 消音与 Glock／FAMAS 连发 `×1.4` 计算基准间距；开火累加 `iDeltaDistance` 并钳位 `15`，透明度 `-40`（下限 `120`），线段长 `5 + trunc((dist - base)/2)`，停火每 10 ms 衰减 `0.013*dist + 0.1`。 | `crosshair.ts` 以定点毫单位整数链完整实现 `DynamicCrosshair`，`Board.tsx` 在渲染帧更新 `--cs16-xhair-gap`、`--cs16-xhair-len`、`--cs16-xhair-alpha`。 |
| 阵亡／观战切换 | `CBasePlayer::Observer_HandleButtons`：`IN_ATTACK` 切下一位有效目标，`IN_ATTACK2` 切上一位有效目标。 | 移除 `.cs16-spectator` 下拉选择控件，底部仅显示当前观看玩家名称；左键下一位、右键上一位，触屏点击画布左右侧切换，`presentation.ts` `cycleObserverSeat` 严格限于 `observerCandidates`。 |
| 准星目标身份识别 | `CBasePlayer::UpdateStatusBar` 与 `client.dll` `CHudStatusBar`（`0x1964900–0x1964df0`）：沿视线射线检测至 `MAX_ID_RANGE`（2048），跳过墙体、烟雾和致盲状态；友方显示名称与生命百分比，敌方仅显示名称不泄露生命，人质显示生命百分比，`hud_centerid` 居中置于准星下方，移开保持 2 秒延迟。 | `server/view.go` 仅对同队队友及独立旁观者下发 `health`，敌方始终为 `nil`；`target-id.ts` 与 `renderer.ts` 做墙体、动态门和烟雾遮挡检测，`Board.tsx` 在 `.cs16-target-id` 按原版阵营配色渲染并维护 2000 ms 保持与死亡／致盲／换局即清逻辑。 |

## 验证入口

- 失败场景清单：`games/cs16/engine/grenade_crosshair_failures.md`
- 引擎与服务端测试：`go test -count=1 ./games/cs16/engine ./games/cs16/server`
- 前端模块测试：`node --experimental-strip-types --test games/cs16/tests/web-crosshair-target-observer.test.mjs`
- Chromium 桌面／320 px 手机 E2E：`node games/cs16/tests/hud-grenade-browser.mjs`
