# CS 1.6 Combat Feel, Damage Direction, Clock Position, and Bot Dodge Failure Scenarios

## 1. Round Clock Position (Desktop & Mobile, Normal & Fullscreen)
- Desktop fullscreen (`[data-room-fullscreen][data-fullscreen-toolbar-overlay]`) inherits `top` from the fullscreen selector and `bottom: 12px` from the later `.cs16-match-hud` rule, stretching the flexbox across the viewport height and rendering the clock over the crosshair in the center of the screen.
- Desktop normal mode places the clock at the bottom instead of the top center edge.
- Top-center clock overlaps the fullscreen toolbar, vitals, money, ammo, or overflows horizontally at 640px/1280px desktop or 320px..1180px mobile.
- Planting C4 fails to hide the round clock.

## 2. Combat Tagging (VelocityModifier), Flinch, Accuracy Reset, and Hit Registration
- MP5 or other non-large-flinch hits fail to set `VelocityModifier = 50` or fail to apply per-frame grounded `vel = vel * modvel / 100` decay with `+1/frame` recovery (no "sticking/tagging" slowdown).
- Large-flinch weapons (`ak47`, `m4a1`, `awp`, `scout`, `deagle`, `m3`, etc.) on standing non-leg hits fail to apply `VelocityModifier = 65` and `170 * Unit` knockback when speed `< 300 * Unit`, or wrongly apply knockback when speed `>= 300 * Unit`, crouching, or hitting legs.
- `VelocityModifier` is applied while airborne instead of only while grounded, or leaks into public opponent projections, or fails to reset on round start / death, or breaks old saves where `velocityModifier` is 0/omitted.
- Client WASM `PredictMotion` diverges from server `movePlayer` when `VelocityModifier` is active.
- Firing a rifle/SMG spray (e.g., 6+ AK-47 shots) leaves `WeaponState.Accuracy` stuck at `12500` (or `3500` after 1 tap) permanently even after releasing fire and waiting for `Shots` to decay to `0`, causing subsequent standing single taps to miss wildly.
- Releasing fire with `Shots > 15` fails to cap `Shots` at `15`, or pistol `Shots` fails to reset on release.
- Friendly fire disabled still tags or knocks back teammates; fall or C4 damage wrongly applies player-hit tagging.
- Unarmored head/chest/stomach hits fail to apply victim aimpunch (`RecoilPitch`), or armored hits wrongly apply aimpunch.
- Client `viewFrame` ignores the 70ms remote interpolation offset when sending inputs, causing shots at moving/strafing targets to miss behind their visual hitbox.

## 3. Directional Red Damage Indicator & Privacy
- Taking damage from left, right, front, or rear produces no directional red screen-edge glow or central pain arc, or highlights the wrong side relative to the player's current view yaw.
- Close-range damage (`<= 50 * Unit`) fails to highlight all four directions, or fall damage wrongly shows a directional indicator.
- `Event.Dir` leaks to other players/spectators/enemies (must be projected ONLY when `event.Kind == "hit" && event.Target == seat`, and never contains attacker coordinates or distance).
- Damage indicator persists after death, round reset, epoch change, or recovery snapshot, or intercepts pointer/touch events.

## 4. Bot Combat Movement & Dodging
- Bots stand completely still (`MoveX == 0, MoveY == 0`) during gunfights at close-to-mid range instead of actively strafing left/right and managing combat range.
- Bots strafe blindly into walls or off ledges instead of checking collision/floor clearance and reversing strafe direction.
- Bots stand motionless while reloading in front of a visible enemy instead of strafing/retreating.
- Bots violate the 30-frame visual reaction window, break objective movement (CT bomb defuse movement / hostage escort), or leak dodge state into public player projections.
- Bots shot from outside their vision cone fail to turn toward the incoming damage direction to acquire the attacker (without peeking at hidden enemy coordinates).
- Old saved states lacking new `BotMemory` dodge fields fail to restore or panic.
