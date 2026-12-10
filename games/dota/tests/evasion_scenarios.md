# Shared evasion acceptance scenarios

The authoritative classic source is Phantom Assassin's GT1/H01/GU1/GQ1 and native AEev/A2V3 tables. Game.dll's CAbilityEvasion::EvadeAttack at0x6f08bd20 reads its chance directly and compares it strictly against0x6f2853d0's shared channel2 uniform draw. The draw uses23mantissa bits from0x6f011390 through0x6f4b1390. This static evidence replaces the earlier analyst target-scoped PRD profile. Native execution, full seed/stream equivalence, ability enumeration and ordering remain unobserved. Tests precede implementation and preserve results under `.local/dota/validation/evasion/`.

- Non-PA heroes take only the strongest item and lose GT1's multiplicative three-item combination/five-percent quantization; PA is recomputed twice instead of keeping its kit probability/hook.
- H01's ITEM_TYPE_PERMANENT and related Butterfly/Talisman/Halberd filtering is widened to Boots or every inventory change, incorrectly refreshing stale learned Blur or Drunken Brawler aggregate state.
- FT0/FR0 aliases or duplicate items are ignored, slot reordering unnecessarily triggers GT1, gain is delayed, or drop bypasses GU1's zero-timer simulation frame.
- GT1 performs ideal rational arithmetic instead of fround after every original operation and R2I only at the final integer level; A03P and A0MX levels or A2V2/A2V3 nativeAbilityLevels are lost.
- Native item, skill and installed aggregate AEev probabilities are multiplied repeatedly instead of choosing their strongest installed value. Never-miss attacks are still rolled, or spell damage enters an attack-only evasion stage.
- A missing explicit static random profile is silently accepted, invalid basis points are accepted, or the f32 chance is compared at an incorrect23bit integer threshold.
- Evasion creates a target/attacker failure counter, guarantees a future dodge after failures or changes later outcomes based on an invented PRD state. Consecutive identical high uniform draws must remain failures after32attempts and across probability changes.
- match.random(1,1e9) introduces modulo bias. The raw32word helper must request0..0xffffffff, reject words at/above floor(2^32/scale)*scale and then take modulo, including exact boundary neighbors and invalid scales/words.
- Coup shares the biased modulo path or Dagger's random/failure counter. Dagger's original independent0..scale strict<15 test remains separate from Coup's1..scale PRD draw.
- Actual misses remove HP or mana, still trigger Mana Break/other hit-only effects, lose original miss feedback or differ after restore/replay.
- Source or actual-match tests are represented as native WarcraftIII distribution/ordering observations.
