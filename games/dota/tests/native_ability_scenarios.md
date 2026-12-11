# Native ability identity behind learned commands

The source case authenticates A2AI ANcl and A0AR AHtb from the original map, including all eight native levels, the original empty Animnames field and the original Storm Bolt projectile. Generic Sven fixtures verify the shared pipeline and do not establish Dragon Knight readiness or native runtime parity.

- A learned command retains its command slot, learned rank and cooldown slot while modifyRank may select an existing nativeAbility and nativeRank. Explicit native rank uses that actual definition's level range, including five through eight behind a four-level wrapper.
- Queries are pure. A missing or invalid native source cannot silently fall back to a different ability. Existing commands without native overrides preserve their previous behavior and lifecycle context shape.
- Native target classes, mana, cooldown, cast range and cast time use the resolved source rank. The actual source controls animation and projectile data. An explicitly empty native animation leaves the current action rather than taking the wrapper's unrelated animation.
- Spell start, effect and end contexts retain the logical command slot and report the actual ability plus nativeRank. Windup cancellation and channel transfer preserve the accepted source and emit exactly one end event.
- Accepted windup source and rank are captured before later learning, form changes or variant selection. Availability, control states and current resources are still checked at effect time; an unavailable command cannot release a captured effect.
- Projectiles capture actual ability identity, native rank, effective rank data and source projectile metadata. A later change to the caster or shared source cannot change an in-flight shot. String and object projectile definitions are supported, including an explicitly absent model.
- Actual projectile impact, checkpoints and deterministic peer replay retain the captured logical and native rank. Ordinary operation messages remain at most twenty bytes.

Reproduce with `python3 -B games/dota/tests/native_ability_source_e2e.py` and `node games/dota/tests/native_ability_e2e.mjs`. Artifacts belong under `.local/dota/validation/fixed-rank/native-ability/`.
