# Root-capable building pose metadata

These failure cases precede the data change. The user's required appearance is the original sitting Stand and stone-throwing Attack. The unresolved native Root state and animation-property mapping is retained separately; this gate does not claim original runtime parity.

- Scene extraction must expose the original Aro1/Aro2 ability ID independently of animation properties. The renderer must keep those buildings animated even when normal Stand is selected; alternate cannot double as a building classification.
- All original placed Root-capable structures must choose the original normal pose. Keep map position, facing, scale, shadow, model and weapon data intact. Verify against original UnitAbilities/AbilityData rather than identifying a building by filename.
- The common combat unit definition must expose the same original Root ability ID for death rendering and building classification. Ordinary heroes and ranged creeps keep null and their original animation properties.
- Source extraction and the independent visible-pose/browser comparisons remain distinct. Five original model classes, actual tower Attack/stone pixels, shadows and death require renderer E2E acceptance.

Reproduce with `python3 -B games/dota/tests/rooted_pose_data_source_e2e.py` after `python3 -B games/dota/build/extract.py`. Retain initial red and final source receipts under `.local/dota/validation/rooted-pose-data/`.
