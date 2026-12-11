# Original unit death metadata

Failure cases precede implementation. This gate tests source extraction, not the original engine's death scheduling. Runtime and browser phases remain separate.

- Heroes, both lane armies and rooted buildings must use their own original UnitData death time and deathType. Keep a missing deathType distinct from zero. Keep ordinary and alternate sequences separate.
- Every death, decay and dissipate sequence must retain its full original name, sequence index, interval and nonlooping field. The extraction must agree with the independent mdx-m3-viewer parser on actual original bytes; do not export walk, stand or attack as death data.
- UnitData death time and MDX duration are distinct. Sven has1500ms UnitData death and2200ms MDX Death; the ranged Sentinel has1500ms UnitData death,4334ms normal Death and1000ms alternate Death. No field can substitute for another.
- Global death constants resolve the original Units/MiscData.txt then map overlay. DotA's BoneDecayTime12 overrides base88; retain base DecayTime2, DissipateTime3 and StructureDecayTime30 with each field's source. Do not fabricate omitted constants or native phase rules.
- A model-free definition yields no animations. Repeated queries must not mutate raw dictionaries. Truncated or invalid MDX chunks and descending intervals fail closed, rather than inventing a duration.
- The real CombatData.unit reader and common rules output must consume the compact metadata, not a detached helper used only by tests. Retain source digests and independent parser results under `.local/dota/validation/native-death-data/`.
- Sven's God Strength replacement H0CQ must carry its own death metadata, animation properties and UnitData death time. Capturing a red body with the blue body's sequence index is invalid. This case is added and run red before extending the transformation descriptor.

Reproduce with `python3 -B games/dota/tests/native_death_data_source_e2e.py`. Checkpointed death entities, rendering, native event timing and exact original phase transitions are independent acceptance gates.
