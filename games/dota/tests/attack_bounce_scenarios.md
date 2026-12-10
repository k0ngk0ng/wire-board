# Shared physical attack bounce stage

Before implementation, cover these failures with the actual original-map match engine:

- A bounce launches from the hero rather than the previous impact, or uses an invented missile/speed.
- The next projectile rerolls primary attack damage or crit, treats its damage as a spell, repeats primary on-hit effects, or grants ordinary ranged aura lifesteal a second time.
- A bounce's raw damage does not apply the source reduction before the next target's physical armor/type reduction.
- A midflight checkpoint loses the secondary flag, origin height, speed, visited targets or bounce index; changing those fields does not change the checksum.
- Duplicate native damage bonuses stack, a hero-only aura applies to a creep, or a fractional damage bonus is silently lost at the final hit.
- A timed night override is dropped when its caster dies or does not feed the same night/sight lookup as the ordinary world clock.

`attack_bounce_e2e.mjs` validates the common physical projectile stage with real map units, fixed source damage and an existing ranged hero's primary passive enabled as a regression trap. Luna source/kit scenarios separately verify its native weapon data, scripted upgrades and target policy; this helper test does not establish native mbounce selection, revisit or miss parity.
