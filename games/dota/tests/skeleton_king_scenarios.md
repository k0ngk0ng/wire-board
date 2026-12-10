# Skeleton King acceptance scenarios

The fixture uses classic DotA 6.83d `NC00` and the original object tables and JASS. The four command slots follow `Buttonpos`, not the order of `heroAbilList`. Source extraction and runtime checks write repeatable results under `.local/dota/validation/skeleton-king/`.

The source test must run and fail before the new data reader is implemented. The match test must run and fail before the new kit is implemented. No native Warcraft III observation is implied by the deterministic browser-rule tests.

## Source and resource failures

- The map or JASS digest changes; a supplemental function disappears or its critical expression differs.
- The reader changes the original four spell slots, research positions, hotkeys, target types, ranks or learning limits.
- A model, icon, projectile, attachment or ability/buff supplement bypasses `combat.resource` or `combat.function`.
- The reader loads another unselected hero or publishes incomplete skills as selectable.
- Original `A01Y` native mana cost 160 is conflated with the independent `K94` slow trigger threshold 140.

## Hellfire Blast failures

- Any rank uses incorrect initial damage, 2 second stun, 8 second cooldown, 140 mana, 525 cast range or speed 1000 homing projectile.
- The fire damage occurs before projectile impact, at the wrong second, more than twice, or after a dead target has already completed death processing.
- The `K34` pulses at 3 and 4 seconds after impact are replaced with a generic native damage amount.
- The 20% slow is missing at stun recovery, its removal is early or late, or it incorrectly removes another stronger slow.
- A refreshed overlapping blast loses its independent damage timer, or the first `K34` completion fails to remove the shared original `A1VS/B0DN` slow.
- A friendly, structure, invulnerable or magic-immune target is admitted; a legal enemy or neutral target is rejected.
- An active attack, cast, movement or teleport continues through the stun; an unspent interrupted cast resumes automatically.
- The sword/hand cast fire, chest fire, projectile or original stun effect uses a substitute model or attachment.
- A checkpoint during flight, stun or fire damage changes the result or RNG state after restore.

## Vampiric Aura failures

- Any of the four ranks uses the wrong 15/20/25/30% fraction, heals above maximum health or computes healing from pre-mitigation damage.
- The aura heals from misses, denied allies or buildings. The native melee aura's organic recipient filter is conflated with the scripted ranged recipient filter.
- The ranged supplement ignores its disallowed ancient units or `A04R` marker exclusions. Its ordinary `AIpv` path heals from a nonorganic victim, or wrongly excludes a mechanical ranged recipient that passes `CT1`.
- The owner or a friendly melee unit inside 900 has no lifesteal; an enemy benefits.
- The scripted ranged refresh loses the 200 ms period, 925 acquisition radius, 900 retention check or ordinary ranged buff duration 3 seconds.
- A valid ranged unit at 899/900/901/924/925/926 units is handled at the wrong boundary or changes the result after restore.
- The `KZ4` special ranged or illusion path is conflated with the ordinary `AIpv` powerup path; its 250 ms registration guard or 2.5 second damage-watch timeout is lost.
- Multiple aura owners double-heal a single attack instead of respecting the original strongest buff.
- The original aura origin and lifesteal origin effects are absent.
- Persistent aura attachment keys change on a 200 ms refresh, the renderer creates a duplicate one-shot aura, or requesting visual state changes a checkpoint/checksum.
- A dead or removed recipient keeps an attachment. A dead owner keeps its own aura model, a normal ranged buff loses its existing 3 second linger, or a pending independent damage watcher is cancelled merely because the aura owner died.

## Mortal Strike failures

- Any rank changes the 15% chance or 1.5/2/2.5/3 damage multiplier.
- The bonus ignores mitigation, applies to a structure or ally, changes damage on a miss or consumes an unrecorded random source.
- A checkpoint changes critical rolls or subsequent match RNG.
- Native Warcraft III PRD distribution is claimed calibrated without native runtime evidence.

## Reincarnation failures

- Manual casting is allowed; an unlearned ultimate or illusion revives.
- Native mana 159.99/160/160.01 and script slow threshold 139.99/140/140.01 are not independently tested.
- Cooldown 260/160/60 seconds rejects the exact deadline or admits the preceding frame.
- The 3 second native revive is delayed to the separate `K84` 3.01 second selection callback.
- Aegis priority is bypassed, or an Aegis death incorrectly consumes the ultimate or produces the ultimate slow.
- A successful revival increments kills/deaths/bounty, restores at the fountain, loses the death position or repeats the resurrection.
- An ineligible native revival suppresses ordinary death accounting.
- The `A274` 900-radius, 75% movement and attack speed slow, 5 second duration or ground/organic filters are wrong.
- The reincarnation, thunderclap or overhead slow effects use replacement art.
- A checkpoint while dead changes the exact revive frame, position, health, mana or cooldown.

## Match integration failures

- Human commands and computer commands use different eligibility, resource or target rules.
- AI casts a passive, chooses a hidden target or repeatedly submits an illegal cast.
- Hero state lives outside `hero.skillState` or fails deterministic checkpoint/checksum restoration.
- Existing Sven/Sniper scenarios regress when the registry dispatch changes.
