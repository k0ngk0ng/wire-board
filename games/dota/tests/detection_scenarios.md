# Visibility and detection separation

Define these failures before common implementation:

- A normal enemy hero hidden only by fog is treated as invisible by a global spell.
- An invisible enemy is displayed or can be directly targeted from ordinary sight alone.
- True sight creates terrain vision, or ordinary terrain reveal creates true sight without a source declaration.
- A true-sight radius gains an extra world unit through rounded distance; exact boundaries use 1/256 coordinates.
- A flying reveal ignores its declared admission/expiration frame, or a ground reveal incorrectly bypasses height/LOS rules.
- A reveal disappears when its original caster dies, survives its deadline, or is lost during checkpoint restoration.
- An invisible flag, true-sight radius or future reveal deadline is omitted from the checksum.

`detection_e2e.mjs` executes these common contracts on original-map units and restores an active reveal. The fixture gives a source an explicit true-sight radius to isolate composition; it does not claim native Warcraft's update latency, target collision padding or newly created dummy ordering. Zeus scenarios separately retain their native ordering calibration boundary.
