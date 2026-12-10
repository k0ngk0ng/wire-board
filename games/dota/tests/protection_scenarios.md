# Native spell protection

Before implementation, distinguish these failures:

- NNI's spell-shield indicators B0BI/BNss/B0EV are mislabeled as RKI spell immunity and reject an otherwise legal order before mana/cooldown.
- RKI's native abilities or hashtable key 4252 are ignored in direct-target admission.
- A source-gated blocked spell loses its original cast feedback, spends no resources, still deals primary damage, or loses the block snapshot before its projectile arrives.
- Zeus's unit Lightning Bolt gate is applied to its point mode, or a blocked bolt incorrectly suppresses the separately registered first Static Field callback.
- A spell-protection state, consumed marker, deadline or midflight blocked flag is omitted from checkpoints/checksums.

The source check binds original NNI and RKI functions and exact raw codes. The match check uses explicit native indicator fixtures, not an invented item: it validates admission and each source-script gate. Native shield consumption, passive cooldown recovery and engine event ordering remain separate native calibration requirements until independently observed.
