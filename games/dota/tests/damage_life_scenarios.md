# Normalized damage and life phases

These isolated extension tests precede the shared hook. They use actual DotaMatch units and the normal damage entry, with an explicitly synthetic protection callback. They verify extension order and full damage notifications, not the complete native Grave implementation. Artifacts stay under `.local/dota/validation/life-phase/` beside separately identified REA evidence.

- A pre-life callback sees unmitigated raw damage, runs before immunity/invulnerability rejection, or runs after HP has already changed. The immutable context must retain original HP, maximum HP and integer frame.
- Only the damaged hero's kit can protect it, a dead caster loses a previously installed protection, or a helper silently filters allied hero targets. Every selected kit receives the pre-life stage.
- A protection callback can only reduce the returned damage amount, loses the full event notification, is followed by premature death, or mutates immutable event metadata. HP padding/flooring stays distinct from damage reduction.
- Nested pre-life damage overwrites its parent's context, invokes post-damage callbacks in the wrong order or notifies/rewards death more than once. Existing post-damage reentrancy and per-life guards must keep working.
- UnitDamageTarget-based execute skips the shared phase; native KillUnit/no-reward removal incorrectly produces a damage event. Preserve the original distinction rather than adding a generic Grave bypass.
- A callback writes fractional/unsafe/negative HP, checkpoint recovery loses effect state, or deterministic replay changes the event order/HP. Native maximum-HP clamp, damage-event dispatch placement and zero-timer ordering remain separate native questions.
