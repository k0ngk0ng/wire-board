# Final life settlement context

These scenarios precede implementation. The original frozen onBeforeLifeDamage record retains hpBefore, maxHp and frame from before synchronous life guards. onDamage receives a new frozen value record that preserves those fields and adds settlementHpBefore captured after every synchronous guard and immediately before the actual HP subtraction. Object identity across phases is not a contract.

- Without a guard, both life values are equal and the post callback sees the already-applied damage. Zero damage still receives a valid integer settlement value and does not add spirit reserve.
- A legally selected Dazzle casts original Shallow Grave through real Match commands. Its existing synchronous life padding changes a one-hundredth target to amount+one before subtraction. The Death Prophet consumer uses that final value, not early hpBefore, raw damage or an assumed one-HP floor.
- A generic summoned source on an existing selected hero fixture delegates to the prepared Death Prophet onDamage consumer without registering or claiming an Exorcism producer. Overkill caps reserve to final target life, while synchronous Grave padding allows the full defended amount. The original source and consumer qualification remain separately documented.
- Nested damage invoked by a pre-life callback settles before the outer subtraction. The outer record retains its own early hpBefore but captures the life left by the nested hit. Neither context may be rewritten when another hit completes.
- A nested lethal hit leaves settlementHpBefore zero for the outer hit. Only one real death is emitted, and the outer amount cannot add reserve from already-lost life.
- Fractional, negative and unsafe post-guard life fail the existing integer life validation before onDamage is called. The new field cannot conceal an invalid guard result.
- Captured early and final records are immutable. Their scalar values, real Grave state, spirit reserve and deferred life processing survive real JSON checkpoint recovery and deterministic replay.

Run `node games/dota/tests/settlement_life_context_e2e.mjs`. Reports and pre-damage checkpoints are retained under `.local/dota/validation/life-phase/settlement/`. This gate verifies the shared fixed-point settlement consumer contract and an existing actual Grave integration; it does not establish native sub-hundredth life storage or register Death Prophet.
