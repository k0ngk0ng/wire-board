# Incoming damage and disjoint failures

Before implementation, verify these actual-match failures:

- Passive item magic resistance is ignored, duplicated items multiply the same native resistance, primary attributes affect magic reduction or physical/pure damage receives it.
- A kit's incoming damage callback runs before the standard hero/item reductions, after HP settlement, receives the wrong source/type/options or returns a noninteger amount unnoticed.
- Blink increments no projectile generation, recovery loses it, new flights inherit the old generation, a true melee hit gets delayed/disjointed or every delayed spell is treated as a native dodgeable projectile.
- Original native AHtb/Sven flight survives a legal blink and stuns anyway; a source-script Chain Frost or an unrelated target's missile is discarded.
- A cancelled flight still causes damage, a hit proc, stun, impact audio or a second gameplay operation. Its absence must be reconstructed from state and preserve checksums.

Native projectile admission/disjoint details and same-code item resistance ordering remain explicit profiles until original runtime evidence is available.
