# Owned allied attack execution and feedback

These scenarios precede shared execution changes. The source-derived allied targeting and feedback modules are prepared separately. This gate uses complete source combat data, compact owned unit commands and real Match windup/release/impact, rather than calling the pure factory as a replacement for combat.

- A controllable summoned unit can receive an explicit friendly attack and carry that intent through attack windup and release. Automatic acquisition still cannot choose an ally. Both target admission and release use the same source-derived ally rules.
- Owned unit last hits credit the original owner hero once, emit the actual settled gold once and retain the summoned killer id. The feedback audience uses the recipient actor, while player color comes from the actual killer or owner color.
- Owned unit army-creep denies emit the original exclamation without gold, and enemy real heroes in the original1325 range receive31/20 divided by the same complete receiver group. No legacy half-experience is awarded in addition.
- Explicitly human-owned friendly creep deaths remain legal targets under their source thresholds but cannot enter the original army-owner deny callback or its experience group. Existing deny-counter scope is deliberately unchanged pending its own source closure.
- A target healed to an illegal friendly threshold during windup cannot take the already-started attack at release. No death, feedback, experience or bounty may be settled for that cancelled attack.
- Encoded owned commands remain at most20bytes. Structured and real wire JSON checkpoints retain current order, native targeting metadata, feedback-free recovery and deterministic replay.

Run `node games/dota/tests/allied_owned_orders_e2e.mjs [combat-json]`. Reports and operation bytes are retained in `.local/dota/validation/allied-targeting/owned-orders/`.
