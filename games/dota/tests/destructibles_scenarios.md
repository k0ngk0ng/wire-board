# Original destructible tree scenarios

The original RJI/URI/UPI chain kills only NTtc, NTtw, ATtr, B002, B003 and B005. AA2/A82/D51 and the R50 timer registered by IU2 define regrowth. Source and match tests precede implementation.

- Any tree-looking doodad, LOS blocker, building or ground mask is removed instead of the source's six exact raw types; an already dead tree is killed twice.
- The square becomes a circle, the source 300 radius becomes a diameter, fixed coordinates are treated as world coordinates, or adjacent integer boundary values collapse.
- Removing one tree clears an overlapping live tree, a static obstacle, cliff terrain or unrelated pathing bit; a shared navigation cache changes another match.
- A tree remains as a LOS blocker after death, its terrain cliff becomes visible from below, or source ground-height data is changed.
- Tree changes are absent from checksums/checkpoints, recovery mutates shared source data, restart retains dead trees, or restoring an older checkpoint keeps a newer route/LOS cache.
- R50's 300-second global regrowth becomes a per-tree death timer; B002/B003 regrow; an eligible nearby hero is ignored; dead/dummy/structure/source-excluded units prevent regrowth; exact radius/death boundaries are wrong.
- The original static instance remains visible beside its original death animation, recovery repeats historical sound events, or regrowth plays Birth despite DestructableRestoreLife's false argument.

Native rectangular enumeration edges, overlapping native footprint precedence, collision adjustment, live versus dead destructible visibility, regrowth event ordering and static shadow changes remain unobserved native behavior. Inclusive center comparisons and original footprint recomposition are explicit simulation profiles.
