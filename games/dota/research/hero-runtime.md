# Hero runtime contract

The active goal covers all 112 original 6.83d heroes. A catalog entry, compiled JASS function or generic damage substitute does not complete a skill. A hero becomes selectable only after all four skills, original resources and deterministic match scenarios pass. The room stays a development preview until the original team structure and full-game acceptance pass.

Runtime skill implementations live under `shared/hero-kits/`. Each module exports one kit with these optional callbacks; resource deduction, cooldown admission, sequence validation and the canonical frame clock remain in the common match engine.

| Callback | Contract |
| --- | --- |
| `target(slot)` | Return `unit`, `point`, `none` or `passive`. |
| `canCast(match, hero, slot, target)` | Additional admission after common health, stun, rank, mana and cooldown checks. |
| `modifyRank(match, hero, slot, baseRank)` | Return the effective rank data for upgrades; do not mutate shared source data. |
| `unitDefinition(match, hero, base)` | Return an original replacement unit definition for a native transformation. Queries are pure and must not recursively call blueprint or stats. |
| `modifyAttributes(match, hero, attributes)` | Modify integer attributes before derived HP, mana, armor and attack are computed. |
| `onCast(match, source, order, rank)` | Apply the accepted spell effect. Common code already consumed mana and started cooldown. |
| `onCastStart(match, source, order, rank)` | Run after legal range/target admission and before the windup and costs. False cancels a native start without its effect. |
| `onSpellStart(match, caster, context)` | Broadcast each accepted hero/item spell start before costs, including a legal hero start subsequently cancelled by its own source callback. |
| `onSpellEffect(match, caster, context)` | Broadcast the accepted hero/item effect before its kit or item effect; source filters decide whether a passive observes it. |
| `onSpellEndCast(match, caster, context)` | Broadcast once for a cancelled windup, completed nonchannel effect or ended channel, with original ability/slot/target/item, reason and completed flag. Ordinary completion currently uses the effect frame; native backswing timing remains unobserved. |
| `onUnitDeath(match, killer, victim, context)` | Broadcast once per native-death simulation before custom resurrection admission. KillUnit has null killer. Native AIrc/AOre event behavior remains unobserved. |
| `onLearn(match, hero, slot)` | Initialize the successful skill rank at the exact learning frame. |
| `onImpact(match, source, target, hit, rank)` | Apply a scheduled skill projectile impact. |
| `onTick(match, hero)` | Advance that hero's timed skill state before ordinary death/respawn processing. |
| `onAttackRoll(match, source, target, hit)` | Modify a basic attack before the high-ground miss roll; use the match random generator. |
| `onAttackStart(match, source, target)` | Observe an actual attack windup, including one later cancelled. Broadcast once per selected kit. |
| `onDamage(match, source, target, amount, type)` | Observe settled damage, including valid zero damage. Broadcast once per selected kit. |
| `onAttackHit(match, source, target, hit, damage)` | Apply hit-dependent effects after physical damage, never after miss. |
| `onAttackImpact(match, source, target, hit, damage)` | Observe every physical attack impact, including secondary bounces and misses with zero damage; native bounce chains can schedule the next flight here. |
| `onAllyAttackHit(match, auraOwner, source, target, hit, damage)` | Apply shared aura effects, with original range and unit filters. |
| `onDeath(match, killer, hero)` | Return true to handle a special resurrection after Aegis priority and before normal bounty/death accounting. |
| `modifyStats(match, hero, stats)` | Modify completed base hero stats without recursively calling `match.stats(hero)`. |
| `modifyUnitStats(match, owner, target, stats)` | Apply a selected owner's aura to any unit's completed stats. Queries remain pure; each native aura owns strongest-source selection and stacking. Mana regeneration uses integer hundredths per second. |
| `abilityAvailable(match, hero, command)` | Pure availability for a declared normal or auxiliary command; hiding preserves its stored cooldown. |
| `autocastState(match, hero, command)` | Return `{enabled}` for a supported original autocast, otherwise null. |
| `onAutocastOrder(match, hero, command, enabled)` | Configure only that autocast state. Do not spend mana, start cooldown, replace combat orders, break channels or emit a spell effect. |
| `onAbilityOrder(match, hero, command)` | Apply a declared immediate native auxiliary order through the common admission pipeline. |
| `modifyIncomingDamage(match, source, target, amount, type, options)` | Return nonnegative integer hundredths after ordinary hero/item resistance and armor but before HP settlement. |
| `onDisjoint(match, target)` | Cancel a kit's explicitly dodgeable native flights after the target generation changes. Script-tracked flights require separate source evidence. |
| `presentation(match, hero)` | Return original model-only opacity/time scale or source minimap properties without changing rule state. |
| `modifySight(match, unit, baseSight, isNight)` | Modify a unit's original day/night sight, using original research eligibility. |
| `timeOfDay(match, hero)` | Return an active `{phase, begin, until}` override; caster death does not clear an independent original time effect. |
| `aiOrder(match, hero, target)` | Receive the hero unit, return a legal spell operation or null; ordinary movement, shopping and objectives remain common. |
| `visuals(match, hero)` | Return persistent original attachments with stable keys, unit targets, model paths and attachment names. |
| `audioLoops(match, hero)` | Return current desired original loops as stable token/key/source records and optional captured world coordinates. Rendering reconciles them after restoration without replaying old sound events. |

All extra gameplay state belongs in `hero.skillState` or a separately declared match checkpoint collection. Modules must not keep mutable gameplay state in closures. Snapshot restoration and checksums include that state. Imported frame/unit helpers belong in `shared/simulation-units.mjs`; the kit modules do not import `match.mjs` or `combat-rules.mjs`.

Auxiliary descriptors retain command, abilityId, rankSlot and cooldownSlot. Optional fixedRank overrides the learned rank, while an explicitly captured projectile rank still wins. An immediateOrder descriptor can declare usableWhileSleeping only when its original order permits that exception. Autocast on/off and immediate abilityOrder use ordinary 12-byte operations with command in arg. Configuring autocast does not itself cast; a kit issues the actual automatic spell through the normal deterministic order pipeline.

Original physical transformations pass through Match.blueprint and replace the original model, portrait, shadow, weapon and physics definition together. The renderer applies Hex and source-declared Sven presentation with their existing precedence. modelScaleBasisPoints affects original body scale and attached effects only; it does not change collision, pathing, attack range, sight or independent portrait scale. Original command-button autocast animation is a prepared MDX overlay, not a replacement icon or drawn border.

Ordinary attacks capture their original projectile and weapon splash/bounce description at release. Later form expiry does not change an in-flight projectile's captured weapon. This does not establish every native on-hit orb's release-versus-impact behavior. A kit's attackAbility hook uses the real attack point, interval, physical roll, projectile and miss pipeline; native spell-start dispatch must be explicitly declared when the original orb has that event.

`applyRoot` stores independent native-buff-bound roots and optional attack disable. It interrupts only an existing attack windup; spells, items and channels remain available. Native buff removal or the exact integer deadline ends the restriction. Original nonhero initial/max mana is retained from UnitBalance in hundredths, allowing global regeneration on real mana-bearing creeps and summons.

`beginChannel(unit,{ability,slot,durationMs,target})` transfers the accepted spell lifecycle into checkpointed `skillState.channel`. Legal new combat orders/items, stop, stun and death end it once. Invalid actions, learning and purchases preserve it. Channel deadlines run after pending commands and before kit ticks; ordinary unit movement/attack waits, while kit timers continue. This is a declared frame simulation profile, including Freezing Field's 99 timer explosions; native same-frame ENDCAST ordering remains unobserved. Computer fallback orders wait until the channel ends.

Explicit `skillSound` loop events use a bounded token and original prepared WAV. `skillSoundStop` addresses only that token. The platform routes these through its native `audio.loop`/`stopLoop` port, and pure desired-loop state restores playback after a checkpoint. SoundInfo label fields remain separate from explicit JASS overrides; native spatial attenuation is not established by retaining those fields.

Persistent visuals are reconstructed from state by `visuals`, with stable `key`, `source`, `target`, `skill`, original `model` and `attachment`, `phase`, `sequence` and `loop`. A ground resurrection can specify `allowDead`. Original scripted flights can use `kind: "projectile"`, fixed-point `x/y`, world-unit `height` and optional `facingMilliRadians`. `kind: "ground"` uses the same coordinates with target zero and the current terrain visibility. Emitted `skillEffect` operations are transient unless marked `persistent`; persistent events are not drawn a second time. A model without Stand cannot silently loop Birth. Neither visual queries nor renderers change gameplay state.

`unit.skillState.slows` groups equal native buffs by `stackGroup`: use the strongest movement/attack reduction in each group, multiply independent movement groups and add independent attack-speed reductions. `unit.skillState.armorBonuses` uses `source`, `ability`, `stackGroup`, `armorHundredths` and `until`; equal groups use their strongest value. Entries apply while `until > match.frame`; a script with a polled strict expiration must compute its actual removal frame. `killNoReward(source, target, reason)` performs an explicit kill without normal bounty, last hit, deny or experience; a source script can distribute experience separately through `giveExperience`.

`unit.skillState.attackBonuses` uses `damageHundredths`, with equal native groups taking their strongest magnitude. A flat bonus stays outside Sven's base damage multiplier and keeps its final hundredth remainder. `launchAttackBounce` creates a real secondary physical attack projectile from the prior impact, retaining native missile data, reduced raw damage and kit-owned visited-target metadata. Secondary hits do not repeat primary on-hit or ordinary aura procs. Native target selection/revisit/miss rules require their own source/runtime evidence.

`attackPercentBonuses` uses signed `damageBasisPoints` and the same native-group magnitude rule. It adds to base-damage percentage and leaves flat bonuses outside. `speedBonuses` uses positive movement/IAS basis points. `directSightReveals` and `trueSightReveals` separate one target's team visibility from invisibility detection; a direct reveal marks only its existing 64-unit vision cell, never an invented area radius.

`damage(source, target, amount, type, {creditHero})` preserves an original proxy source for damage/death observers while directing ordinary rewards to an explicitly declared main hero. Model-free proxies expose their original `definition`. `deathNotified` prevents an outer damage callback settling a nested lethal hit twice and is reset by actual resurrection. This does not establish original engine damage-event micro-ordering.

Persistent effects can declare `audienceTeams` and `observers`; source team membership is checked at the render boundary. `floatingText` events carry original evaluated text, target, RGBA, font, height, velocity, lifespan and fade parameters. An owner-only InterfaceError uses its own global message path, not the unit-text contract. Comma-qualified original attachment names resolve individual model bones.

`match.disjoint(unit)` advances a checkpointed `disjointGeneration`. Ordinary ranged and explicitly declared native spell flights capture the target generation on release. Source-script tracking, including Chain Frost, is not silently discarded. `kind: "unit"` visuals use original unit MDX bodies with absolute fixed coordinates, native scale, opacity byte, animation time scale and an optional explicit model elapsed time. Unit opacity multiplies original layer/geoset opacity while preserving the original texture mask.

Source-data modules live under `build/`, accept the existing `CombatData` reader, and return original hero/ability parameters plus explicit script-derived supplements. Every declared resource passes `combat.resource`; every original function used for a supplement passes `combat.function`. Unimplemented mechanisms keep the hero disabled. Named simulation profiles remain development previews until native acceptance; source and headless checks do not mark the 112-hero release ready. Original spell/attack visuals are emitted as operations with the relevant source/target, model and original sequence/attachment metadata.

Sven and Sniper have been migrated with their repeatable tests. Skeleton King and Lich have manual skill, original-model browser and accelerated full-match scenarios. Luna additionally exercises the secondary attack stage, hero-only damage aura, native night-sight research and independent Eclipse visual phases. These development kits are not a 112-hero release: Lich autocast, native status/PRD/bounce/clock boundaries, other heroes and the full original team structure remain explicit work. Data preparation and kit validation do not mark unimplemented skills complete.
