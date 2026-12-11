# Fixed-rank auxiliary commands and availability

The source case authenticates original A2KQ, FVO and FWO. The match and browser cases deliberately attach that original command to Sven through a generic fixture. They verify common framework behavior and do not establish Ogre Magi readiness or native runtime parity.

- A fixed-rank command must work while all four learned slots are zero. It must use its declared one-level source, target checks, windup and independent cooldown, even after the referenced learned slot reaches four.
- Explicit captured rank takes precedence over fixed rank. In-flight projectile ranks must retain the effective cast rank after learning or descriptor changes.
- Missing fixedRank preserves the existing descriptor shape and shared learned-rank behavior. Command four remains reserved for attributes, and rankSlot must remain in zero through three.
- Zero, negative, fractional, unsafe, null, missing-value and above-source-level fixed ranks must fail construction. Invalid references, duplicate commands and invalid cooldown slots remain rejected.
- A pure kit availability query defaults to true. A false query prevents command admission, removes the original button and prevents the original hotkey without deleting either the mapping or stored cooldown. Re-equipping a simulated Scepter restores visibility with its existing cooldown.
- Hiding a command during its accepted windup cancels its effect without spending mana or starting a cooldown. A projectile already in flight retains its captured rank and resolves even while the command is hidden.
- Source and rank queries do not mutate state. Checkpoints retain auxiliary cooldowns and query-relevant inventory, and peers replay accepted ordinary commands identically.
- The real desktop and touch client must show the native A2KQ grid and D hotkey while unlearned, perform manual targeting, hide and restore on fixture inventory changes, retain the four-slot learn menu and preserve passive and attribute behavior. Ordinary operations remain at most twenty bytes.

Reproduce with `python3 -B games/dota/tests/fixed_rank_source_e2e.py`, `node games/dota/tests/fixed_rank_e2e.mjs` and `python3 -B games/dota/tests/fixed_rank_browser.py`. Results belong under `.local/dota/validation/fixed-rank/`.
