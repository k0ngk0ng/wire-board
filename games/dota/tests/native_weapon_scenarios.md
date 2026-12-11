# Ordinary native weapon admission and bounce

Tests precede implementation. Use original UnitWeapons targsN, enabled weapon index, targCountN/FareaN/splashTargsN and damageLossN, plus UnitData target class. Death Ward must use ordinary physical attack projectiles, target admission, misses, armor and owner credit.

- Hero-only weapons attack creeps/buildings/wards, reject enemy heroes, allow allied heroes or confuse faction with platform seat. Test actual unitAttack with seat4and both factions; classify ground/air from declared target classes rather than model flight height.
- Normal weapons ignore native ground/air/structure/ward masks, reject all targets when a field is absent, or override explicit enemy/nonhero/organic/mechanical constraints. Preserve missing fields separately from declared masks.
- Missile weapons invent bounce metadata, damageLoss1 absence is treated as an explicit native zero, or targCount includes an extra secondary hit. Read each authenticated field; total target count includes the primary. The missing-loss10000 retained-damage setting is an explicit simulation profile pending native default proof.
- Bounce damage is applied immediately or bypasses ordinary armor/miss/credit/visual hooks. Queue real attack shots from the prior impact position, original launch/impact height, original projectile and speed; every secondary enters normal impact handling.
- Bounce selects dead/invulnerable/hidden/ally/nonhero targets, crosses the650radius boundary, revisits earlier recipients or changes tied ordering across peers. The declared profile uses nearest admissible visible unvisited target, then stable unit ID, inclusive fixed256radius. Native enumeration/revisit order remains pending.
- A primary miss still starts a chain, a secondary miss still continues, chain hits trigger primary on-hit passives again, or separate simultaneous attacks share visited state. Test missed/secondary branches and independent per-shot metadata without inventing kit-local damage.
- Original zero cooldown,220ms point,700ms backswing or1000speed is overwritten by a guessed attack rate. Retain missing cooldown/loss metadata; native effective attack cadence and max-target semantics remain explicit verification boundaries.
- UnitData death seconds are lost or rounded incorrectly. Emit integer deathMs for the raw10second ward row; original animation sequence lifetime and native corpse removal remain separate.
- Owner death erases a valid launched shot, kill credit goes to the platform faction index, checkpoint restore loses a secondary flight, or operation size exceeds20bytes. Preserve source and owner IDs, native projectile metadata and deterministic replay.

Artifacts belong to `.local/dota/validation/native-weapons/`. Source and simulated ordinary-weapon acceptance do not establish native engine timing, damage matrix, miss/revisit behavior or full hero readiness.
