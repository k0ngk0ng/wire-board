# Original control and execution scenarios

The source is Axe's DL4/DM4 forced attack and EI4 execution path. Actual DotaMatch tests precede implementation; results stay in `.local/dota/validation/control/`. The helper never invents new player protocol operations.

- Reissuing the current attack clears its windup, route, cursor or next-attack cooldown; a different forced target fails to cancel the previous order.
- Forced attacks turn into stun, clear an existing stun, or prevent a victim from walking toward the caster and attacking.
- Taunt selects an expired, dead or absent caster; ignores the kit's order-interception exemption; or blocks learning and shopping.
- UnitWakeUp clears a stun or a nonsleep buff, leaves the sleeping marker active, or mutates unrelated hero skill state.
- Execution directly sets HP zero, ignores armor/normal damage processing, omits the original attack-type profile, bypasses ordinary kill rewards or bypasses Aegis/Reincarnation.
- Buff purge deletes learned skills, innate abilities, shared AIde armor or unrelated kit state; explicit Aetl removal fails for list/object native-ability representations.
- Explicit Aetl removal leaves a blueprint-provided Aetl active, mutates the shared blueprint, fails to affect checksums/replay, or prevents a later explicit dynamic reapplication.
- Buff purge leaves B0DO/B03P/slow/stun/sleep status and modifier effects active, or removes source-script effects without a native buff.
- Buff purge leaves signed BOac percentage modifiers in the new native-aura collection while removing the other buff modifiers.
- A checkpoint loses forced orders, purge results or the subsequent ordinary death/resurrection state.

Native order admission against unseen/invisible targets, multi-trigger taunt dispatch order, complete native buff classification and dummy-source kill attribution remain pending native checks.
