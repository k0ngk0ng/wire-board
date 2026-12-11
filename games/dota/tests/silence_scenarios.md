# Silence failures and frame profile

- A silence is represented as stun, hex or root, or blocks ordinary movement, physical attacks, purchases or item use.
- New hero spells pass admission at an active silence deadline, or a silence blocks a spell at its exact expiration frame.
- A declared interrupting silence leaves an accepted hero cast windup or hero channel alive, or ends it twice.
- Item spell or item channel state is incorrectly interrupted by a hero silence.
- Buff removal, death, overlapping sources or refresh leaves a permanent restriction or removes another active silence.
- Fractional, negative, zero or unsafe duration input enters checkpointed business state.
- Querying silence mutates state; restore or replay loses source, ability, buff, duration or interruption behavior.

The common simulation profile stores independent native-buff-gated silence records in frame time. Positive milliseconds round up to 50ms frames. The exact deadline is exclusive. Sources explicitly choose `interruptSpells`; true cancels current hero casts, manual attack abilities and hero channels with reason `silence`. Ordinary attacks, movement and items remain independent. This deterministic profile is not a native runtime observation of Warcraft event ordering.

Run `node games/dota/tests/silence_e2e.mjs`. Verifiable output is `.local/dota/validation/combat-framework/silence.json`.
