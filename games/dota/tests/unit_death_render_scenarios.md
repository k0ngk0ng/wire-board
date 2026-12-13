# Renderer death and ancient preview validation

The original renderer failure scenarios were recorded before renderer implementation; the core owner later replaced the shared `unit_death_scenarios.md` filename with core-only scenarios. This separate renderer document preserves the scope without editing that owner's file.

- Actual hero and lane-creep damage must retain the source model Death after0HP, including after the battle entity is deleted. Captured team, model/form, scale, color, fixed256 position, facing, height and phase are independent from the live entity and historical event list.
- Never substitute a fake explosion, repeat Birth or invent a500ms lifetime. Full original sequence names/indices and durations remain distinct from UnitData entity removal and the explicitly named Misc preview phase schedule.
- Warm rewind and fresh visual reconstruction must recover the same rule age and phase, without restarting Stand, duplicating bodies or replaying already-past original SND. Native model children and particles follow their original transforms and source lifetime.
- The browser must use current extracted combat metadata by default. An outdated experimental export can lack the original bounty table or the activated Sven form.
- Record each corpse SND at its track time on the event bone. Compare the pivot transformed into world coordinates at playback with the actual spatial source in fixed256. A mesh origin, stale bone, duplicated sound, missing SND or movement of a reused vector must fail the check.
- A source-only or renderer-call check cannot substitute for actual pixels. The dedicated browser scene runs real Match damage, original map navigation/vision and production World/NativeModels/Battlefield. Same-frame GPU differencing toggles only the selected original model tree and its own particles.
- Root-capable building animation must be independent from alternate properties. The confirmed seated form uses original Stand Alternate and Attack Alternate sequences on rooted Aro1/Aro2 ancients. World passes that marker through the sixth `createStatic` argument, keeping individual animated buildings, original rock projectiles, real rotation, death and shadow paths.
- Compare both normal and alternate poses against independent original-index CPU skinning and retain all five seated model screenshots. A real tower must acquire a legal visible original-map target, play source Attack and render its original rock across continuous frames through attackImpact.
- Compare the seated animations with the original rooted pose and keep ordinary units in their normal animation family.

Captured corpses consume the core's explicit `complete-mdx-death-then-original-misc-preview` profile. Rendering uses exact rule age from phase begin and0–49 integer milliseconds of display interpolation; `sequenceDurationMs` and `phaseDurationMs` are separate. Native phase-transition scheduling is not claimed observed.

Run `node games/dota/tests/unit_death_source.mjs`, `node games/dota/tests/rooted_ancient_hooks.mjs`, `python3 -B games/dota/tests/unit_death_browser.py` and `python3 -B games/dota/tests/rooted_ancient_browser.py`. Outputs remain under `.local/dota/validation/unit-death/`. Main assets, shared core, registry, Go and versions belong to root or their owners.
