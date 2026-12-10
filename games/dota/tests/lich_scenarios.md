# Lich acceptance scenarios

The source is classic DotA 6.83d `Ulic`: command slots `A07F/A08R/A053/A05T`. Tests and authenticated source records stay under `.local/dota/validation/lich/`. Source and callback/match tests precede implementation. Native object effects and JASS supplements remain distinct; a carrier spell's tiny native value is not the implemented damage.

## Source and resources

- The original map/JASS identity, button/research positions, hotkeys, mana, cooldown, learning limits or filters change without failing the source test.
- A supplementary function or referenced original model/icon bypasses `combat.function` or `combat.resource`.
- Unselected heroes or unused Scepter variant models are loaded by this reader.
- A native observation is claimed from static JASS or the browser simulation.

## Frost Nova

- Any rank loses the separate primary 50/100/150/200 and nova 75/100/125/150 damage; the primary must receive both.
- The exact 200-unit fixed-point boundary, enemy/neutral organic filter, invulnerability or magic immunity is wrong.
- The original `Bfro` movement 30% and attack 20% cold slow or 4 second lifetime is missing, duplicated, shortened by a weaker refresh or left behind.
- An invented projectile replaces the immediate native target effect after the original cast point.
- The original FrostNovaTarget or FrostDamage art is replaced, attached incorrectly or lost after checkpoint restoration.

## Frost Armor

- A friendly unit, self or structure cannot receive the shield; an enemy is admitted.
- The native 20 ms carrier is confused with the scripted 40 second armor effect, or 3/5/7/9 armor is replaced with the native carrier's 0.02.
- Recasting creates another independent shield poll instead of preserving the first 1 second poll phase. Armor disappears at equality instead of the first poll strictly after the latest 40 second deadline.
- A shielded unit's actual attack windup fails to slow its attacker, or a cancelled/missed/ranged/allied-deny attack is incorrectly excluded.
- The unconditional `SB4` overwrite to `A2U1/B0GV` is silently changed to the unused half-strength `A2U2/B0GW` branch.
- The 30% movement/20% attack slow lasts other than 2 seconds on heroes or 3 seconds on other attackers.
- The shared key 813 expiry stamp, 100 ms lead and independent timers lose their original refresh/strict comparison behavior.
- Death/removal leaves an invalid visual, an armor refresh stacks the same original ability twice, or a render query changes game state.

## Dark Ritual

- A hero, ancient, mechanical unit, structure, excluded `RYI` unit or enemy is sacrificed. A legal friendly nonhero organic unit is rejected.
- Current HP is replaced by maximum HP for the 25/40/55/70% mana conversion; cost 25, maximum mana clipping or integer rounding is wrong.
- Experience is distributed by a generic kill instead of `ALO/SQI/AXO` and the two independent allied/enemy groups within 1325 units.
- Summoned-unit half experience, original per-type overrides, group integer division or `B81` count exclusion is lost.
- The literal `SY4` use of `GetFilterUnit` is silently corrected or claimed natively calibrated without observation.
- A normal bounty, deny/last-hit counter or duplicate ordinary XP is awarded after the scripted XP grant and `KillUnit`.
- DarkRitualCaster/Target or the original mana text feedback is missing.

## Chain Frost

- `A05T`'s 0.01 native sleep is used as damage, or the initial interruption is moved to every impact.
- The original `e009` FrostWyrmMissile is replaced with a generic effect or a normal weapon projectile.
- Movement loses its 20 ms substeps, 13.5-unit step, 20-unit arrival threshold, integer carry across 50 ms frames or ten paused timer ticks after a bounce.
- The counter starts at the wrong number or the strict post-damage `SZ4 > MKO` check yields other than eleven initial-plus-bounce impacts for the normal limit ten.
- A random next target is chosen from a different set: source-team visibility, enemy status, 600-unit boundary, `A04R`, dead units, structures and exclusion of the current target must match `C81`.
- Bounce eligibility is conflated with damage eligibility. A visible magic-immune/mechanical/invulnerable bounce candidate must not be silently removed from the selection set.
- The ball stops merely because the caster dies, uses hidden targets for the next selection or becomes nondeterministic after a checkpoint.
- Scepter activation is guessed from a label, changes shared rank data, fails the original 850 range, rank-plus-one damage 370/460/550 or source limit 100000.
- Acquiring/dropping Scepter retroactively changes a chain already in flight.
- A pending flight, pause, slow or original model disappears on reconnect, has unstable visual keys or survives after the chain completes.

## Integration

- Human and computer orders bypass the same admission, target, mana, cooldown or effective rank.
- `modifyRank` mutates source data, armor bonuses bypass common stats, or `killNoReward` awards normal rewards.
- Any gameplay state is kept outside `hero.skillState` or declared unit skill state and fails checkpoint/checksum replay.
- The hero is marked ready before all four complete skill scenarios and original visual verification pass.
