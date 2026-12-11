# Shared original AOcr failure scenarios

The isolated native probability helper is necessary for sharing the original critical-strike table across heroes. These scenarios precede code. Artifacts stay under `.local/dota/validation/native-critical/`. Static engine evidence is tracked in `research/native-chance.md`; deterministic replay uses the recreation's PRNG and does not claim native seed/channel ordering.

- A canonical five-percent table entry is replaced by a fitted ideal coefficient, zero/unsupported fractional rates are silently guessed, or invalid ability IDs/unsafe integers mutate state or consume randomness.
- Coefficient conversion/multiplication loses original single-precision evaluation, fixed23bit threshold rounding or inclusive equality. Cover threshold minus one, equality and plus one for15/20/25/30/35percent.
- Counter begins at0, advances twice on failure, resets to0 on success, changes merely because the level/rate changes, or leaks between abilities or units. A guaranteed roll still follows the declared random-consumption profile.
- Random draw rejection/bit scale changes, state is omitted from checkpoint/checksum, or replay after multiple failures produces a different result/seed/counter. Preserve the exact source table and explicit static-versus-runtime provenance.
