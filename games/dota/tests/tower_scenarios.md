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

The four Sentinel tower types have original Aro2/Aroo rooted-weapons mask 2 and uprooted-weapons mask 1. Weapon 2 uses `AncientProtectorMissile`, a 600 ms attack point, speed 750 and arc 0.1. Reading weapon 1 instead selected the transparent Volcano missile body and a 400 ms attack point. Each of the 20 placed ancient buildings keeps its own skeleton and original alternate stand/attack/death family. The user explicitly confirmed Alternate after full original-model comparison; ordinary Stand visibly has separated walking feet. Earlier normal-pose receipts mislabelled that visible pose as seated. Their historical images remain unchanged and are retained as red evidence.

The World Tree and other models without the original Root capability keep their own non-alternate form. The original rooted heading is `Misc.RootAngle=250` degrees, consumed through the same native facing setter; it is distinct from the JASS creation angles 0/45/90/270. Source data preserves the creation angle and supplies `rootFacing`. World loading uses `rootFacing ?? facing`; non-turning rooted attacks, reset and restored corpses preserve the final rooted direction. No model yaw offset, terrain displacement or reduced scale substitutes for the original skeletal pose.

The 22 original UnitUI ESMA/EMDA footprints use `AncientUberSplat.blp` on the terrain grid, independently from building shadows and from the 20 Root-capable model placements. The terrain artwork is visible at normal startup, follows original lifecycle fields, and retains its visible 2-second decay after death. Same-frame GPU toggles establish actual original body, footprint, rock and corpse pixels.

Current acceptance is `.local/dota/validation/rooted-runtime/browser/result.json`, with old 39 and source-correct/renderer-red evidence beside it. It covers all 20 startup/prepare/reset placements, five original model paths, separate static-pose cache keys, real attacks and impacts, warm rollback, same-frame unit-map replacement, fresh attack phase, original alternate death, footprint decay/checkpoint recovery, PC/phone/Pad and checksum purity. Original native-session 028/045/079 are visual references; isolated original MDX views and web GPU checks are labelled separately and do not claim exact native framebuffer parity.

```sh
python3 -B games/dota/tests/tower_source_e2e.py
python3 -B games/dota/tests/tower_pose_browser.py
python3 -B games/dota/tests/tower_browser.py
python3 -B games/dota/tests/rooted_runtime_browser.py
python3 -B games/dota/tests/rooted_ancient_browser.py
```

The source check generates only an isolated candidate combat file under the validation directory. It does not run full extraction or overwrite `.local/dota/assets`. The match, hero rules and normal HUD/input paths are not modified by this fixture.
