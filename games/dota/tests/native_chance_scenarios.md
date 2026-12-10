# Native chance static proof

The selected engine is WarcraftIII1.26.0.6401 Game.dll SHA2566d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c. Tests inspect original instructions through REA/Rizin without executing the game. Store complete Evidence and a repeatable result under `.local/dota/validation/native-chance/`.

- A different engine or incomplete/truncated observation silently validates the native probability profile.
- AEev's CAbilityEvasion::EvadeAttack direct ability-data lookup is confused with CriticalStrike's separate chance lookup or PRD counter; chance equality incorrectly succeeds.
- Random helper0x6f2853d0's channel2 is replaced by a per-target random state. The original low23mantissa mask,0..1range or strict comparison is lost.
- Writable constants appear zero in the file and are mistaken for their runtime values; inspect the actual startup assignments for1and-1.
- A bounded static result is described as native in-game execution, native seed agreement, multiple-evasion selection, full attack ordering or all-hero acceptance.
- The critical helper's21entry fixed table is replaced by mathematically ideal coefficients. The original0/38/147/320/.../10000numerators must remain distinguishable from runtime counter and ability-admission questions.
