# Phantom Assassin acceptance scenarios

The classic6.83d hero is Ewar, Mortred, key phantomAssassin, slots A0YM/A0PL/A03P/A03Q. Tests and failure scenarios precede implementation. Source, hook, actual match, candidate and lint evidence stays under `.local/dota/validation/phantom-assassin/`. Native WarcraftIII execution and PRD algorithms remain unobserved.

- Dagger changes original60/100/140/180 damage, halves damage incorrectly for heroes, loses mana30/25/20/15, cooldown6seconds, cast range1200, captured Dagger rank or impact-time Coup rank.
- Tooltip pure damage is silently mapped to ordinary P6I1 spell damage: UL4 actually uses P6I3 ATTACK_TYPE_HERO/DAMAGE_TYPE_MAGIC. Pure profile must preserve native flags and pending ethereal/immunity behavior rather than claim native matrix calibration.
- Dagger cannot crit or uses attack PRD; UL4 explicitly rolls independent GetRandomReal(0,100)<15 and multiplies by1.2+1.1*current ultimate rank. Exact15 boundary must fail; the attack counter must remain independent.
- IJ1/ID1 becomes an immediate hit, changes30ms timer/1200speed/36unit step, checks arrival before its unconditional step, applies a fixed timeout absent from the source, or drops moving/hidden targets.
- NNI only checks at impact rather than initial US4 admission; lost targets, death or native4422 disjoint still invoke UL4, or caster death wrongly removes a pending projectile.
- The h010 WardenMissile unit loses original height65, flying sight600/600, A04R/Arav/Aloc, null-killer KillUnit, native corpse duration3.34seconds or checkpointed flight/death position.
- A0YL slow loses50% movement-only reduction or rank1/2/3/4second durations, becomes an attack slow, changes B092/SlowTarget resource, or ignores its e00E source-owned native slow proxy.
- Dagger critical floating text loses integer damage plus exclamation mark, target position, font0.02, height64, native velocity0.0355, fade2/lifespan3seconds, red RGBA or visibility/observer restriction.
- Phantom Strike loses friend/enemy notself organic targeting, cost50, range1000, cooldown14/11/8/5seconds, exact target coordinates or departure PhantomStrike.mdx.
- Source SetUnitX/Y is replaced by a collision offset, pathing search or automatic Blink disjoint; NNI blocks UR4 despite no script NNI guard.
- Friendly Strike grants IAS/attack orders, enemy Strike fails A1CO's130IAS or attack order, or stopping/casting/moving wrongly removes the buff before a source termination.
- UT4 counts hits instead of ATTACKED starts: the fourth own attack at the tracked target removes IAS; any own attack on another target, source/target death or3second timer also removes it.
- Blur becomes native invisibility, ignores hidden enemy heroes, uses creep presence, changes1625range or CB1's live/enemy/nonstructure/A04R/ancient-exception hero filter.
- II5's100ms poll and eight consecutive reverse-state evaluations are replaced by immediate transitions or a shared timer independent of actual conditions. Death/no ability must preserve the original skipped evaluation/counter behavior.
- Blur uses opacity25 as a byte instead of native75% transparency/63alpha, hides the allied/observer minimap, loses A13F/B0A2/nativeInteger4302 states or clears Smoke's alternate icon state improperly.
- Blur fails native AEev20/30/40/50 or GT1's item-based stacking. GT1 starts from Blur and optional A0MX, multiplies every Butterfly by.65 and Talisman/Halberd by.75, then f32/R2I quantizes `(1-GR1)/.05` into A2V3's five-percent levels.
- GT1 silently uses ideal rational40% where original float32 produces35% for rank1 Blur plus Talisman. Gear order, zero-timer drops and native strongest AEev selection must be explicit profiles.
- Learning Blur recomputes old aggregate state even though GT1 is only called by relevant permanent-item pickup/drop. The current native Blur, installed aggregate and native item chance retain strongest selection.
- Evasion applies after damage or procs dependent on hits, prevents spells, loses miss feedback, bypasses never-miss flags or loses deterministic RNG/counters in checkpoints.
- Coup changes native15% chance or2.3/3.4/4.5 multipliers, attacks allies/buildings, substitutes ideal0.032220914for originalGame.dll table320/10000or shares state with Dagger's independent random test. The native inclusive23bit critical draw, ability counter initial1/increment/reset and original coefficient table are statically verified; counter admission, death/illusion lifecycle and critical/evasion ordering still require runtime calibration. Evasion's equality must still fail.
- Source EF1 has no Ewar Scepter branch but modern upgrades are invented, or Blur becomes a modern activated smoke ability.
- AI reads hidden positions to issue attacks/spells, bypasses legal human targets/costs, cannot use both active slots or reads presentation queries that mutate simulation state.
- Source/headless success is reported as original-machine behavior, graphics/audio parity or all112hero completion.
- Browser acceptance must retain the original h010 WardenMissile projectile and its visible GPU pixels, original SlowTarget attachment, native red critical floating text, PhantomStrike departure model and friendly/enemy command differences. Checkpoint restoration must reproduce the flight and effect state without network asset fetches.
- Browser Blur acceptance must verify byte63 material opacity after eight100ms evaluations, return to255 after enemy proximity, no native invisibility, allied minimap retention and enemy minimap suppression using actual painted minimap pixels with a declared visible-location fixture.
