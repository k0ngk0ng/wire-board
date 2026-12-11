# Native attack ability failures

The generic fixture uses the actual DotaMatch, original Sniper/Sven/Luna unit and missile definitions, classic pathing and compact operations. Its isolated ability cost/range configuration exercises common contracts; it does not qualify Drow Ranger, Viper or native Warcraft timing.

- Manual attack abilities pass through ordinary spell cast point, create a spell projectile, call `onCast`, or release a second ordinary attack projectile.
- Manual cost is deducted before actual release, deducted twice by the common and source hook, or an automatic ordinary attack is charged as a manual spell.
- A manual order bypasses physical attack point, base attack interval, `nextAttack`, armor, evasion, high ground or disjoint checks.
- Manual and automatic orders dispatch the same native spell lifecycle; a source-requested SPELL_CAST reaches observers after ATTACKED and duplicates a captured bonus.
- A target change, target death, new order, stun, silence or lost resource/availability releases a cancelled attack or spends resources.
- Source form or missile changes modify the speed, model, arc, launch offset, scale or impact effect of an already released attack.
- Source callbacks capture a different rank from the released hit or a restored windup fails to reproduce its attack.
- Manual attack range cannot override a shorter ordinary weapon range.
- A replayed attack repeats costs, callbacks or impacts, or requires a gameplay operation over 20 bytes.
- A negative flat attack reduction produces a negative physical amount or crashes settlement; zero and adjacent hundredths must remain deterministic without changing the general damage API.
- Native `ATTACK_TYPE_HERO` falls through to 100% against fortified armor, or `ATTACK_TYPE_NORMAL` is incorrectly treated as melee instead of preserving its unresolved spells profile.
- Original `enemies` splash targets are rejected while equivalent `enemy` targets pass, or friendly aliases hit the wrong faction.

The common frame profile captures accepted rank at physical windup start, charges once at release, emits a `cast` presentation event with `attackAbility:true`, skips ordinary spell-effect broadcast and completes the one-shot order. A descriptor's `spellStart:true` requests the standard hero spell-start/end lifecycle before ATTACKED. Native same-frame event order, cancellation micro-timing and engine damage floor still require original runtime acceptance.

Run `node games/dota/tests/native_attack_e2e.mjs`. Repeatable results are `.local/dota/validation/combat-framework/native-attack.json`.
