# Captured cooldown window failures

- Accepted spells retain only an end deadline, so UI reconstructs the original duration from a later learned rank, native variant, Scepter state or inventory.
- A cancelled/rejected windup creates a cooldown window or spends resources before effect.
- A manual attack ability, immediate auxiliary order, item use or passive reincarnation bypasses captured start/end metadata.
- Auxiliary commands index their command number instead of their declared cooldownSlot; shared item groups acquire separate slot-based windows.
- A zero-duration operation, expired deadline, exact deadline or adjacent frame produces a division-by-zero mask, locks a legal action or mutates the original raw deadline semantics.
- Metadata and the original authority deadline disagree after reset, inventory movement or restore; read-only UI queries allocate or mutate gameplay state.
- Leshrac base and off instances overwrite one another's start time when native-family presentation changes or a cast is cancelled.
- Axe's hero execution clears the raw cooldown but leaves a visible historical mask; a nonhero execution incorrectly clears it.
- Skeleton King's reincarnation cooldown is missing, restarts on revival/rank learning or consumes a cooldown when Aegis takes priority.
- Pending casts and active cooldowns lose their true windows during checkpoint/reconnection or peer replay.

The common contract is `hero.skillState.cooldowns[cooldownSlot]={beginFrame,untilFrame}` and `hero.skillState.itemCooldowns[cooldownGroup]={beginMs,untilMs}`. Item milliseconds use the existing `(frame-started)*50` clock. Original authority arrays and deadlines keep their existing behavior. Historical duration is never inferred from current rank or current item data. Legacy deadlines without matching metadata remain explicitly unknown.

Run `node games/dota/tests/cooldown_state_e2e.mjs`. Reports and initial red evidence are written under `.local/dota/validation/combat-framework/cooldowns/`. UI rendering, original MDX resources and native visual acceptance are separate owner checks.
