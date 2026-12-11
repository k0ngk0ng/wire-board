# Dragon Knight 6.83d validation

All outputs live in `.local/dota/validation/dragon-knight/`. Tests precede implementation. Initial failures are retained as `initial-red-*.json` and logs. Source and independent-match results do not establish native Warcraft execution or release readiness.

## Original entry points

| Skill | Native source | Script chain |
| --- | --- | --- |
| Breathe Fire | A03F / ANbf | Native Ucs1–4/Nbf5 fields; H12 only references the learned skill during the unrelated original hero replacement path |
| Dragon Tail | A2AI learning carrier, A0AR / AHtb cast ability | N71 → EC3 → EB3 → EA3; EE3 → ED3; EM3 → EL3 → EJ3/EK3; VT1 handles shared transform refresh |
| Dragon Blood | A0CL / AUau, player research R006 | N61 → EF3 → EG3; preserve all three rarm effects and omitted native fields |
| Elder Dragon Form | A03G / AEme, H00F/H00E/H00G | N81 → EM3 → EY3 → EX3 → EW3 → EV3 → EZ3 → EH3; P6I mode1 retains original attack/damage enum evidence |

Corrosion stores one shared target expiry, retains the first source/timer phase on refresh and evaluates damage before checking expiration. A timer created at0 and refreshed at0.5 to expire at5.5 therefore performs its final evaluation at6. The hook fixture verifies5.5/5.95/6.0 seconds. The50ms simulation tests the attack watcher at2450/2500ms; it does not claim to observe a native2499ms event.

## Failure scenarios

- Source identity, Unit/Ability overrides, tavern, exact research order, native hero attributes or original resource hashes differ; imported model, portrait, missile, attachment, animation or sound references are missing.
- Breathe Fire incorrectly uses modern damage reduction, attack debuff, modern range, a static circle, repeated damage per sweep, uncaptured rank, a native burn default as a proven mechanic, or attacks allies/structures/magic immune units. The declared preview geometry must cover endpoint 500, adjacent fixed integer outside, widening 150-to-250 radius, moving/invisible targets, caster death and restoration. Native ANbf collision, friend/enemy admission, DataE default, cap enumeration and exact sweep remain unobserved.
- Dragon Tail uses the ANcl learning wrapper as the damage spell, forgets EB3/EA3 hidden AHtb rank mapping, changes ordinary/dragon cast range, loses cooldown during transformation, gains modern 900 projectile speed, skips spell block or immunity, or allows movement/attacks/spells through stun. Cover four human and four dragon levels, 150/400 range, 100 mana, 12/11/10/9 seconds, 25/50/75/100 damage, 2.5/2.75/3/3.25 seconds, flight/disjoint and captured rank. Missing Cool8, target/buff fields above rank4 and exact 0.01-second conversion are explicit native-default profiles.
- Dragon Blood uses native AUau regeneration as percent regeneration, leaks a party aura, replaces ordinary attributes with dragon unit prototype STR21/AGI17, or pretends R006 missing native defaults are established. Verify 2/3/4/5 HP per second and original tooltip armor declaration 3/6/9/12 with full anomalous R006 source retained; native rarm composition/defaults remain pending.
- Elder Dragon Form uses modern black dragon/Scepter mechanics, incorrectly changes the learned level or attribute growth, uses red/blue splash for green, omits red corrosion, gives dragon flight pathing, resets ordinary inventory/cooldown, expires late, survives death unexpectedly, mutates shared definitions, or recurses through stats/blueprint. Verify pure replacement definitions, original models/portraits/missiles/heights/scales, +25 move speed, range500, BAT1700, point500, hover targeting ground, three exact 60-second deadlines, checkpoints and death. Native AEme activation/death/order/cooldown timing remains pending.
- Corrosion only hits buildings based on misleading tooltip, procures on direct hit without EX3/EW3 damage watch, requires positive damage, fails zero damage, follows wrong source after refresh, restarts the one-second timer when refreshed, ticks beyond its original evaluation boundary, kills a low-life target, treats the hero divisor0.75 as all resistance, clears on caster death/form loss, or forgets native target key805 shared across owners. Cover canceled attack watches, 2.5-second watch boundary, same-source spell damage, 20 raw damage/second, nonlethal branch, target death, refresh phase, source ownership, immunity and deterministic restore. Native damage-event micro-order and fractional P6I rounding remain explicit profiles.
- Blue frost omits splash targets, affects red/green forms, confuses 3-second Afrb with generic slow, uses modern 30% IAS rather than original Misc20%, applies to mechanical/structure targets, or loses original Bfro visual. Cover 30% movement and20% attack slow, strongest Bfro grouping, refresh, organic/air/ground, splash radii100/200/250 with100/75/50% damage, misses and checkpoint replay. Native frost spread/immunity/stack/debuff defaults remain pending.
- Actual-match selection, learning, compact player input, accepted costs, cooldowns, cast range, stats, ordinary attacks, splash, status, death or checkpoint restore fail despite callback fixtures passing. Never hardcode hero roster index or length. Ordinary operations must stay at most20 raw bytes.

## Reproduction

1. `python3 -B games/dota/tests/dragon_knight_source_e2e.py`
2. `node games/dota/tests/dragon_knight_hooks.mjs`
3. After root registration and root-authorized complete candidate generation: `node games/dota/tests/dragon_knight_match_e2e.mjs .local/dota/validation/dragon-knight/candidate/combat.json`

The source test records the original map/JASS digests, resource membership and source functions in `source.json` and `data.json`. The hook test records deterministic callback scenarios in `hooks.json`. Actual-match cases record original selection, gameplay and checkpoint results in `match.json`. Browser/native-pixel acceptance remains root-owned and separate.
