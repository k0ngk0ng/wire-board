# Unit definition and attribute hook failures

The fixture uses actual selectable Sven and Sniper definitions, original hero commands, the prepared classic pathing grid and original item effects. It verifies common runtime contracts and does not qualify a new hero or establish native metamorphosis timing.

- A form query mutates shared source data, changes checksum, recurses through stats or replaces hero attributes, learned skills or portrait metadata.
- Hero stats continue reading the birth definition after the pure definition hook changes attack point, range, movement speed, missile or base attack time.
- A pure agility contribution is applied after damage, armor, attack speed or timing have already been calculated, or the same contribution is added twice.
- Missing hooks change ordinary hero results or a shared aura is lost after the new derivation stage.
- A legal compact cast starts the form before its actual windup or spends mana or cooldown twice.
- Form expiry, death, restore or replay produces a different definition or derived stats on either peer.

Run `node games/dota/tests/unit_definition_e2e.mjs`. The repeatable report is `.local/dota/validation/combat-framework/unit-definition.json` and includes ordinary operation sizes and checkpoint replay coverage.
