# Rooted Sentinel buildings and tower missiles

Failure scenarios declared before implementation:

- Selecting an alternate sequence reports success while the final GPU image still uses the walking bind pose; the CPU pose and GPU result disagree.
- Rooted and uprooted placements share a skeleton or overwrite each other's bone texture; frame zero or sequence sampling discards the authored rooted pose.
- All ancient buildings are forced into one pose, including the World Tree which has no alternate form.
- Static towers never enter their original ranged attack sequence, all towers animate together, or the windup hides the throwing follow-through.
- The original volcano stone missile has no visible mesh at launch/flight/impact, its MDX bone transforms are lost, or a draw-call assertion mistakes an invisible render for a visible projectile.
- Missile offset, scale, speed, trajectory, terrain elevation or impact sequence differs from the original object data; projectiles follow obsolete locations or vanish before impact.
- Independent tower animation breaks selection bounds, visibility, shadows, death or restoration.

The tests retain original MPQ/MDX evidence, pixel comparisons, screenshots and repeatable local rendering/attack fixtures under `.local/dota/validation/towers/`. Native game observations are distinguished from independent renders of original assets.

## Source-backed findings

The four Sentinel tower types have original Aro2/Aroo rooted-weapons mask 2 and uprooted-weapons mask 1. Weapon 2 uses `AncientProtectorMissile`, a 600 ms attack point, speed 750 and arc 0.1. Reading weapon 1 instead selected the transparent Volcano missile body and a 400 ms attack point. The renderer now gives each ancient building its own skeleton, including camera-dependent billboard/UV sampling and independent attack/follow-through/reset state. The World Tree keeps its non-alternate model. Rooted turning follows the original ability field; missile launch orientation follows the actual building placement.

The old interval sampler was checked against mdx-m3-viewer: neither implementation carries arbitrary Morph keys into a sequence without authored keys. It was not changed. The original tower MDX contains an authored `Attack Alternate`; its construction Birth endpoint is much closer in actual pixels to Alternate than ordinary Stand. The two script animation-property removal paths are gated to unit type E02X and do not apply to tower types. These facts, the original Root data, paired images and reference-engine Root code support retaining alternate rather than reversing it.

The user-provided running entry was read through HTTP, and its hashed scene pack already contained 20 alternate placements. The failure was not repaired by merely asserting that metadata again. The GPU probes compare textured model output, actual attack/flight/impact pixels and independent placement state. Death removes the building and its runtime shadow; a new round clears the previous attack animation clock.

Current remote inspection found no running War3 process or logged-in interactive user. There is no new native-game screenshot from this round. The paired images are independent renders of original MDX/assets, and the reference-engine source is corroboration rather than Warcraft native execution. Native RootAngle, matched-camera and exact original projectile pixel calibration remain unverified.

```sh
python3 -B games/dota/tests/tower_source_e2e.py
python3 -B games/dota/tests/tower_pose_browser.py
python3 -B games/dota/tests/tower_browser.py
```

The source check generates only an isolated candidate combat file under the validation directory. It does not run full extraction or overwrite `.local/dota/assets`. The match, hero rules and normal HUD/input paths are not modified by this fixture.
