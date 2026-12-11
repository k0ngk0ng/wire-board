# In-flight weapon snapshot failures

- A real red or blue Elder Dragon projectile releases before its original form deadline, then loses splash because the hero returns to human form before impact.
- A captured native splash definition is shared with the source table or later source form, allowing mutation of radii, factors, faction words or attack type to change an existing projectile.
- Captured fortified splash damage uses the source's later attack type instead of the firing weapon's original category.
- Original Death Ward bounce limits, radius, targets or damage retention are reread from a changed source definition after release.
- A secondary bounce fails to inherit an independent deep copy of the captured weapon, or mutating an already settled parent changes a later flight.
- A captured non-bounce or two-target weapon silently acquires a later five-target weapon's additional bounces.
- Misses or secondary physical hits begin splashing because the new snapshot path bypasses their existing guards.
- A legacy projectile with no weapon snapshot loses its existing source-definition fallback.
- Restoring immediately before form expiration, after expiration or during a later bounce produces different damage, targets or checksums.

Run `node games/dota/tests/native_attack_weapon_snapshot_e2e.mjs [combat.json]`. By default the test reads the source-built Dragon Knight candidate because it contains the original H00E/H00G and o00A/o00X definitions. It writes only `.local/dota/validation/combat-framework/weapon-snapshot.json`.

Dragon cases use actual compact hero selection, the original Elder Dragon cast windup, original full form duration, original attack point and original integer flight deadline. They advance every frame through form expiry. Death Ward cases use the original native weapon definitions in an explicit source-definition-change fixture; they do not claim that a native Death Ward can transform or that its native default bounce profile has been observed.
