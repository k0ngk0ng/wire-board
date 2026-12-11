# Native pause, fly height and Hex

These scenarios precede implementation. Keep actual-match results under `.local/dota/validation/control-status/`. Pause preserves orders/windup/channel and suspends unit actions; global timers continue. Hex interrupts the current order/channel, disables attack/spells/items, preserves identity/HP/mana/attributes and allows movement with the selected original critter speed. These are declared simulation choices until the native interactions are observed.

- Pause is replaced by stun, clears a queued path/windup, ends a channel or permits new battle orders while paused. Multiple independent pause tokens must release separately; repeated application of the same token is idempotent.
- An already due attack releases while paused, or cannot release when the final token is removed. Dead units and checkpoints must not leak pause state into another unit.
- Source fly height is treated as terrain height, loses fixed256 quantization/default height, changes pathing/grounded classification or is absent from checksum/recovery.
- Hex swaps the gameplay unit ID/key/HP/mana/attributes to critter stats, blocks movement, permits a skill/item/attack or survives actual native buff removal/expiry. Reapplying a removed buff must not revive a stale longer Hex.
- The native n0NZ Chicken model/scale/speed or independent white vertex color is replaced by an invented sheep or the original hero tint. Appearance and original animation properties must restore after Hex, including active Sven transformations.
- Dynamic native tint multiplies itself every frame, leaked tint survives a pooled model reuse, or fly height updates only when the unit moves horizontally.
- Business comparisons use floating-point speed/height boundaries or mixed fixed/world units; independent profiles are reported as native runtime evidence.
