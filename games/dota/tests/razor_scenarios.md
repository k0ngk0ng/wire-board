# Razor acceptance scenarios

Classic English 6.83d `E002` owns `A1E7/A1DP/A1E6/A1AO`; upgraded Eye of the Storm is `A1UV`. Tests and this failure inventory precede implementation. Results, authenticated function bodies, native tables and replay artifacts stay in `.local/dota/validation/razor/`. Source and independent simulation results never establish original native runtime or release acceptance.

## Source, resources and numerical boundaries

- Map/JASS digest, hero slot order, tavern, native command targets, original MDX/BLP or sound-event dependency changes silently.
- Obsolete Eye of the Storm aura objects `A00N/A1AP/A1AQ` replace this map's actual scripted ultimate.
- Native omitted fields or evaluation-count initialization are presented as runtime observations. Business comparisons use fixed256 positions, integer hundredths, basis points and microsecond deadlines.
- Hero actor and army team are confused in a four-seat match or AI order. Timers, proxy identity, integer ability bits or visual state are omitted from checkpoints.

## Plasma Field

- Tooltip min/max and a continuous swept annulus replace AK5/AS5: 60 ms callbacks, evaluation1..40, radii `36*n` through20 and `36*(41-n)` afterwards, 37 inclusive circle centers at ten-degree increments, each radius100.
- A target is hit more than once per phase or the group is reset before evaluation20 damage rather than afterwards. Evaluation20 and21 can hit the same outer target twice.
- Damage uses the target's distance instead of the current ring radius, captured cast rank instead of live learned rank, or loses `(10+20*r+(80+50*r)*radius/700)/2` and its hundredth quantization profile.
- The moving center freezes at cast origin. Caster death incorrectly removes a JASS timer without a registered death event.
- CH1 loses enemy/alive/nonstructure/no-A04R filters or invents organic/visible/no-ancient/no-ward filtering. Native immunity damage admission remains explicitly profiled.
- Original `h092`, `Razor's_Plasma_Field_FX.mdx`, `Lightning_Ball_Tail_FX.mdx` or chest ChimaeraLightningMissile is replaced by invented rings or arcs; birth-only sequences loop silently.

## Static Link

- The native ANcl unit command is silently expanded because B85 contains a null-target script branch. Its point fallback remains source evidence with native admission pending.
- Enemy hero admission excludes spell-immune heroes despite physical channel flag9, or includes friendly/nonhero/ward/dead/invulnerable units. NNI spell block fails to consume the accepted cast while suppressing link creation.
- The source 700 exact distance boundary breaks early or remains active at700+1 fixed unit. Visibility, stun, ordinary orders or later spell immunity breaks a script link without source evidence.
- B55 performs fractional continuous damage stealing instead of integer `rank*7*trunc(eval/20)` at evaluation1 and every20. Captured rank changes mid-link. Eval160 grants the eighth second; eval161 ends it.
- Positive/negative eight native item-ability bits stack by cast instead of overwriting the same raw IDs, or the 18-second cleanup from an earlier link cannot clear a later overlapping link.
- Source/target deaths do not independently clear the deceased unit's bits while the surviving side retains its own18-second timer. Link visuals/proxy do not stop on distance/death/termination.
- CLSB original texture, color `(0.3,0.5,1,1)`, endpoint movement, `h088` body/height/scale or its800 sight is discarded.

## Unstable Current

- Movement differs from native self AUau4/8/12/16%, is delayed until a spell or doubles on repeated stats queries.
- B15's first real nonillusion learning registration is missing, or every unit's targeted spell triggers retaliation. B05 requires an enemy hero, exact Razor target and AP5's eight excluded ability IDs.
- Native A1AK40/70/100/130 organic AOcl damage and A18D purge are conflated. Magic immunity, mechanical hero, ward, invulnerability and spell block need separate admission.
- A18D's rank0.5/1/1.5/2 second B0BN duration, DataA/DataB1 and DataD/DataE0.3 are replaced with guessed modern Dota2 slow constants. Native purge movement/attack update curves, beneficial-buff removal and proxy cast timing remain explicit pending profiles until shared/native evidence exists.
- The pinned Game.dll static recovery proof is ignored: A/B1 initializes both reductions at100%, recovers each by1 at its full duration, and does not end slow at the separate300 ms pause. DataD is the nonhero pause and DataE the hero pause; neither is a reason to use full PauseUnit or erase arbitrary script state. Native dispellable-buff classification and movement-controller pause details remain pending.
- Damage/proxy/lightning/slow state escapes the checkpoint, or damage attribution is silently changed from e00E to Razor.
- The map-wide AF2/AG2 entering-unit hook is missed: e00E is hidden, unpathable, invulnerable and has20-second timed life, independent of the earlier retaliation impact.

## Eye of the Storm

- A hidden/invisible, dead, allied, A04R or n00L target wins selection; a target at525 exact is excluded. Lowest absolute life is replaced by percent life, hero priority, nearest target or a live snapshot after delayed release.
- BZ5 initializes its running life minimum to999999: units at that exact life or above cannot win, while one hundredth below can.
- Normal BG5 nonstructures and Scepter BH5 structures differ incorrectly; BH5 excludes emow and uzig. Native enumeration ties use an explicit stable-ID simulation profile.
- The first50 ms callback fails to fire, modulo intervals0.7/0.6/0.5 and0.55/0.45/0.35 drift, or acquiring/removing Scepter during the same active storm fails to affect the next callback and target filtering.
- Strike damage37.5/50/62.5 is immediate, magical or tied to native visual AOcl damage defaults. PDI2's300 ms delayed physical attack profile remains captured even when the target moves or the storm ends.
- Armor is applied after the delayed hit; structures lose armor; five assigned WN bits become unlimited stacking. BC5 ignores unassigned WN[5], so32 wraps to0 and the next hit starts1.
- Per-storm BA5 cleanup only reverses its own contribution instead of removing shared original WN abilities from every recorded nonstructure target. Caster death and30-second dummy death omit cleanup or cancel already scheduled PDI hits.
- Real h081 OutlandStorm height400, FORK LightningForked.blp or BoltImpact is replaced by hand-drawn effects. Missing native A1DJ DataA fields are asserted observed zero damage rather than an explicit default profile.

## Repeatability

- Source/hook checks omit any rank; actual match bypasses pick/learn/cast/mana/cooldown/windup or compact encode/decode operations.
- Mid-field/link/retaliation/storm restore changes unit stats, timed strikes, raw ability bits, resources, visuals or checksum. Visual queries mutate gameplay.
- Normal operations exceed20 bytes or headless results are called browser/native GPU observations.

Run `PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/razor_source_e2e.py`, then `node games/dota/tests/razor_hooks.mjs`; after root registration, use `PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/razor_source_e2e.py --candidate` and run `node games/dota/tests/razor_match_e2e.mjs .local/dota/validation/razor/candidate/combat.json`.

The test-local archive reader authenticates existing shared cache reads and writes missing ranges only below this hero's validation directory. The candidate contains the complete registered roster. The runtime checks include real learning, actual spell windups/costs/cooldowns, negative attack release clamped by the shared simulation profile, native HERO-to-fort50% damage and all four checkpointed skill timelines. Browser/GPU, original native timing and native purge acceptance remain root-owned work.
