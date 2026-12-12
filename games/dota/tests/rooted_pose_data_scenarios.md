# Rooted Sentinel building poses

Compare each placed Root-capable structure with the original Warcraft units. The script creates towers and barracks at 90 degrees, but Root applies its own heading and the grounded Alternate pose. In both barracks models the grounded trunk reaches the soil; the standing form has separated legs. Use the same camera, facing, and scale for the two model comparisons.

- All 20 placements across five models carry the original Root ability, the Alternate animation property, and the heading from Misc.RootAngle. Keep the script placement angle for pathing templates and its provenance. Placement data and combat definitions must agree on the visible form, including alternate death sequences.
- The World Tree and ordinary lane units keep their authored model poses. Check a non-root model which has an unrelated Alternate property to preserve its behavior.
- Verify visible textured roots and trunk in Stand, rooted tower Attack and stone flight, release after death, and a restored game. A name-only assertion cannot establish a visual match. Compare both variants of each original model with the actual War3 Protector, War and Lore screenshots. Account for the ground splat independently of skeletal pose.

Run `python3 -B games/dota/tests/rooted_pose_data_source_e2e.py` after the normal asset extraction. The current comparison and original frames are under `.local/dota/validation/rooted-visual-review/` and `.local/dota/validation/native-session/`.
