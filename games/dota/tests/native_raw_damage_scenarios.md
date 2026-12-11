# Native raw damage phase failures

Original Assk A04E is phase 5. Authenticated static order is raw callbacks, numeric armor, then attack-type/defense-type factor. The callback requires exact Normal4 mask 16, independently of attack type or the ordinary attack flag. Its ranged flag selects DataD; non-ranged selects DataE. A04E has chance DataA=100 and block DataC=10/20/30/40; its dedicated empty map-SLK DataB cells statically resolve to zero. Source/native-default evidence is frozen under `.local/dota/validation/stone-skin-defaults/`.

- The raw hook is absent, runs after armor, runs after the type factor, or changes the existing post-mitigation hook's inputs/options.
- A script Normal4 call is rejected because it is not an ordinary attack, or a Cold/Magic/pure call is admitted from a display classification instead of its exact native type.
- Ranged selection comes from the caster's hero identity or projectile speed instead of the explicit native ranged flag and firing weapon definition.
- Legacy scripts with no declared native type are silently assigned Normal4.
- `D<=C` does not use DataB, `C==0` does not use the incoming damage as reduction, or the subtraction branch is incorrectly clamped back to DataB.
- Raw values, context types or hook results are fractional, negative, unsafe or contradictory and partly settle life before rejection.
- A pure raw query mutates source data, options, skill state or random state; misses trigger it; restored flights lose their captured physical context.
- Hook registration on a generic source-authenticated fixture is mistaken for completed Tidehunter or native runtime acceptance.

Run `node games/dota/tests/native_raw_damage_e2e.mjs`. The test temporarily installs only a pure A04E-derived hook on existing selectable hero kits, restores it in finally, and retains explicit fixture scope. Outputs stay in `.local/dota/validation/combat-framework/raw-damage/`.
