# Original immediate ability orders

Original A2O9 is the one-level ANms Nightmare End command. E74 grants and shows it to the sleeping target only when that target owns Nightmare A04Y. EB4 listens for manashieldon and schedules EA4 with a zero-duration timer. This is a native order event, not a spell effect.

The source case authenticates those original objects and functions. Generic Sven match and browser fixtures isolate the common order contract; they do not establish Bane readiness or native runtime timing parity.

- Auxiliary descriptors may contain only positive literal flags immediateOrder:true and usableWhileSleeping:true. The sleep flag requires an immediate order. Existing descriptors retain their original shape; all fixed-rank range and reserved-command checks continue to apply.
- abilityOrder appends opcode twenty-five without changing twenty-three or twenty-four. Its only argument is the declared command, and its ordinary network payload is twelve bytes.
- The common engine authenticates the seat, selected hero, effective rank, availability, callback, health, match phase, mana and independent cooldown. Only an explicit usableWhileSleeping flag bypasses sleep. Stun, pause, hex, silence and taunt continue to block the order.
- Accepted orders call kit.onAbilityOrder once and do not start ordinary spell lifecycle events, use a cast point, interrupt an order or windup, or end a channel. The kit may apply original order-specific behavior. A false callback does not consume resources or start cooldowns.
- A zero-cost zero-cooldown native order preserves both stored values. A declared nonzero cost and cooldown use the same integer hundredths and fifty-millisecond clock as ordinary accepted abilities.
- An immediate descriptor cannot enter the ordinary cast or groundCast pipeline. Unknown, missing-handler, unavailable and invalid commands are rejected without sequence changes.
- The generic original zero-timer fixture remains asleep inside the order callback and wakes at the next deterministic tick. Pending orders, kit queue, independent cooldown and awake state survive checkpoints and peer replay.
- Desktop original hotkey and touch short press issue the same twelve-byte order while asleep, with no manual target mode or cast event. Hidden commands retain their mapping and cooldown and have neither a button nor an effective hotkey.

Reproduce with `python3 -B games/dota/tests/immediate_order_source_e2e.py`, `node games/dota/tests/immediate_order_e2e.mjs` and `python3 -B games/dota/tests/immediate_order_browser.py`. Artifacts belong under `.local/dota/validation/immediate-order/`.
