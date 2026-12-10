# Accepted spell projectile stage

- The helper receives an already accepted cast. It does not spend mana, start cooldowns or re-run target selection.
- Missing targets, zero-speed immediate effects, explicit speed/damage and homing timing remain distinct; no unknown hero is replaced with another hero's spell.
- The source/target/slot/rank, frame, coordinates, speed and timer policy survive checkpoint/replay. Before the computed arrival the target does not lose life.
- Sven retains its original-source 35 ms/35-unit movement and two-step arrival policy. Other native projectiles select their own explicit policy.

Run `node games/dota/tests/projectile_helper_e2e.mjs`.
