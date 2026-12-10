# Original Sven JASS world bridge

This proof executes the authenticated full-map compiled functions `T03`, `SU3`, `SQ3`, `SP3`, `DD1`, `DB1` and their real helper calls. It is an isolated world-native adapter, has no room integration and does not execute `main`.

Failure scenarios declared before implementation:

- A rewritten JavaScript version substitutes for an original function, a foreign program/profile is restored, or original source identity is lost.
- A plain number crosses a real-native ABI, native geometry discards the original binary32 position words, or a timer uses floating deadlines.
- The 35 ms callback fires early, moves another distance, fails to home, repeats damage after completion, or loses its trigger context after restoration.
- The 280-unit query includes an adjacent outside point, omits its exact boundary, includes allies/dead/structures/non-exempt ancients/A04R dummies, or damages the primary target twice.
- The source NNI blocker or target hashtable flag 4422 is ignored during flight.
- `DD1` fails to use native `A0X6` level 12 for two seconds, assigns its stun dummy to the wrong owner, or applies native stun damage instead of its declared zero damage.
- Damage loses its original native attack/damage/weapon flags, ignores explicit immunity/invulnerability/mitigation, or silently accepts an unsupported native damage contract.
- Stun expires before or after its exact integer deadline; native presentation operations omit ownership/recipients; pooled groups or target references remain in use after source cleanup.
- An unknown native becomes a no-op, a wrong native result type is accepted, or endpoint registration is mistaken for complete 558-native/112-hero coverage.
- A checkpoint between callbacks changes subsequent callbacks, world operations, health, status expiry, handle identities or cleanup.

The host explicitly supplies the already-accepted spell-effect event, players, hero bindings, a group pool, the source hashtable and the source stopwatch. Admission, mana/cooldowns, damage-event triggers, full armor/buff interactions, visibility and the complete map bootstrap remain outside this proof.

Run `python3 -B games/dota/tests/jass_world_e2e.py`; artifacts stay under `.local/dota/validation/jass-world/`.
