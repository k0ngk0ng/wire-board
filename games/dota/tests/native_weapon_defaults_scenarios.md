# Ordinary weapon missile-speed reader regression

Failure scenarios recorded before the regression test and before the root-owned reader change:

1. The test uses a replacement speed resolver, cached combat output or encyclopedia values instead of the real extraction path. Instantiate `CombatData(AssetStore(root))`, call its actual `unit()` reader and `hero_data.build_hero()`, and retain all source and test identities. No Match, kit, build or assets implementation is changed here.
2. A different map, Game.dll, UnitFunc overlay or metadata record supplies the expected value. Pin the already sealed native study, source and verification reports; recheck all 15 retained REA evidence hashes without rerunning a producer. Read the six UnitFunc files, UnitWeapons, UnitUI and UnitMetaData from the real archives and verify their pinned byte identities and archives.
3. The original UC01 Profile is falsely said to contain a speed or inherit one from an unrelated SLK row. Verify the unique UC01 section, its KnifeMissile art, its absence of Missilespeed and object-map absence/coverage. UnitMetaData ua1z/ua2z must map Profile Missilespeed indices 0/1 as integer fields. Editor canBeEmpty is metadata, not proof of the native default.
4. Omitted UC01 speed remains zero in either the direct unit result or the actual common hero builder. Both current speed fields must resolve to the statically proven native default 1500, with the original missile model, weapon kind, range and raw field absence preserved.
5. Only UC01 is patched or some existing hero kit bypasses the common reader. Dynamically map every current hero-kit file to its original literal hero specification, audit every actual unit read and verify all omitted native speed fields resolve to 1500. Nonprojectile weapons must keep gameplay attackProjectileSpeed zero; the native profile getter is independent of weapon kind.
6. A truthy fallback changes an explicit zero to 1500. Cover the original Ofar zero plus UC01 in-memory raw-profile variants with string zero and numeric zero for each weapon. These variants call the real reader and restore its source dictionaries; there is no mirrored speed implementation.
7. A broad fallback overwrites declared speeds or chooses the wrong array element. Preserve original declared hero speeds and test weapon one/two, one-element last-value clamping, two-element arrays, zero in either element and adjacent 1499/1500/1501 integer values through the actual reader.
8. Missing-field resolution works for only one weapon index. A genuinely absent field must yield 1500 for both original UC01 weapon positions. Existing index selection and last-element behavior must remain intact.
9. The unit default leaks into ability scalar speed handling or corrupts raw source state. Preserve A0Q7's separately declared 1200 ability speed and verify raw unit/ability dictionaries are unchanged after all queries and isolated fixtures.
10. Unknown empty, placeholder, negative or other native profiles are called proven missing defaults. Do not generalize this static result to those cases or claim that explicit zero is an instant-hit native projectile. Original flight timing, collision, tracking, impact order and the full downstream explicit-zero lifecycle remain unobserved.
11. Red tests or dynamic audit coverage are hidden or called runtime/browser/native acceptance. Preserve the failing receipt before root changes the reader, keep a repeatable command, distinguish source extraction from native execution, and leave nativeRuntimeObserved/releaseReady false.

Reproduce from the workspace root:

```sh
mkdir -p .local/dota/validation/native-weapon-defaults-reader
PYTHONDONTWRITEBYTECODE=1 python3 games/dota/tests/native_weapon_defaults_source_e2e.py
```

The native study already exists at `games/dota/research/native-weapon-defaults.md`. Do not launch another REA producer or overwrite `.local/dota/validation/native-weapon-defaults/`. This test owns only its new test/scenario files and `.local/dota/validation/native-weapon-defaults-reader/` receipts. The root agent implements the shared reader fix afterward.
