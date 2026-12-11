# Shift order queue

These scenarios precede implementation. The compact protocol already preserves the optional boolean queue flag. This gate uses real DotaMatch commands and original map pathing. The 64-entry bound, one dispatch per unit per frame, queued stop/hold as completed barriers and patrol completion at its first destination are explicitly preview profiles, pending original native queue calibration.

- A queued move must preserve the active move, attack windup, spell windup, channel and teleport until completion. Multiple queued destinations execute FIFO and remain private to the issuing hero or owned controllable unit.
- Invalid flags including null and queued configuration commands reject before consuming sequence or pending state. Explicit false and absent flags execute identically. Failed immediate commands retain the existing queue; accepted immediate combat commands clear it, including a repeated same-target attack.
- Each destination completion releases the next move; an attack releases after its target dies or disappears; a cast, pickup or item order releases after completion or failure. An invalid deferred command is consumed once and cannot recursively dispatch another command in the same frame.
- Queue admission uses structural command validity. Cast resources, target survival and ability availability are checked when the command reaches the front. An unavailable or dead-target front entry cannot stall following entries.
- Stop and hold occupy one dispatch frame. Attack move and patrol release at their reached destination. A path with no remaining route releases instead of permanently holding the queue. Status conditions retain entries until the unit can process them; death and accepted replacement orders clear entries.
- A full preview queue rejects an additional entry without changing any existing entry, active order or windup. Every retained operation is detached from caller mutation. Read projection is pure and detached.
- Owned unit orders validate owner actor and controlled unit identity, and do not consume a hero queue. Foreign, dead and uncontrollable units reject. Owner/hero death and summoned death cannot revive queued orders after restoration.
- Checkpoint and deterministic replay preserve entries, active route, channel timing and consumed failures. Queues contribute to checksum while operation payloads remain at most20bytes; no queue state travels as ordinary expanded network state.

Run `node games/dota/tests/order_queue_e2e.mjs`. Results, exact compact operations and a checkpoint are retained in `.local/dota/validation/combat-framework/order-queue/`. Passing this preview does not close original native queue limits, exact stop/hold/patrol semantics or source runtime acceptance during every control status.
