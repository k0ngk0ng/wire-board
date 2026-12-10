# Luna acceptance scenarios

The source is classic 6.83d `E005`, original name Moon Rider, proper name Luna Moonfang. Command slots are `A042/A041/A062/A054`. The native mbounce weapon, research upgrades, native Lucent Beam and scripted Eclipse are distinct mechanisms. Source/tests precede implementation; artifacts stay under `.local/dota/validation/luna/`. Native mechanics that have not been observed remain explicit and keep the hero unready.

## Source and original resources

- Map/JASS identity, original slots/icons/hotkeys/learning limits or an original model changes unnoticed.
- A referenced function/resource bypasses authentication and registration, or an unselected hero model is loaded.
- Passive skill icons are presented as active casts, Beam/Eclipse are conflated, or source tiny carrier values become generic damage.

## Lucent Beam

- Any rank changes 75/150/225/300 damage, mana 90/100/110/120, 800 range, 6 second cooldown or 600 ms stun.
- A projectile replaces the native zero-speed beam. A friendly, dead, mechanical, ancient, invulnerable or immune victim is admitted.
- The stun fails to interrupt movement, windup, casting or teleport, recovers on the wrong frame or loses its original native visual inference status.
- Original `effects/Eclipse.mdx`, origin attachment or ScoutDeath label is lost or replaced.

## Moon Glaive

- Research `Remg` with native `ratc` is replaced with uniform nearby damage. Rank four must research six extra targets, giving seven total.
- The original mbounce weapon's 500 radius, 900 speed, SentinelMissile, target types or per-hop 35% loss is ignored.
- A chain applies every secondary hit at once, restarts at Luna instead of the prior victim, loses raw damage metadata or applies mitigation twice.
- A secondary is treated as a new primary attack: rerolling crit, replaying primary procs or recursively creating another Moon Glaive chain.
- Two primary attacks interfere; a checkpoint loses a pending hop or changes subsequent damage/random state.
- Native retarget, repeated-target, miss, evasion, special-attack or damage-rounding behavior is claimed calibrated from object tables alone.

## Lunar Blessing

- Flat 14/22/30/38 damage becomes a percentage, benefits creeps/structures/enemies or excludes friendly melee heroes.
- The exact 900-unit fixed-point boundary, self benefit, strongest same-buff grouping or owner death handling is lost.
- Damage bonuses bypass common stats or multiply another hero's base-damage percentage bonus incorrectly.
- R00I research is granted to every aura recipient: the original eligible unit list contains only E005.
- The +1000 sight research, default day/night sight or checkpoint state is lost; native aura linger and daytime sight/cap are falsely declared observed.
- Persistent TrueshotAura/GeneralAuraTarget models have unstable keys, survive invalid targets or mutate state when queried.

## Eclipse

- The native ANcl carrier is treated as a targeted spell; the original immediate evaluation and 600 ms timer are lost.
- Normal count 5/8/11, Scepter 6/10/14, cap 4/60, 700 radius or initial Lucent Beam rank capture is wrong.
- Beam level zero becomes a free level-four beam on Luna; the separate non-E005 fallback to level four is lost.
- Eclipse adds Lucent Beam's stun or rereads a newly learned Beam rank during an active cast.
- `XH3` eligibility loses source-player visibility, enemy/dead/structure/ancient/marker/immunity filters or the explicit `u009` exception.
- A selected `u009` causes damage or consumes its per-victim hit counter instead of drawing the original random ground beam.
- The three source random draws before group selection are removed, a no-target pulse does not consume its count, or ground VFX coordinates/lifetimes differ.
- A death stops the trigger before the next original scheduled evaluation/random draws, or the independent ten-second Moonstone night ends on caster death.
- The first immediate pulse is evaluated with the subsequently issued Moonstone override instead of the pre-override state.
- Multiple Eclipse casts share hit counters, a mid-cast Scepter acquisition/drop changes captured limits, or checkpoints lose pending beams/night/effects.
- Native manual TriggerEvaluate/GetTriggerEvalCount ordering, GroupPickRandomUnit selection or Moonstone clock restoration is claimed observed without runtime evidence.

## Integration

- Human/AI costs, cooldown, target admission and common stat/sight/time interfaces differ.
- Gameplay data escapes skillState; an accepted primary/secondary attack, timed pulse, persistent original effect or restored checkpoint diverges.
- Four manually exercised skills are marked ready while native unknowns or original visual verification remain outstanding.
