# Hero runtime acceptance

The actual `DotaMatch` command path must continue to handle Sven and Sniper and dispatch the new complete kits. Source definitions do not make an unimplemented hero playable. Tests write their results under `.local/dota/validation/hero-kits/` and use the original map pathing and source-built combat data.

Failure scenarios are defined before the common runtime implementation:

- A missing or unregistered hero is accepted, changes an existing protocol index, or consumes a rejected input sequence.
- A valid original `constant function` is rejected by source extraction, loses its keyword/hash, or is replaced with a handwritten constant without recording the original member.
- A passive ability consumes mana, a unit spell accepts a point order, or a point spell accepts a unit order.
- A mixed unit/point skill loses its ground order, accepts a unit order without a unit, spends resources on invalid admission, or emits a larger operation packet instead of reusing native unit/point commands.
- A learn callback runs on a rejected order or at a different frame from the successful rank change.
- Migrated Sven/Sniper spells, passives, charges, AI, projectile timing, or stun behavior change.
- A projectile uses a hardcoded speed or forgets its homing step policy after checkpoint restoration.
- A hero with a hundredths attribute gain loses the fractional hundredth at later levels; base mana is dropped.
- A common slow is ignored for a hero or creep, double-counts two entries for the same native buff, or adds independent movement slows instead of multiplying them.
- Attack speed reduction uses a fixed fivefold creep penalty or loses a 75% modifier.
- The attack-start and damage broadcasts run once per owner instead of once per selected unique kit, or are not sent for an allied unit or a cancelled windup.
- A miss triggers a hit passive, a zero-damage observation consumes a first-positive-damage watch, or Aegis loses priority over a hero resurrection.
- An invulnerable hero accepts a normal attack or loses HP to any damage path, including triggered damage that bypasses a skill's target filter.
- Skill state or behavior-changing projectile fields are omitted from the checksum or checkpoint; equivalent object key orders produce different checksums.
- Original attachments are invisible, detached from their original model node, duplicated on aura refresh, lost after restoration, or retained after death, expiration, visibility loss or a round reset.
- A dead hero cannot show the original ground reincarnation effect, a restored fire debuff loses its model, or the native attack cast animation is replaced by a generic spell animation.

`hero_runtime_e2e.mjs` covers registry admission, commands, attribute boundaries, actual death-triggered slow application, shared stat modifiers, deterministic restoration and checksum sensitivity. `skeleton_king_match_e2e.mjs` covers the new kit through the real command/damage pipeline. Existing match, stun, uphill and projectile scenarios remain migration regressions. Slow stacking checks intentionally add a second isolated buff fixture to distinguish common composition from one kit's source behavior.

`hero_effects_browser.py` executes the actual cast and death pipeline on the original map and records native model paths, persistent attachment keys, direct same-frame GPU pixel differences, screenshots and lifecycle results. It remains an isolated Three.js fixture and does not claim a new native Warcraft capture.
